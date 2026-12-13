import type { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { AUTHORITATIVE_LOCATION_CATALOGUE } from "../../../services/location/locationCatalogueData.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { ServiceabilityService } from "../../../services/location/serviceability.service.js";
import { doAreasGeographicallyOverlap, normalizeGeometryFromInput } from "../../../services/location/spatial.service.js";
import { LocationRequestService, normalizeTextKey } from "../../../services/location/locationRequest.service.js";
import { LocationDiagnosticsService } from "../../../services/location/locationDiagnostics.service.js";
import { getBackendVersion } from "../../../config/healthCheck.js";
import { RegionalServiceabilityEngine } from "../../../location-platform/serviceability/RegionalServiceabilityEngine.js";
import { LocationDiagnosticsEngine } from "../../../location-platform/diagnostics/LocationDiagnosticsEngine.js";
import { ConfigurationVersionService } from "../../../location-platform/config/ConfigurationVersionService.js";
import {
    normalizePolygonInput,
    isPostGisAvailable,
    validatePolygonGeometry,
    doGeoJsonPolygonsOverlap,
} from "../../../location-platform/spatial/SpatialGeometryEngine.js";
import {
    assertRegionAccess,
    canAccessDistrictSync,
    canAccessLocalitySync,
    canAccessServiceAreaSync,
    canAccessStateSync,
    canAccessTownSync,
    formatRegionScopeLabel,
    getEffectiveRegionAccess,
    RegionPermissionError,
} from "../services/regionScopeService.js";

function handleDistrictError(res: Response, error: any) {
    if (error instanceof RegionPermissionError) {
        return res.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
}

async function syncPostGisGeomForRow(geomId: string, geoJson: any): Promise<void> {
    if (!geoJson || !(await isPostGisAvailable())) return;
    const multiPoly =
        geoJson.type === "MultiPolygon"
            ? geoJson
            : { type: "MultiPolygon", coordinates: [geoJson.coordinates] };
    await prisma
        .$executeRawUnsafe(
            `UPDATE service_area_geometries SET geom = ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) WHERE id = $2`,
            JSON.stringify(multiPoly),
            geomId
        )
        .catch(() => {});
}

async function syncServiceAreaFromGeometries(areaId: string): Promise<void> {
    const sagModel = (prisma as any).serviceAreaGeometry;
    if (!sagModel || typeof sagModel.findMany !== "function") return;
    const geoms = await sagModel.findMany({
        where: { serviceAreaId: areaId, isDraft: false },
        orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    });
    const activeGeoms = (geoms || []).filter((g: any) => g.isActive !== false);
    const primary = activeGeoms[0] || geoms?.[0] || null;
    if (!primary) {
        await prisma.serviceArea.update({
            where: { id: areaId },
            data: {
                geometryType: "NONE",
                polygonGeoJson: Prisma.JsonNull,
                boundaries: Prisma.JsonNull,
                minLat: null,
                maxLat: null,
                minLng: null,
                maxLng: null,
                centerLat: null,
                centerLng: null,
            },
        });
        return;
    }

    const minLat = Math.min(...geoms.map((g: any) => g.minLat));
    const maxLat = Math.max(...geoms.map((g: any) => g.maxLat));
    const minLng = Math.min(...geoms.map((g: any) => g.minLng));
    const maxLng = Math.max(...geoms.map((g: any) => g.maxLng));

    await prisma.serviceArea.update({
        where: { id: areaId },
        data: {
            geometryType: primary.geometryType,
            polygonGeoJson: primary.geoJson as any,
            boundaries: { geoJson: primary.geoJson, center: { lat: primary.centerLat, lng: primary.centerLng } } as any,
            minLat,
            maxLat,
            minLng,
            maxLng,
            centerLat: primary.centerLat,
            centerLng: primary.centerLng,
        },
    });
}

async function findOverlappingGeometries(
    districtId: string,
    candidateGeoJson: any,
    excludeAreaId?: string,
    excludeGeomId?: string
): Promise<Array<{ areaId: string; areaName: string; geometryId: string; priority: number; isActive: boolean }>> {
    const overlaps: Array<{ areaId: string; areaName: string; geometryId: string; priority: number; isActive: boolean }> = [];
    try {
        const sagModel = (prisma as any).serviceAreaGeometry;
        if (!sagModel || typeof sagModel.findMany !== "function") return overlaps;
        const rows = await sagModel.findMany({
            where: {
                isDraft: false,
                serviceArea: { districtId },
                ...(excludeGeomId ? { NOT: { id: excludeGeomId } } : {}),
            },
            include: { serviceArea: { select: { id: true, name: true, priority: true, isActive: true } } },
        });
        for (const r of rows || []) {
            if (excludeAreaId && r.serviceAreaId === excludeAreaId) continue;
            if (!r.geoJson) continue;
            try {
                if (doGeoJsonPolygonsOverlap(candidateGeoJson, r.geoJson)) {
                    overlaps.push({
                        areaId: r.serviceAreaId,
                        areaName: r.serviceArea?.name || "Service Area",
                        geometryId: r.id,
                        priority: Number(r.priority ?? r.serviceArea?.priority ?? 0),
                        isActive: Boolean(r.isActive && r.serviceArea?.isActive),
                    });
                }
            } catch {
                // Skip malformed historical geometry
            }
        }
    } catch {
        // Ignore if table unavailable
    }
    return overlaps;
}

// Sanitize geographic coverage boundary JSON stored in ServiceArea.boundaries
function normalizeCoverageBoundaries(raw: any) {
    return normalizeGeometryFromInput(raw);
}

// Helper to record an audit log
const logAudit = async (
    req: Request,
    entityType: "STATE" | "DISTRICT" | "CITY_TOWN" | "LOCALITY" | "SERVICE_AREA" | "GEOMETRY" | "CONFIG",
    entityId: string,
    action: string,
    previousValues?: any,
    newValues?: any,
    configurationVersion?: number
) => {
    try {
        const adminId = (req as any).adminId;
        let adminEmail: string | undefined;
        let adminName: string | undefined;

        if (adminId) {
            const admin = await prisma.admin.findUnique({
                where: { id: adminId },
                select: { email: true, firstName: true, lastName: true }
            });
            if (admin) {
                adminEmail = admin.email;
                adminName = `${admin.firstName} ${admin.lastName || ""}`.trim();
            }
        }

        const reason = typeof req.body?.reason === "string" && req.body.reason.trim()
            ? req.body.reason.trim()
            : undefined;
        const payloadNewValues = newValues && reason
            ? { ...newValues, reason }
            : (reason ? { reason } : newValues);

        const regionScope = typeof req.body?.regionScope === "string" && req.body.regionScope.trim()
            ? req.body.regionScope.trim()
            : formatRegionScopeLabel({ scopeLevel: entityType, districtId: (newValues?.districtId || previousValues?.districtId || (entityType === "DISTRICT" ? entityId : undefined)) });

        await (prisma.locationAuditLog as any).create({
            data: {
                adminId: adminId || null,
                adminEmail: adminEmail || null,
                adminName: adminName || null,
                entityType,
                entityId,
                action,
                previousValues: previousValues ? JSON.parse(JSON.stringify(previousValues)) : null,
                newValues: payloadNewValues ? JSON.parse(JSON.stringify(payloadNewValues)) : null,
                regionScope,
                reason: reason || null,
                ...(configurationVersion !== undefined ? { configurationVersion } : {}),
            }
        });
    } catch (err) {
        console.error("[LocationAuditLog] Failed to record audit log:", err);
    }
};

/**
 * Automatically ensures that all towns and service areas from the authoritative catalogue
 * exist in the database for the given district, defaulting to DISABLED.
 * Existing records and statuses are preserved.
 */
export async function ensureDistrictLocationsPopulated(districtId: string, districtName: string) {
    try {
        let catalogueItems: Array<{ cityTown: string; serviceArea: string | null; postalCode: string }> = [];
        try {
            catalogueItems = await prisma.locationCatalogue.findMany({
                where: { district: { equals: districtName, mode: "insensitive" } },
                select: { cityTown: true, serviceArea: true, postalCode: true }
            });
        } catch {
            // fallback if table query fails
        }

        if (!catalogueItems || catalogueItems.length === 0) {
            const matches = AUTHORITATIVE_LOCATION_CATALOGUE.filter(
                c => c.district.toLowerCase() === districtName.toLowerCase()
            );
            catalogueItems = matches.map(c => ({
                cityTown: c.cityTown,
                serviceArea: c.serviceArea,
                postalCode: c.postalCode
            }));

            // Also seed into locationCatalogue table if empty
            if (matches.length > 0) {
                try {
                    for (const m of matches) {
                        const exists = await prisma.locationCatalogue.findFirst({
                            where: {
                                district: m.district,
                                cityTown: m.cityTown,
                                serviceArea: m.serviceArea,
                                postalCode: m.postalCode
                            }
                        });
                        if (!exists) {
                            await prisma.locationCatalogue.create({
                                data: {
                                    state: m.state,
                                    district: m.district,
                                    cityTown: m.cityTown,
                                    serviceArea: m.serviceArea,
                                    postalCode: m.postalCode
                                }
                            });
                        }
                    }
                } catch {
                    // Ignore duplicate key or migration pending
                }
            }
        }

        if (!catalogueItems || catalogueItems.length === 0) return;

        // 1. Ensure all unique towns exist in city_towns table
        const uniqueTownNames = Array.from(new Set(catalogueItems.map(c => c.cityTown.trim()))).filter(Boolean);
        const existingTowns = await prisma.cityTown.findMany({
            where: { districtId }
        });
        const townMap = new Map<string, any>();
        for (const t of existingTowns) {
            townMap.set(t.name.toLowerCase(), t);
        }

        for (const townName of uniqueTownNames) {
            if (!townMap.has(townName.toLowerCase())) {
                try {
                    const createdTown = await prisma.cityTown.create({
                        data: {
                            districtId,
                            name: townName,
                            displayName: townName,
                            isActive: false, // Default to disabled!
                            launchStatus: "COMING_SOON"
                        }
                    });
                    townMap.set(townName.toLowerCase(), createdTown);
                } catch {
                    // Handle concurrency race
                }
            }
        }

        // 2. Ensure all service areas exist in service_areas table with parent town and postal codes
        const areaMap = new Map<string, { name: string; cityTown: string; postalCodes: Set<string> }>();
        for (const item of catalogueItems) {
            if (!item.serviceArea?.trim()) continue;
            const areaName = item.serviceArea.trim();
            const key = areaName.toLowerCase();
            const existing = areaMap.get(key);
            if (existing) {
                if (item.postalCode?.trim()) existing.postalCodes.add(item.postalCode.trim());
            } else {
                areaMap.set(key, {
                    name: areaName,
                    cityTown: item.cityTown.trim(),
                    postalCodes: new Set(item.postalCode?.trim() ? [item.postalCode.trim()] : [])
                });
            }
        }

        const existingAreas = await prisma.serviceArea.findMany({
            where: { districtId }
        });
        const existingAreaMap = new Map<string, any>();
        for (const a of existingAreas) {
            existingAreaMap.set(a.name.toLowerCase(), a);
        }

        for (const [key, areaData] of areaMap.entries()) {
            const parentTown = townMap.get(areaData.cityTown.toLowerCase());
            const cityTownId = parentTown ? parentTown.id : null;
            const postalCodesArray = Array.from(areaData.postalCodes);

            if (!existingAreaMap.has(key)) {
                try {
                    await prisma.serviceArea.create({
                        data: {
                            districtId,
                            cityTownId,
                            name: areaData.name,
                            postalCodes: postalCodesArray,
                            isActive: false, // Default to disabled!
                            deliveryEligible: false
                        }
                    });
                } catch {
                    // Handle concurrency race
                }
            } else {
                const existing = existingAreaMap.get(key);
                const updates: any = {};
                if (!existing.cityTownId && cityTownId) {
                    updates.cityTownId = cityTownId;
                }
                const currentPins = new Set(existing.postalCodes || []);
                let hasNewPins = false;
                for (const pin of postalCodesArray) {
                    if (!currentPins.has(pin)) {
                        currentPins.add(pin);
                        hasNewPins = true;
                    }
                }
                if (hasNewPins) {
                    updates.postalCodes = Array.from(currentPins);
                }
                if (Object.keys(updates).length > 0) {
                    await prisma.serviceArea.update({
                        where: { id: existing.id },
                        data: updates
                    });
                }
            }
        }
    } catch (err) {
        console.error(`[ensureDistrictLocationsPopulated] Error populating locations for district ${districtName}:`, err);
    }
}

/**
 * GET /api/admin/cities/:id/details
 * Fetch full district details, overview stats, child cities/towns, service areas, and requests
 */
export const getDistrictDetails = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        if (!id) return res.status(400).json({ message: "District ID is required" });

        const access = await getEffectiveRegionAccess((req as any).adminId);

        const districtBasic = await prisma.city.findUnique({
            where: { id },
            select: { id: true, name: true, state: true }
        });

        if (!districtBasic) {
            return res.status(404).json({ message: "District not found" });
        }

        const hasDistrictOrChildAccess =
            canAccessDistrictSync(access, { id: districtBasic.id, state: districtBasic.state }) ||
            access.scopes.some((s) => s.districtId === id);
        if (!hasDistrictOrChildAccess) {
            return res.status(403).json({ message: "Access denied for this district.", code: "REGION_SCOPE_FORBIDDEN" });
        }

        // Auto-populate towns and service areas from database catalogue if needed
        await ensureDistrictLocationsPopulated(districtBasic.id, districtBasic.name);

        const district = await prisma.city.findUnique({
            where: { id },
            include: {
                cityTowns: { orderBy: { name: "asc" } },
                serviceAreas: {
                    include: {
                        cityTown: { select: { id: true, name: true, displayName: true, isActive: true } },
                        geometries: { orderBy: [{ priority: "desc" }, { createdAt: "asc" }] },
                    },
                    orderBy: { name: "asc" }
                }
            }
        });

        if (!district) {
            return res.status(404).json({ message: "District not found" });
        }

        // Fetch parent state status
        const stateRecord = await prisma.state.findFirst({
            where: { name: { equals: district.state, mode: "insensitive" } }
        });
        const isParentStateActive = stateRecord ? stateRecord.isActive : true;

        // Fetch counts for overview (distinct customers & sellers)
        const [
            distinctCustomerRows,
            distinctSellerRows,
            activeShopsCount,
            ordersCount,
            requestsCount,
            assignedAdminScopes
        ] = await Promise.all([
            prisma.customerAddress.findMany({
                where: {
                    OR: [
                        { district: { equals: district.name, mode: "insensitive" } },
                        { city: { equals: district.name, mode: "insensitive" } }
                    ]
                },
                distinct: ["customerId"],
                select: { customerId: true },
            }),
            prisma.sellerAddress.findMany({
                where: {
                    OR: [
                        { district: { equals: district.name, mode: "insensitive" } },
                        { city: { equals: district.name, mode: "insensitive" } }
                    ]
                },
                distinct: ["sellerId"],
                select: { sellerId: true },
            }),
            prisma.shop.count({
                where: {
                    status: "APPROVED",
                    defaultPickupAddress: {
                        OR: [
                            { district: { equals: district.name, mode: "insensitive" } },
                            { city: { equals: district.name, mode: "insensitive" } }
                        ]
                    }
                }
            }),
            prisma.order.count({
                where: {
                    shippingAddress: {
                        OR: [
                            { district: { equals: district.name, mode: "insensitive" } },
                            { city: { equals: district.name, mode: "insensitive" } }
                        ]
                    }
                }
            }).catch(() => 0),
            prisma.locationRequest.count({
                where: {
                    state: { equals: district.state, mode: "insensitive" },
                    district: { equals: district.name, mode: "insensitive" }
                }
            }),
            (prisma as any).adminRegionScope?.findMany
                ? (prisma as any).adminRegionScope.findMany({
                      where: {
                          isActive: true,
                          OR: [
                              { districtId: district.id },
                              { scopeLevel: "STATE", stateName: { equals: district.state, mode: "insensitive" } },
                              { scopeLevel: "GLOBAL" },
                          ],
                      },
                      include: {
                          admin: { select: { id: true, email: true, firstName: true, lastName: true, role: true } },
                      },
                  }).catch(() => [])
                : Promise.resolve([])
        ]);

        const customerCount = Array.isArray(distinctCustomerRows) ? distinctCustomerRows.length : 0;
        const sellerCount = Array.isArray(distinctSellerRows) ? distinctSellerRows.length : 0;

        const configurationVersion = await LocationConfigService.getVersion();
        const isDistrictLive = Boolean(isParentStateActive && district.isActive && !district.maintenanceMode && district.launchStatus === "LAUNCHED");
        const townMap = new Map(district.cityTowns.map((t: any) => [t.id, t]));

        // Load Subdivisions (Taluks / Tehsils) & Localities for this district
        let subdivisions: any[] = [];
        if ((prisma as any).subdivision?.findMany) {
            try {
                subdivisions = await (prisma as any).subdivision.findMany({
                    where: { districtId: id },
                    orderBy: { name: "asc" },
                });
            } catch {
                subdivisions = [];
            }
        }
        const subdivisionMap = new Map(subdivisions.map((s: any) => [s.id, s]));

        // Load Localities for this district if table exists
        let localities: any[] = [];
        if ((prisma as any).locality?.findMany) {
            try {
                localities = await (prisma as any).locality.findMany({
                    where: { districtId: id },
                    orderBy: { name: "asc" },
                });
            } catch {
                localities = [];
            }
        }
        const localityMap = new Map(localities.map((l: any) => [l.id, l]));

        // Load open unconfigured location requests in this district (privacy-sanitized)
        let unconfiguredRequests: any[] = [];
        if (prisma.locationRequest?.findMany) {
            try {
                const rawReqs = await prisma.locationRequest.findMany({
                    where: {
                        state: { equals: district.state, mode: "insensitive" },
                        district: { equals: district.name, mode: "insensitive" },
                        status: { in: ["PENDING", "REVIEWED"] },
                    },
                    orderBy: [{ occurrenceCount: "desc" }, { createdAt: "desc" }],
                    take: 50,
                });
                unconfiguredRequests = rawReqs.map((r: any) => LocationRequestService.sanitizeForAdmin(r, false));
            } catch {
                unconfiguredRequests = [];
            }
        }

        // Compute hierarchical effective status per town, locality, and service area (filtered to caller's scope)
        const scopedTowns = district.cityTowns.filter((t: any) =>
            canAccessTownSync(access, { id: t.id, districtId: id, stateName: district.state }) ||
            access.scopes.some((s) => (s.scopeLevel === "LOCALITY" || s.scopeLevel === "SERVICE_AREA") && s.townId === t.id)
        );
        const isTownOperational = (t: any) =>
            Boolean(t && t.isActive && t.launchStatus !== "PLANNED" && t.launchStatus !== "MAINTENANCE");

        const districtBlockReason = () => {
            if (!isParentStateActive) return "DISABLED_BY_STATE";
            if (!district.isActive) return "DISABLED_BY_DISTRICT";
            if (district.maintenanceMode || district.launchStatus === "MAINTENANCE") return "MAINTENANCE";
            if (district.launchStatus === "COMING_SOON" || district.launchStatus === "PLANNED") return "DISTRICT_COMING_SOON";
            return null;
        };

        const annotatedSubdivisions = subdivisions.map((sub: any) => {
            const subTowns = district.cityTowns.filter((t: any) => t.subdivisionId === sub.id);
            const subTownIds = new Set(subTowns.map((t: any) => t.id));
            const subLocalities = localities.filter((l: any) => l.subdivisionId === sub.id || (l.cityTownId && subTownIds.has(l.cityTownId)));
            const subLocIds = new Set(subLocalities.map((l: any) => l.id));
            const subAreas = district.serviceAreas.filter(
                (a: any) => (a.cityTownId && subTownIds.has(a.cityTownId)) || (a.localityId && subLocIds.has(a.localityId))
            );
            const effectiveIsActive = Boolean(isDistrictLive && sub.isActive);
            let effectiveReason = districtBlockReason() || "ENABLED";
            if (effectiveReason === "ENABLED" && !sub.isActive) {
                effectiveReason = "DISABLED_BY_SUBDIVISION";
            }
            return {
                ...sub,
                effectiveIsActive,
                effectiveReason,
                townsCount: subTowns.filter((t: any) => t.settlementType !== "VILLAGE").length,
                villagesCount: subTowns.filter((t: any) => t.settlementType === "VILLAGE").length,
                localitiesCount: subLocalities.length,
                serviceAreasCount: subAreas.length,
                publishedPolygonCount: subAreas.filter((a: any) => Array.isArray(a.geometries) ? a.geometries.some((g: any) => !g.isDraft) : Boolean(a.polygonGeoJson)).length,
            };
        });

        const annotatedTowns = scopedTowns.map((t: any) => {
            const townAreas = district.serviceAreas.filter((a: any) => a.cityTownId === t.id);
            const parentSub: any = t.subdivisionId ? subdivisionMap.get(t.subdivisionId) : null;
            const parentSubActive = parentSub ? Boolean(parentSub.isActive) : true;
            const townOperational = isTownOperational(t);
            const effectiveIsActive = Boolean(isDistrictLive && parentSubActive && townOperational);
            let effectiveReason = districtBlockReason() || "ENABLED";
            if (effectiveReason === "ENABLED") {
                if (parentSub && !parentSub.isActive) effectiveReason = "DISABLED_BY_SUBDIVISION";
                else if (!t.isActive) effectiveReason = "DISABLED_BY_TOWN";
                else if (t.launchStatus === "MAINTENANCE") effectiveReason = "TOWN_MAINTENANCE";
                else if (t.launchStatus === "PLANNED") effectiveReason = "TOWN_COMING_SOON";
            }

            return {
                ...t,
                subdivisionName: parentSub ? (parentSub.displayName || parentSub.name) : null,
                effectiveIsActive,
                effectiveReason,
                localitiesCount: localities.filter((l: any) => l.cityTownId === t.id).length,
                serviceAreasCount: townAreas.length,
                enabledLocalitiesCount: townAreas.filter((a: any) => a.isActive).length,
                disabledLocalitiesCount: townAreas.filter((a: any) => !a.isActive).length,
            };
        });

        const scopedLocalities = localities.filter((loc: any) =>
            canAccessLocalitySync(access, { id: loc.id, cityTownId: loc.cityTownId, districtId: id, stateName: district.state }) ||
            access.scopes.some((s) => s.scopeLevel === "SERVICE_AREA" && s.localityId === loc.id)
        );
        const annotatedLocalities = scopedLocalities.map((loc: any) => {
            const parentTown: any = loc.cityTownId ? townMap.get(loc.cityTownId) : null;
            const resolvedSubId = loc.subdivisionId || parentTown?.subdivisionId || null;
            const parentSub: any = resolvedSubId ? subdivisionMap.get(resolvedSubId) : null;
            const parentSubActive = parentSub ? Boolean(parentSub.isActive) : true;
            const parentTownActive = parentTown ? isTownOperational(parentTown) : true;
            const effectiveIsActive = Boolean(isDistrictLive && parentSubActive && parentTownActive && loc.isActive);
            let effectiveReason = districtBlockReason() || "ENABLED";
            if (effectiveReason === "ENABLED") {
                if (parentSub && !parentSub.isActive) effectiveReason = "DISABLED_BY_SUBDIVISION";
                else if (parentTown && !parentTown.isActive) effectiveReason = "DISABLED_BY_TOWN";
                else if (parentTown && parentTown.launchStatus === "MAINTENANCE") effectiveReason = "TOWN_MAINTENANCE";
                else if (parentTown && parentTown.launchStatus === "PLANNED") effectiveReason = "TOWN_COMING_SOON";
                else if (!loc.isActive) effectiveReason = "DISABLED_BY_LOCALITY";
            }

            const locAreas = district.serviceAreas.filter((a: any) => a.localityId === loc.id);
            let publishedPolygonCount = 0;
            let draftPolygonCount = 0;
            let activePublishedPolygonCount = 0;
            for (const area of locAreas) {
                const geoms: any[] = Array.isArray(area.geometries) ? area.geometries : [];
                const pub = geoms.filter((g: any) => !g.isDraft);
                const drf = geoms.filter((g: any) => g.isDraft);
                const hasLegacy = Boolean(area.polygonGeoJson || (area.boundaries as any)?.geoJson || (area.boundaries as any)?.polygon);
                if (pub.length > 0 || hasLegacy) publishedPolygonCount += Math.max(1, pub.length);
                if (drf.length > 0) draftPolygonCount += drf.length;
                if ((pub.length > 0 && pub.some((g: any) => g.isActive !== false)) || hasLegacy) activePublishedPolygonCount++;
            }

            const coverageStatus =
                locAreas.length === 0
                    ? "NO_SERVICE_AREA"
                    : publishedPolygonCount > 0 && activePublishedPolygonCount > 0 && effectiveIsActive
                    ? "PUBLISHED_ENABLED"
                    : publishedPolygonCount > 0
                    ? "PUBLISHED_DISABLED"
                    : draftPolygonCount > 0
                    ? "DRAFT_POLYGON"
                    : "GEOGRAPHIC_ONLY";

            const coverageLabel =
                coverageStatus === "PUBLISHED_ENABLED"
                    ? "Delivery coverage published & active"
                    : coverageStatus === "PUBLISHED_DISABLED"
                    ? "Coverage polygon published (currently disabled)"
                    : coverageStatus === "DRAFT_POLYGON"
                    ? "Draft boundary saved (not published)"
                    : "Geographic area added — delivery coverage not configured.";

            return {
                ...loc,
                subdivisionId: resolvedSubId,
                subdivisionName: parentSub ? (parentSub.displayName || parentSub.name) : null,
                effectiveIsActive,
                effectiveReason,
                parentTownName: parentTown ? (parentTown.displayName || parentTown.name) : null,
                serviceAreasCount: locAreas.length,
                publishedPolygonCount,
                draftPolygonCount,
                coverageStatus,
                coverageLabel,
            };
        });

        const uniquePostalCodesSet = new Set<string>();
        const pinToAreaNames = new Map<string, string[]>();
        let missingBoundariesCount = 0;

        const scopedAreas = district.serviceAreas.filter((a: any) =>
            canAccessServiceAreaSync(access, {
                id: a.id,
                localityId: a.localityId,
                cityTownId: a.cityTownId,
                districtId: id,
                stateName: district.state,
            })
        );
        const annotatedServiceAreas = scopedAreas.map((a: any) => {
            for (const pin of (a.postalCodes || [])) {
                const clean = String(pin).trim();
                if (clean) {
                    uniquePostalCodesSet.add(clean);
                    const arr = pinToAreaNames.get(clean) || [];
                    arr.push(a.name);
                    pinToAreaNames.set(clean, arr);
                }
            }
            const geoms: any[] = Array.isArray(a.geometries) ? a.geometries : [];
            const publishedGeoms = geoms.filter((g: any) => !g.isDraft);
            const draftGeoms = geoms.filter((g: any) => g.isDraft);
            const hasLegacyPoly = Boolean(a.polygonGeoJson || (a.boundaries as any)?.geoJson || (a.boundaries as any)?.polygon);
            const hasAnyPolygon = publishedGeoms.length > 0 || draftGeoms.length > 0 || hasLegacyPoly;
            const hasPublishedPolygon = publishedGeoms.length > 0 || hasLegacyPoly;
            const hasActivePublishedPolygon =
                publishedGeoms.length > 0 ? publishedGeoms.some((g: any) => g.isActive !== false) : hasLegacyPoly;

            if (!hasPublishedPolygon) {
                missingBoundariesCount++;
            }

            const polygonStatus = !hasAnyPolygon
                ? "MISSING"
                : publishedGeoms.length === 0 && !hasLegacyPoly
                ? "DRAFT"
                : hasActivePublishedPolygon
                ? "PUBLISHED_ENABLED"
                : "PUBLISHED_DISABLED";

            const parentTown: any = a.cityTownId ? townMap.get(a.cityTownId) : null;
            const parentTownActive = parentTown ? isTownOperational(parentTown) : true;
            const parentLocality: any = a.localityId ? localityMap.get(a.localityId) : null;
            const parentLocalityActive = parentLocality ? Boolean(parentLocality.isActive) : true;
            const resolvedSubId = parentLocality?.subdivisionId || parentTown?.subdivisionId || null;
            const parentSub: any = resolvedSubId ? subdivisionMap.get(resolvedSubId) : null;
            const parentSubActive = parentSub ? Boolean(parentSub.isActive) : true;
            const effectiveIsActive = Boolean(
                isDistrictLive && parentSubActive && parentTownActive && parentLocalityActive && a.isActive && hasActivePublishedPolygon
            );

            let effectiveReason = districtBlockReason() || "ENABLED";
            if (effectiveReason === "ENABLED") {
                if (!parentSubActive) effectiveReason = "DISABLED_BY_SUBDIVISION";
                else if (parentTown && !parentTown.isActive) effectiveReason = "DISABLED_BY_TOWN";
                else if (parentTown && parentTown.launchStatus === "MAINTENANCE") effectiveReason = "TOWN_MAINTENANCE";
                else if (parentTown && parentTown.launchStatus === "PLANNED") effectiveReason = "TOWN_COMING_SOON";
                else if (!parentLocalityActive) effectiveReason = "DISABLED_BY_LOCALITY";
                else if (!a.isActive) effectiveReason = "DISABLED_BY_SERVICE_AREA";
                else if (!hasAnyPolygon) effectiveReason = "MISSING_POLYGON";
                else if (!hasPublishedPolygon) effectiveReason = "DRAFT_POLYGON_UNPUBLISHED";
                else if (!hasActivePublishedPolygon) effectiveReason = "DISABLED_BY_POLYGON_GEOMETRY";
            }

            return {
                ...a,
                effectiveIsActive,
                effectiveReason,
                polygonStatus,
                publishedPolygonCount: publishedGeoms.length,
                draftPolygonCount: draftGeoms.length,
                parentTownName: parentTown ? (parentTown.displayName || parentTown.name) : null,
                parentTownIsActive: parentTownActive,
                parentLocalityName: parentLocality ? (parentLocality.displayName || parentLocality.name) : null,
                parentLocalityIsActive: parentLocalityActive,
            };
        });

        // Detect overlapping geographic boundaries
        const overlappingBoundaries: Array<{ areaA: string; areaB: string; areaAId: string; areaBId: string }> = [];
        for (let i = 0; i < annotatedServiceAreas.length; i++) {
            for (let j = i + 1; j < annotatedServiceAreas.length; j++) {
                if (doAreasGeographicallyOverlap(annotatedServiceAreas[i], annotatedServiceAreas[j])) {
                    overlappingBoundaries.push({
                        areaAId: annotatedServiceAreas[i].id,
                        areaBId: annotatedServiceAreas[j].id,
                        areaA: annotatedServiceAreas[i].name,
                        areaB: annotatedServiceAreas[j].name,
                    });
                }
            }
        }

        const overlappingPostalCodes = Array.from(pinToAreaNames.entries())
            .filter(([, names]) => names.length > 1)
            .map(([postalCode, areas]) => ({ postalCode, areas }));

        const uniquePostalCodes = Array.from(uniquePostalCodesSet).sort();

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            district: {
                ...district,
                subdivisions: annotatedSubdivisions,
                cityTowns: annotatedTowns,
                localities: annotatedLocalities,
                serviceAreas: annotatedServiceAreas,
            },
            unconfiguredRequests,
            parentState: stateRecord,
            isParentStateActive,
            assignedAdmins: (assignedAdminScopes || []).map((s: any) => ({
                scopeId: s.id,
                scopeLevel: s.scopeLevel,
                regionRole: s.regionRole,
                adminId: s.admin?.id,
                email: s.admin?.email,
                name: s.admin ? `${s.admin.firstName} ${s.admin.lastName || ""}`.trim() : "",
            })),
            configurationVersion,
            coverageAnalysis: {
                uniquePostalCodes,
                uniquePostalCodesCount: uniquePostalCodes.length,
                overlappingPostalCodes,
                overlappingBoundaries,
                missingBoundariesCount,
                unconfiguredRequestsCount: unconfiguredRequests.length,
            },
            overview: {
                districtName: district.displayName || district.name,
                canonicalName: district.name,
                state: district.state,
                isActive: district.isActive,
                isParentStateActive,
                effectiveStatus: (!isParentStateActive)
                    ? "DISABLED_BY_STATE"
                    : (!district.isActive)
                        ? "DISABLED_BY_DISTRICT"
                        : district.maintenanceMode
                            ? "MAINTENANCE"
                            : district.launchStatus,
                townsCount: district.cityTowns.filter((t: any) => t.settlementType !== "VILLAGE").length,
                villagesCount: district.cityTowns.filter((t: any) => t.settlementType === "VILLAGE").length,
                subdivisionsCount: subdivisions.length,
                localitiesCount: localities.length,
                verifiedLocalitiesCount: localities.filter((l: any) => l.isVerified).length,
                activeTownsCount: district.cityTowns.filter(t => t.isActive).length,
                disabledTownsCount: district.cityTowns.filter(t => !t.isActive).length,
                serviceAreasCount: district.serviceAreas.length,
                publishedPolygonsCount: annotatedServiceAreas.filter((a: any) => a.publishedPolygonCount > 0).length,
                activeServiceAreasCount: district.serviceAreas.filter(a => a.isActive).length,
                disabledServiceAreasCount: district.serviceAreas.filter(a => !a.isActive).length,
                effectivelyActiveServiceAreasCount: annotatedServiceAreas.filter((a: any) => a.effectiveIsActive).length,
                uniquePostalCodesCount: uniquePostalCodes.length,
                uniquePostalCodes,
                customerCount,
                sellerCount,
                activeShopsCount,
                ordersCount,
                requestsCount
            }
        });
    } catch (error: any) {
        console.error("GET DISTRICT DETAILS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * PUT /api/admin/cities/:id/general-settings
 */
export const updateDistrictGeneralSettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "WRITE");
        const {
            displayName,
            description,
            launchStatus,
            displayOrder,
            maintenanceMode,
            isActive,
            isCustomerEnabled,
            isSellerEnabled,
            bulkApplyToChildren
        } = req.body;

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "District not found" });

        // Never overwrite individual child town/locality toggles unless bulkApplyToChildren === true
        const updated = await prisma.$transaction(async (tx) => {
            const city = await tx.city.update({
                where: { id },
                data: {
                    displayName: displayName !== undefined ? displayName?.trim() || null : existing.displayName,
                    description: description !== undefined ? description?.trim() || null : existing.description,
                    launchStatus: launchStatus || existing.launchStatus,
                    displayOrder: displayOrder !== undefined ? Number(displayOrder) : existing.displayOrder,
                    maintenanceMode: maintenanceMode !== undefined ? Boolean(maintenanceMode) : existing.maintenanceMode,
                    isActive: isActive !== undefined ? Boolean(isActive) : existing.isActive,
                    isCustomerEnabled: isCustomerEnabled !== undefined ? Boolean(isCustomerEnabled) : existing.isCustomerEnabled,
                    isSellerEnabled: isSellerEnabled !== undefined ? Boolean(isSellerEnabled) : existing.isSellerEnabled,
                }
            });

            if (isActive !== undefined && bulkApplyToChildren === true) {
                await tx.serviceArea.updateMany({
                    where: { districtId: id },
                    data: {
                        isActive: Boolean(isActive),
                        deliveryEligible: Boolean(isActive)
                    }
                });
                await tx.cityTown.updateMany({
                    where: { districtId: id },
                    data: { isActive: Boolean(isActive) }
                });
            }

            return city;
        });

        await logAudit(req, "DISTRICT", id, "UPDATE_GENERAL_SETTINGS", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: updated.state,
            reason: req.body?.reason || "District general settings updated",
        });

        return res.status(200).json({ message: "District general settings updated", district: updated, configurationVersion });
    } catch (error: any) {
        console.error("UPDATE DISTRICT GENERAL SETTINGS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * PUT /api/admin/cities/:id/master-toggle
 * Universal district master availability control
 * Enables or disables district and all child service areas transactionally
 */
export const toggleDistrictMaster = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "WRITE");
        const { isActive, bulkApplyToChildren, reason } = req.body;

        if (isActive === undefined) {
            return res.status(400).json({ message: "isActive status boolean is required" });
        }

        const targetActive = Boolean(isActive);

        const existing = await prisma.city.findUnique({
            where: { id },
            select: { id: true, name: true, displayName: true, state: true, isActive: true }
        });
        if (!existing) return res.status(404).json({ message: "District not found" });

        // Rule 2E.5: Toggling parent District must NEVER silently overwrite child Town/Locality toggles
        // unless caller explicitly opts in with bulkApplyToChildren: true.
        const updated = await prisma.$transaction(async (tx) => {
            const districtUpdateData: any = {
                isActive: targetActive,
            };

            if (targetActive) {
                districtUpdateData.launchStatus = "LAUNCHED";
                districtUpdateData.isCustomerEnabled = true;
                districtUpdateData.isSellerEnabled = true;
                districtUpdateData.isDeliveryEnabled = true;
                districtUpdateData.allowCustomerBrowsing = true;
                districtUpdateData.allowCustomerOrdering = true;
                districtUpdateData.allowSellerRegistration = true;
                districtUpdateData.allowShopCreation = true;
            } else {
                districtUpdateData.isCustomerEnabled = false;
                districtUpdateData.isSellerEnabled = false;
                districtUpdateData.isDeliveryEnabled = false;
                districtUpdateData.allowCustomerOrdering = false;
            }

            const city = await tx.city.update({
                where: { id },
                data: districtUpdateData
            });

            if (bulkApplyToChildren === true) {
                await tx.serviceArea.updateMany({
                    where: { districtId: id },
                    data: {
                        isActive: targetActive,
                        deliveryEligible: targetActive
                    }
                });

                await tx.cityTown.updateMany({
                    where: { districtId: id },
                    data: {
                        isActive: targetActive,
                        ...(targetActive ? { launchStatus: "LAUNCHED" } : {})
                    }
                });
            }

            return city;
        });

        const districtName = existing.displayName || existing.name;
        const actionMessage = `${districtName} district ${targetActive ? "enabled" : "disabled"} (individual town and locality configurations preserved).`;

        await logAudit(req, "DISTRICT", id, "MASTER_TOGGLE", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: existing.state,
            reason: reason || actionMessage,
        });

        return res.status(200).json({
            message: actionMessage,
            district: updated,
            configurationVersion,
        });
    } catch (error: any) {
        console.error("TOGGLE DISTRICT MASTER ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * PUT /api/admin/cities/:id/customer-settings
 */
export const updateDistrictCustomerSettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "WRITE");
        const {
            isCustomerEnabled,
            allowCustomerBrowsing,
            allowCustomerOrdering,
            customerNoticeMessage
        } = req.body;

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "District not found" });

        const updated = await prisma.city.update({
            where: { id },
            data: {
                isCustomerEnabled: isCustomerEnabled !== undefined ? Boolean(isCustomerEnabled) : existing.isCustomerEnabled,
                allowCustomerBrowsing: allowCustomerBrowsing !== undefined ? Boolean(allowCustomerBrowsing) : existing.allowCustomerBrowsing,
                allowCustomerOrdering: allowCustomerOrdering !== undefined ? Boolean(allowCustomerOrdering) : existing.allowCustomerOrdering,
                customerNoticeMessage: customerNoticeMessage !== undefined ? customerNoticeMessage?.trim() || null : existing.customerNoticeMessage,
            }
        });

        await logAudit(req, "DISTRICT", id, "UPDATE_CUSTOMER_SETTINGS", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: updated.state,
            reason: "Customer availability settings updated",
        });

        return res.status(200).json({ message: "Customer availability settings updated", district: updated, configurationVersion });
    } catch (error: any) {
        console.error("UPDATE DISTRICT CUSTOMER SETTINGS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * PUT /api/admin/cities/:id/seller-settings
 */
export const updateDistrictSellerSettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "WRITE");
        const {
            isSellerEnabled,
            allowSellerRegistration,
            allowShopCreation,
            sellerNoticeMessage
        } = req.body;

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "District not found" });

        const updated = await prisma.city.update({
            where: { id },
            data: {
                isSellerEnabled: isSellerEnabled !== undefined ? Boolean(isSellerEnabled) : existing.isSellerEnabled,
                allowSellerRegistration: allowSellerRegistration !== undefined ? Boolean(allowSellerRegistration) : existing.allowSellerRegistration,
                allowShopCreation: allowShopCreation !== undefined ? Boolean(allowShopCreation) : existing.allowShopCreation,
                sellerNoticeMessage: sellerNoticeMessage !== undefined ? sellerNoticeMessage?.trim() || null : existing.sellerNoticeMessage,
            }
        });

        await logAudit(req, "DISTRICT", id, "UPDATE_SELLER_SETTINGS", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: updated.state,
            reason: "Seller availability settings updated",
        });

        return res.status(200).json({ message: "Seller availability settings updated", district: updated, configurationVersion });
    } catch (error: any) {
        console.error("UPDATE DISTRICT SELLER SETTINGS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * PUT /api/admin/cities/:id/delivery-settings
 */
export const updateDistrictDeliverySettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "WRITE");
        const { isDeliveryEnabled } = req.body;

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "District not found" });

        const updated = await prisma.city.update({
            where: { id },
            data: {
                isDeliveryEnabled: isDeliveryEnabled !== undefined ? Boolean(isDeliveryEnabled) : existing.isDeliveryEnabled
            }
        });

        await logAudit(req, "DISTRICT", id, "UPDATE_DELIVERY_SETTINGS", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: updated.state,
            reason: "Delivery availability settings updated",
        });

        return res.status(200).json({ message: "Delivery settings updated", district: updated, configurationVersion });
    } catch (error: any) {
        console.error("UPDATE DISTRICT DELIVERY SETTINGS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * PUT /api/admin/cities/:id/launch-config
 */
export const updateDistrictLaunchConfig = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "WRITE");
        const {
            comingSoonMessage,
            launchAnnouncement,
            expectedLaunchDate,
            bannerUrl,
            displayOrder
        } = req.body;

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "District not found" });

        const updated = await prisma.city.update({
            where: { id },
            data: {
                comingSoonMessage: comingSoonMessage !== undefined ? comingSoonMessage?.trim() || null : existing.comingSoonMessage,
                launchAnnouncement: launchAnnouncement !== undefined ? launchAnnouncement?.trim() || null : existing.launchAnnouncement,
                expectedLaunchDate:
                    expectedLaunchDate !== undefined
                        ? (expectedLaunchDate ? new Date(expectedLaunchDate) : null)
                        : existing.expectedLaunchDate,
                bannerUrl: bannerUrl !== undefined ? bannerUrl?.trim() || null : existing.bannerUrl,
                displayOrder: displayOrder !== undefined ? Number(displayOrder) : existing.displayOrder,
            }
        });

        await logAudit(req, "DISTRICT", id, "UPDATE_LAUNCH_CONFIG", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: updated.state,
            reason: "Launch configuration updated",
        });

        return res.status(200).json({ message: "Launch configuration updated", district: updated, configurationVersion });
    } catch (error: any) {
        console.error("UPDATE DISTRICT LAUNCH CONFIG ERROR:", error);
        return handleDistrictError(res, error);
    }
};

