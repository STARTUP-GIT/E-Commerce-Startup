import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { ConfigurationVersionService } from "../../../location-platform/config/ConfigurationVersionService.js";
import {
    doGeoJsonPolygonsOverlap,
    isPostGisAvailable,
    validatePolygonGeometry,
} from "../../../location-platform/spatial/SpatialGeometryEngine.js";
import {
    assertCanAssignRegionScope,
    assertRegionAccess,
    canAccessDistrictSync,
    canAccessLocalitySync,
    canAccessServiceAreaSync,
    canAccessStateSync,
    canAccessTownSync,
    formatRegionScopeLabel,
    getEffectiveRegionAccess,
    RegionPermissionError,
    type RegionRoleType,
    type RegionScopeLevel,
} from "../services/regionScopeService.js";
import { updateAccuracyPolicy } from "./districtDetailController.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { normalizeTextKey } from "../../../services/location/locationRequest.service.js";
import { KarnatakaMasterDataImportService } from "../../../location-platform/master-data/KarnatakaMasterDataImportService.js";
import { IndiaMasterDataImportService } from "../../../location-platform/master-data/IndiaMasterDataImportService.js";

function handleError(res: Response, error: any) {
    if (error instanceof RegionPermissionError) {
        return res.status(error.statusCode).json({ message: error.message, code: error.code });
    }
    console.error("[GeographyController]", error);
    return res.status(500).json({ message: error?.message || "Internal Server Error" });
}

async function recordGeographyAudit(
    req: Request,
    entityType: string,
    entityId: string,
    action: string,
    previousValues: any,
    newValues: any,
    regionScope: string,
    configurationVersion?: number
) {
    try {
        const adminId = (req as any).adminId || null;
        let adminEmail: string | null = null;
        let adminName: string | null = null;
        if (adminId) {
            const admin = await prisma.admin.findUnique({
                where: { id: adminId },
                select: { email: true, firstName: true, lastName: true },
            });
            if (admin) {
                adminEmail = admin.email;
                adminName = `${admin.firstName} ${admin.lastName || ""}`.trim();
            }
        }
        await (prisma.locationAuditLog as any).create({
            data: {
                adminId,
                adminEmail,
                adminName,
                entityType,
                entityId,
                action,
                previousValues: previousValues ? JSON.parse(JSON.stringify(previousValues)) : null,
                newValues: newValues ? JSON.parse(JSON.stringify(newValues)) : null,
                regionScope,
                reason: typeof req.body?.reason === "string" ? req.body.reason.trim() : null,
                ...(configurationVersion !== undefined ? { configurationVersion } : {}),
            },
        });
    } catch {
        // Non-blocking audit
    }
}

/**
 * GET /api/admin/geography/overview
 * Real backend operational metrics scoped to the authenticated admin's authorized regions.
 */