// ─── Subdivisions / Taluks / Tehsils ────────────────────────────────────────

export const listSubdivisions = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId }, "READ");
        const subdivisions = await (prisma as any).subdivision.findMany({
            where: { districtId },
            orderBy: { name: "asc" },
        });
        return res.status(200).json({ subdivisions });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const createSubdivision = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId }, "WRITE");
        const { name, displayName, lgdCode, isActive, isVerified, source } = req.body;
        if (!name?.trim()) {
            return res.status(400).json({ message: "Subdivision / Taluk name is required" });
        }
        const cleanName = name.trim();
        const normalizedName = normalizeTextKey(cleanName) || cleanName.toLowerCase().replace(/[^a-z0-9]/g, "");
        const existing = await (prisma as any).subdivision.findFirst({
            where: { districtId, OR: [{ name: { equals: cleanName, mode: "insensitive" } }, { normalizedName }] },
        });
        if (existing) {
            return res.status(400).json({ message: "A subdivision / taluk with this name already exists in this district" });
        }
        const subdivision = await (prisma as any).subdivision.create({
            data: {
                districtId,
                name: cleanName,
                normalizedName,
                displayName: displayName?.trim() || cleanName,
                lgdCode: lgdCode?.trim() || null,
                isActive: isActive !== undefined ? Boolean(isActive) : true,
                isVerified: isVerified !== undefined ? Boolean(isVerified) : true,
                verificationStatus: isVerified === false ? "UNVERIFIED" : "ADMIN_APPROVED",
                source: source?.trim() || "ADMIN_MANUAL",
            },
        });
        await logAudit(req, "SUBDIVISION" as any, subdivision.id, "CREATE_SUBDIVISION", null, subdivision);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "SYSTEM",
            entityId: subdivision.id,
            districtId,
            reason: `Subdivision ${subdivision.name} created`,
        });
        return res.status(201).json({ message: "Subdivision / Taluk created successfully", subdivision, configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const updateSubdivision = async (req: Request, res: Response) => {
    try {
        const { id: districtId, subdivisionId } = req.params as { id: string; subdivisionId: string };
        await assertRegionAccess((req as any).adminId, { districtId }, "WRITE");
        const existing = await (prisma as any).subdivision.findUnique({ where: { id: subdivisionId } });
        if (!existing || existing.districtId !== districtId) {
            return res.status(404).json({ message: "Subdivision not found in this district" });
        }
        const { name, displayName, lgdCode, isActive, isVerified, verificationStatus, reason } = req.body;
        const data: any = {};
        if (name?.trim()) {
            data.name = name.trim();
            data.normalizedName = normalizeTextKey(name.trim()) || name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
        }
        if (displayName !== undefined) data.displayName = displayName?.trim() || null;
        if (lgdCode !== undefined) data.lgdCode = lgdCode?.trim() || null;
        if (isActive !== undefined) data.isActive = Boolean(isActive);
        if (isVerified !== undefined) data.isVerified = Boolean(isVerified);
        if (verificationStatus?.trim()) data.verificationStatus = verificationStatus.trim();

        const updated = await (prisma as any).subdivision.update({ where: { id: subdivisionId }, data });
        await logAudit(req, "SUBDIVISION" as any, subdivisionId, "UPDATE_SUBDIVISION", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "SYSTEM",
            entityId: subdivisionId,
            districtId,
            reason: reason || `Subdivision ${updated.name} updated`,
        });
        return res.status(200).json({ message: "Subdivision updated successfully", subdivision: updated, configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const deleteSubdivision = async (req: Request, res: Response) => {
    try {
        const { id: districtId, subdivisionId } = req.params as { id: string; subdivisionId: string };
        await assertRegionAccess((req as any).adminId, { districtId }, "WRITE");
        const existing = await (prisma as any).subdivision.findUnique({ where: { id: subdivisionId } });
        if (!existing || existing.districtId !== districtId) {
            return res.status(404).json({ message: "Subdivision not found in this district" });
        }
        const [townsCount, localitiesCount] = await Promise.all([
            prisma.cityTown.count({ where: { subdivisionId } as any }),
            (prisma as any).locality.count({ where: { subdivisionId } }),
        ]);
        const detachChildren = req.query.detachChildren === "true";
        if ((townsCount > 0 || localitiesCount > 0) && !detachChildren) {
            return res.status(400).json({
                message: `Cannot delete ${existing.name} while it still has ${townsCount} town(s) and ${localitiesCount} locality record(s). Reassign children or pass detachChildren=true.`,
            });
        }
        await prisma.$transaction(async (tx: any) => {
            if (detachChildren) {
                await tx.cityTown.updateMany({ where: { subdivisionId }, data: { subdivisionId: null } });
                await tx.locality.updateMany({ where: { subdivisionId }, data: { subdivisionId: null } });
            }
            await tx.subdivision.delete({ where: { id: subdivisionId } });
        });
        await logAudit(req, "SUBDIVISION" as any, subdivisionId, "DELETE_SUBDIVISION", existing, null);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "SYSTEM",
            entityId: subdivisionId,
            districtId,
            reason: `Subdivision ${existing.name} deleted`,
        });
        return res.status(200).json({ message: "Subdivision deleted successfully", configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

// ─── Child Cities / Towns ───────────────────────────────────────────────────

export const listCityTowns = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const district = await prisma.city.findUnique({
            where: { id: districtId },
            select: { id: true, name: true, state: true }
        });
        if (!district) return res.status(404).json({ message: "District not found" });
        const hasAnyAccess =
            canAccessDistrictSync(access, { id: district.id, state: district.state }) ||
            access.scopes.some((s) => s.districtId === districtId);
        if (!hasAnyAccess) return res.status(403).json({ message: "Access denied for this district.", code: "REGION_SCOPE_FORBIDDEN" });

        await ensureDistrictLocationsPopulated(district.id, district.name);
        const towns = await prisma.cityTown.findMany({
            where: { districtId },
            include: { serviceAreas: { select: { id: true, name: true, isActive: true } } },
            orderBy: [{ displayOrder: "asc" }, { name: "asc" }]
        });
        const filteredTowns = towns.filter((t: any) =>
            canAccessTownSync(access, { id: t.id, districtId, stateName: district.state }) ||
            access.scopes.some((s) => (s.scopeLevel === "LOCALITY" || s.scopeLevel === "SERVICE_AREA") && s.townId === t.id)
        );
        return res.status(200).json({ towns: filteredTowns });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const createCityTown = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId }, "WRITE");
        const { name, displayName, subdivisionId, settlementType, isActive, launchStatus, info, displayOrder, isVerified, verificationStatus, source } = req.body;

        if (!name?.trim()) {
            return res.status(400).json({ message: "Town / City / Village name is required" });
        }

        const normalizedName = name.trim();
        const existing = await prisma.cityTown.findFirst({
            where: { districtId, name: { equals: normalizedName, mode: "insensitive" } }
        });

        if (existing) {
            return res.status(400).json({ message: "A town / city with this name already exists in this district" });
        }

        const town = await (prisma.cityTown as any).create({
            data: {
                districtId,
                subdivisionId: subdivisionId || null,
                settlementType: settlementType || "TOWN",
                name: normalizedName,
                displayName: displayName?.trim() || null,
                isActive: isActive !== undefined ? Boolean(isActive) : false,
                launchStatus: launchStatus || (isActive ? "LAUNCHED" : "COMING_SOON"),
                info: info?.trim() || null,
                displayOrder: displayOrder !== undefined ? Number(displayOrder) : 0,
                isVerified: isVerified !== undefined ? Boolean(isVerified) : true,
                verificationStatus: verificationStatus || (isVerified === false ? "UNVERIFIED" : "ADMIN_APPROVED"),
                source: source?.trim() || "ADMIN_MANUAL",
            }
        });

        await logAudit(req, "CITY_TOWN", town.id, "CREATE_CITY_TOWN", null, town);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "TOWN",
            entityId: town.id,
            districtId,
            reason: `Town ${town.name} created`,
        });

        return res.status(201).json({ message: "Town created successfully", town, configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const updateCityTown = async (req: Request, res: Response) => {
    try {
        const { id, townId } = req.params as { id: string; townId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, townId }, "WRITE");
        const { name, displayName, subdivisionId, settlementType, isActive, launchStatus, info, displayOrder, bulkApplyToChildren, isVerified, verificationStatus, reason } = req.body;

        const existing = await prisma.cityTown.findUnique({ where: { id: townId } });
        if (!existing || existing.districtId !== id) {
            return res.status(404).json({ message: "Town not found in this district" });
        }

        const district = await prisma.city.findUnique({
            where: { id },
            select: { id: true, name: true, displayName: true, state: true, isActive: true, maintenanceMode: true }
        });
        if (!district) {
            return res.status(404).json({ message: "District not found" });
        }

        const data: any = {};
        if (name?.trim()) data.name = name.trim();
        if (displayName !== undefined) data.displayName = displayName?.trim() || null;
        if (subdivisionId !== undefined) data.subdivisionId = subdivisionId || null;
        if (settlementType) data.settlementType = settlementType;
        if (isVerified !== undefined) data.isVerified = Boolean(isVerified);
        if (verificationStatus) data.verificationStatus = verificationStatus;
        if (isActive !== undefined) {
            data.isActive = Boolean(isActive);
            if (Boolean(isActive) && !launchStatus) {
                data.launchStatus = "LAUNCHED";
            }
        }
        if (launchStatus) data.launchStatus = launchStatus;
        if (info !== undefined) data.info = info?.trim() || null;
        if (displayOrder !== undefined) data.displayOrder = Number(displayOrder);

        // Rule 2B & 2E.5: Disabling/enabling a town must NOT overwrite individual child locality toggles unless bulkApplyToChildren === true
        const updated = await prisma.$transaction(async (tx) => {
            const town = await tx.cityTown.update({
                where: { id: townId },
                data
            });

            if (isActive !== undefined && bulkApplyToChildren === true) {
                const targetTownActive = Boolean(isActive);
                await tx.serviceArea.updateMany({
                    where: { cityTownId: townId },
                    data: {
                        isActive: targetTownActive,
                        deliveryEligible: targetTownActive
                    }
                });
            }

            return town;
        });

        await logAudit(req, "CITY_TOWN", townId, "UPDATE_CITY_TOWN", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "TOWN",
            entityId: townId,
            districtId: id,
            stateName: district.state,
            reason: reason || (isActive !== undefined ? `Town ${updated.name} ${Boolean(isActive) ? "enabled" : "disabled"}` : `Town ${updated.name} updated`),
        });

        const townLabel = updated.displayName || updated.name;
        const effectiveIsActive = Boolean(district.isActive && !district.maintenanceMode && updated.isActive);
        const actionMessage = isActive !== undefined
            ? (Boolean(isActive) && !district.isActive
                ? `${townLabel} town toggle saved as ON (currently unavailable because parent district ${district.displayName || district.name} is disabled).`
                : `${townLabel} town ${Boolean(isActive) ? "enabled" : "disabled"} (individual locality toggles preserved).`)
            : "Town updated successfully";

        return res.status(200).json({
            message: actionMessage,
            town: { ...updated, effectiveIsActive },
            configurationVersion,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const deleteCityTown = async (req: Request, res: Response) => {
    try {
        const { id, townId } = req.params as { id: string; townId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, townId }, "WRITE");
        const existing = await prisma.cityTown.findUnique({ where: { id: townId } });
        if (!existing || existing.districtId !== id) {
            return res.status(404).json({ message: "Town not found" });
        }

        await prisma.cityTown.delete({ where: { id: townId } });
        await logAudit(req, "CITY_TOWN", townId, "DELETE_CITY_TOWN", existing, null);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "TOWN",
            entityId: townId,
            districtId: id,
            reason: `Town ${existing.name} deleted`,
        });

        return res.status(200).json({ message: "Town deleted successfully", configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

// ─── Service Areas ──────────────────────────────────────────────────────────

export const listServiceAreas = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const district = await prisma.city.findUnique({
            where: { id: districtId },
            select: { id: true, name: true, state: true }
        });
        if (!district) return res.status(404).json({ message: "District not found" });
        const hasAnyAccess =
            canAccessDistrictSync(access, { id: district.id, state: district.state }) ||
            access.scopes.some((s) => s.districtId === districtId);
        if (!hasAnyAccess) return res.status(403).json({ message: "Access denied for this district.", code: "REGION_SCOPE_FORBIDDEN" });

        await ensureDistrictLocationsPopulated(district.id, district.name);
        const serviceAreas = await prisma.serviceArea.findMany({
            where: { districtId },
            include: {
                cityTown: { select: { id: true, name: true, displayName: true, isActive: true } },
                locality: { select: { id: true, name: true, displayName: true, isActive: true } },
                geometries: { orderBy: [{ priority: "desc" }, { createdAt: "asc" }] },
            },
            orderBy: { name: "asc" }
        });
        const visibleAreas = serviceAreas.filter((a: any) =>
            canAccessServiceAreaSync(access, {
                id: a.id,
                localityId: a.localityId,
                cityTownId: a.cityTownId,
                districtId,
                stateName: district.state,
            })
        );
        return res.status(200).json({ serviceAreas: visibleAreas });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const createServiceArea = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const { name, cityTownId, localityId, postalCodes, boundaries, isActive, deliveryEligible, priority, source } = req.body;
        await assertRegionAccess(
            (req as any).adminId,
            { districtId, townId: cityTownId || null, localityId: localityId || null },
            "WRITE"
        );

        if (!name?.trim()) {
            return res.status(400).json({ message: "Service area name is required" });
        }

        const normalizedName = name.trim();
        const existing = await prisma.serviceArea.findFirst({
            where: { districtId, name: { equals: normalizedName, mode: "insensitive" } }
        });

        if (existing) {
            return res.status(400).json({ message: "A service area with this name already exists in this district" });
        }

        const normalizedPostalCodes: string[] = Array.isArray(postalCodes)
            ? postalCodes.map((p: any) => String(p).trim()).filter(Boolean)
            : typeof postalCodes === "string"
                ? postalCodes.split(",").map(p => p.trim()).filter(Boolean)
                : [];

        let geom: ReturnType<typeof normalizeCoverageBoundaries>;
        try {
            geom = normalizeCoverageBoundaries(boundaries);
        } catch (bErr: any) {
            return res.status(400).json({ message: bErr?.message || "Invalid coverage boundaries" });
        }

        let overlapWarnings: any[] = [];
        if ((String(geom.geometryType) === "POLYGON" || String(geom.geometryType) === "MULTIPOLYGON") && geom.polygonGeoJson) {
            const validation = validatePolygonGeometry(geom.polygonGeoJson);
            if (!validation.valid) {
                return res.status(400).json({
                    message: validation.errors[0] || "Invalid polygon geometry",
                    validationErrors: validation.errors,
                });
            }
            overlapWarnings = await findOverlappingGeometries(districtId, validation.normalized!.geoJson);
        }

        const effectiveActive = isActive !== undefined ? Boolean(isActive) : false;
        const area = await prisma.serviceArea.create({
            data: {
                districtId,
                cityTownId: cityTownId || null,
                localityId: localityId || null,
                name: normalizedName,
                postalCodes: normalizedPostalCodes,
                boundaries: geom.boundaries ?? Prisma.JsonNull,
                geometryType: geom.geometryType,
                polygonGeoJson: geom.polygonGeoJson ?? Prisma.JsonNull,
                centerLat: geom.centerLat,
                centerLng: geom.centerLng,
                radiusMeters: geom.radiusMeters,
                minLat: geom.minLat,
                maxLat: geom.maxLat,
                minLng: geom.minLng,
                maxLng: geom.maxLng,
                priority: priority !== undefined ? Number(priority) || 0 : 0,
                source: typeof source === "string" && source.trim() ? source.trim() : "ADMIN",
                isActive: effectiveActive,
                deliveryEligible: deliveryEligible !== undefined ? Boolean(deliveryEligible) : effectiveActive,
            }
        });

        if ((String(geom.geometryType) === "POLYGON" || String(geom.geometryType) === "MULTIPOLYGON") && geom.polygonGeoJson) {
            try {
                const polyNorm = normalizePolygonInput(geom.polygonGeoJson);
                const sagModel = (prisma as any).serviceAreaGeometry;
                if (sagModel) {
                    const createdGeom = await sagModel.create({
                        data: {
                            serviceAreaId: area.id,
                            name: area.name,
                            geometryType: polyNorm.geometryType,
                            geoJson: polyNorm.geoJson as any,
                            minLat: polyNorm.minLat,
                            maxLat: polyNorm.maxLat,
                            minLng: polyNorm.minLng,
                            maxLng: polyNorm.maxLng,
                            centerLat: polyNorm.centerLat,
                            centerLng: polyNorm.centerLng,
                            areaSqMeters: polyNorm.areaSqMeters,
                            priority: area.priority,
                            isActive: area.isActive,
                            isDraft: false,
                        },
                    });
                    await syncPostGisGeomForRow(createdGeom.id, polyNorm.geoJson);
                }
            } catch {
                // Ignore if table unavailable in minimal mock
            }
        }

        await logAudit(req, "SERVICE_AREA", area.id, "CREATE_SERVICE_AREA", null, area);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: geom.boundaries ? "COVERAGE" : "SERVICE_AREA",
            entityId: area.id,
            districtId,
            reason: req.body?.reason || `Service area ${area.name} created`,
        });

        return res.status(201).json({
            message: "Service area created successfully",
            serviceArea: area,
            overlapWarnings,
            configurationVersion,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const updateServiceArea = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId }, "WRITE");
        const { name, cityTownId, localityId, postalCodes, boundaries, isActive, deliveryEligible, priority, reason } = req.body;

        const existing = await prisma.serviceArea.findUnique({ where: { id: areaId } });
        if (!existing || existing.districtId !== id) {
            return res.status(404).json({ message: "Service area not found in this district" });
        }

        const district = await prisma.city.findUnique({
            where: { id },
            select: { id: true, name: true, displayName: true, state: true, isActive: true, maintenanceMode: true }
        });
        if (!district) {
            return res.status(404).json({ message: "District not found" });
        }

        const targetTownId = cityTownId !== undefined ? (cityTownId || null) : existing.cityTownId;
        const parentTown = targetTownId ? await prisma.cityTown.findUnique({ where: { id: targetTownId } }) : null;

        const data: any = {};
        if (name?.trim()) data.name = name.trim();
        if (cityTownId !== undefined) data.cityTownId = cityTownId || null;
        if (localityId !== undefined) data.localityId = localityId || null;
        if (priority !== undefined) data.priority = Number(priority) || 0;
        if (postalCodes !== undefined) {
            data.postalCodes = Array.isArray(postalCodes)
                ? postalCodes.map((p: any) => String(p).trim()).filter(Boolean)
                : typeof postalCodes === "string"
                    ? postalCodes.split(",").map(p => p.trim()).filter(Boolean)
                    : [];
        }
        if (boundaries !== undefined) {
            try {
                const geom = normalizeCoverageBoundaries(boundaries);
                if ((String(geom.geometryType) === "POLYGON" || String(geom.geometryType) === "MULTIPOLYGON") && geom.polygonGeoJson) {
                    const validation = validatePolygonGeometry(geom.polygonGeoJson);
                    if (!validation.valid) {
                        return res.status(400).json({
                            message: validation.errors[0] || "Invalid polygon geometry",
                            validationErrors: validation.errors,
                        });
                    }
                }
                data.boundaries = geom.boundaries ?? Prisma.JsonNull;
                data.geometryType = geom.geometryType;
                data.polygonGeoJson = geom.polygonGeoJson ?? Prisma.JsonNull;
                data.centerLat = geom.centerLat;
                data.centerLng = geom.centerLng;
                data.radiusMeters = geom.radiusMeters;
                data.minLat = geom.minLat;
                data.maxLat = geom.maxLat;
                data.minLng = geom.minLng;
                data.maxLng = geom.maxLng;
            } catch (bErr: any) {
                return res.status(400).json({ message: bErr?.message || "Invalid coverage boundaries" });
            }
        }
        if (isActive !== undefined) {
            data.isActive = Boolean(isActive);
            if (deliveryEligible === undefined) {
                data.deliveryEligible = Boolean(isActive);
            }
        }
        if (deliveryEligible !== undefined) data.deliveryEligible = Boolean(deliveryEligible);
        data.version = Number((existing as any).version || 1) + 1;

        const updated = await prisma.serviceArea.update({
            where: { id: areaId },
            data
        });

        // Keep ServiceAreaGeometry synchronized when boundaries are edited, switched to CIRCLE, or cleared
        if (boundaries !== undefined) {
            try {
                const sagModel = (prisma as any).serviceAreaGeometry;
                if (sagModel) {
                    if ((data.geometryType === "POLYGON" || data.geometryType === "MULTIPOLYGON") && data.polygonGeoJson && data.polygonGeoJson !== Prisma.JsonNull) {
                        const polyNorm = normalizePolygonInput(data.polygonGeoJson);
                        const existingGeom = await sagModel.findFirst({ where: { serviceAreaId: areaId, isDraft: false }, orderBy: { createdAt: "asc" } });
                        if (existingGeom) {
                            const updatedGeom = await sagModel.update({
                                where: { id: existingGeom.id },
                                data: {
                                    geometryType: polyNorm.geometryType,
                                    geoJson: polyNorm.geoJson as any,
                                    minLat: polyNorm.minLat,
                                    maxLat: polyNorm.maxLat,
                                    minLng: polyNorm.minLng,
                                    maxLng: polyNorm.maxLng,
                                    centerLat: polyNorm.centerLat,
                                    centerLng: polyNorm.centerLng,
                                    areaSqMeters: polyNorm.areaSqMeters,
                                    priority: updated.priority,
                                    isActive: updated.isActive,
                                },
                            });
                            await syncPostGisGeomForRow(updatedGeom.id, polyNorm.geoJson);
                        } else {
                            const createdGeom = await sagModel.create({
                                data: {
                                    serviceAreaId: areaId,
                                    name: updated.name,
                                    geometryType: polyNorm.geometryType,
                                    geoJson: polyNorm.geoJson as any,
                                    minLat: polyNorm.minLat,
                                    maxLat: polyNorm.maxLat,
                                    minLng: polyNorm.minLng,
                                    maxLng: polyNorm.maxLng,
                                    centerLat: polyNorm.centerLat,
                                    centerLng: polyNorm.centerLng,
                                    areaSqMeters: polyNorm.areaSqMeters,
                                    priority: updated.priority,
                                    isActive: updated.isActive,
                                    isDraft: false,
                                },
                            });
                            await syncPostGisGeomForRow(createdGeom.id, polyNorm.geoJson);
                        }
                    } else if (data.geometryType === "NONE" || data.geometryType === "CIRCLE") {
                        await sagModel.updateMany({
                            where: { serviceAreaId: areaId, isDraft: false },
                            data: { isActive: false },
                        });
                    }
                }
            } catch {
                // Ignore if ServiceAreaGeometry table or mock is absent
            }
        }

        await logAudit(req, "SERVICE_AREA", areaId, boundaries !== undefined ? "UPDATE_COVERAGE_AREA" : "UPDATE_SERVICE_AREA", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: boundaries !== undefined ? "COVERAGE" : "SERVICE_AREA",
            entityId: areaId,
            districtId: id,
            stateName: district.state,
            reason: reason || (isActive !== undefined ? `Locality ${updated.name} ${Boolean(isActive) ? "enabled" : "disabled"}` : `Locality ${updated.name} updated`),
        });

        const parentTownActive = parentTown ? Boolean(parentTown.isActive) : true;
        const effectiveIsActive = Boolean(district.isActive && !district.maintenanceMode && parentTownActive && updated.isActive);

        const areaLabel = updated.name;
        let actionMessage = "Service area updated successfully";
        if (isActive !== undefined) {
            if (Boolean(isActive) && !district.isActive) {
                actionMessage = `${areaLabel} toggle saved as ON (currently unavailable because parent district ${district.displayName || district.name} is disabled).`;
            } else if (Boolean(isActive) && parentTown && !parentTown.isActive) {
                actionMessage = `${areaLabel} toggle saved as ON (currently unavailable because parent town ${parentTown.displayName || parentTown.name} is disabled).`;
            } else {
                actionMessage = `${areaLabel} service area ${Boolean(isActive) ? "enabled" : "disabled"}.`;
            }
        } else if (boundaries !== undefined) {
            actionMessage = `Geographic coverage boundary saved for ${areaLabel}.`;
        }

        return res.status(200).json({
            message: actionMessage,
            serviceArea: { ...updated, effectiveIsActive, parentTownIsActive: parentTownActive },
            configurationVersion,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const deleteServiceArea = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId }, "WRITE");
        const existing = await prisma.serviceArea.findUnique({ where: { id: areaId } });
        if (!existing || existing.districtId !== id) {
            return res.status(404).json({ message: "Service area not found" });
        }

        await prisma.serviceArea.delete({ where: { id: areaId } });
        await logAudit(req, "SERVICE_AREA", areaId, "DELETE_SERVICE_AREA", existing, null);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "SERVICE_AREA",
            entityId: areaId,
            districtId: id,
            reason: `Locality ${existing.name} deleted`,
        });

        return res.status(200).json({ message: "Service area deleted successfully", configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

// ─── District Requests & Audit History ──────────────────────────────────────

export const getDistrictRequests = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "READ");
        const district = await prisma.city.findUnique({ where: { id } });
        if (!district) return res.status(404).json({ message: "District not found" });

        const requests = await prisma.locationRequest.findMany({
            where: {
                state: { equals: district.state, mode: "insensitive" },
                district: { equals: district.name, mode: "insensitive" }
            },
            include: {
                customer: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
                seller: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } }
            },
            orderBy: [{ priority: "desc" }, { createdAt: "desc" }]
        });

        return res.status(200).json({ requests });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const getDistrictAuditLogs = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        await assertRegionAccess((req as any).adminId, { districtId: id }, "READ");
        const district = await prisma.city.findUnique({
            where: { id },
            select: {
                id: true,
                state: true,
                cityTowns: { select: { id: true, name: true, displayName: true } },
                serviceAreas: { select: { id: true, name: true } }
            }
        });

        const townIds = (district?.cityTowns || []).map((t: any) => t.id);
        const areaIds = (district?.serviceAreas || []).map((a: any) => a.id);
        let stateId: string | null = null;
        if (district?.state) {
            const stateRec = await prisma.state.findFirst({
                where: { name: { equals: district.state, mode: "insensitive" } },
                select: { id: true }
            });
            stateId = stateRec?.id || null;
        }

        const entityIds = [id, ...townIds, ...areaIds, ...(stateId ? [stateId] : [])];
        const logs = await prisma.locationAuditLog.findMany({
            where: {
                entityId: { in: entityIds }
            },
            orderBy: { createdAt: "desc" },
            take: 150
        });

        const townNameMap = new Map((district?.cityTowns || []).map((t: any) => [t.id, t.displayName || t.name]));
        const areaNameMap = new Map((district?.serviceAreas || []).map((a: any) => [a.id, a.name]));

        const enrichedLogs = logs.map((l: any) => ({
            ...l,
            entityLabel:
                l.entityType === "CITY_TOWN"
                    ? (townNameMap.get(l.entityId) || "Town")
                    : l.entityType === "SERVICE_AREA"
                        ? (areaNameMap.get(l.entityId) || "Locality")
                        : l.entityType === "STATE"
                            ? (district?.state || "State")
                            : "District",
        }));

        return res.status(200).json({ logs: enrichedLogs });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

/**
 * GET /api/admin/cities/:id/catalogue-towns
 * Returns available authoritative cities/towns from LocationCatalogue for this district.
 */
export const getCatalogueTowns = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const district = await prisma.city.findUnique({
            where: { id: districtId },
            include: { cityTowns: { select: { name: true } } }
        });

        if (!district) {
            return res.status(404).json({ message: "District not found" });
        }

        const existingTownNames = new Set(district.cityTowns.map(t => t.name.toLowerCase()));

        // Query database catalogue first
        let catalogueItems: Array<{ cityTown: string }> = [];
        try {
            catalogueItems = await prisma.locationCatalogue.findMany({
                where: {
                    district: { equals: district.name, mode: "insensitive" }
                },
                select: { cityTown: true },
                distinct: ["cityTown"],
                orderBy: { cityTown: "asc" }
            });
        } catch {
            // fallback if table not yet migrated
        }

        // If DB table is empty or unpopulated, use AUTHORITATIVE_LOCATION_CATALOGUE fallback
        let towns: string[] = [];
        if (catalogueItems && catalogueItems.length > 0) {
            towns = Array.from(new Set(catalogueItems.map(c => c.cityTown))).sort();
        } else {
            const matches = AUTHORITATIVE_LOCATION_CATALOGUE.filter(
                c => c.district.toLowerCase() === district.name.toLowerCase()
            );
            towns = Array.from(new Set(matches.map(m => m.cityTown))).sort();
        }

        const result = towns.map(townName => ({
            name: townName,
            displayName: townName,
            isAlreadyAdded: existingTownNames.has(townName.toLowerCase())
        }));

        return res.status(200).json({ towns: result });
    } catch (error: any) {
        console.error("GET CATALOGUE TOWNS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

/**
 * GET /api/admin/cities/:id/catalogue-areas?townId=...&townName=...
 * Returns available authoritative service areas & PIN codes from LocationCatalogue for this district/town.
 */
export const getCatalogueAreas = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const { townId, townName } = req.query as { townId?: string; townName?: string };

        const district = await prisma.city.findUnique({
            where: { id: districtId },
            include: {
                cityTowns: { select: { id: true, name: true } },
                serviceAreas: { select: { name: true } }
            }
        });

        if (!district) {
            return res.status(404).json({ message: "District not found" });
        }

        let targetTownName = townName?.trim();
        if (townId && !targetTownName) {
            const matchedTown = district.cityTowns.find(t => t.id === townId);
            if (matchedTown) targetTownName = matchedTown.name;
        }

        const existingAreaNames = new Set(district.serviceAreas.map(a => a.name.toLowerCase()));

        // Query database catalogue first
        let catalogueItems: Array<{ serviceArea: string | null; postalCode: string; cityTown: string }> = [];
        try {
            const whereClause: any = {
                district: { equals: district.name, mode: "insensitive" }
            };
            if (targetTownName) {
                whereClause.cityTown = { equals: targetTownName, mode: "insensitive" };
            }
            catalogueItems = await prisma.locationCatalogue.findMany({
                where: whereClause,
                select: { serviceArea: true, postalCode: true, cityTown: true },
                orderBy: { serviceArea: "asc" }
            });
        } catch {
            // fallback if table not yet migrated
        }

        const areaMap = new Map<string, { serviceArea: string; postalCodes: Set<string>; cityTown: string }>();

        if (catalogueItems && catalogueItems.length > 0) {
            for (const item of catalogueItems) {
                if (!item.serviceArea) continue;
                const existing = areaMap.get(item.serviceArea.toLowerCase());
                if (existing) {
                    existing.postalCodes.add(item.postalCode);
                } else {
                    areaMap.set(item.serviceArea.toLowerCase(), {
                        serviceArea: item.serviceArea,
                        postalCodes: new Set([item.postalCode]),
                        cityTown: item.cityTown
                    });
                }
            }
        } else {
            const matches = AUTHORITATIVE_LOCATION_CATALOGUE.filter(c => {
                const districtMatch = c.district.toLowerCase() === district.name.toLowerCase();
                if (!districtMatch) return false;
                if (targetTownName) {
                    return c.cityTown.toLowerCase() === targetTownName.toLowerCase();
                }
                return true;
            });

            for (const item of matches) {
                if (!item.serviceArea) continue;
                const existing = areaMap.get(item.serviceArea.toLowerCase());
                if (existing) {
                    existing.postalCodes.add(item.postalCode);
                } else {
                    areaMap.set(item.serviceArea.toLowerCase(), {
                        serviceArea: item.serviceArea,
                        postalCodes: new Set([item.postalCode]),
                        cityTown: item.cityTown
                    });
                }
            }
        }

        const result = Array.from(areaMap.values()).map(entry => ({
            name: entry.serviceArea,
            cityTown: entry.cityTown,
            postalCodes: Array.from(entry.postalCodes),
            isAlreadyAdded: existingAreaNames.has(entry.serviceArea.toLowerCase())
        }));

        return res.status(200).json({ areas: result });
    } catch (error: any) {
        console.error("GET CATALOGUE AREAS ERROR:", error);
        return handleDistrictError(res, error);
    }
};

// ─── Localities (District -> Town -> Locality -> ServiceArea) ───────────────

export const listLocalities = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const district = await prisma.city.findUnique({ where: { id: districtId }, select: { id: true, state: true } });
        if (!district) return res.status(404).json({ message: "District not found" });
        const hasAnyAccess =
            canAccessDistrictSync(access, { id: district.id, state: district.state }) ||
            access.scopes.some((s) => s.districtId === districtId);
        if (!hasAnyAccess) return res.status(403).json({ message: "Access denied for this district.", code: "REGION_SCOPE_FORBIDDEN" });

        const localities = await (prisma as any).locality.findMany({
            where: { districtId },
            include: {
                cityTown: { select: { id: true, name: true, displayName: true, isActive: true } },
                serviceAreas: { select: { id: true, name: true, isActive: true, geometryType: true } },
            },
            orderBy: { name: "asc" },
        });
        const visibleLocalities = localities.filter((l: any) =>
            canAccessLocalitySync(access, { id: l.id, cityTownId: l.cityTownId, districtId, stateName: district.state }) ||
            access.scopes.some((s) => s.scopeLevel === "SERVICE_AREA" && s.localityId === l.id)
        );
        return res.status(200).json({ localities: visibleLocalities });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const createLocality = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const { name, displayName, subdivisionId, cityTownId, aliases, postalCodes, isActive, latitude, longitude, isVerified, verificationStatus, source, notes } = req.body;
        await assertRegionAccess((req as any).adminId, { districtId, townId: cityTownId || null }, "WRITE");
        if (!name?.trim()) {
            return res.status(400).json({ message: "Locality name is required" });
        }

        const cleanName = name.trim();
        const normalizedName = normalizeTextKey(cleanName) || cleanName.toLowerCase().replace(/[^a-z0-9]/g, "");
        const existing = await (prisma as any).locality.findFirst({
            where: { districtId, normalizedName },
        });
        if (existing) {
            return res.status(400).json({ message: "A locality with this normalized name already exists in this district" });
        }

        const parsedAliases: string[] = Array.isArray(aliases)
            ? aliases.map((a: any) => String(a).trim()).filter(Boolean)
            : typeof aliases === "string"
            ? aliases.split(",").map((a) => a.trim()).filter(Boolean)
            : [];
        const parsedPins: string[] = Array.isArray(postalCodes)
            ? postalCodes.map((p: any) => String(p).trim()).filter(Boolean)
            : typeof postalCodes === "string"
            ? postalCodes.split(",").map((p) => p.trim()).filter(Boolean)
            : [];

        const locality = await (prisma as any).locality.create({
            data: {
                districtId,
                subdivisionId: subdivisionId || null,
                cityTownId: cityTownId || null,
                name: cleanName,
                normalizedName,
                displayName: displayName?.trim() || cleanName,
                aliases: parsedAliases,
                postalCodes: parsedPins,
                isActive: isActive !== undefined ? Boolean(isActive) : false,
                isVerified: isVerified !== undefined ? Boolean(isVerified) : true,
                verificationStatus: verificationStatus || (isVerified === false ? "UNVERIFIED" : "ADMIN_APPROVED"),
                source: source?.trim() || "ADMIN_MANUAL",
                notes: notes?.trim() || null,
                latitude: latitude !== undefined && latitude !== null && latitude !== "" ? Number(latitude) : null,
                longitude: longitude !== undefined && longitude !== null && longitude !== "" ? Number(longitude) : null,
            },
        });

        await logAudit(req, "LOCALITY", locality.id, "CREATE_LOCALITY", null, locality);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "LOCALITY",
            entityId: locality.id,
            districtId,
            reason: `Locality ${locality.name} created`,
        });

        return res.status(201).json({ message: "Locality created successfully", locality, configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const updateLocality = async (req: Request, res: Response) => {
    try {
        const { id, localityId } = req.params as { id: string; localityId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, localityId }, "WRITE");
        const { name, displayName, subdivisionId, cityTownId, aliases, postalCodes, isActive, isVerified, verificationStatus, notes, latitude, longitude, bulkApplyToChildren, reason } = req.body;

        const existing = await (prisma as any).locality.findUnique({ where: { id: localityId } });
        if (!existing || existing.districtId !== id) {
            return res.status(404).json({ message: "Locality not found in this district" });
        }

        const data: any = {};
        if (name?.trim()) {
            data.name = name.trim();
            data.normalizedName = normalizeTextKey(name.trim()) || name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
        }
        if (displayName !== undefined) data.displayName = displayName?.trim() || null;
        if (subdivisionId !== undefined) data.subdivisionId = subdivisionId || null;
        if (cityTownId !== undefined) data.cityTownId = cityTownId || null;
        if (isVerified !== undefined) data.isVerified = Boolean(isVerified);
        if (verificationStatus) data.verificationStatus = verificationStatus;
        if (notes !== undefined) data.notes = notes?.trim() || null;
        if (latitude !== undefined) data.latitude = latitude !== null && latitude !== "" ? Number(latitude) : null;
        if (longitude !== undefined) data.longitude = longitude !== null && longitude !== "" ? Number(longitude) : null;
        if (aliases !== undefined) {
            data.aliases = Array.isArray(aliases)
                ? aliases.map((a: any) => String(a).trim()).filter(Boolean)
                : typeof aliases === "string"
                ? aliases.split(",").map((a) => a.trim()).filter(Boolean)
                : [];
        }
        if (postalCodes !== undefined) {
            data.postalCodes = Array.isArray(postalCodes)
                ? postalCodes.map((p: any) => String(p).trim()).filter(Boolean)
                : typeof postalCodes === "string"
                ? postalCodes.split(",").map((p) => p.trim()).filter(Boolean)
                : [];
        }
        if (isActive !== undefined) data.isActive = Boolean(isActive);

        const updated = await prisma.$transaction(async (tx: any) => {
            const loc = await tx.locality.update({ where: { id: localityId }, data });
            if (isActive !== undefined && bulkApplyToChildren === true) {
                await tx.serviceArea.updateMany({
                    where: { localityId },
                    data: { isActive: Boolean(isActive), deliveryEligible: Boolean(isActive) },
                });
            }
            return loc;
        });

        await logAudit(req, "LOCALITY", localityId, "UPDATE_LOCALITY", existing, updated);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "LOCALITY",
            entityId: localityId,
            districtId: id,
            reason: reason || `Locality ${updated.name} updated`,
        });

        return res.status(200).json({ message: "Locality updated successfully", locality: updated, configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const deleteLocality = async (req: Request, res: Response) => {
    try {
        const { id, localityId } = req.params as { id: string; localityId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, localityId }, "WRITE");
        const existing = await (prisma as any).locality.findUnique({ where: { id: localityId } });
        if (!existing || existing.districtId !== id) {
            return res.status(404).json({ message: "Locality not found" });
        }
        await (prisma as any).locality.delete({ where: { id: localityId } });
        await logAudit(req, "LOCALITY", localityId, "DELETE_LOCALITY", existing, null);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "LOCALITY",
            entityId: localityId,
            districtId: id,
            reason: `Locality ${existing.name} deleted`,
        });
        return res.status(200).json({ message: "Locality deleted successfully", configurationVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

// ─── Global Service Area Directory & Coverage Diagnostics ───────────────────

export const getServiceAreaDirectory = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const { state, districtId, townId, localityId, postalCode, status, search } = req.query as Record<string, string>;

        const [states, districts, areas, unconfiguredReqs] = await Promise.all([
            prisma.state.findMany({ select: { name: true, isActive: true } }),
            prisma.city.findMany({
                where: {
                    ...(state ? { state: { equals: state.trim(), mode: "insensitive" } } : {}),
                    ...(districtId ? { id: districtId } : {}),
                },
                include: { cityTowns: true },
            }),
            prisma.serviceArea.findMany({
                where: {
                    ...(districtId ? { districtId } : {}),
                    ...(townId ? { cityTownId: townId } : {}),
                    ...(localityId ? { localityId } : {}),
                    ...(postalCode ? { postalCodes: { has: postalCode.trim() } } : {}),
                },
                include: {
                    district: true,
                    cityTown: true,
                    locality: true,
                },
                orderBy: { name: "asc" },
            }),
            prisma.locationRequest.findMany({
                where: {
                    status: { in: ["PENDING", "REVIEWED"] },
                    ...(state ? { state: { equals: state.trim(), mode: "insensitive" } } : {}),
                },
                orderBy: [{ occurrenceCount: "desc" }, { createdAt: "desc" }],
                take: 100,
            }),
        ]);

        const stateActiveMap = new Map(states.map((s) => [s.name.toLowerCase(), s.isActive]));
        const q = search?.trim().toLowerCase() || "";

        const directoryItems = areas
            .filter((a: any) =>
                canAccessServiceAreaSync(access, {
                    id: a.id,
                    localityId: a.localityId,
                    cityTownId: a.cityTownId,
                    districtId: a.districtId,
                    stateName: a.district?.state || "",
                })
            )
            .map((a: any) => {
                const sActive = stateActiveMap.get(String(a.district?.state || "").toLowerCase()) ?? true;
                const dActive = Boolean(a.district?.isActive && !a.district?.maintenanceMode && a.district?.launchStatus === "LAUNCHED");
                const tActive = a.cityTown ? Boolean(a.cityTown.isActive) : true;
                const lActive = a.locality ? Boolean(a.locality.isActive) : true;
                const effectiveActive = Boolean(sActive && dActive && tActive && lActive && a.isActive);

                return {
                    id: a.id,
                    type: "SERVICE_AREA" as const,
                    name: a.name,
                    state: a.district?.state || "",
                    districtId: a.districtId,
                    districtName: a.district?.displayName || a.district?.name || "",
                    townId: a.cityTownId,
                    townName: a.cityTown?.displayName || a.cityTown?.name || null,
                    localityId: a.localityId,
                    localityName: a.locality?.displayName || a.locality?.name || null,
                    postalCodes: a.postalCodes || [],
                    geometryType: a.geometryType || (a.boundaries ? "POLYGON" : "NONE"),
                    isActive: Boolean(a.isActive),
                    effectiveActive,
                    status: effectiveActive ? "ENABLED" : "DISABLED",
                    priority: a.priority || 0,
                };
            })
            .filter((item: any) => {
                if (state && item.state.toLowerCase() !== state.trim().toLowerCase()) return false;
                if (status === "ENABLED" && !item.effectiveActive) return false;
                if (status === "DISABLED" && item.effectiveActive) return false;
                if (status === "UNCONFIGURED") return false;
                if (q) {
                    const hit =
                        item.name.toLowerCase().includes(q) ||
                        item.districtName.toLowerCase().includes(q) ||
                        (item.townName || "").toLowerCase().includes(q) ||
                        (item.localityName || "").toLowerCase().includes(q) ||
                        item.postalCodes.some((p: string) => p.includes(q));
                    if (!hit) return false;
                }
                return true;
            });

        const unconfiguredItems =
            status === "ENABLED" || status === "DISABLED"
                ? []
                : unconfiguredReqs
                      .filter((r: any) =>
                          access.isSuperAdmin ||
                          (access.isGlobal && access.canReadGlobal) ||
                          access.scopes.some((s) =>
                              (s.stateName && r.state && s.stateName.toLowerCase() === r.state.toLowerCase()) ||
                              (s.scopeLevel === "DISTRICT" && districts.some((d: any) => d.id === s.districtId && d.name.toLowerCase() === String(r.district || "").toLowerCase()))
                          )
                      )
                      .map((r: any) => ({
                          id: r.id,
                          type: "UNCONFIGURED" as const,
                          name: r.locality || r.city || r.district || r.address || "Unknown Location",
                          state: r.state,
                          districtId: null,
                          districtName: r.district || "",
                          townId: null,
                          townName: r.city || null,
                          localityId: null,
                          localityName: r.locality || null,
                          postalCodes: r.postalCode ? [r.postalCode] : [],
                          geometryType: "NONE",
                          isActive: false,
                          effectiveActive: false,
                          status: "UNCONFIGURED",
                          occurrenceCount: r.occurrenceCount || 1,
                          latitude: r.latitude ? Number(r.latitude) : null,
                          longitude: r.longitude ? Number(r.longitude) : null,
                      }))
                      .filter((item: any) => {
                          if (postalCode && !item.postalCodes.includes(postalCode.trim())) return false;
                          if (q) {
                              return (
                                  item.name.toLowerCase().includes(q) ||
                                  item.districtName.toLowerCase().includes(q) ||
                                  (item.localityName || "").toLowerCase().includes(q) ||
                                  item.postalCodes.some((p: string) => p.includes(q))
                              );
                          }
                          return true;
                      });

        return res.status(200).json({
            items: status === "UNCONFIGURED" ? unconfiguredItems : [...directoryItems, ...unconfiguredItems],
            serviceAreasCount: directoryItems.length,
            unconfiguredCount: unconfiguredItems.length,
            districtsCount: districts.length,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const diagnoseCoverage = async (req: Request, res: Response) => {
    try {
        const src = req.method === "GET" ? req.query : req.body ?? {};
        const lat = src.lat ?? src.latitude;
        const lng = src.lng ?? src.longitude;
        const effectiveLat = lat !== undefined && lat !== "" ? Number(lat) : undefined;
        const effectiveLng = lng !== undefined && lng !== "" ? Number(lng) : undefined;
        const effectiveAccuracy = src.accuracyMeters !== undefined && src.accuracyMeters !== "" && !isNaN(Number(src.accuracyMeters))
            ? Math.round(Number(src.accuracyMeters))
            : undefined;

        const result = await RegionalServiceabilityEngine.check({
            state: src.state ? String(src.state).trim() : undefined,
            district: src.district ? String(src.district).trim() : undefined,
            city: src.city ? String(src.city).trim() : undefined,
            town: src.town ? String(src.town).trim() : undefined,
            locality: (src.locality || src.serviceArea || src.area) ? String(src.locality || src.serviceArea || src.area).trim() : undefined,
            pincode: (src.postalCode || src.pincode) ? String(src.postalCode || src.pincode).trim() : undefined,
            address: src.address ? String(src.address).trim() : undefined,
            placeId: src.placeId ? String(src.placeId).trim() : undefined,
            latitude: effectiveLat !== undefined && !isNaN(effectiveLat) ? effectiveLat : undefined,
            longitude: effectiveLng !== undefined && !isNaN(effectiveLng) ? effectiveLng : undefined,
            accuracyMeters: effectiveAccuracy,
            source: src.locationSource ? String(src.locationSource).trim() : "MAP_PIN",
            userRole: (src.userRole || src.role || "CUSTOMER").toString().toUpperCase() as any,
            appSource: "ADMIN_DIAGNOSTICS",
            platform: "WEB",
            recordUnknown: false,
            bypassCache: true,
        });

        const h = result.hierarchy;
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            ...result,
            isServiceable: result.serviceable,
            availabilityStatus: result.status,
            configurationVersion: result.configVersion,
            matchedServiceArea: result.matchedArea,
            overlappingServiceAreas: result.overlappingAreas,
            coordinates:
                result.location.selectedLatitude !== null && result.location.selectedLongitude !== null
                    ? { lat: result.location.selectedLatitude, lng: result.location.selectedLongitude }
                    : null,
            gpsAccuracyMeters: result.location.accuracyMeters,
            locationSource: result.location.source,
            latitude: result.location.selectedLatitude,
            longitude: result.location.selectedLongitude,
            state: result.address?.state || h.state.name,
            district: h.district.name || result.address?.district,
            city: result.address?.city || h.town.name,
            town: h.town.name,
            locality: h.locality.name || result.address?.locality,
            pincode: result.address?.pincode,
            resolvedAddress: result.address,
            hierarchyStatus: {
                stateActive: h.state.isActive ?? null,
                districtActive: h.district.isActive ?? null,
                townActive: h.town.isActive ?? null,
                localityActive: h.locality.isActive ?? null,
                serviceAreaActive: h.serviceArea.isActive ?? null,
            },
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const getLocationDiagnosticLogs = async (req: Request, res: Response) => {
    try {
        const limit = req.query.limit ? Math.min(200, Math.max(1, Number(req.query.limit))) : 50;
        const appSource = typeof req.query.appSource === "string" ? req.query.appSource.trim() : undefined;
        const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
        const items = await LocationDiagnosticsEngine.getRecent({ limit, appSource, status });
        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            backendVersion: getBackendVersion(),
            count: items.length,
            items,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

// ─── Full Region Hierarchy Dashboard & Multi-Polygon Geometry Management ─────

export const getHierarchyTree = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const [states, districts, geometries] = await Promise.all([
            prisma.state.findMany({ orderBy: { name: "asc" } }),
            prisma.city.findMany({
                include: {
                    cityTowns: { orderBy: [{ displayOrder: "asc" }, { name: "asc" }] },
                    localities: { orderBy: { name: "asc" } },
                    serviceAreas: { orderBy: { name: "asc" } },
                },
                orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
            }),
            (prisma as any).serviceAreaGeometry?.findMany
                ? (prisma as any).serviceAreaGeometry.findMany({ orderBy: [{ priority: "desc" }, { createdAt: "asc" }] }).catch(() => [])
                : Promise.resolve([]),
        ]);

        const geomByArea = new Map<string, any[]>();
        for (const g of geometries || []) {
            const arr = geomByArea.get(g.serviceAreaId) || [];
            arr.push(g);
            geomByArea.set(g.serviceAreaId, arr);
        }

        const districtsByState = new Map<string, any[]>();
        for (const d of districts) {
            const key = d.state.toLowerCase();
            const arr = districtsByState.get(key) || [];
            arr.push(d);
            districtsByState.set(key, arr);
        }

        const visibleStates = states.filter((s) =>
            canAccessStateSync(access, s) ||
            access.scopes.some((sc) => sc.stateName?.toLowerCase() === s.name.toLowerCase() || (districtsByState.get(s.name.toLowerCase()) || []).some((d) => sc.districtId === d.id))
        );

        const hierarchy = visibleStates.map((s) => {
            const stateDistricts = (districtsByState.get(s.name.toLowerCase()) || []).filter((d) =>
                canAccessDistrictSync(access, { id: d.id, state: d.state }) ||
                access.scopes.some((sc) => sc.districtId === d.id)
            );
            const formattedDistricts = stateDistricts.map((d) => {
                const areas = (d.serviceAreas || []).filter((a: any) =>
                    canAccessServiceAreaSync(access, {
                        id: a.id,
                        localityId: a.localityId,
                        cityTownId: a.cityTownId,
                        districtId: d.id,
                        stateName: d.state,
                    })
                );
                const districtEffective = Boolean(
                    s.isActive && d.isActive && !d.maintenanceMode && d.launchStatus === "LAUNCHED"
                );
                const townActiveById = new Map(
                    (d.cityTowns || []).map((t: any) => [
                        t.id,
                        Boolean(t.isActive && t.launchStatus !== "COMING_SOON" && t.launchStatus !== "PLANNED" && t.launchStatus !== "MAINTENANCE"),
                    ])
                );
                const locActiveById = new Map((d.localities || []).map((l: any) => [l.id, Boolean(l.isActive)]));
                const isAreaEffective = (a: any) => {
                    const geoms = geomByArea.get(a.id) || [];
                    const pubGeoms = geoms.filter((g: any) => !g.isDraft);
                    const hasPoly = pubGeoms.length > 0 ? pubGeoms.some((g: any) => g.isActive !== false) : Boolean(a.polygonGeoJson);
                    return Boolean(
                        districtEffective &&
                        (!a.cityTownId || townActiveById.get(a.cityTownId)) &&
                        (!a.localityId || locActiveById.get(a.localityId)) &&
                        a.isActive &&
                        hasPoly
                    );
                };
                const enabledAreas = areas.filter((a: any) => a.isActive).length;
                const disabledAreas = areas.length - enabledAreas;
                const effectiveEnabledAreas = areas.filter(isAreaEffective).length;
                const effectiveDisabledAreas = areas.length - effectiveEnabledAreas;
                const visibleTowns = (d.cityTowns || []).filter((t: any) =>
                    canAccessTownSync(access, { id: t.id, districtId: d.id, stateName: d.state }) ||
                    access.scopes.some((sc) => (sc.scopeLevel === "LOCALITY" || sc.scopeLevel === "SERVICE_AREA") && sc.townId === t.id)
                );
                const visibleLocalities = (d.localities || []).filter((l: any) =>
                    canAccessLocalitySync(access, { id: l.id, cityTownId: l.cityTownId, districtId: d.id, stateName: d.state }) ||
                    access.scopes.some((sc) => sc.scopeLevel === "SERVICE_AREA" && sc.localityId === l.id)
                );
                return {
                    id: d.id,
                    name: d.name,
                    displayName: d.displayName || d.name,
                    state: d.state,
                    isActive: d.isActive,
                    effectiveIsActive: districtEffective,
                    maintenanceMode: d.maintenanceMode,
                    launchStatus: d.launchStatus,
                    isCustomerEnabled: d.isCustomerEnabled,
                    isSellerEnabled: d.isSellerEnabled,
                    isDeliveryEnabled: d.isDeliveryEnabled,
                    updatedAt: d.updatedAt,
                    childCount: visibleTowns.length,
                    localitiesCount: visibleLocalities.length,
                    serviceAreasCount: areas.length,
                    enabledServiceAreas: enabledAreas,
                    disabledServiceAreas: disabledAreas,
                    effectiveEnabledServiceAreas: effectiveEnabledAreas,
                    effectiveDisabledServiceAreas: effectiveDisabledAreas,
                    towns: visibleTowns.map((t: any) => {
                        const townAreas = areas.filter((a: any) => a.cityTownId === t.id);
                        const townLocalities = visibleLocalities.filter((l: any) => l.cityTownId === t.id);
                        const townEffective = Boolean(districtEffective && townActiveById.get(t.id));
                        return {
                            id: t.id,
                            name: t.name,
                            displayName: t.displayName || t.name,
                            isActive: t.isActive,
                            effectiveIsActive: townEffective,
                            launchStatus: t.launchStatus,
                            updatedAt: t.updatedAt,
                            childCount: townLocalities.length,
                            enabledServiceAreas: townAreas.filter((a: any) => a.isActive).length,
                            disabledServiceAreas: townAreas.filter((a: any) => !a.isActive).length,
                            effectiveEnabledServiceAreas: townAreas.filter(isAreaEffective).length,
                            effectiveDisabledServiceAreas: townAreas.filter((a: any) => !isAreaEffective(a)).length,
                            localities: townLocalities.map((l: any) => {
                                const locAreas = townAreas.filter((a: any) => a.localityId === l.id);
                                return {
                                    id: l.id,
                                    name: l.name,
                                    displayName: l.displayName || l.name,
                                    isActive: l.isActive,
                                    effectiveIsActive: Boolean(townEffective && l.isActive),
                                    postalCodes: l.postalCodes || [],
                                    updatedAt: l.updatedAt,
                                    childCount: locAreas.length,
                                    enabledServiceAreas: locAreas.filter((a: any) => a.isActive).length,
                                    disabledServiceAreas: locAreas.filter((a: any) => !a.isActive).length,
                                    effectiveEnabledServiceAreas: locAreas.filter(isAreaEffective).length,
                                    effectiveDisabledServiceAreas: locAreas.filter((a: any) => !isAreaEffective(a)).length,
                                    serviceAreas: locAreas.map((a: any) => ({
                                        ...a,
                                        effectiveIsActive: isAreaEffective(a),
                                        geometries: geomByArea.get(a.id) || [],
                                    })),
                                };
                            }),
                            unlinkedServiceAreas: townAreas
                                .filter((a: any) => !a.localityId)
                                .map((a: any) => ({
                                    ...a,
                                    effectiveIsActive: isAreaEffective(a),
                                    geometries: geomByArea.get(a.id) || [],
                                })),
                        };
                    }),
                    unassignedServiceAreas: areas
                        .filter((a: any) => !a.cityTownId)
                        .map((a: any) => ({
                            ...a,
                            effectiveIsActive: isAreaEffective(a),
                            geometries: geomByArea.get(a.id) || [],
                        })),
                };
            });

            return {
                id: s.id,
                name: s.name,
                isActive: s.isActive,
                updatedAt: s.updatedAt,
                childCount: formattedDistricts.length,
                enabledServiceAreas: formattedDistricts.reduce((sum, d) => sum + d.enabledServiceAreas, 0),
                disabledServiceAreas: formattedDistricts.reduce((sum, d) => sum + d.disabledServiceAreas, 0),
                effectiveEnabledServiceAreas: formattedDistricts.reduce((sum, d) => sum + d.effectiveEnabledServiceAreas, 0),
                effectiveDisabledServiceAreas: formattedDistricts.reduce((sum, d) => sum + d.effectiveDisabledServiceAreas, 0),
                districts: formattedDistricts,
            };
        });

        const [configVersion, policy, draftCount] = await Promise.all([
            ConfigurationVersionService.getVersion(),
            ConfigurationVersionService.getPolicy(),
            (prisma as any).serviceAreaGeometry?.count
                ? (prisma as any).serviceAreaGeometry.count({ where: { isDraft: true } }).catch(() => 0)
                : Promise.resolve(0),
        ]);

        return res.status(200).json({
            configVersion,
            policy,
            draftChangesCount: draftCount,
            hierarchy,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const validateServiceAreaPolygon = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId }, "READ");
        const { geoJson, polygon, excludeGeomId } = req.body ?? {};
        const validation = validatePolygonGeometry(geoJson || polygon);
        if (!validation.valid) {
            return res.status(200).json({
                valid: false,
                errors: validation.errors,
                warnings: validation.warnings,
                overlaps: [],
            });
        }
        const overlaps = await findOverlappingGeometries(
            id,
            validation.normalized!.geoJson,
            areaId,
            typeof excludeGeomId === "string" ? excludeGeomId : undefined
        );
        return res.status(200).json({
            valid: true,
            errors: [],
            warnings: [
                ...validation.warnings,
                ...overlaps.map(
                    (o) => `Overlaps with '${o.areaName}' (priority ${o.priority}, ${o.isActive ? "active" : "disabled"})`
                ),
            ],
            overlaps,
            normalized: validation.normalized,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const listAreaGeometries = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId }, "READ");
        const area = await prisma.serviceArea.findUnique({ where: { id: areaId } });
        if (!area || area.districtId !== id) {
            return res.status(404).json({ message: "Service area not found in this district" });
        }
        const geometries = await (prisma as any).serviceAreaGeometry.findMany({
            where: { serviceAreaId: areaId },
            orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
        });
        return res.status(200).json({ geometries });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const createAreaGeometry = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId }, "WRITE");
        const { name, geoJson, polygon, priority, isActive, isDraft } = req.body ?? {};
        const area = await prisma.serviceArea.findUnique({ where: { id: areaId } });
        if (!area || area.districtId !== id) {
            return res.status(404).json({ message: "Service area not found in this district" });
        }

        const validation = validatePolygonGeometry(geoJson || polygon);
        if (!validation.valid || !validation.normalized) {
            return res.status(400).json({
                message: validation.errors[0] || "Invalid polygon geometry",
                validationErrors: validation.errors,
            });
        }

        const norm = validation.normalized;
        const overlapWarnings = await findOverlappingGeometries(id, norm.geoJson, areaId);
        const configVersion = await ConfigurationVersionService.getVersion();
        const created = await (prisma as any).serviceAreaGeometry.create({
            data: {
                serviceAreaId: areaId,
                name: name?.trim() || area.name,
                geometryType: norm.geometryType,
                geoJson: norm.geoJson as any,
                minLat: norm.minLat,
                maxLat: norm.maxLat,
                minLng: norm.minLng,
                maxLng: norm.maxLng,
                centerLat: norm.centerLat,
                centerLng: norm.centerLng,
                areaSqMeters: norm.areaSqMeters,
                priority: priority !== undefined ? Number(priority) || 0 : area.priority,
                isActive: isActive !== undefined ? Boolean(isActive) : true,
                isDraft: Boolean(isDraft),
                configVersion,
            },
        });

        await syncPostGisGeomForRow(created.id, norm.geoJson);

        if (!Boolean(isDraft)) {
            await syncServiceAreaFromGeometries(areaId);
            await ConfigurationVersionService.bumpVersion({
                entityType: "GEOMETRY",
                entityId: created.id,
                districtId: id,
                reason: req.body?.reason || `Added polygon geometry to ${area.name}`,
            });
        }

        await logAudit(req, "GEOMETRY", created.id, Boolean(isDraft) ? "DRAFT" : "CREATE", null, created);
        return res.status(201).json({
            message: "Polygon geometry saved",
            geometry: created,
            overlapWarnings,
            validationWarnings: validation.warnings,
        });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) return handleDistrictError(res, error);
        return res.status(400).json({ message: error?.message || "Invalid polygon geometry" });
    }
};

export const updateAreaGeometry = async (req: Request, res: Response) => {
    try {
        const { id, areaId, geomId } = req.params as { id: string; areaId: string; geomId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId, geometryId: geomId }, "WRITE");
        const existing = await (prisma as any).serviceAreaGeometry.findUnique({ where: { id: geomId } });
        if (!existing || existing.serviceAreaId !== areaId) {
            return res.status(404).json({ message: "Polygon geometry not found" });
        }

        const { name, geoJson, polygon, priority, isActive, isDraft } = req.body ?? {};
        const data: any = {};
        if (name !== undefined) data.name = name?.trim() || null;
        if (priority !== undefined) data.priority = Number(priority) || 0;
        if (isActive !== undefined) data.isActive = Boolean(isActive);
        if (isDraft !== undefined) data.isDraft = Boolean(isDraft);

        let norm: ReturnType<typeof normalizePolygonInput> | null = null;
        let overlapWarnings: any[] = [];
        if (geoJson || polygon) {
            const validation = validatePolygonGeometry(geoJson || polygon);
            if (!validation.valid || !validation.normalized) {
                return res.status(400).json({
                    message: validation.errors[0] || "Invalid polygon geometry",
                    validationErrors: validation.errors,
                });
            }
            norm = validation.normalized;
            overlapWarnings = await findOverlappingGeometries(id, norm.geoJson, areaId, geomId);
            data.geometryType = norm.geometryType;
            data.geoJson = norm.geoJson;
            data.minLat = norm.minLat;
            data.maxLat = norm.maxLat;
            data.minLng = norm.minLng;
            data.maxLng = norm.maxLng;
            data.centerLat = norm.centerLat;
            data.centerLng = norm.centerLng;
            data.areaSqMeters = norm.areaSqMeters;
        }

        const updated = await (prisma as any).serviceAreaGeometry.update({
            where: { id: geomId },
            data,
        });

        if (norm) {
            await syncPostGisGeomForRow(updated.id, norm.geoJson);
        }

        // Always sync ServiceArea and bump configurationVersion (including unpublishing isDraft: true or disabling)
        await syncServiceAreaFromGeometries(areaId);
        await ConfigurationVersionService.bumpVersion({
            entityType: "GEOMETRY",
            entityId: updated.id,
            districtId: id,
            reason: req.body?.reason || `Updated polygon geometry ${updated.name || updated.id}`,
        });

        await logAudit(req, "GEOMETRY", geomId, "UPDATE", existing, updated);
        return res.status(200).json({ message: "Polygon geometry updated", geometry: updated, overlapWarnings });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) return handleDistrictError(res, error);
        return res.status(400).json({ message: error?.message || "Failed to update polygon geometry" });
    }
};

export const deleteAreaGeometry = async (req: Request, res: Response) => {
    try {
        const { id, areaId, geomId } = req.params as { id: string; areaId: string; geomId: string };
        await assertRegionAccess((req as any).adminId, { districtId: id, serviceAreaId: areaId, geometryId: geomId }, "WRITE");
        const existing = await (prisma as any).serviceAreaGeometry.findUnique({ where: { id: geomId } });
        if (!existing || existing.serviceAreaId !== areaId) {
            return res.status(404).json({ message: "Polygon geometry not found" });
        }

        await (prisma as any).serviceAreaGeometry.delete({ where: { id: geomId } });
        await syncServiceAreaFromGeometries(areaId);
        await logAudit(req, "GEOMETRY", geomId, "DELETE", existing, null);
        const configVersion = await ConfigurationVersionService.bumpVersion({
            entityType: "GEOMETRY",
            entityId: geomId,
            districtId: id,
            reason: req.body?.reason || `Deleted polygon geometry ${existing.name || geomId}`,
        });
        return res.status(200).json({ message: "Polygon geometry deleted", configVersion });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const publishConfiguration = async (req: Request, res: Response) => {
    try {
        const adminId = (req as any).adminId;
        const access = await getEffectiveRegionAccess(adminId);
        if (access.isReadOnly || (!access.isSuperAdmin && !access.canPublishGlobal && !access.scopes.some((s) => s.canPublish || s.canWrite))) {
            return res.status(403).json({ message: "You do not have permission to publish geography configuration.", code: "REGION_SCOPE_FORBIDDEN" });
        }

        const summary = typeof req.body?.summary === "string" && req.body.summary.trim()
            ? req.body.summary.trim()
            : "Published regional polygon & serviceability changes";
        const admin = adminId
            ? await prisma.admin.findUnique({ where: { id: adminId }, select: { email: true, firstName: true, lastName: true } })
            : null;

        const allDrafts = await (prisma as any).serviceAreaGeometry.findMany({
            where: { isDraft: true },
            include: { serviceArea: { include: { district: { select: { state: true } } } } },
        });

        // Scope drafts to only the admin's permitted regions
        const drafts = (allDrafts || []).filter((g: any) => {
            if (!g.serviceArea) return false;
            if (access.isSuperAdmin || (access.isGlobal && access.canPublishGlobal)) return true;
            return canAccessServiceAreaSync(access, {
                id: g.serviceArea.id,
                localityId: g.serviceArea.localityId,
                cityTownId: g.serviceArea.cityTownId,
                districtId: g.serviceArea.districtId,
                stateName: g.serviceArea.district?.state || "",
            });
        });

        const draftIds = drafts.map((d: any) => d.id);
        if (draftIds.length > 0) {
            await (prisma as any).serviceAreaGeometry.updateMany({
                where: { id: { in: draftIds } },
                data: { isDraft: false },
            });
            for (const g of drafts) {
                await syncPostGisGeomForRow(g.id, g.geoJson);
            }
            const uniqueAreaIds: string[] = Array.from(new Set<string>(drafts.map((d: any) => String(d.serviceAreaId))));
            for (const areaId of uniqueAreaIds) {
                await syncServiceAreaFromGeometries(areaId);
            }
        }

        const version = await ConfigurationVersionService.bumpVersion({
            entityType: "CONFIG",
            reason: summary,
            actorId: adminId,
            actorEmail: admin?.email,
            actorName: admin ? `${admin.firstName} ${admin.lastName || ""}`.trim() : undefined,
            changesSnapshot: {
                publishedDraftGeometriesCount: drafts.length,
                geometryIds: draftIds,
            },
        });

        await logAudit(req, "CONFIG", `version_${version}`, "PUBLISH", null, { summary, publishedDraftCount: drafts.length }, version);

        return res.status(200).json({
            success: true,
            message: `Published configuration v${version} (${drafts.length} draft polygon(s) activated).`,
            configVersion: version,
            publishedDraftCount: drafts.length,
        });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const getConfigVersions = async (_req: Request, res: Response) => {
    try {
        const [policy, versions, activeVersion] = await Promise.all([
            ConfigurationVersionService.getPolicy(),
            (prisma as any).serviceabilityConfigurationVersion?.findMany
                ? (prisma as any).serviceabilityConfigurationVersion.findMany({
                      orderBy: { version: "desc" },
                      take: 30,
                  })
                : Promise.resolve([]),
            ConfigurationVersionService.getVersion(),
        ]);
        return res.status(200).json({ activeVersion, policy, versions });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};

export const updateAccuracyPolicy = async (req: Request, res: Response) => {
    try {
        await assertRegionAccess((req as any).adminId, {}, "WRITE");
        const {
            excellentAccuracyMeters,
            acceptableAccuracyMeters,
            hardMaxAccuracyMeters,
            maxGpsAgeMs,
            allowBoundaryPoints,
            pincodeFallbackEnabled,
        } = req.body ?? {};
        const excellent = Math.max(5, Math.min(100, Number(excellentAccuracyMeters) || 20));
        const acceptable = Math.max(excellent, Math.min(500, Number(acceptableAccuracyMeters) || 50));
        const hardMax = Math.max(acceptable, Math.min(1000, Number(hardMaxAccuracyMeters) || 250));
        const maxAge = Math.max(5000, Math.min(300_000, Number(maxGpsAgeMs) || 60_000));
        const allowBoundary = allowBoundaryPoints !== false;
        const pinFallback = Boolean(pincodeFallbackEnabled);

        const updated = await (prisma as any).serviceabilityConfiguration.upsert({
            where: { key: "GLOBAL_POLICY" },
            update: {
                excellentAccuracyMeters: excellent,
                acceptableAccuracyMeters: acceptable,
                hardMaxAccuracyMeters: hardMax,
                maxGpsAgeMs: maxAge,
                allowBoundaryPoints: allowBoundary,
                pincodeFallbackEnabled: pinFallback,
            },
            create: {
                key: "GLOBAL_POLICY",
                activeVersion: await ConfigurationVersionService.getVersion(),
                excellentAccuracyMeters: excellent,
                acceptableAccuracyMeters: acceptable,
                hardMaxAccuracyMeters: hardMax,
                maxGpsAgeMs: maxAge,
                allowBoundaryPoints: allowBoundary,
                pincodeFallbackEnabled: pinFallback,
            },
        });

        const version = await ConfigurationVersionService.bumpVersion({
            entityType: "CONFIG",
            reason: `Updated geography policy (${excellent}m / ${acceptable}m / ${hardMax}m, boundary=${allowBoundary}, pinFallback=${pinFallback})`,
        });
        await logAudit(req, "CONFIG", "GLOBAL_POLICY", "UPDATE", null, updated, version);
        return res.status(200).json({ message: "Geography policy updated", policy: updated, configVersion: version });
    } catch (error: any) {
        return handleDistrictError(res, error);
    }
};