export const getGeographyOverview = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);

        const [
            states,
            districts,
            towns,
            localities,
            serviceAreas,
            geometries,
            pincodes,
            pendingRequests,
            recentLogs,
            recentAuditTotal,
            failingLocationChecks,
            totalLocationChecks,
            configVersion,
            policy,
            postgisEnabled,
        ] = await Promise.all([
            prisma.state.findMany({ orderBy: { name: "asc" } }),
            prisma.city.findMany({ orderBy: { name: "asc" } }),
            prisma.cityTown.findMany(),
            (prisma as any).locality?.findMany ? (prisma as any).locality.findMany() : Promise.resolve([]),
            prisma.serviceArea.findMany(),
            (prisma as any).serviceAreaGeometry?.findMany ? (prisma as any).serviceAreaGeometry.findMany() : Promise.resolve([]),
            (prisma as any).pincode?.findMany ? (prisma as any).pincode.findMany() : Promise.resolve([]),
            prisma.locationRequest.findMany({
                where: { status: { in: ["PENDING", "REVIEWED"] } },
                orderBy: [{ occurrenceCount: "desc" }, { lastRequestedAt: "desc" }],
            }),
            prisma.locationAuditLog.findMany({
                orderBy: { createdAt: "desc" },
                take: 15,
            }),
            prisma.locationAuditLog.count({
                where: { createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
            }).catch(() => 0),
            (prisma as any).locationDiagnosticLog?.count
                ? (prisma as any).locationDiagnosticLog
                      .count({
                          where: {
                              createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
                              serviceabilityStatus: {
                                  in: [
                                      "DISABLED",
                                      "UNCONFIGURED",
                                      "SERVICEABILITY_CHECK_FAILED",
                                      "LOCATION_UNAVAILABLE",
                                      "LOCATION_VERIFICATION_REQUIRED",
                                  ],
                              },
                          },
                      })
                      .catch(() => 0)
                : Promise.resolve(0),
            (prisma as any).locationDiagnosticLog?.count
                ? (prisma as any).locationDiagnosticLog
                      .count({ where: { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
                      .catch(() => 0)
                : Promise.resolve(0),
            ConfigurationVersionService.getVersion(),
            ConfigurationVersionService.getPolicy(),
            isPostGisAvailable().catch(() => false),
        ]);

        const districtStateMap = new Map(districts.map((d) => [d.id, d.state]));
        const districtNameMap = new Map(districts.map((d) => [d.name.toLowerCase(), d]));

        const visibleStates = states.filter(
            (s) =>
                canAccessStateSync(access, s) ||
                access.scopes.some((sc) => sc.stateName?.toLowerCase() === s.name.toLowerCase())
        );
        const visibleDistricts = districts.filter(
            (d) =>
                canAccessDistrictSync(access, { id: d.id, state: d.state }) ||
                access.scopes.some((sc) => sc.districtId === d.id)
        );
        const visibleTowns = towns.filter(
            (t) =>
                canAccessTownSync(access, {
                    id: t.id,
                    districtId: t.districtId,
                    stateName: districtStateMap.get(t.districtId) || null,
                }) ||
                access.scopes.some((sc) => (sc.scopeLevel === "LOCALITY" || sc.scopeLevel === "SERVICE_AREA") && sc.townId === t.id)
        );
        const visibleLocalities = localities.filter(
            (l: any) =>
                canAccessLocalitySync(access, {
                    id: l.id,
                    cityTownId: l.cityTownId,
                    districtId: l.districtId,
                    stateName: districtStateMap.get(l.districtId) || null,
                }) ||
                access.scopes.some((sc) => sc.scopeLevel === "SERVICE_AREA" && sc.localityId === l.id)
        );
        const visibleAreas = serviceAreas.filter((a) =>
            canAccessServiceAreaSync(access, {
                id: a.id,
                localityId: a.localityId,
                cityTownId: a.cityTownId,
                districtId: a.districtId,
                stateName: districtStateMap.get(a.districtId) || null,
            })
        );
        const visibleAreaIds = new Set(visibleAreas.map((a) => a.id));
        const visibleGeometries = geometries.filter((g: any) => visibleAreaIds.has(g.serviceAreaId));
        const visibleDistrictIds = new Set(visibleDistricts.map((d) => d.id));

        const uniquePins = new Set<string>();
        for (const a of visibleAreas) {
            for (const p of a.postalCodes || []) {
                if (p) uniquePins.add(String(p).trim());
            }
        }
        for (const p of pincodes) {
            if (!p.districtId || visibleDistrictIds.has(p.districtId) || access.isGlobal) {
                uniquePins.add(p.code);
            }
        }

        const visibleRequests = pendingRequests.filter((r) => {
            if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
            const dRow = r.district ? districtNameMap.get(r.district.toLowerCase()) : null;
            return access.scopes.some(
                (s) =>
                    (s.stateName && r.state && s.stateName.toLowerCase() === r.state.toLowerCase()) ||
                    (dRow && s.districtId === dRow.id)
            );
        });

        const stateActiveMap = new Map(states.map((s) => [s.name.toLowerCase(), s.isActive]));
        const districtMap = new Map(districts.map((d) => [d.id, d]));
        const townMap = new Map(towns.map((t) => [t.id, t]));
        const locMap = new Map<string, any>(localities.map((l: any) => [l.id, l]));
        const geomByAreaMap = new Map<string, any[]>();
        for (const g of visibleGeometries) {
            const arr = geomByAreaMap.get(g.serviceAreaId) || [];
            arr.push(g);
            geomByAreaMap.set(g.serviceAreaId, arr);
        }

        const isDistrictEffective = (d: any) =>
            Boolean((stateActiveMap.get(d.state.toLowerCase()) ?? true) && d.isActive && !d.maintenanceMode && d.launchStatus === "LAUNCHED");
        const isTownOperational = (t: any) =>
            Boolean(t && t.isActive && t.launchStatus !== "COMING_SOON" && t.launchStatus !== "PLANNED" && t.launchStatus !== "MAINTENANCE");

        const districtCountByState = new Map<string, number>();
        for (const d of visibleDistricts) {
            const k = d.state.toLowerCase();
            districtCountByState.set(k, (districtCountByState.get(k) || 0) + 1);
        }
        const statesWithDistricts = visibleStates.filter((s) => (districtCountByState.get(s.name.toLowerCase()) || 0) > 0);

        let effectiveActiveAreas = 0;
        let disabledAreas = 0;
        let areasWithoutPolygons = 0;
        for (const a of visibleAreas) {
            const dist = districtMap.get(a.districtId);
            const dActive = dist ? isDistrictEffective(dist) : false;
            const tActive = a.cityTownId ? isTownOperational(townMap.get(a.cityTownId)) : true;
            const lActive = a.localityId ? Boolean(locMap.get(a.localityId)?.isActive) : true;

            const geoms = geomByAreaMap.get(a.id) || [];
            const pubGeoms = geoms.filter((g: any) => !g.isDraft);
            const hasLegacyPoly = Boolean(a.polygonGeoJson || (a.boundaries as any)?.geoJson || (a.boundaries as any)?.polygon);
            const hasPublishedPoly = pubGeoms.length > 0 || hasLegacyPoly;
            const hasActivePoly = pubGeoms.length > 0 ? pubGeoms.some((g: any) => g.isActive !== false) : hasLegacyPoly;

            if (!hasPublishedPoly) {
                areasWithoutPolygons++;
            }
            if (dActive && tActive && lActive && a.isActive && hasActivePoly) {
                effectiveActiveAreas++;
            } else {
                disabledAreas++;
            }
        }

        const effectiveActiveTowns = visibleTowns.filter((t) => {
            const d = districtMap.get(t.districtId);
            return Boolean(d && isDistrictEffective(d) && isTownOperational(t));
        }).length;

        const effectiveActiveLocalities = visibleLocalities.filter((l: any) => {
            const d = districtMap.get(l.districtId);
            const t = l.cityTownId ? townMap.get(l.cityTownId) : null;
            return Boolean(d && isDistrictEffective(d) && (!t || isTownOperational(t)) && l.isActive);
        }).length;

        const effectiveActiveDistricts = visibleDistricts.filter(isDistrictEffective).length;

        return res.status(200).json({
            indiaSummary: {
                totalStatesAndUts: visibleStates.length,
                statesCount: visibleStates.filter((s: any) => (s.stateType || "STATE") === "STATE").length,
                unionTerritoriesCount: visibleStates.filter((s: any) => s.stateType === "UNION_TERRITORY").length,
                activeStatesCount: visibleStates.filter((s) => s.isActive).length,
                statesWithDistricts: statesWithDistricts.length,
            },
            metrics: {
                totalStates: visibleStates.length,
                statesWithDistricts: statesWithDistricts.length,
                emptyStatesCount: visibleStates.length - statesWithDistricts.length,
                activeStates: statesWithDistricts.filter((s) => s.isActive).length,
                totalDistricts: visibleDistricts.length,
                configuredDistricts: visibleDistricts.length,
                activeDistricts: effectiveActiveDistricts,
                disabledDistricts: visibleDistricts.length - effectiveActiveDistricts,
                totalTowns: visibleTowns.length,
                configuredTowns: visibleTowns.length,
                activeTowns: effectiveActiveTowns,
                totalLocalities: visibleLocalities.length,
                configuredLocalities: visibleLocalities.length,
                activeLocalities: effectiveActiveLocalities,
                totalServiceAreas: visibleAreas.length,
                activeServiceAreas: effectiveActiveAreas,
                disabledServiceAreas: disabledAreas,
                areasWithoutPolygons,
                totalPolygons: visibleGeometries.filter((g: any) => !g.isDraft).length,
                draftPolygons: visibleGeometries.filter((g: any) => g.isDraft).length,
                pincodesCovered: uniquePins.size,
                unconfiguredRequests: visibleRequests.length,
                failingLocationChecks,
                totalLocationChecks24h: totalLocationChecks,
                recentChangesCount: recentAuditTotal || recentLogs.length,
            },
            configVersion,
            policy,
            postgisEnabled,
            recentChanges: recentLogs,
            accessSummary: {
                roleName: access.roleName,
                isSuperAdmin: access.isSuperAdmin,
                isGlobal: access.isGlobal,
                isReadOnly: access.isReadOnly,
                scopeCount: access.scopes.length,
            },
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

/**
 * POST /api/admin/geography/preview-impact
 * Computes exact configuration impact before toggling/changing a State, District, Town, Locality, or ServiceArea.
 */
export const previewConfigurationImpact = async (req: Request, res: Response) => {
    try {
        const { entityType, entityId, targetIsActive, bulkApplyToChildren } = req.body ?? {};
        const type = String(entityType || "").toUpperCase();
        if (!entityId || !["STATE", "DISTRICT", "TOWN", "LOCALITY", "SERVICE_AREA"].includes(type)) {
            return res.status(400).json({ message: "Valid entityType and entityId are required." });
        }

        const willEnable = Boolean(targetIsActive);

        if (type === "STATE") {
            const state = await prisma.state.findUnique({ where: { id: entityId } });
            if (!state) return res.status(404).json({ message: "State not found" });
            await assertRegionAccess((req as any).adminId, { stateId: state.id, stateName: state.name }, "READ");

            const districts = await prisma.city.findMany({
                where: { state: { equals: state.name, mode: "insensitive" } },
                include: {
                    cityTowns: { select: { id: true, name: true, isActive: true } },
                    serviceAreas: { select: { id: true, name: true, isActive: true } },
                },
            });

            const enabledDistricts = districts.filter((d) => d.isActive);
            const enabledAreas = districts.flatMap((d) => d.serviceAreas.filter((a) => a.isActive));
            const disabledAreas = districts.flatMap((d) => d.serviceAreas.filter((a) => !a.isActive));

            return res.status(200).json({
                entityType: "STATE",
                entityId: state.id,
                entityName: state.name,
                currentIsActive: state.isActive,
                targetIsActive: willEnable,
                broadImpact: districts.length > 0,
                summary: willEnable
                    ? `Enabling ${state.name} restores effective availability for ${enabledDistricts.length} configured-enabled district(s) and ${enabledAreas.length} enabled service area(s), while ${disabledAreas.length} disabled area(s) stay disabled.`
                    : `Disabling ${state.name} will immediately suspend effective serviceability across all ${districts.length} district(s) and ${enabledAreas.length} active service area(s). Child toggle settings remain preserved.`,
                affectedCounts: {
                    districts: districts.length,
                    towns: districts.reduce((s, d) => s + d.cityTowns.length, 0),
                    serviceAreasAffected: enabledAreas.length,
                    preservedDisabledChildren: disabledAreas.length,
                },
                preservedChildrenNotice: "Child district, town, locality, and service-area preferences are preserved and never overwritten.",
                serviceabilityDecisionsWillChange: enabledAreas.length > 0 && state.isActive !== willEnable,
            });
        }

        if (type === "DISTRICT") {
            const district = await prisma.city.findUnique({
                where: { id: entityId },
                include: {
                    cityTowns: true,
                    localities: true,
                    serviceAreas: true,
                },
            });
            if (!district) return res.status(404).json({ message: "District not found" });
            await assertRegionAccess((req as any).adminId, { districtId: district.id, stateName: district.state }, "READ");

            const enabledAreas = district.serviceAreas.filter((a) => a.isActive);
            const disabledAreas = district.serviceAreas.filter((a) => !a.isActive);

            return res.status(200).json({
                entityType: "DISTRICT",
                entityId: district.id,
                entityName: district.displayName || district.name,
                currentIsActive: district.isActive,
                targetIsActive: willEnable,
                broadImpact: district.serviceAreas.length > 0,
                summary: bulkApplyToChildren
                    ? `Bulk update will set ALL ${district.cityTowns.length} town(s) and ${district.serviceAreas.length} service area(s) in ${district.name} to ${willEnable ? "ENABLED" : "DISABLED"}.`
                    : willEnable
                    ? `Enabling ${district.name} activates ${enabledAreas.length} configured-enabled service area(s); ${disabledAreas.length} disabled area(s) remain OFF.`
                    : `Disabling ${district.name} suspends effective delivery across ${enabledAreas.length} active service area(s). Individual child toggles stay preserved.`,
                affectedCounts: {
                    towns: district.cityTowns.length,
                    localities: district.localities.length,
                    serviceAreasAffected: bulkApplyToChildren ? district.serviceAreas.length : enabledAreas.length,
                    preservedDisabledChildren: bulkApplyToChildren ? 0 : disabledAreas.length,
                },
                preservedChildrenNotice: bulkApplyToChildren
                    ? "Warning: bulkApplyToChildren is enabled and will overwrite child settings."
                    : "Individual town, locality, and service-area settings will remain untouched.",
                serviceabilityDecisionsWillChange: enabledAreas.length > 0 && district.isActive !== willEnable,
            });
        }

        if (type === "TOWN") {
            const town = await prisma.cityTown.findUnique({
                where: { id: entityId },
                include: { serviceAreas: true, localities: true },
            });
            if (!town) return res.status(404).json({ message: "Town not found" });
            await assertRegionAccess((req as any).adminId, { districtId: town.districtId, townId: town.id }, "READ");
            const enabledAreas = town.serviceAreas.filter((a) => a.isActive);
            const disabledAreas = town.serviceAreas.filter((a) => !a.isActive);

            return res.status(200).json({
                entityType: "TOWN",
                entityId: town.id,
                entityName: town.displayName || town.name,
                currentIsActive: town.isActive,
                targetIsActive: willEnable,
                broadImpact: enabledAreas.length > 1,
                summary: willEnable
                    ? `Enabling ${town.name} activates ${enabledAreas.length} enabled service area(s) (if parent district & state are active); ${disabledAreas.length} disabled area(s) stay OFF.`
                    : `Disabling ${town.name} suspends ${enabledAreas.length} enabled service area(s) while preserving child settings.`,
                affectedCounts: {
                    localities: town.localities.length,
                    serviceAreasAffected: enabledAreas.length,
                    preservedDisabledChildren: disabledAreas.length,
                },
                preservedChildrenNotice: "Child locality and service-area preferences remain preserved.",
                serviceabilityDecisionsWillChange: enabledAreas.length > 0 && town.isActive !== willEnable,
            });
        }

        if (type === "LOCALITY") {
            const loc = await (prisma as any).locality.findUnique({
                where: { id: entityId },
                include: { serviceAreas: true },
            });
            if (!loc) return res.status(404).json({ message: "Locality not found" });
            await assertRegionAccess((req as any).adminId, { districtId: loc.districtId, localityId: loc.id }, "READ");
            const enabledAreas = (loc.serviceAreas || []).filter((a: any) => a.isActive);
            return res.status(200).json({
                entityType: "LOCALITY",
                entityId: loc.id,
                entityName: loc.displayName || loc.name,
                currentIsActive: loc.isActive,
                targetIsActive: willEnable,
                broadImpact: enabledAreas.length > 1,
                summary: willEnable
                    ? `Enabling ${loc.name} makes ${enabledAreas.length} enabled service area(s) eligible when ancestors are active.`
                    : `Disabling ${loc.name} suspends ${enabledAreas.length} child service area(s) while preserving their toggles.`,
                affectedCounts: {
                    serviceAreasAffected: enabledAreas.length,
                    preservedDisabledChildren: (loc.serviceAreas || []).length - enabledAreas.length,
                },
                preservedChildrenNotice: "Child service-area settings remain preserved.",
                serviceabilityDecisionsWillChange: enabledAreas.length > 0 && loc.isActive !== willEnable,
            });
        }

        const area = await prisma.serviceArea.findUnique({ where: { id: entityId } });
        if (!area) return res.status(404).json({ message: "Service area not found" });
        await assertRegionAccess((req as any).adminId, { districtId: area.districtId, serviceAreaId: area.id }, "READ");

        return res.status(200).json({
            entityType: "SERVICE_AREA",
            entityId: area.id,
            entityName: area.name,
            currentIsActive: area.isActive,
            targetIsActive: willEnable,
            broadImpact: false,
            summary: willEnable
                ? `Enabling ${area.name} will make its configured polygons serviceable (subject to parent state, district, town, and locality status).`
                : `Disabling ${area.name} will mark points inside its polygons as DISABLED.`,
            affectedCounts: { serviceAreasAffected: 1, preservedDisabledChildren: 0 },
            preservedChildrenNotice: "No child entities affected.",
            serviceabilityDecisionsWillChange: area.isActive !== willEnable,
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

/**
 * POST /api/admin/geography/polygons/validate
 */
export const validatePolygonPayload = async (req: Request, res: Response) => {
    try {
        const { districtId, serviceAreaId, excludeGeomId, geoJson, polygon } = req.body ?? {};
        await assertRegionAccess((req as any).adminId, { districtId, serviceAreaId }, "READ");

        const validation = validatePolygonGeometry(geoJson || polygon);
        if (!validation.valid || !validation.normalized) {
            return res.status(200).json({
                valid: false,
                errors: validation.errors,
                warnings: validation.warnings,
                overlaps: [],
            });
        }

        const overlaps: any[] = [];
        if (districtId) {
            const sagModel = (prisma as any).serviceAreaGeometry;
            if (sagModel?.findMany) {
                const rows = await sagModel.findMany({
                    where: {
                        isDraft: false,
                        serviceArea: { districtId },
                        ...(excludeGeomId ? { NOT: { id: excludeGeomId } } : {}),
                    },
                    include: { serviceArea: { select: { id: true, name: true, priority: true, isActive: true } } },
                });
                for (const r of rows || []) {
                    if (serviceAreaId && r.serviceAreaId === serviceAreaId) continue;
                    if (!r.geoJson) continue;
                    try {
                        if (doGeoJsonPolygonsOverlap(validation.normalized.geoJson, r.geoJson)) {
                            overlaps.push({
                                areaId: r.serviceAreaId,
                                areaName: r.serviceArea?.name || "Service Area",
                                geometryId: r.id,
                                priority: Number(r.priority ?? r.serviceArea?.priority ?? 0),
                                isActive: Boolean(r.isActive && r.serviceArea?.isActive),
                            });
                        }
                    } catch {
                        // ignore invalid historic row
                    }
                }
            }
        }

        return res.status(200).json({
            valid: true,
            errors: [],
            warnings: [
                ...validation.warnings,
                ...overlaps.map((o) => `Overlaps with '${o.areaName}' (priority ${o.priority})`),
            ],
            overlaps,
            normalized: validation.normalized,
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

// ─── PIN Code Management ─────────────────────────────────────────────────────

export const listPincodes = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
        const districtId = typeof req.query.districtId === "string" ? req.query.districtId.trim() : "";

        const where: any = {};
        if (districtId) where.districtId = districtId;
        if (search) {
            where.OR = [
                { code: { contains: search, mode: "insensitive" } },
                { stateName: { contains: search, mode: "insensitive" } },
            ];
        }

        const [pincodes, districts] = await Promise.all([
            (prisma as any).pincode.findMany({ where, orderBy: { code: "asc" }, take: 300 }),
            prisma.city.findMany({ select: { id: true, name: true, displayName: true, state: true } }),
        ]);

        const districtMap = new Map(districts.map((d) => [d.id, d]));
        const visible = (pincodes || [])
            .filter((p: any) => {
                if (access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)) return true;
                if (p.districtId && canAccessDistrictSync(access, { id: p.districtId, state: districtMap.get(p.districtId)?.state || p.stateName })) {
                    return true;
                }
                if (p.stateName && access.scopes.some((s) => s.scopeLevel === "STATE" && s.stateName?.toLowerCase() === p.stateName.toLowerCase())) {
                    return true;
                }
                return false;
            })
            .map((p: any) => {
                const dist = p.districtId ? districtMap.get(p.districtId) : null;
                return {
                    ...p,
                    districtName: dist ? dist.displayName || dist.name : null,
                };
            });

        return res.status(200).json({ pincodes: visible });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const upsertPincode = async (req: Request, res: Response) => {
    try {
        const { code, stateName, districtId, cityTownId, localityNames, isActive, serviceableFallback, notes } = req.body ?? {};
        const cleanCode = String(code || "").trim();
        if (!/^[1-9][0-9]{5}$/.test(cleanCode)) {
            return res.status(400).json({ message: "Valid 6-digit Indian PIN code is required." });
        }

        await assertRegionAccess((req as any).adminId, { districtId: districtId || null, stateName: stateName || null }, "WRITE");

        const parsedLocalities: string[] = Array.isArray(localityNames)
            ? localityNames.map((x: any) => String(x).trim()).filter(Boolean)
            : typeof localityNames === "string"
            ? localityNames.split(",").map((x) => x.trim()).filter(Boolean)
            : [];

        const existing = await (prisma as any).pincode.findUnique({ where: { code: cleanCode } });
        const saved = await (prisma as any).pincode.upsert({
            where: { code: cleanCode },
            update: {
                stateName: stateName !== undefined ? stateName?.trim() || null : existing?.stateName,
                districtId: districtId !== undefined ? districtId || null : existing?.districtId,
                cityTownId: cityTownId !== undefined ? cityTownId || null : existing?.cityTownId,
                localityNames: localityNames !== undefined ? parsedLocalities : existing?.localityNames || [],
                isActive: isActive !== undefined ? Boolean(isActive) : existing?.isActive ?? true,
                serviceableFallback: serviceableFallback !== undefined ? Boolean(serviceableFallback) : existing?.serviceableFallback ?? false,
                notes: notes !== undefined ? notes?.trim() || null : existing?.notes,
            },
            create: {
                code: cleanCode,
                stateName: stateName?.trim() || null,
                districtId: districtId || null,
                cityTownId: cityTownId || null,
                localityNames: parsedLocalities,
                isActive: isActive !== undefined ? Boolean(isActive) : true,
                serviceableFallback: Boolean(serviceableFallback),
                notes: notes?.trim() || null,
            },
        });

        const version = await ConfigurationVersionService.bumpVersion({
            entityType: "CONFIG",
            districtId: districtId || undefined,
            stateName: stateName || undefined,
            reason: `PIN code ${cleanCode} updated`,
        });

        await recordGeographyAudit(
            req,
            "PINCODE",
            saved.id,
            existing ? "UPDATE_PINCODE" : "CREATE_PINCODE",
            existing,
            saved,
            formatRegionScopeLabel({ scopeLevel: districtId ? "DISTRICT" : "STATE", stateName, districtId }),
            version
        );

        return res.status(existing ? 200 : 201).json({ message: "PIN code saved", pincode: saved, configurationVersion: version });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const deletePincode = async (req: Request, res: Response) => {
    try {
        const id = String(req.params.id);
        const existing = await (prisma as any).pincode.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "PIN code not found" });

        await assertRegionAccess((req as any).adminId, { districtId: existing.districtId, stateName: existing.stateName }, "WRITE");
        await (prisma as any).pincode.delete({ where: { id } });

        const version = await ConfigurationVersionService.bumpVersion({
            entityType: "CONFIG",
            reason: `PIN code ${existing.code} deleted`,
        });
        await recordGeographyAudit(req, "PINCODE", id, "DELETE_PINCODE", existing, null, existing.stateName || "GLOBAL", version);

        return res.status(200).json({ message: "PIN code deleted", configurationVersion: version });
    } catch (error: any) {
        return handleError(res, error);
    }
};

// ─── Global / Scoped Geography Audit History ─────────────────────────────────

export const listGeographyAuditLogs = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const { entityType, action, search, regionScope, limit = "100" } = req.query as Record<string, string>;

        const where: any = {};
        if (entityType) where.entityType = entityType.toUpperCase();
        if (action) where.action = { contains: action.trim(), mode: "insensitive" };
        if (regionScope) where.regionScope = { contains: regionScope.trim(), mode: "insensitive" };
        if (search) {
            const q = search.trim();
            where.OR = [
                { adminEmail: { contains: q, mode: "insensitive" } },
                { adminName: { contains: q, mode: "insensitive" } },
                { entityId: { contains: q, mode: "insensitive" } },
                { action: { contains: q, mode: "insensitive" } },
                { regionScope: { contains: q, mode: "insensitive" } },
                { reason: { contains: q, mode: "insensitive" } },
            ];
        }

        const take = Math.min(250, Math.max(1, Number(limit) || 100));
        const logs = await (prisma.locationAuditLog as any).findMany({
            where,
            orderBy: { createdAt: "desc" },
            take,
        });

        // Filter non-global admins to logs touching their scoped entity IDs or state names
        const scopedIds = new Set(
            access.scopes.flatMap((s) => [s.stateId, s.districtId, s.townId, s.localityId, s.serviceAreaId].filter(Boolean) as string[])
        );
        const scopedStateNames = access.scopes.map((s) => s.stateName?.toLowerCase()).filter(Boolean) as string[];

        const filtered = access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)
            ? logs
            : logs.filter((l: any) => {
                  if (scopedIds.has(l.entityId)) return true;
                  const scopeStr = String(l.regionScope || "").toLowerCase();
                  return scopedStateNames.some((st) => scopeStr.includes(st));
              });

        return res.status(200).json({ logs: filtered });
    } catch (error: any) {
        return handleError(res, error);
    }
};

// ─── Unified Master Geography Table (Searchable, Filterable, Paginated) ──────

export const getMasterGeographyTable = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const {
            search = "",
            entityType = "ALL",
            state = "",
            districtId = "",
            enabledStatus = "ALL",
            configuredStatus = "ALL",
            effectiveServiceability = "ALL",
            includeEmptyStates = "false",
            sortBy = "entityType",
            sortOrder = "asc",
            page = "1",
            limit = "25",
        } = req.query as Record<string, string>;

        const [states, districts, towns, localities, serviceAreas, geometries] = await Promise.all([
            prisma.state.findMany({ orderBy: { name: "asc" } }),
            prisma.city.findMany({ orderBy: { name: "asc" } }),
            prisma.cityTown.findMany({ orderBy: { name: "asc" } }),
            (prisma as any).locality?.findMany ? (prisma as any).locality.findMany({ orderBy: { name: "asc" } }) : Promise.resolve([]),
            prisma.serviceArea.findMany({ orderBy: { name: "asc" } }),
            (prisma as any).serviceAreaGeometry?.findMany ? (prisma as any).serviceAreaGeometry.findMany() : Promise.resolve([]),
        ]);

        const stateMap = new Map(states.map((s) => [s.name.toLowerCase(), s]));
        const districtMap = new Map(districts.map((d) => [d.id, d]));
        const townMap = new Map(towns.map((t) => [t.id, t]));
        const localityMap = new Map<string, any>(localities.map((l: any) => [l.id, l]));

        const geomByArea = new Map<string, any[]>();
        for (const g of geometries || []) {
            const arr = geomByArea.get(g.serviceAreaId) || [];
            arr.push(g);
            geomByArea.set(g.serviceAreaId, arr);
        }

        const isDistrictEffective = (d: any) => {
            const st = stateMap.get(d.state.toLowerCase());
            const stActive = st ? st.isActive : true;
            return Boolean(stActive && d.isActive && !d.maintenanceMode && d.launchStatus === "LAUNCHED");
        };
        const isTownOperational = (t: any) =>
            Boolean(t && t.isActive && t.launchStatus !== "COMING_SOON" && t.launchStatus !== "PLANNED" && t.launchStatus !== "MAINTENANCE");

        const districtBlockReason = (d: any): string | null => {
            const st = stateMap.get(d.state.toLowerCase());
            if (st && !st.isActive) return "DISABLED_BY_STATE";
            if (!d.isActive) return "DISABLED_BY_DISTRICT";
            if (d.maintenanceMode || d.launchStatus === "MAINTENANCE") return "DISTRICT_MAINTENANCE";
            if (d.launchStatus === "COMING_SOON" || d.launchStatus === "PLANNED") return "DISTRICT_COMING_SOON";
            return null;
        };

        type MasterRow = {
            id: string;
            name: string;
            displayName: string;
            entityType: "STATE" | "DISTRICT" | "TOWN" | "LOCALITY" | "SERVICE_AREA";
            parentId: string | null;
            parentName: string | null;
            stateId: string | null;
            stateName: string | null;
            districtId: string | null;
            districtName: string | null;
            townId: string | null;
            townName: string | null;
            localityId: string | null;
            localityName: string | null;
            configuredStatus: "ENABLED" | "DISABLED";
            configuredIsActive: boolean;
            isConfiguredRecord: boolean;
            effectiveStatus: "SERVICEABLE" | "DISABLED" | "UNCONFIGURED" | "DRAFT_ONLY";
            effectiveIsActive: boolean;
            effectiveReason: string;
            childCount: number;
            serviceAreasCount: number;
            activeServiceAreasCount: number;
            polygonCount: number;
            draftPolygonCount: number;
            coverageStatus: "COVERED" | "PUBLISHED_DISABLED" | "DRAFT_ONLY" | "MISSING_POLYGON" | "NO_DISTRICTS" | "PARTIAL" | "N/A";
            postalCodes: string[];
            launchStatus: string | null;
            maintenanceMode: boolean;
            updatedAt: Date;
        };

        const rows: MasterRow[] = [];

        const visibleStates = states.filter(
            (s) =>
                canAccessStateSync(access, s) ||
                access.scopes.some((sc) => sc.stateName?.toLowerCase() === s.name.toLowerCase())
        );
        const visibleDistricts = districts.filter(
            (d) =>
                canAccessDistrictSync(access, { id: d.id, state: d.state }) ||
                access.scopes.some((sc) => sc.districtId === d.id)
        );
        const visibleTowns = towns.filter(
            (t) =>
                canAccessTownSync(access, {
                    id: t.id,
                    districtId: t.districtId,
                    stateName: districtMap.get(t.districtId)?.state || null,
                }) ||
                access.scopes.some((sc) => (sc.scopeLevel === "LOCALITY" || sc.scopeLevel === "SERVICE_AREA") && sc.townId === t.id)
        );
        const visibleLocalities = localities.filter(
            (l: any) =>
                canAccessLocalitySync(access, {
                    id: l.id,
                    cityTownId: l.cityTownId,
                    districtId: l.districtId,
                    stateName: districtMap.get(l.districtId)?.state || null,
                }) ||
                access.scopes.some((sc) => sc.scopeLevel === "SERVICE_AREA" && sc.localityId === l.id)
        );
        const visibleAreas = serviceAreas.filter((a) =>
            canAccessServiceAreaSync(access, {
                id: a.id,
                localityId: a.localityId,
                cityTownId: a.cityTownId,
                districtId: a.districtId,
                stateName: districtMap.get(a.districtId)?.state || null,
            })
        );

        const areaEffectiveMap = new Map<string, { effective: boolean; reason: string; pubCount: number; draftCount: number; activePolyCount: number }>();
        for (const a of visibleAreas) {
            const d = districtMap.get(a.districtId);
            const t = a.cityTownId ? townMap.get(a.cityTownId) : null;
            const l = a.localityId ? localityMap.get(a.localityId) : null;
            const geoms = geomByArea.get(a.id) || [];
            const pubGeoms = geoms.filter((g: any) => !g.isDraft);
            const draftGeoms = geoms.filter((g: any) => g.isDraft);
            const hasLegacyPoly = Boolean(a.polygonGeoJson || (a.boundaries as any)?.geoJson || (a.boundaries as any)?.polygon);
            const activePolyCount = pubGeoms.length > 0 ? pubGeoms.filter((g: any) => g.isActive !== false).length : hasLegacyPoly ? 1 : 0;
            const pubCount = pubGeoms.length > 0 ? pubGeoms.length : hasLegacyPoly ? 1 : 0;

            let reason = d ? districtBlockReason(d) || "ENABLED" : "UNCONFIGURED_DISTRICT";
            if (reason === "ENABLED") {
                if (t && !t.isActive) reason = "DISABLED_BY_TOWN";
                else if (t && t.launchStatus === "MAINTENANCE") reason = "TOWN_MAINTENANCE";
                else if (t && (t.launchStatus === "COMING_SOON" || t.launchStatus === "PLANNED")) reason = "TOWN_COMING_SOON";
                else if (l && !l.isActive) reason = "DISABLED_BY_LOCALITY";
                else if (!a.isActive) reason = "DISABLED_BY_SERVICE_AREA";
                else if (pubCount === 0 && draftGeoms.length === 0) reason = "MISSING_POLYGON";
                else if (pubCount === 0) reason = "DRAFT_POLYGON_UNPUBLISHED";
                else if (activePolyCount === 0) reason = "DISABLED_BY_POLYGON_GEOMETRY";
            }
            areaEffectiveMap.set(a.id, {
                effective: reason === "ENABLED",
                reason,
                pubCount,
                draftCount: draftGeoms.length,
                activePolyCount,
            });
        }

        const showEmptyStates = includeEmptyStates === "true";

        for (const s of visibleStates) {
            const stDistricts = visibleDistricts.filter((d) => d.state.toLowerCase() === s.name.toLowerCase());
            if (!showEmptyStates && stDistricts.length === 0 && !search.trim()) continue;
            const stAreas = visibleAreas.filter((a) => districtMap.get(a.districtId)?.state.toLowerCase() === s.name.toLowerCase());
            const activeAreasCount = stAreas.filter((a) => areaEffectiveMap.get(a.id)?.effective).length;
            const hasConfigured = stDistricts.length > 0;
            const effectiveOk = s.isActive && stDistricts.some((d) => isDistrictEffective(d));
            rows.push({
                id: s.id,
                name: s.name,
                displayName: s.name,
                entityType: "STATE",
                parentId: null,
                parentName: "India",
                stateId: s.id,
                stateName: s.name,
                districtId: null,
                districtName: null,
                townId: null,
                townName: null,
                localityId: null,
                localityName: null,
                configuredStatus: s.isActive ? "ENABLED" : "DISABLED",
                configuredIsActive: s.isActive,
                isConfiguredRecord: hasConfigured,
                effectiveStatus: !hasConfigured ? "UNCONFIGURED" : effectiveOk ? "SERVICEABLE" : "DISABLED",
                effectiveIsActive: effectiveOk,
                effectiveReason: !hasConfigured ? "NO_DISTRICTS" : !s.isActive ? "DISABLED_BY_STATE" : effectiveOk ? "ENABLED" : "NO_ACTIVE_DISTRICTS",
                childCount: stDistricts.length,
                serviceAreasCount: stAreas.length,
                activeServiceAreasCount: activeAreasCount,
                polygonCount: stAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.pubCount || 0), 0),
                draftPolygonCount: stAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.draftCount || 0), 0),
                coverageStatus: !hasConfigured ? "NO_DISTRICTS" : activeAreasCount > 0 ? "COVERED" : stAreas.length > 0 ? "PARTIAL" : "MISSING_POLYGON",
                postalCodes: [],
                launchStatus: null,
                maintenanceMode: false,
                updatedAt: s.updatedAt,
            });
        }

        for (const d of visibleDistricts) {
            const st = stateMap.get(d.state.toLowerCase()) || null;
            const dTowns = visibleTowns.filter((t) => t.districtId === d.id);
            const dAreas = visibleAreas.filter((a) => a.districtId === d.id);
            const activeAreasCount = dAreas.filter((a) => areaEffectiveMap.get(a.id)?.effective).length;
            const pubPolys = dAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.pubCount || 0), 0);
            const draftPolys = dAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.draftCount || 0), 0);
            const reason = districtBlockReason(d) || (activeAreasCount > 0 ? "ENABLED" : dAreas.length === 0 ? "NO_SERVICE_AREAS" : "NO_ACTIVE_POLYGONS");
            const effOk = isDistrictEffective(d) && activeAreasCount > 0;
            const hasConfigured = dAreas.length > 0 || dTowns.length > 0;
            rows.push({
                id: d.id,
                name: d.name,
                displayName: d.displayName || d.name,
                entityType: "DISTRICT",
                parentId: st?.id || null,
                parentName: st?.name || d.state,
                stateId: st?.id || null,
                stateName: st?.name || d.state,
                districtId: d.id,
                districtName: d.displayName || d.name,
                townId: null,
                townName: null,
                localityId: null,
                localityName: null,
                configuredStatus: d.isActive ? "ENABLED" : "DISABLED",
                configuredIsActive: d.isActive,
                isConfiguredRecord: hasConfigured,
                effectiveStatus: !isDistrictEffective(d) ? "DISABLED" : activeAreasCount > 0 ? "SERVICEABLE" : "UNCONFIGURED",
                effectiveIsActive: effOk,
                effectiveReason: reason,
                childCount: dTowns.length,
                serviceAreasCount: dAreas.length,
                activeServiceAreasCount: activeAreasCount,
                polygonCount: pubPolys,
                draftPolygonCount: draftPolys,
                coverageStatus: activeAreasCount > 0 ? "COVERED" : draftPolys > 0 ? "DRAFT_ONLY" : dAreas.length > 0 ? "MISSING_POLYGON" : "MISSING_POLYGON",
                postalCodes: Array.from(new Set(dAreas.flatMap((a) => a.postalCodes || []))),
                launchStatus: d.launchStatus,
                maintenanceMode: Boolean(d.maintenanceMode),
                updatedAt: d.updatedAt,
            });
        }

        for (const t of visibleTowns) {
            const d = districtMap.get(t.districtId);
            const st = d ? stateMap.get(d.state.toLowerCase()) || null : null;
            const tLocs = visibleLocalities.filter((l: any) => l.cityTownId === t.id);
            const tAreas = visibleAreas.filter((a) => a.cityTownId === t.id);
            const activeAreasCount = tAreas.filter((a) => areaEffectiveMap.get(a.id)?.effective).length;
            const pubPolys = tAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.pubCount || 0), 0);
            const draftPolys = tAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.draftCount || 0), 0);
            let reason = d ? districtBlockReason(d) || "ENABLED" : "UNCONFIGURED_DISTRICT";
            if (reason === "ENABLED") {
                if (!t.isActive) reason = "DISABLED_BY_TOWN";
                else if (t.launchStatus === "MAINTENANCE") reason = "TOWN_MAINTENANCE";
                else if (t.launchStatus === "COMING_SOON" || t.launchStatus === "PLANNED") reason = "TOWN_COMING_SOON";
            }
            const townLive = Boolean(d && isDistrictEffective(d) && isTownOperational(t));
            rows.push({
                id: t.id,
                name: t.name,
                displayName: t.displayName || t.name,
                entityType: "TOWN",
                parentId: d?.id || null,
                parentName: d?.displayName || d?.name || null,
                stateId: st?.id || null,
                stateName: st?.name || d?.state || null,
                districtId: d?.id || null,
                districtName: d?.displayName || d?.name || null,
                townId: t.id,
                townName: t.displayName || t.name,
                localityId: null,
                localityName: null,
                configuredStatus: t.isActive ? "ENABLED" : "DISABLED",
                configuredIsActive: t.isActive,
                isConfiguredRecord: tLocs.length > 0 || tAreas.length > 0,
                effectiveStatus: !townLive ? "DISABLED" : activeAreasCount > 0 ? "SERVICEABLE" : "UNCONFIGURED",
                effectiveIsActive: townLive && activeAreasCount > 0,
                effectiveReason: townLive && activeAreasCount === 0 ? "NO_ACTIVE_POLYGONS" : reason,
                childCount: tLocs.length,
                serviceAreasCount: tAreas.length,
                activeServiceAreasCount: activeAreasCount,
                polygonCount: pubPolys,
                draftPolygonCount: draftPolys,
                coverageStatus: activeAreasCount > 0 ? "COVERED" : draftPolys > 0 ? "DRAFT_ONLY" : "MISSING_POLYGON",
                postalCodes: Array.from(new Set(tAreas.flatMap((a) => a.postalCodes || []))),
                launchStatus: t.launchStatus,
                maintenanceMode: false,
                updatedAt: t.updatedAt,
            });
        }

        for (const l of visibleLocalities) {
            const d = districtMap.get(l.districtId);
            const st = d ? stateMap.get(d.state.toLowerCase()) || null : null;
            const t = l.cityTownId ? townMap.get(l.cityTownId) : null;
            const lAreas = visibleAreas.filter((a) => a.localityId === l.id);
            const activeAreasCount = lAreas.filter((a) => areaEffectiveMap.get(a.id)?.effective).length;
            const pubPolys = lAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.pubCount || 0), 0);
            const draftPolys = lAreas.reduce((sum, a) => sum + (areaEffectiveMap.get(a.id)?.draftCount || 0), 0);
            let reason = d ? districtBlockReason(d) || "ENABLED" : "UNCONFIGURED_DISTRICT";
            if (reason === "ENABLED") {
                if (t && !t.isActive) reason = "DISABLED_BY_TOWN";
                else if (t && t.launchStatus === "MAINTENANCE") reason = "TOWN_MAINTENANCE";
                else if (t && (t.launchStatus === "COMING_SOON" || t.launchStatus === "PLANNED")) reason = "TOWN_COMING_SOON";
                else if (!l.isActive) reason = "DISABLED_BY_LOCALITY";
            }
            const locLive = Boolean(d && isDistrictEffective(d) && (!t || isTownOperational(t)) && l.isActive);
            rows.push({
                id: l.id,
                name: l.name,
                displayName: l.displayName || l.name,
                entityType: "LOCALITY",
                parentId: t?.id || d?.id || null,
                parentName: t ? t.displayName || t.name : d?.displayName || d?.name || null,
                stateId: st?.id || null,
                stateName: st?.name || d?.state || null,
                districtId: d?.id || null,
                districtName: d?.displayName || d?.name || null,
                townId: t?.id || null,
                townName: t ? t.displayName || t.name : null,
                localityId: l.id,
                localityName: l.displayName || l.name,
                configuredStatus: l.isActive ? "ENABLED" : "DISABLED",
                configuredIsActive: l.isActive,
                isConfiguredRecord: lAreas.length > 0,
                effectiveStatus: !locLive ? "DISABLED" : activeAreasCount > 0 ? "SERVICEABLE" : "UNCONFIGURED",
                effectiveIsActive: locLive && activeAreasCount > 0,
                effectiveReason: locLive && activeAreasCount === 0 ? "NO_ACTIVE_POLYGONS" : reason,
                childCount: lAreas.length,
                serviceAreasCount: lAreas.length,
                activeServiceAreasCount: activeAreasCount,
                polygonCount: pubPolys,
                draftPolygonCount: draftPolys,
                coverageStatus: activeAreasCount > 0 ? "COVERED" : draftPolys > 0 ? "DRAFT_ONLY" : "MISSING_POLYGON",
                postalCodes: l.postalCodes || [],
                launchStatus: null,
                maintenanceMode: false,
                updatedAt: l.updatedAt,
            });
        }

        for (const a of visibleAreas) {
            const d = districtMap.get(a.districtId);
            const st = d ? stateMap.get(d.state.toLowerCase()) || null : null;
            const t = a.cityTownId ? townMap.get(a.cityTownId) : null;
            const l = a.localityId ? localityMap.get(a.localityId) : null;
            const info = areaEffectiveMap.get(a.id) || { effective: false, reason: "MISSING_POLYGON", pubCount: 0, draftCount: 0, activePolyCount: 0 };
            const coverageStatus =
                info.pubCount === 0 && info.draftCount === 0
                    ? "MISSING_POLYGON"
                    : info.pubCount === 0
                    ? "DRAFT_ONLY"
                    : info.activePolyCount > 0
                    ? "COVERED"
                    : "PUBLISHED_DISABLED";
            const effectiveStatus = info.effective
                ? "SERVICEABLE"
                : info.reason === "MISSING_POLYGON"
                ? "UNCONFIGURED"
                : info.reason === "DRAFT_POLYGON_UNPUBLISHED"
                ? "DRAFT_ONLY"
                : "DISABLED";
            rows.push({
                id: a.id,
                name: a.name,
                displayName: a.name,
                entityType: "SERVICE_AREA",
                parentId: l?.id || t?.id || d?.id || null,
                parentName: l ? l.displayName || l.name : t ? t.displayName || t.name : d?.displayName || d?.name || null,
                stateId: st?.id || null,
                stateName: st?.name || d?.state || null,
                districtId: d?.id || null,
                districtName: d?.displayName || d?.name || null,
                townId: t?.id || null,
                townName: t ? t.displayName || t.name : null,
                localityId: l?.id || null,
                localityName: l ? l.displayName || l.name : null,
                configuredStatus: a.isActive ? "ENABLED" : "DISABLED",
                configuredIsActive: a.isActive,
                isConfiguredRecord: info.pubCount > 0,
                effectiveStatus,
                effectiveIsActive: info.effective,
                effectiveReason: info.reason,
                childCount: info.pubCount + info.draftCount,
                serviceAreasCount: 1,
                activeServiceAreasCount: info.effective ? 1 : 0,
                polygonCount: info.pubCount,
                draftPolygonCount: info.draftCount,
                coverageStatus,
                postalCodes: a.postalCodes || [],
                launchStatus: null,
                maintenanceMode: false,
                updatedAt: a.updatedAt,
            });
        }

        // Apply filters
        const q = search.trim().toLowerCase();
        const typeFilter = entityType.toUpperCase();
        const stFilter = state.trim().toLowerCase();
        const distFilter = districtId.trim();
        const enFilter = enabledStatus.toUpperCase();
        const cfgFilter = configuredStatus.toUpperCase();
        const svcFilter = effectiveServiceability.toUpperCase();

        const filtered = rows.filter((r) => {
            if (typeFilter !== "ALL" && r.entityType !== typeFilter) return false;
            if (stFilter && String(r.stateName || "").toLowerCase() !== stFilter) return false;
            if (distFilter && r.districtId !== distFilter) return false;
            if (enFilter === "ENABLED" && !r.configuredIsActive) return false;
            if (enFilter === "DISABLED" && r.configuredIsActive) return false;
            if (cfgFilter === "CONFIGURED" && !r.isConfiguredRecord) return false;
            if (cfgFilter === "UNCONFIGURED" && r.isConfiguredRecord) return false;
            if (svcFilter === "SERVICEABLE" && !r.effectiveIsActive) return false;
            if (svcFilter === "UNSERVICEABLE" && r.effectiveIsActive) return false;
            if (q) {
                const haystack = [
                    r.name,
                    r.displayName,
                    r.stateName,
                    r.districtName,
                    r.townName,
                    r.localityName,
                    r.parentName,
                    ...(r.postalCodes || []),
                ]
                    .filter(Boolean)
                    .join(" ")
                    .toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });

        const typeOrder: Record<string, number> = { DISTRICT: 1, TOWN: 2, LOCALITY: 3, SERVICE_AREA: 4, STATE: 5 };
        const dir = sortOrder === "desc" ? -1 : 1;
        filtered.sort((a, b) => {
            if (sortBy === "name") return dir * a.displayName.localeCompare(b.displayName);
            if (sortBy === "effectiveStatus") return dir * a.effectiveStatus.localeCompare(b.effectiveStatus);
            if (sortBy === "childCount") return dir * (a.childCount - b.childCount);
            if (sortBy === "serviceAreasCount") return dir * (a.serviceAreasCount - b.serviceAreasCount);
            if (sortBy === "updatedAt") return dir * (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
            const typeDiff = (typeOrder[a.entityType] || 9) - (typeOrder[b.entityType] || 9);
            if (typeDiff !== 0) return dir * typeDiff;
            return a.displayName.localeCompare(b.displayName);
        });

        const pageNum = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(100, Math.max(5, Number(limit) || 25));
        const total = filtered.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const safePage = Math.min(pageNum, totalPages);
        const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            items,
            pagination: {
                total,
                page: safePage,
                limit: pageSize,
                totalPages,
            },
            summary: {
                totalMatching: total,
                statesCount: filtered.filter((r) => r.entityType === "STATE").length,
                districtsCount: filtered.filter((r) => r.entityType === "DISTRICT").length,
                townsCount: filtered.filter((r) => r.entityType === "TOWN").length,
                localitiesCount: filtered.filter((r) => r.entityType === "LOCALITY").length,
                serviceAreasCount: filtered.filter((r) => r.entityType === "SERVICE_AREA").length,
            },
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

// ─── Geography Settings ──────────────────────────────────────────────────────

export const getGeographySettings = async (req: Request, res: Response) => {
    try {
        await getEffectiveRegionAccess((req as any).adminId);
        const [policy, activeVersion] = await Promise.all([
            ConfigurationVersionService.getPolicy(),
            ConfigurationVersionService.getVersion(),
        ]);
        return res.status(200).json({ policy, activeVersion });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const updateGeographySettings = updateAccuracyPolicy;

// ─── Region-Wise Administrator Permissions ───────────────────────────────────

export const getMyRegionPermissions = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        return res.status(200).json(access);
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const listAssignableAdmins = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        if (!access.isSuperAdmin && !access.canManagePermissionsGlobal && !access.scopes.some((s) => s.canManagePermissions || s.canRead)) {
            return res.status(403).json({ message: "Permission denied" });
        }
        const admins = await prisma.admin.findMany({
            where: { isActive: true },
            select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
                role: true,
                isSuperAdmin: true,
                adminRole: { select: { id: true, name: true, displayName: true } },
            },
            orderBy: { email: "asc" },
        });
        return res.status(200).json({ admins });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const listRegionPermissions = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const rawScopes = await (prisma as any).adminRegionScope.findMany({
            include: {
                admin: {
                    select: {
                        id: true,
                        email: true,
                        firstName: true,
                        lastName: true,
                        role: true,
                        isSuperAdmin: true,
                        adminRole: { select: { name: true, displayName: true } },
                    },
                },
            },
            orderBy: { createdAt: "desc" },
        });

        const visible =
            access.isSuperAdmin || (access.isGlobal && access.canReadGlobal)
                ? rawScopes
                : rawScopes.filter((sc: any) =>
                      access.scopes.some(
                          (my) =>
                              (my.stateName && sc.stateName && my.stateName.toLowerCase() === sc.stateName.toLowerCase()) ||
                              (my.districtId && sc.districtId && my.districtId === sc.districtId) ||
                              sc.adminId === access.adminId
                      )
                  );

        return res.status(200).json({ assignments: visible });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const assignRegionPermission = async (req: Request, res: Response) => {
    try {
        const actorAdminId = (req as any).adminId as string;
        const {
            adminId,
            scopeLevel,
            regionRole,
            stateId,
            stateName,
            districtId,
            townId,
            localityId,
            serviceAreaId,
            canRead = true,
            canWrite = false,
            canPublish = false,
            canManagePermissions = false,
            reason,
        } = req.body ?? {};

        if (!adminId) return res.status(400).json({ message: "Target adminId is required." });

        const normLevel = String(scopeLevel || "DISTRICT").toUpperCase() as RegionScopeLevel;
        const normRole = String(regionRole || "DISTRICT_ADMIN").toUpperCase() as RegionRoleType;

        await assertCanAssignRegionScope(actorAdminId, {
            targetAdminId: adminId,
            scopeLevel: normLevel,
            regionRole: normRole,
            stateId,
            stateName,
            districtId,
            townId,
            localityId,
            serviceAreaId,
            canManagePermissions: Boolean(canManagePermissions),
        });

        const targetAdmin = await prisma.admin.findUnique({ where: { id: adminId }, select: { id: true, email: true } });
        if (!targetAdmin) return res.status(404).json({ message: "Target administrator not found." });

        const isAuditor = normRole === "GEOGRAPHY_AUDITOR";
        const resolvedStateName = stateName || (districtId ? (await prisma.city.findUnique({ where: { id: districtId }, select: { state: true } }))?.state : null) || null;

        const created = await (prisma as any).adminRegionScope.create({
            data: {
                adminId,
                scopeLevel: normLevel,
                regionRole: normRole,
                stateId: stateId || null,
                stateName: resolvedStateName,
                districtId: districtId || null,
                townId: townId || null,
                localityId: localityId || null,
                serviceAreaId: serviceAreaId || null,
                canRead: Boolean(canRead),
                canWrite: isAuditor ? false : Boolean(canWrite),
                canPublish: isAuditor ? false : Boolean(canPublish),
                canManagePermissions: isAuditor ? false : Boolean(canManagePermissions),
                isActive: true,
                assignedByAdminId: actorAdminId,
                reason: typeof reason === "string" ? reason.trim() : null,
            },
            include: {
                admin: { select: { id: true, email: true, firstName: true, lastName: true } },
            },
        });

        await recordGeographyAudit(
            req,
            "REGION_PERMISSION",
            created.id,
            "GRANT_REGION_PERMISSION",
            null,
            { ...created, targetEmail: targetAdmin.email },
            formatRegionScopeLabel({ scopeLevel: normLevel, stateName: resolvedStateName, districtId, townId, localityId, serviceAreaId })
        );

        return res.status(201).json({ message: "Region permission assigned.", assignment: created });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const updateRegionPermission = async (req: Request, res: Response) => {
    try {
        const actorAdminId = (req as any).adminId as string;
        const id = String(req.params.id);
        const existing = await (prisma as any).adminRegionScope.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "Region permission assignment not found." });

        const normLevel = String(req.body?.scopeLevel || existing.scopeLevel).toUpperCase() as RegionScopeLevel;
        const normRole = String(req.body?.regionRole || existing.regionRole).toUpperCase() as RegionRoleType;

        await assertCanAssignRegionScope(actorAdminId, {
            targetAdminId: existing.adminId,
            scopeLevel: normLevel,
            regionRole: normRole,
            stateId: req.body?.stateId ?? existing.stateId,
            stateName: req.body?.stateName ?? existing.stateName,
            districtId: req.body?.districtId ?? existing.districtId,
            townId: req.body?.townId ?? existing.townId,
            localityId: req.body?.localityId ?? existing.localityId,
            serviceAreaId: req.body?.serviceAreaId ?? existing.serviceAreaId,
            canManagePermissions: req.body?.canManagePermissions ?? existing.canManagePermissions,
        });

        const isAuditor = normRole === "GEOGRAPHY_AUDITOR";
        const updated = await (prisma as any).adminRegionScope.update({
            where: { id },
            data: {
                scopeLevel: normLevel,
                regionRole: normRole,
                canRead: req.body?.canRead !== undefined ? Boolean(req.body.canRead) : existing.canRead,
                canWrite: isAuditor ? false : req.body?.canWrite !== undefined ? Boolean(req.body.canWrite) : existing.canWrite,
                canPublish: isAuditor ? false : req.body?.canPublish !== undefined ? Boolean(req.body.canPublish) : existing.canPublish,
                canManagePermissions: isAuditor
                    ? false
                    : req.body?.canManagePermissions !== undefined
                    ? Boolean(req.body.canManagePermissions)
                    : existing.canManagePermissions,
                isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : existing.isActive,
                reason: req.body?.reason !== undefined ? String(req.body.reason || "").trim() || null : existing.reason,
            },
        });

        await recordGeographyAudit(
            req,
            "REGION_PERMISSION",
            id,
            "UPDATE_REGION_PERMISSION",
            existing,
            updated,
            formatRegionScopeLabel(updated)
        );

        return res.status(200).json({ message: "Region permission updated.", assignment: updated });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const revokeRegionPermission = async (req: Request, res: Response) => {
    try {
        const actorAdminId = (req as any).adminId as string;
        const id = String(req.params.id);
        const existing = await (prisma as any).adminRegionScope.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ message: "Region permission assignment not found." });

        await assertCanAssignRegionScope(actorAdminId, {
            targetAdminId: existing.adminId,
            scopeLevel: existing.scopeLevel,
            regionRole: existing.regionRole,
            stateId: existing.stateId,
            stateName: existing.stateName,
            districtId: existing.districtId,
            townId: existing.townId,
            localityId: existing.localityId,
            serviceAreaId: existing.serviceAreaId,
        });

        await (prisma as any).adminRegionScope.delete({ where: { id } });
        await recordGeographyAudit(
            req,
            "REGION_PERMISSION",
            id,
            "REVOKE_REGION_PERMISSION",
            existing,
            null,
            formatRegionScopeLabel(existing)
        );

        return res.status(200).json({ message: "Region permission revoked." });
    } catch (error: any) {
        return handleError(res, error);
    }
};

// ─── District-Wise Bifurcation Summary & Global Search ──────────────────────

export const getDistrictsSummary = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const rawState = String(req.query.state || "").trim();
        const isAllStates = !rawState || rawState.toUpperCase() === "ALL" || rawState.toUpperCase() === "INDIA";
        const stateFilter = isAllStates ? "ALL" : rawState;
        const search = String(req.query.search || "").trim().toLowerCase();
        const coverageFilter = String(req.query.coverage || "ALL").toUpperCase();
        const statusFilter = String(req.query.status || "ALL").toUpperCase();
        const sortBy = String(req.query.sortBy || "name");
        const sortDir = String(req.query.sortDir || "asc").toLowerCase() === "desc" ? -1 : 1;
        const page = Math.max(1, Number(req.query.page || 1));
        const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));

        const [allStates, districts] = await Promise.all([
            prisma.state.findMany({ select: { id: true, name: true, isActive: true } }),
            prisma.city.findMany({
                ...(isAllStates ? {} : { where: { state: { equals: stateFilter, mode: "insensitive" } } }),
                include: {
                    subdivisions: { select: { id: true, name: true, displayName: true, lgdCode: true, isActive: true } },
                    cityTowns: {
                        select: {
                            id: true,
                            name: true,
                            displayName: true,
                            subdivisionId: true,
                            settlementType: true,
                            isActive: true,
                            launchStatus: true,
                        },
                    },
                    localities: {
                        select: {
                            id: true,
                            name: true,
                            displayName: true,
                            cityTownId: true,
                            subdivisionId: true,
                            postalCodes: true,
                            isActive: true,
                            isVerified: true,
                            verificationStatus: true,
                        },
                    },
                    serviceAreas: {
                        include: {
                            geometries: { select: { id: true, isDraft: true, isActive: true } },
                        },
                    },
                },
                orderBy: [{ state: "asc" }, { name: "asc" }],
            }),
        ]);

        const scopedDistricts = districts.filter(
            (d: any) =>
                canAccessDistrictSync(access, { id: d.id, state: d.state }) ||
                access.scopes.some((s) => s.districtId === d.id)
        );

        const stateActiveByName = new Map(allStates.map((s) => [s.name.trim().toLowerCase(), Boolean(s.isActive)]));
        const stateRec = isAllStates ? null : allStates.find((s) => s.name.trim().toLowerCase() === stateFilter.toLowerCase());
        const isStateActive = isAllStates ? true : stateRec ? Boolean(stateRec.isActive) : true;

        const rows = scopedDistricts.map((d: any) => {
            const subdivisions = d.subdivisions || [];
            const settlements = d.cityTowns || [];
            const towns = settlements.filter((t: any) => t.settlementType !== "VILLAGE");
            const villages = settlements.filter((t: any) => t.settlementType === "VILLAGE");
            const localities = d.localities || [];
            const areas = d.serviceAreas || [];

            let publishedCoverageAreasCount = 0;
            let draftPolygonsCount = 0;
            let activeServiceAreasCount = 0;

            for (const area of areas) {
                const geoms = Array.isArray(area.geometries) ? area.geometries : [];
                const pub = geoms.filter((g: any) => !g.isDraft);
                const draft = geoms.filter((g: any) => g.isDraft);
                const hasLegacy = Boolean(area.polygonGeoJson || (area.boundaries as any)?.geoJson || (area.boundaries as any)?.polygon);
                if (pub.length > 0 || hasLegacy) publishedCoverageAreasCount++;
                if (draft.length > 0) draftPolygonsCount++;
                if (area.isActive) activeServiceAreasCount++;
            }

            const districtStateActive = stateActiveByName.get(String(d.state || "").trim().toLowerCase()) ?? true;
            const effectiveEnabled = Boolean(
                districtStateActive && d.isActive && !d.maintenanceMode && d.launchStatus === "LAUNCHED"
            );

            const coverageState =
                publishedCoverageAreasCount > 0 && effectiveEnabled
                    ? "PUBLISHED_ACTIVE"
                    : publishedCoverageAreasCount > 0
                    ? "PUBLISHED_DISABLED"
                    : draftPolygonsCount > 0
                    ? "DRAFT_ONLY"
                    : localities.length > 0
                    ? "GEOGRAPHIC_ONLY"
                    : "UNCONFIGURED";

            const searchableBlob = [
                d.name,
                d.displayName,
                d.lgdCode,
                ...subdivisions.map((s: any) => s.name),
                ...settlements.map((t: any) => t.name),
                ...localities.flatMap((l: any) => [l.name, l.displayName, ...(l.postalCodes || [])]),
            ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();

            return {
                id: d.id,
                name: d.displayName || d.name,
                canonicalName: d.name,
                state: d.state,
                lgdCode: d.lgdCode || null,
                isVerified: Boolean(d.isVerified),
                verificationStatus: d.verificationStatus || "UNVERIFIED",
                isActive: Boolean(d.isActive),
                launchStatus: d.launchStatus,
                maintenanceMode: Boolean(d.maintenanceMode),
                effectiveEnabled,
                subdivisionsCount: subdivisions.length,
                townsCount: towns.length,
                villagesCount: villages.length,
                localitiesCount: localities.length,
                verifiedLocalitiesCount: localities.filter((l: any) => l.isVerified).length,
                serviceAreasCount: areas.length,
                activeServiceAreasCount,
                publishedCoverageAreasCount,
                draftPolygonsCount,
                coverageState,
                coverageSummaryText:
                    publishedCoverageAreasCount > 0
                        ? `${publishedCoverageAreasCount} published area(s)`
                        : localities.length > 0
                        ? "Geographic master data added — coverage not configured"
                        : "No geographic children yet",
                updatedAt: d.updatedAt,
                _searchableBlob: searchableBlob,
            };
        });

        // Summary KPI totals across all scoped districts in state
        const summary = {
            state: stateFilter,
            stateActive: isStateActive,
            totalDistricts: rows.length,
            configuredDistricts: rows.filter((r: any) => r.effectiveEnabled).length,
            subdivisionsCount: rows.reduce((acc: number, r: any) => acc + r.subdivisionsCount, 0),
            townsCount: rows.reduce((acc: number, r: any) => acc + r.townsCount, 0),
            villagesCount: rows.reduce((acc: number, r: any) => acc + r.villagesCount, 0),
            localitiesCount: rows.reduce((acc: number, r: any) => acc + r.localitiesCount, 0),
            serviceAreasCount: rows.reduce((acc: number, r: any) => acc + r.serviceAreasCount, 0),
            publishedCoverageAreasCount: rows.reduce((acc: number, r: any) => acc + r.publishedCoverageAreasCount, 0),
        };

        let filtered = rows.filter((r: any) => {
            if (search && !r._searchableBlob.includes(search)) return false;
            if (statusFilter === "ENABLED" && !r.effectiveEnabled) return false;
            if (statusFilter === "DISABLED" && r.effectiveEnabled) return false;
            if (coverageFilter === "COVERED" && r.publishedCoverageAreasCount === 0) return false;
            if (coverageFilter === "UNCOVERED" && r.publishedCoverageAreasCount > 0) return false;
            return true;
        });

        filtered.sort((a: any, b: any) => {
            if (sortBy === "localitiesCount") return (a.localitiesCount - b.localitiesCount) * sortDir;
            if (sortBy === "subdivisionsCount") return (a.subdivisionsCount - b.subdivisionsCount) * sortDir;
            if (sortBy === "townsCount") return (a.townsCount - b.townsCount) * sortDir;
            if (sortBy === "publishedCoverageAreasCount") {
                return (a.publishedCoverageAreasCount - b.publishedCoverageAreasCount) * sortDir;
            }
            return String(a.name).localeCompare(String(b.name)) * sortDir;
        });

        const total = filtered.length;
        const paged = filtered.slice((page - 1) * limit, page * limit).map(({ _searchableBlob, ...rest }: any) => rest);

        return res.status(200).json({
            summary,
            items: paged,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            },
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const globalGeographySearch = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const q = String(req.query.q || "").trim();
        const rawState = String(req.query.state || "").trim();
        const isAllStates = !rawState || rawState.toUpperCase() === "ALL" || rawState.toUpperCase() === "INDIA";
        const stateFilter = isAllStates ? "" : rawState;
        const limit = Math.min(60, Math.max(1, Number(req.query.limit || 25)));

        if (!q) {
            return res.status(200).json({ query: "", total: 0, results: [] });
        }

        const qLower = q.toLowerCase();
        const isPinQuery = /^\d{3,6}$/.test(q);
        const stateWhere = stateFilter ? { state: { equals: stateFilter, mode: "insensitive" as const } } : {};
        const districtStateWhere = stateFilter ? { district: { state: { equals: stateFilter, mode: "insensitive" as const } } } : {};

        const [statesMatched, districts, subdivisions, towns, localities, serviceAreas] = await Promise.all([
            isAllStates
                ? prisma.state.findMany({
                      where: {
                          OR: [
                              { name: { contains: q, mode: "insensitive" } },
                              { code: { contains: q, mode: "insensitive" } } as any,
                              { lgdCode: { contains: q, mode: "insensitive" } } as any,
                          ],
                      },
                      take: limit,
                  })
                : Promise.resolve([]),
            prisma.city.findMany({
                where: {
                    ...stateWhere,
                    OR: [
                        { name: { contains: q, mode: "insensitive" } },
                        { displayName: { contains: q, mode: "insensitive" } },
                        { lgdCode: { contains: q, mode: "insensitive" } },
                    ],
                },
                take: limit,
            }),
            (prisma as any).subdivision.findMany({
                where: {
                    ...districtStateWhere,
                    OR: [
                        { name: { contains: q, mode: "insensitive" } },
                        { displayName: { contains: q, mode: "insensitive" } },
                        { lgdCode: { contains: q, mode: "insensitive" } },
                    ],
                },
                include: { district: { select: { id: true, name: true, displayName: true, state: true, isActive: true } } },
                take: limit,
            }),
            prisma.cityTown.findMany({
                where: {
                    ...districtStateWhere,
                    OR: [
                        { name: { contains: q, mode: "insensitive" } },
                        { displayName: { contains: q, mode: "insensitive" } },
                    ],
                },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true } },
                    subdivision: { select: { id: true, name: true, displayName: true, isActive: true } },
                },
                take: limit,
            }),
            (prisma as any).locality.findMany({
                where: {
                    ...districtStateWhere,
                    OR: [
                        { name: { contains: q, mode: "insensitive" } },
                        { displayName: { contains: q, mode: "insensitive" } },
                        { aliases: { has: q } },
                        ...(isPinQuery ? [{ postalCodes: { has: q } }] : []),
                    ],
                },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true } },
                    subdivision: { select: { id: true, name: true, displayName: true, isActive: true } },
                    cityTown: {
                        select: {
                            id: true,
                            name: true,
                            displayName: true,
                            isActive: true,
                            subdivision: { select: { id: true, name: true, displayName: true } },
                        },
                    },
                    serviceAreas: {
                        include: { geometries: { select: { id: true, isDraft: true, isActive: true } } },
                    },
                },
                take: limit,
            }),
            prisma.serviceArea.findMany({
                where: {
                    ...districtStateWhere,
                    OR: [
                        { name: { contains: q, mode: "insensitive" } },
                        ...(isPinQuery ? [{ postalCodes: { has: q } }] : []),
                    ],
                },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true } },
                    cityTown: {
                        select: {
                            id: true,
                            name: true,
                            displayName: true,
                            subdivision: { select: { id: true, name: true, displayName: true } },
                        },
                    },
                    locality: {
                        select: {
                            id: true,
                            name: true,
                            displayName: true,
                            subdivision: { select: { id: true, name: true, displayName: true } },
                        },
                    },
                    geometries: { select: { id: true, isDraft: true, isActive: true } },
                },
                take: limit,
            }),
        ]);

        // Also match localities whose aliases/postalCodes partially match case-insensitively if PIN prefix/alias
        const results: any[] = [];

        for (const st of statesMatched as any[]) {
            if (!canAccessStateSync(access, st)) continue;
            results.push({
                id: st.id,
                entityType: "STATE",
                name: st.name,
                code: st.code || null,
                stateType: st.stateType || "STATE",
                stateName: st.name,
                hierarchyPath: [st.name, "India"],
                isActive: Boolean(st.isActive),
                isVerified: true,
                verificationStatus: "ADMIN_APPROVED",
                coverageStatus: st.isActive ? "STATE_ENABLED" : "STATE_DISABLED",
                targetSection: "states",
            });
        }

        for (const d of districts) {
            if (!canAccessDistrictSync(access, { id: d.id, state: d.state })) continue;
            results.push({
                id: d.id,
                entityType: "DISTRICT",
                name: d.displayName || d.name,
                districtId: d.id,
                districtName: d.displayName || d.name,
                hierarchyPath: [d.displayName || d.name, d.state],
                isActive: Boolean(d.isActive),
                isVerified: Boolean(d.isVerified),
                verificationStatus: d.verificationStatus,
                coverageStatus: d.isActive ? "CONFIGURED_DISTRICT" : "GEOGRAPHIC_ONLY",
                targetSection: "overview",
            });
        }

        for (const s of subdivisions) {
            if (!s.district || !canAccessDistrictSync(access, { id: s.district.id, state: s.district.state })) continue;
            const dName = s.district.displayName || s.district.name;
            results.push({
                id: s.id,
                entityType: "SUBDIVISION",
                subType: "TALUK",
                name: s.displayName || s.name,
                districtId: s.district.id,
                districtName: dName,
                subdivisionId: s.id,
                hierarchyPath: [s.displayName || s.name, `${dName} District`, s.district.state],
                isActive: Boolean(s.isActive),
                isVerified: Boolean(s.isVerified),
                verificationStatus: s.verificationStatus,
                coverageStatus: "GEOGRAPHIC_ONLY",
                targetSection: "subdivisions",
            });
        }

        for (const t of towns) {
            if (!t.district || !canAccessTownSync(access, { id: t.id, districtId: t.district.id, stateName: t.district.state })) continue;
            const dName = t.district.displayName || t.district.name;
            const subName = t.subdivision?.displayName || t.subdivision?.name || null;
            const path = [t.displayName || t.name, ...(subName ? [subName] : []), `${dName} District`, t.district.state];
            results.push({
                id: t.id,
                entityType: t.settlementType === "VILLAGE" ? "VILLAGE" : "TOWN",
                settlementType: t.settlementType,
                name: t.displayName || t.name,
                districtId: t.district.id,
                districtName: dName,
                townId: t.id,
                subdivisionId: t.subdivisionId || null,
                hierarchyPath: path,
                isActive: Boolean(t.isActive),
                isVerified: Boolean(t.isVerified),
                verificationStatus: t.verificationStatus,
                coverageStatus: t.isActive ? "TOWN_ENABLED" : "GEOGRAPHIC_ONLY",
                targetSection: t.settlementType === "VILLAGE" ? "villages" : "towns",
            });
        }

        for (const l of localities) {
            if (!l.district || !canAccessLocalitySync(access, { id: l.id, cityTownId: l.cityTownId, districtId: l.district.id, stateName: l.district.state })) continue;
            const dName = l.district.displayName || l.district.name;
            const townName = l.cityTown?.displayName || l.cityTown?.name || null;
            const subName = l.subdivision?.displayName || l.subdivision?.name || l.cityTown?.subdivision?.displayName || l.cityTown?.subdivision?.name || null;
            const areas = l.serviceAreas || [];
            const hasPubPoly = areas.some((a: any) =>
                (Array.isArray(a.geometries) && a.geometries.some((g: any) => !g.isDraft && g.isActive !== false)) ||
                Boolean(a.polygonGeoJson)
            );
            const path = [
                l.displayName || l.name,
                ...(townName ? [townName] : []),
                ...(subName ? [subName] : []),
                `${dName} District`,
                l.district.state,
            ];
            results.push({
                id: l.id,
                entityType: "LOCALITY",
                name: l.displayName || l.name,
                districtId: l.district.id,
                districtName: dName,
                townId: l.cityTownId || null,
                townName,
                subdivisionId: l.subdivisionId || l.cityTown?.subdivision?.id || null,
                subdivisionName: subName,
                localityId: l.id,
                postalCodes: l.postalCodes || [],
                hierarchyPath: path,
                isActive: Boolean(l.isActive),
                isVerified: Boolean(l.isVerified),
                verificationStatus: l.verificationStatus,
                coverageStatus: hasPubPoly ? "PUBLISHED_ENABLED" : areas.length > 0 ? "GEOGRAPHIC_ONLY" : "NO_SERVICE_AREA",
                coverageLabel: hasPubPoly
                    ? "Delivery coverage published"
                    : "Geographic area added — delivery coverage not configured.",
                targetSection: "localities",
            });
        }

        for (const a of serviceAreas) {
            if (!a.district || !canAccessServiceAreaSync(access, { id: a.id, localityId: a.localityId, cityTownId: a.cityTownId, districtId: a.district.id, stateName: a.district.state })) continue;
            const dName = a.district.displayName || a.district.name;
            const locName = a.locality?.displayName || a.locality?.name || null;
            const townName = a.cityTown?.displayName || a.cityTown?.name || null;
            const subName = a.locality?.subdivision?.name || a.cityTown?.subdivision?.name || null;
            const hasPubPoly =
                (Array.isArray(a.geometries) && a.geometries.some((g: any) => !g.isDraft && g.isActive !== false)) ||
                Boolean(a.polygonGeoJson);
            const path = [
                a.name,
                ...(locName ? [locName] : []),
                ...(townName ? [townName] : []),
                ...(subName ? [subName] : []),
                `${dName} District`,
                a.district.state,
            ];
            results.push({
                id: a.id,
                entityType: "SERVICE_AREA",
                name: a.name,
                districtId: a.district.id,
                districtName: dName,
                townId: a.cityTownId || null,
                localityId: a.localityId || null,
                serviceAreaId: a.id,
                postalCodes: a.postalCodes || [],
                hierarchyPath: path,
                isActive: Boolean(a.isActive),
                coverageStatus: hasPubPoly ? (a.isActive ? "PUBLISHED_ENABLED" : "PUBLISHED_DISABLED") : "MISSING_POLYGON",
                targetSection: "service-areas",
            });
        }

        // Exact-match boost sorting
        results.sort((a, b) => {
            const aExact = String(a.name).toLowerCase() === qLower ? 0 : String(a.name).toLowerCase().startsWith(qLower) ? 1 : 2;
            const bExact = String(b.name).toLowerCase() === qLower ? 0 : String(b.name).toLowerCase().startsWith(qLower) ? 1 : 2;
            if (aExact !== bExact) return aExact - bExact;
            const order: Record<string, number> = { LOCALITY: 0, DISTRICT: 1, TOWN: 2, VILLAGE: 3, SUBDIVISION: 4, SERVICE_AREA: 5 };
            return (order[a.entityType] ?? 9) - (order[b.entityType] ?? 9);
        });

        return res.status(200).json({
            query: q,
            total: results.length,
            results: results.slice(0, limit),
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

// ─── India-Wide Master-Data Import Workflow ──────────────────────────────────

export const getMasterDataImportSources = async (_req: Request, res: Response) => {
    try {
        return res.status(200).json({ sources: IndiaMasterDataImportService.getSupportedSources() });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const previewMasterDataImport = async (req: Request, res: Response) => {
    try {
        const stateName = String(req.body?.stateName || req.query.stateName || "ALL").trim();
        const isAll = stateName.toUpperCase() === "ALL" || stateName.toUpperCase() === "INDIA";
        await assertRegionAccess((req as any).adminId, isAll ? {} : { stateName }, "READ");
        const preview = await IndiaMasterDataImportService.previewImport(stateName);
        return res.status(200).json(preview);
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const commitMasterDataImport = async (req: Request, res: Response) => {
    try {
        const stateName = String(req.body?.stateName || "ALL").trim();
        const isAll = stateName.toUpperCase() === "ALL" || stateName.toUpperCase() === "INDIA";
        await assertRegionAccess((req as any).adminId, isAll ? {} : { stateName }, "WRITE");
        const resolveParentMismatches = Boolean(req.body?.resolveParentMismatches);

        let batch: any;
        if (!isAll && stateName.toLowerCase() === "karnataka") {
            batch = await KarnatakaMasterDataImportService.commitImport({
                stateName: "Karnataka",
                adminId: (req as any).adminId,
                adminEmail: (req as any).adminEmail,
                resolveParentMismatches,
            });
        } else {
            batch = await IndiaMasterDataImportService.commitImport(stateName, {
                adminId: (req as any).adminId,
                adminEmail: (req as any).adminEmail,
            });
        }

        const stats: any = batch?.summaryJson || batch?.summary || {};
        const importedCount =
            Number(stats.importedDistricts || batch?.applied?.districtsCreated || 0) +
            Number(stats.importedSubdivisions || 0) +
            Number(stats.importedTowns || 0) +
            Number(stats.importedLocalities || 0);
        const updatedCount =
            Number(stats.updatedDistricts || batch?.applied?.districtsUpdated || 0) +
            Number(stats.updatedSubdivisions || 0) +
            Number(stats.updatedTowns || 0) +
            Number(stats.updatedLocalities || 0);
        const summary = {
            ...stats,
            importedCount,
            updatedCount,
            parentMismatchesCount: Number(stats.parentMismatches || 0),
            manualReviewCount: Number(stats.needsReviewCount || 0),
            missingGeoIdsCount: Number(stats.missingGeoIds || 0),
        };

        await recordGeographyAudit(
            req,
            "GEO_IMPORT_BATCH",
            batch.batchId || batch.id,
            "IMPORT_MASTER_GEOGRAPHY",
            null,
            summary,
            `${stateName} Master Import`
        );
        invalidatePublicCache();
        await LocationConfigService.bumpVersion({
            entityType: "SYSTEM",
            entityId: batch.batchId || batch.id,
            stateName: isAll ? "India" : stateName,
            reason: `${stateName} geographic master data import committed`,
        });

        const resolvedBatchId = batch.batchId || batch.id;
        return res.status(200).json({ ...batch, batchId: resolvedBatchId, summary });
    } catch (error: any) {
        return handleError(res, error);
    }
};

const MAP_CONTEXT_GEOCODE_CACHE = new Map<
    string,
    {
        center: { lat: number; lng: number };
        bounds: { north: number; south: number; east: number; west: number } | null;
        cachedAt: number;
    }
>();
const MAP_CONTEXT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

async function geocodePlaceForMapContext(query: string): Promise<{
    center: { lat: number; lng: number };
    bounds: { north: number; south: number; east: number; west: number } | null;
} | null> {
    const key = query.trim().toLowerCase();
    if (!key) return null;
    const cached = MAP_CONTEXT_GEOCODE_CACHE.get(key);
    if (cached && Date.now() - cached.cachedAt < MAP_CONTEXT_CACHE_TTL_MS) {
        return { center: cached.center, bounds: cached.bounds };
    }

    const apiKey = (
        process.env.GOOGLE_MAPS_SERVER_API_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        ""
    ).trim();
    if (!apiKey) return null;

    try {
        const axios = (await import("axios")).default;
        const resp = await axios.get("https://maps.googleapis.com/maps/api/geocode/json", {
            params: { address: query, region: "in", key: apiKey },
            timeout: 4500,
        });
        const first = resp.data?.results?.[0];
        const loc = first?.geometry?.location;
        if (!loc || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) {
            return null;
        }
        const vp = first?.geometry?.viewport || first?.geometry?.bounds;
        const bounds =
            vp?.northeast && vp?.southwest
                ? {
                      north: Number(vp.northeast.lat),
                      south: Number(vp.southwest.lat),
                      east: Number(vp.northeast.lng),
                      west: Number(vp.southwest.lng),
                  }
                : null;
        const result = {
            center: { lat: Number(loc.lat), lng: Number(loc.lng) },
            bounds,
        };
        MAP_CONTEXT_GEOCODE_CACHE.set(key, { ...result, cachedAt: Date.now() });
        return result;
    } catch {
        return null;
    }
}

export const getMapContext = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const stateNameParam = String(req.query.state || "").trim();
        const districtId = String(req.query.districtId || "").trim();
        const subdivisionId = String(req.query.subdivisionId || "").trim();
        const townId = String(req.query.townId || "").trim();
        const localityId = String(req.query.localityId || "").trim();
        const serviceAreaId = String(req.query.serviceAreaId || "").trim();

        const district = districtId
            ? await prisma.city.findUnique({
                  where: { id: districtId },
                  select: { id: true, name: true, displayName: true, state: true, isActive: true },
              })
            : null;

        if (district && !canAccessDistrictSync(access, { id: district.id, state: district.state })) {
            return res.status(403).json({ message: "Forbidden for this district" });
        }

        const [subdivision, town, locality, serviceArea] = await Promise.all([
            subdivisionId
                ? (prisma as any).subdivision.findUnique({
                      where: { id: subdivisionId },
                      select: { id: true, districtId: true, name: true, displayName: true, divisionType: true },
                  })
                : Promise.resolve(null),
            townId
                ? prisma.cityTown.findUnique({
                      where: { id: townId },
                      select: { id: true, districtId: true, subdivisionId: true, name: true, displayName: true, settlementType: true },
                  })
                : Promise.resolve(null),
            localityId
                ? (prisma as any).locality.findUnique({
                      where: { id: localityId },
                      select: { id: true, districtId: true, cityTownId: true, name: true, displayName: true, latitude: true, longitude: true, postalCodes: true },
                  })
                : Promise.resolve(null),
            serviceAreaId
                ? prisma.serviceArea.findUnique({
                      where: { id: serviceAreaId },
                      include: { geometries: true },
                  })
                : Promise.resolve(null),
        ]);

        const effectiveStateName = district?.state || stateNameParam || "";
        const targetEntityType = serviceArea
            ? "SERVICE_AREA"
            : locality
            ? "LOCALITY"
            : town
            ? "TOWN"
            : subdivision
            ? "SUBDIVISION"
            : district
            ? "DISTRICT"
            : effectiveStateName
            ? "STATE"
            : "COUNTRY";

        const recommendedZoom =
            targetEntityType === "SERVICE_AREA"
                ? 15
                : targetEntityType === "LOCALITY"
                ? 15
                : targetEntityType === "TOWN"
                ? 13
                : targetEntityType === "SUBDIVISION"
                ? 11
                : targetEntityType === "DISTRICT"
                ? 10
                : targetEntityType === "STATE"
                ? 6
                : 5;

        // Collect stored spatial bounds from geometries or locality coordinates scoped to the selected entity
        const areaWhere: any = {};
        if (serviceArea) areaWhere.id = serviceArea.id;
        else if (locality) areaWhere.localityId = locality.id;
        else if (town) areaWhere.cityTownId = town.id;
        else if (district) areaWhere.districtId = district.id;

        const matchingAreas =
            Object.keys(areaWhere).length > 0
                ? await prisma.serviceArea.findMany({
                      where: areaWhere,
                      include: { geometries: true },
                  })
                : [];

        let north = -Infinity;
        let south = Infinity;
        let east = -Infinity;
        let west = Infinity;
        let hasPolygonBounds = false;
        let publishedPolygonsCount = 0;
        let draftPolygonsCount = 0;

        for (const area of matchingAreas) {
            for (const g of area.geometries || []) {
                if (g.isDraft) draftPolygonsCount++;
                else if (g.isActive !== false) publishedPolygonsCount++;
                if (
                    Number.isFinite(g.maxLat) &&
                    Number.isFinite(g.minLat) &&
                    Number.isFinite(g.maxLng) &&
                    Number.isFinite(g.minLng)
                ) {
                    north = Math.max(north, g.maxLat);
                    south = Math.min(south, g.minLat);
                    east = Math.max(east, g.maxLng);
                    west = Math.min(west, g.minLng);
                    hasPolygonBounds = true;
                }
            }
        }

        let center: { lat: number; lng: number } | null = null;
        let bounds: { north: number; south: number; east: number; west: number } | null = null;
        let locationStatus: "BOUNDARY" | "CENTROID" | "GEOCODED" | "UNAVAILABLE" = "UNAVAILABLE";
        let locationSource: "STORED_POLYGON" | "LOCALITY_COORDS" | "GOOGLE_GEOCODE" | "NONE" = "NONE";

        if (hasPolygonBounds) {
            bounds = { north, south, east, west };
            center = { lat: (north + south) / 2, lng: (east + west) / 2 };
            locationStatus = "BOUNDARY";
            locationSource = "STORED_POLYGON";
        } else if (locality?.latitude != null && locality?.longitude != null) {
            const lat = Number(locality.latitude);
            const lng = Number(locality.longitude);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                center = { lat, lng };
                locationStatus = "CENTROID";
                locationSource = "LOCALITY_COORDS";
            }
        }

        if (!center) {
            // Check stored locality coordinates under town/subdivision/district
            const locWhere: any = {};
            if (town) locWhere.cityTownId = town.id;
            else if (subdivision) locWhere.subdivisionId = subdivision.id;
            else if (district) locWhere.districtId = district.id;

            if (Object.keys(locWhere).length > 0 && (prisma as any).locality?.findMany) {
                const locsWithCoords = await (prisma as any).locality.findMany({
                    where: { ...locWhere, latitude: { not: null }, longitude: { not: null } },
                    select: { latitude: true, longitude: true },
                    take: 50,
                });
                if (locsWithCoords.length > 0) {
                    let lNorth = -Infinity, lSouth = Infinity, lEast = -Infinity, lWest = Infinity;
                    for (const l of locsWithCoords) {
                        const la = Number(l.latitude), ln = Number(l.longitude);
                        if (Number.isFinite(la) && Number.isFinite(ln)) {
                            lNorth = Math.max(lNorth, la);
                            lSouth = Math.min(lSouth, la);
                            lEast = Math.max(lEast, ln);
                            lWest = Math.min(lWest, ln);
                        }
                    }
                    if (Number.isFinite(lNorth)) {
                        center = { lat: (lNorth + lSouth) / 2, lng: (lEast + lWest) / 2 };
                        if (locsWithCoords.length > 1) {
                            bounds = { north: lNorth, south: lSouth, east: lEast, west: lWest };
                        }
                        locationStatus = "CENTROID";
                        locationSource = "LOCALITY_COORDS";
                    }
                }
            }
        }

        if (!center) {
            // Authoritative place lookup (cached in memory; no duplicate paid calls)
            const parts = [
                serviceArea?.name,
                locality?.displayName || locality?.name,
                town?.displayName || town?.name,
                subdivision?.displayName || subdivision?.name,
                district?.displayName || district?.name,
                effectiveStateName,
                "India",
            ].filter(Boolean);
            if (parts.length > 1) {
                const geocoded = await geocodePlaceForMapContext(parts.join(", "));
                if (geocoded) {
                    center = geocoded.center;
                    bounds = geocoded.bounds;
                    locationStatus = geocoded.bounds ? "BOUNDARY" : "GEOCODED";
                    locationSource = "GOOGLE_GEOCODE";
                }
            }
        }

        const targetName =
            serviceArea?.name ||
            locality?.displayName ||
            locality?.name ||
            town?.displayName ||
            town?.name ||
            subdivision?.displayName ||
            subdivision?.name ||
            district?.displayName ||
            district?.name ||
            effectiveStateName ||
            "India";

        return res.status(200).json({
            targetEntity: {
                entityType: targetEntityType,
                id: serviceArea?.id || locality?.id || town?.id || subdivision?.id || district?.id || effectiveStateName || "IN",
                name: targetName,
                stateName: effectiveStateName || null,
                districtName: district?.displayName || district?.name || null,
                subdivisionName: subdivision?.displayName || subdivision?.name || null,
                townName: town?.displayName || town?.name || null,
                localityName: locality?.displayName || locality?.name || null,
            },
            locationStatus,
            locationSource,
            center,
            bounds,
            recommendedZoom,
            administrativeBoundary: bounds
                ? {
                      isAdministrativeReference: true,
                      bounds,
                  }
                : null,
            coverageSummary: {
                hasPublishedCoverage: publishedPolygonsCount > 0,
                serviceAreasCount: matchingAreas.length,
                publishedPolygonsCount,
                draftPolygonsCount,
            },
        });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const getGeographyEntityDetail = async (req: Request, res: Response) => {
    try {
        const entityType = String(req.params.entityType || "").trim().toLowerCase();
        const entityId = decodeURIComponent(String(req.params.entityId || "")).trim();
        if (!entityType || !entityId) {
            return res.status(400).json({ message: "entityType and entityId are required" });
        }

        const findStateByName = async (stateName?: string | null) => {
            if (!stateName) return null;
            return prisma.state.findFirst({
                where: { name: { equals: stateName, mode: "insensitive" } },
                select: { id: true, name: true, code: true, stateType: true, subdivisionLabel: true, isActive: true },
            });
        };

        if (entityType === "subdivision") {
            const sub = await (prisma as any).subdivision.findUnique({
                where: { id: entityId },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true, lgdCode: true } },
                    cityTowns: { orderBy: { name: "asc" } },
                    localities: { orderBy: { name: "asc" } },
                },
            });
            if (!sub || !sub.district) return res.status(404).json({ message: "Subdivision not found" });
            const state = await findStateByName(sub.district.state);
            await assertRegionAccess((req as any).adminId, { stateId: state?.id, stateName: sub.district.state, districtId: sub.district.id }, "READ");
            return res.status(200).json({
                entityType: "subdivision",
                record: sub,
                parents: { state, district: sub.district },
                children: { towns: sub.cityTowns || [], localities: sub.localities || [] },
            });
        }

        if (entityType === "city" || entityType === "town" || entityType === "village") {
            const town = await prisma.cityTown.findUnique({
                where: { id: entityId },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true, lgdCode: true } },
                    subdivision: { select: { id: true, name: true, displayName: true, divisionType: true, isActive: true } },
                    localities: { orderBy: { name: "asc" } },
                    serviceAreas: {
                        include: { geometries: { select: { id: true, name: true, geometryType: true, isActive: true, isDraft: true } } },
                        orderBy: { name: "asc" },
                    },
                },
            });
            if (!town || !town.district) return res.status(404).json({ message: "City/Town not found" });
            const state = await findStateByName(town.district.state);
            await assertRegionAccess((req as any).adminId, { stateId: state?.id, stateName: town.district.state, districtId: town.district.id, townId: town.id }, "READ");
            return res.status(200).json({
                entityType: "city",
                record: town,
                parents: { state, district: town.district, subdivision: town.subdivision || null },
                children: { localities: town.localities || [], serviceAreas: town.serviceAreas || [] },
            });
        }

        if (entityType === "locality") {
            const loc = await (prisma as any).locality.findUnique({
                where: { id: entityId },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true, lgdCode: true } },
                    subdivision: { select: { id: true, name: true, displayName: true, divisionType: true, isActive: true } },
                    cityTown: { select: { id: true, name: true, displayName: true, settlementType: true, isActive: true } },
                    serviceAreas: {
                        include: { geometries: { select: { id: true, name: true, geometryType: true, isActive: true, isDraft: true } } },
                        orderBy: { name: "asc" },
                    },
                },
            });
            if (!loc || !loc.district) return res.status(404).json({ message: "Locality not found" });
            const state = await findStateByName(loc.district.state);
            await assertRegionAccess(
                (req as any).adminId,
                { stateId: state?.id, stateName: loc.district.state, districtId: loc.district.id, townId: loc.cityTownId, localityId: loc.id },
                "READ"
            );
            return res.status(200).json({
                entityType: "locality",
                record: loc,
                parents: { state, district: loc.district, subdivision: loc.subdivision || null, city: loc.cityTown || null },
                children: { serviceAreas: loc.serviceAreas || [] },
            });
        }

        if (entityType === "service-area" || entityType === "service_area") {
            const area = await prisma.serviceArea.findUnique({
                where: { id: entityId },
                include: {
                    district: { select: { id: true, name: true, displayName: true, state: true, isActive: true, lgdCode: true } },
                    cityTown: {
                        select: {
                            id: true,
                            name: true,
                            displayName: true,
                            settlementType: true,
                            isActive: true,
                            subdivision: { select: { id: true, name: true, displayName: true, divisionType: true } },
                        },
                    },
                    locality: { select: { id: true, name: true, displayName: true, isActive: true } },
                    geometries: { orderBy: [{ priority: "desc" }, { updatedAt: "desc" }] },
                },
            });
            if (!area || !area.district) return res.status(404).json({ message: "Service area not found" });
            const state = await findStateByName(area.district.state);
            await assertRegionAccess(
                (req as any).adminId,
                {
                    stateId: state?.id,
                    stateName: area.district.state,
                    districtId: area.district.id,
                    townId: area.cityTownId,
                    localityId: area.localityId,
                    serviceAreaId: area.id,
                },
                "READ"
            );
            return res.status(200).json({
                entityType: "service-area",
                record: area,
                parents: {
                    state,
                    district: area.district,
                    subdivision: area.cityTown?.subdivision || null,
                    city: area.cityTown || null,
                    locality: area.locality || null,
                },
                children: { polygons: area.geometries || [] },
            });
        }

        if (entityType === "polygon" || entityType === "geometry") {
            const geom = await (prisma as any).serviceAreaGeometry.findUnique({
                where: { id: entityId },
                include: {
                    serviceArea: {
                        include: {
                            district: { select: { id: true, name: true, displayName: true, state: true, isActive: true } },
                            cityTown: { select: { id: true, name: true, displayName: true, isActive: true } },
                            locality: { select: { id: true, name: true, displayName: true, isActive: true } },
                        },
                    },
                },
            });
            if (!geom || !geom.serviceArea?.district) return res.status(404).json({ message: "Polygon not found" });
            const area = geom.serviceArea;
            const state = await findStateByName(area.district.state);
            await assertRegionAccess(
                (req as any).adminId,
                {
                    stateId: state?.id,
                    stateName: area.district.state,
                    districtId: area.district.id,
                    townId: area.cityTownId,
                    localityId: area.localityId,
                    serviceAreaId: area.id,
                    geometryId: geom.id,
                },
                "READ"
            );
            return res.status(200).json({
                entityType: "polygon",
                record: geom,
                parents: {
                    state,
                    district: area.district,
                    city: area.cityTown || null,
                    locality: area.locality || null,
                    serviceArea: { id: area.id, name: area.name, isActive: area.isActive, deliveryEligible: area.deliveryEligible },
                },
                children: {},
            });
        }

        return res.status(400).json({ message: `Unsupported entityType: ${entityType}` });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const listAllSubdivisions = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const stateFilter = String(req.query.state || "").trim();
        const districtIdFilter = String(req.query.districtId || "").trim();
        const search = String(req.query.search || "").trim().toLowerCase();

        const subdivisions = await (prisma as any).subdivision.findMany({
            where: {
                ...(districtIdFilter ? { districtId: districtIdFilter } : {}),
                ...(stateFilter && stateFilter.toUpperCase() !== "ALL"
                    ? { district: { state: { equals: stateFilter, mode: "insensitive" } } }
                    : {}),
            },
            include: {
                district: { select: { id: true, name: true, displayName: true, state: true, isActive: true } },
                _count: { select: { cityTowns: true, localities: true } },
            },
            orderBy: [{ name: "asc" }],
        });

        const visible = (subdivisions as any[]).filter((s) => {
            if (!s.district || !canAccessDistrictSync(access, { id: s.district.id, state: s.district.state })) {
                return false;
            }
            if (search) {
                const hay = `${s.name} ${s.displayName || ""} ${s.lgdCode || ""} ${s.district.name} ${s.district.state}`.toLowerCase();
                if (!hay.includes(search)) return false;
            }
            return true;
        });

        return res.status(200).json({ subdivisions: visible, total: visible.length });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const listMasterDataImportBatches = async (req: Request, res: Response) => {
    try {
        const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
        const batches = await KarnatakaMasterDataImportService.listBatches(limit);
        return res.status(200).json({ batches });
    } catch (error: any) {
        return handleError(res, error);
    }
};

export const getMasterDataImportBatch = async (req: Request, res: Response) => {
    try {
        const batchId = String(req.params.batchId);
        const batch = await KarnatakaMasterDataImportService.getBatch(batchId);
        if (!batch) {
            return res.status(404).json({ message: "Import batch not found" });
        }
        return res.status(200).json({ batch });
    } catch (error: any) {
        return handleError(res, error);
    }
};
