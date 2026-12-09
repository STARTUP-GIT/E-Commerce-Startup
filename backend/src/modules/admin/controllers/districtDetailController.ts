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
import { normalizePolygonInput, isPostGisAvailable } from "../../../location-platform/spatial/SpatialGeometryEngine.js";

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

        await prisma.locationAuditLog.create({
            data: {
                adminId: adminId || null,
                adminEmail: adminEmail || null,
                adminName: adminName || null,
                entityType,
                entityId,
                action,
                previousValues: previousValues ? JSON.parse(JSON.stringify(previousValues)) : null,
                newValues: payloadNewValues ? JSON.parse(JSON.stringify(payloadNewValues)) : null,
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

        const districtBasic = await prisma.city.findUnique({
            where: { id },
            select: { id: true, name: true }
        });

        if (!districtBasic) {
            return res.status(404).json({ message: "District not found" });
        }

        // Auto-populate towns and service areas from database catalogue if needed
        await ensureDistrictLocationsPopulated(districtBasic.id, districtBasic.name);

        const district = await prisma.city.findUnique({
            where: { id },
            include: {
                cityTowns: { orderBy: { name: "asc" } },
                serviceAreas: {
                    include: { cityTown: { select: { id: true, name: true, displayName: true, isActive: true } } },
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

        // Fetch counts for overview
        const [
            customerCount,
            sellerCount,
            activeShopsCount,
            ordersCount,
            requestsCount
        ] = await Promise.all([
            prisma.customerAddress.count({
                where: {
                    OR: [
                        { district: { equals: district.name, mode: "insensitive" } },
                        { city: { equals: district.name, mode: "insensitive" } }
                    ]
                }
            }),
            prisma.sellerAddress.count({
                where: {
                    OR: [
                        { district: { equals: district.name, mode: "insensitive" } },
                        { city: { equals: district.name, mode: "insensitive" } }
                    ]
                }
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
            })
        ]);

        const configurationVersion = await LocationConfigService.getVersion();
        const isDistrictLive = Boolean(isParentStateActive && district.isActive && !district.maintenanceMode && district.launchStatus === "LAUNCHED");
        const townMap = new Map(district.cityTowns.map((t: any) => [t.id, t]));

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

        // Compute hierarchical effective status per town, locality, and service area
        const annotatedTowns = district.cityTowns.map((t: any) => {
            const townAreas = district.serviceAreas.filter((a: any) => a.cityTownId === t.id);
            const effectiveIsActive = Boolean(isDistrictLive && t.isActive);
            let effectiveReason = "ENABLED";
            if (!isParentStateActive) effectiveReason = "DISABLED_BY_STATE";
            else if (!district.isActive) effectiveReason = "DISABLED_BY_DISTRICT";
            else if (district.maintenanceMode) effectiveReason = "MAINTENANCE";
            else if (!t.isActive) effectiveReason = "DISABLED_BY_TOWN";

            return {
                ...t,
                effectiveIsActive,
                effectiveReason,
                localitiesCount: townAreas.length,
                enabledLocalitiesCount: townAreas.filter((a: any) => a.isActive).length,
                disabledLocalitiesCount: townAreas.filter((a: any) => !a.isActive).length,
            };
        });

        const annotatedLocalities = localities.map((loc: any) => {
            const parentTown: any = loc.cityTownId ? townMap.get(loc.cityTownId) : null;
            const parentTownActive = parentTown ? Boolean(parentTown.isActive) : true;
            const effectiveIsActive = Boolean(isDistrictLive && parentTownActive && loc.isActive);
            let effectiveReason = "ENABLED";
            if (!isParentStateActive) effectiveReason = "DISABLED_BY_STATE";
            else if (!district.isActive) effectiveReason = "DISABLED_BY_DISTRICT";
            else if (district.maintenanceMode) effectiveReason = "MAINTENANCE";
            else if (!parentTownActive) effectiveReason = "DISABLED_BY_TOWN";
            else if (!loc.isActive) effectiveReason = "DISABLED_BY_LOCALITY";

            return {
                ...loc,
                effectiveIsActive,
                effectiveReason,
                parentTownName: parentTown ? (parentTown.displayName || parentTown.name) : null,
                serviceAreasCount: district.serviceAreas.filter((a: any) => a.localityId === loc.id).length,
            };
        });

        const uniquePostalCodesSet = new Set<string>();
        const pinToAreaNames = new Map<string, string[]>();
        let missingBoundariesCount = 0;

        const annotatedServiceAreas = district.serviceAreas.map((a: any) => {
            for (const pin of (a.postalCodes || [])) {
                const clean = String(pin).trim();
                if (clean) {
                    uniquePostalCodesSet.add(clean);
                    const arr = pinToAreaNames.get(clean) || [];
                    arr.push(a.name);
                    pinToAreaNames.set(clean, arr);
                }
            }
            if (!a.boundaries && !a.polygonGeoJson) {
                missingBoundariesCount++;
            }
            const parentTown: any = a.cityTownId ? townMap.get(a.cityTownId) : null;
            const parentTownActive = parentTown ? Boolean(parentTown.isActive) : true;
            const parentLocality: any = a.localityId ? localityMap.get(a.localityId) : null;
            const parentLocalityActive = parentLocality ? Boolean(parentLocality.isActive) : true;
            const effectiveIsActive = Boolean(isDistrictLive && parentTownActive && parentLocalityActive && a.isActive);

            let effectiveReason = "ENABLED";
            if (!isParentStateActive) effectiveReason = "DISABLED_BY_STATE";
            else if (!district.isActive) effectiveReason = "DISABLED_BY_DISTRICT";
            else if (district.maintenanceMode) effectiveReason = "MAINTENANCE";
            else if (!parentTownActive) effectiveReason = "DISABLED_BY_TOWN";
            else if (!parentLocalityActive) effectiveReason = "DISABLED_BY_LOCALITY";
            else if (!a.isActive) effectiveReason = "DISABLED_BY_SERVICE_AREA";

            return {
                ...a,
                effectiveIsActive,
                effectiveReason,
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
                cityTowns: annotatedTowns,
                localities: annotatedLocalities,
                serviceAreas: annotatedServiceAreas,
            },
            unconfiguredRequests,
            parentState: stateRecord,
            isParentStateActive,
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
                townsCount: district.cityTowns.length,
                activeTownsCount: district.cityTowns.filter(t => t.isActive).length,
                disabledTownsCount: district.cityTowns.filter(t => !t.isActive).length,
                serviceAreasCount: district.serviceAreas.length,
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * PUT /api/admin/cities/:id/general-settings
 */
export const updateDistrictGeneralSettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * PUT /api/admin/cities/:id/customer-settings
 */
export const updateDistrictCustomerSettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * PUT /api/admin/cities/:id/seller-settings
 */
export const updateDistrictSellerSettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * PUT /api/admin/cities/:id/delivery-settings
 */
export const updateDistrictDeliverySettings = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * PUT /api/admin/cities/:id/launch-config
 */
export const updateDistrictLaunchConfig = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
                expectedLaunchDate: expectedLaunchDate ? new Date(expectedLaunchDate) : null,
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

// ─── Child Cities / Towns ───────────────────────────────────────────────────

export const listCityTowns = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const district = await prisma.city.findUnique({
            where: { id: districtId },
            select: { id: true, name: true }
        });
        if (district) {
            await ensureDistrictLocationsPopulated(district.id, district.name);
        }
        const towns = await prisma.cityTown.findMany({
            where: { districtId },
            include: { serviceAreas: { select: { id: true, name: true, isActive: true } } },
            orderBy: [{ displayOrder: "asc" }, { name: "asc" }]
        });
        return res.status(200).json({ towns });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const createCityTown = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const { name, displayName, isActive, launchStatus, info, displayOrder } = req.body;

        if (!name?.trim()) {
            return res.status(400).json({ message: "Town / City name is required" });
        }

        const normalizedName = name.trim();
        const existing = await prisma.cityTown.findFirst({
            where: { districtId, name: { equals: normalizedName, mode: "insensitive" } }
        });

        if (existing) {
            return res.status(400).json({ message: "A town with this name already exists in this district" });
        }

        const town = await prisma.cityTown.create({
            data: {
                districtId,
                name: normalizedName,
                displayName: displayName?.trim() || null,
                isActive: isActive !== undefined ? Boolean(isActive) : false,
                launchStatus: launchStatus || (isActive ? "LAUNCHED" : "COMING_SOON"),
                info: info?.trim() || null,
                displayOrder: displayOrder !== undefined ? Number(displayOrder) : 0,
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateCityTown = async (req: Request, res: Response) => {
    try {
        const { id, townId } = req.params as { id: string; townId: string };
        const { name, displayName, isActive, launchStatus, info, displayOrder, bulkApplyToChildren, reason } = req.body;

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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const deleteCityTown = async (req: Request, res: Response) => {
    try {
        const { id, townId } = req.params as { id: string; townId: string };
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

// ─── Service Areas ──────────────────────────────────────────────────────────

export const listServiceAreas = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const district = await prisma.city.findUnique({
            where: { id: districtId },
            select: { id: true, name: true }
        });
        if (district) {
            await ensureDistrictLocationsPopulated(district.id, district.name);
        }
        const serviceAreas = await prisma.serviceArea.findMany({
            where: { districtId },
            include: { cityTown: { select: { id: true, name: true, displayName: true, isActive: true } } },
            orderBy: { name: "asc" }
        });
        return res.status(200).json({ serviceAreas });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const createServiceArea = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const { name, cityTownId, localityId, postalCodes, boundaries, isActive, deliveryEligible, priority, source } = req.body;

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

        await logAudit(req, "SERVICE_AREA", area.id, "CREATE_SERVICE_AREA", null, area);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: geom.boundaries ? "COVERAGE" : "SERVICE_AREA",
            entityId: area.id,
            districtId,
            reason: req.body?.reason || `Service area ${area.name} created`,
        });

        return res.status(201).json({ message: "Service area created successfully", serviceArea: area, configurationVersion });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateServiceArea = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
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

        // Keep ServiceAreaGeometry synchronized when polygon boundaries are edited via updateServiceArea
        if (boundaries !== undefined && (data.geometryType === "POLYGON" || data.geometryType === "MULTIPOLYGON") && data.polygonGeoJson && data.polygonGeoJson !== Prisma.JsonNull) {
            try {
                const polyNorm = normalizePolygonInput(data.polygonGeoJson);
                const sagModel = (prisma as any).serviceAreaGeometry;
                if (sagModel) {
                    const existingGeom = await sagModel.findFirst({ where: { serviceAreaId: areaId, isDraft: false }, orderBy: { createdAt: "asc" } });
                    if (existingGeom) {
                        await sagModel.update({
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
                    } else {
                        await sagModel.create({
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const deleteServiceArea = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

// ─── District Requests & Audit History ──────────────────────────────────────

export const getDistrictRequests = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getDistrictAuditLogs = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

// ─── Localities (District -> Town -> Locality -> ServiceArea) ───────────────

export const listLocalities = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const localities = await (prisma as any).locality.findMany({
            where: { districtId },
            include: {
                cityTown: { select: { id: true, name: true, displayName: true, isActive: true } },
                serviceAreas: { select: { id: true, name: true, isActive: true, geometryType: true } },
            },
            orderBy: { name: "asc" },
        });
        return res.status(200).json({ localities });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const createLocality = async (req: Request, res: Response) => {
    try {
        const districtId = req.params.id as string;
        const { name, displayName, cityTownId, aliases, postalCodes, isActive, latitude, longitude } = req.body;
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
                cityTownId: cityTownId || null,
                name: cleanName,
                normalizedName,
                displayName: displayName?.trim() || cleanName,
                aliases: parsedAliases,
                postalCodes: parsedPins,
                isActive: isActive !== undefined ? Boolean(isActive) : false,
                latitude: latitude !== undefined && latitude !== null ? Number(latitude) : null,
                longitude: longitude !== undefined && longitude !== null ? Number(longitude) : null,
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateLocality = async (req: Request, res: Response) => {
    try {
        const { id, localityId } = req.params as { id: string; localityId: string };
        const { name, displayName, cityTownId, aliases, postalCodes, isActive, bulkApplyToChildren, reason } = req.body;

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
        if (cityTownId !== undefined) data.cityTownId = cityTownId || null;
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const deleteLocality = async (req: Request, res: Response) => {
    try {
        const { id, localityId } = req.params as { id: string; localityId: string };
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

// ─── Global Service Area Directory & Coverage Diagnostics ───────────────────

export const getServiceAreaDirectory = async (req: Request, res: Response) => {
    try {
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

// ─── Full Region Hierarchy Dashboard & Multi-Polygon Geometry Management ─────

export const getHierarchyTree = async (req: Request, res: Response) => {
    try {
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

        const hierarchy = states.map((s) => {
            const stateDistricts = districtsByState.get(s.name.toLowerCase()) || [];
            const formattedDistricts = stateDistricts.map((d) => {
                const areas = d.serviceAreas || [];
                const enabledAreas = areas.filter((a: any) => a.isActive).length;
                const disabledAreas = areas.length - enabledAreas;
                return {
                    id: d.id,
                    name: d.name,
                    displayName: d.displayName || d.name,
                    state: d.state,
                    isActive: d.isActive,
                    maintenanceMode: d.maintenanceMode,
                    launchStatus: d.launchStatus,
                    isCustomerEnabled: d.isCustomerEnabled,
                    isSellerEnabled: d.isSellerEnabled,
                    isDeliveryEnabled: d.isDeliveryEnabled,
                    updatedAt: d.updatedAt,
                    childCount: (d.cityTowns || []).length,
                    enabledServiceAreas: enabledAreas,
                    disabledServiceAreas: disabledAreas,
                    towns: (d.cityTowns || []).map((t: any) => {
                        const townAreas = areas.filter((a: any) => a.cityTownId === t.id);
                        const townLocalities = (d.localities || []).filter((l: any) => l.cityTownId === t.id);
                        return {
                            id: t.id,
                            name: t.name,
                            displayName: t.displayName || t.name,
                            isActive: t.isActive,
                            launchStatus: t.launchStatus,
                            updatedAt: t.updatedAt,
                            childCount: townLocalities.length,
                            enabledServiceAreas: townAreas.filter((a: any) => a.isActive).length,
                            disabledServiceAreas: townAreas.filter((a: any) => !a.isActive).length,
                            localities: townLocalities.map((l: any) => {
                                const locAreas = townAreas.filter((a: any) => a.localityId === l.id);
                                return {
                                    id: l.id,
                                    name: l.name,
                                    displayName: l.displayName || l.name,
                                    isActive: l.isActive,
                                    postalCodes: l.postalCodes || [],
                                    updatedAt: l.updatedAt,
                                    childCount: locAreas.length,
                                    enabledServiceAreas: locAreas.filter((a: any) => a.isActive).length,
                                    disabledServiceAreas: locAreas.filter((a: any) => !a.isActive).length,
                                    serviceAreas: locAreas.map((a: any) => ({
                                        ...a,
                                        geometries: geomByArea.get(a.id) || [],
                                    })),
                                };
                            }),
                            unlinkedServiceAreas: townAreas
                                .filter((a: any) => !a.localityId)
                                .map((a: any) => ({
                                    ...a,
                                    geometries: geomByArea.get(a.id) || [],
                                })),
                        };
                    }),
                    unassignedServiceAreas: areas
                        .filter((a: any) => !a.cityTownId)
                        .map((a: any) => ({
                            ...a,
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const listAreaGeometries = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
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
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const createAreaGeometry = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        const { name, geoJson, polygon, priority, isActive, isDraft } = req.body ?? {};
        const area = await prisma.serviceArea.findUnique({ where: { id: areaId } });
        if (!area || area.districtId !== id) {
            return res.status(404).json({ message: "Service area not found in this district" });
        }

        const norm = normalizePolygonInput(geoJson || polygon);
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

        // Optionally populate PostGIS column when available
        if (await isPostGisAvailable()) {
            const multiPoly = norm.geoJson.type === "MultiPolygon"
                ? norm.geoJson
                : { type: "MultiPolygon", coordinates: [norm.geoJson.coordinates] };
            await prisma.$executeRawUnsafe(
                `UPDATE service_area_geometries SET geom = ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) WHERE id = $2`,
                JSON.stringify(multiPoly),
                created.id
            ).catch(() => {});
        }

        // Sync primary polygon onto ServiceArea when published directly
        if (!Boolean(isDraft)) {
            await prisma.serviceArea.update({
                where: { id: areaId },
                data: {
                    geometryType: norm.geometryType,
                    polygonGeoJson: norm.geoJson as any,
                    boundaries: { geoJson: norm.geoJson, center: { lat: norm.centerLat, lng: norm.centerLng } } as any,
                    minLat: norm.minLat,
                    maxLat: norm.maxLat,
                    minLng: norm.minLng,
                    maxLng: norm.maxLng,
                    centerLat: norm.centerLat,
                    centerLng: norm.centerLng,
                },
            });
            await ConfigurationVersionService.bumpVersion({
                entityType: "GEOMETRY",
                entityId: created.id,
                districtId: id,
                reason: `Added polygon geometry to ${area.name}`,
            });
        }

        await logAudit(req, "GEOMETRY", created.id, Boolean(isDraft) ? "DRAFT" : "CREATE", null, created);
        return res.status(201).json({ message: "Polygon geometry saved", geometry: created });
    } catch (error: any) {
        return res.status(400).json({ message: error?.message || "Invalid polygon geometry" });
    }
};

export const updateAreaGeometry = async (req: Request, res: Response) => {
    try {
        const { id, areaId, geomId } = req.params as { id: string; areaId: string; geomId: string };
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
        if (geoJson || polygon) {
            norm = normalizePolygonInput(geoJson || polygon);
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

        if (norm && (await isPostGisAvailable())) {
            const multiPoly = norm.geoJson.type === "MultiPolygon"
                ? norm.geoJson
                : { type: "MultiPolygon", coordinates: [norm.geoJson.coordinates] };
            await prisma.$executeRawUnsafe(
                `UPDATE service_area_geometries SET geom = ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) WHERE id = $2`,
                JSON.stringify(multiPoly),
                updated.id
            ).catch(() => {});
        }

        if (!updated.isDraft) {
            await ConfigurationVersionService.bumpVersion({
                entityType: "GEOMETRY",
                entityId: updated.id,
                districtId: id,
                reason: `Updated polygon geometry ${updated.name || updated.id}`,
            });
        }

        await logAudit(req, "GEOMETRY", geomId, "UPDATE", existing, updated);
        return res.status(200).json({ message: "Polygon geometry updated", geometry: updated });
    } catch (error: any) {
        return res.status(400).json({ message: error?.message || "Failed to update polygon geometry" });
    }
};

export const deleteAreaGeometry = async (req: Request, res: Response) => {
    try {
        const { id, areaId, geomId } = req.params as { id: string; areaId: string; geomId: string };
        const existing = await (prisma as any).serviceAreaGeometry.findUnique({ where: { id: geomId } });
        if (!existing || existing.serviceAreaId !== areaId) {
            return res.status(404).json({ message: "Polygon geometry not found" });
        }

        await (prisma as any).serviceAreaGeometry.delete({ where: { id: geomId } });
        await logAudit(req, "GEOMETRY", geomId, "DELETE", existing, null);
        const configVersion = await ConfigurationVersionService.bumpVersion({
            entityType: "GEOMETRY",
            entityId: geomId,
            districtId: id,
            reason: `Deleted polygon geometry ${existing.name || geomId}`,
        });
        return res.status(200).json({ message: "Polygon geometry deleted", configVersion });
    } catch (error: any) {
        return res.status(500).json({ message: error?.message || "Failed to delete polygon geometry" });
    }
};

export const publishConfiguration = async (req: Request, res: Response) => {
    try {
        const summary = typeof req.body?.summary === "string" && req.body.summary.trim()
            ? req.body.summary.trim()
            : "Published regional polygon & serviceability changes";
        const adminId = (req as any).adminId;
        const admin = adminId
            ? await prisma.admin.findUnique({ where: { id: adminId }, select: { email: true, firstName: true, lastName: true } })
            : null;

        const drafts = await (prisma as any).serviceAreaGeometry.findMany({
            where: { isDraft: true },
        });

        await (prisma as any).serviceAreaGeometry.updateMany({
            where: { isDraft: true },
            data: { isDraft: false },
        });

        // Sync published geometries onto parent ServiceArea summary columns
        for (const g of drafts) {
            await prisma.serviceArea.update({
                where: { id: g.serviceAreaId },
                data: {
                    geometryType: g.geometryType,
                    polygonGeoJson: g.geoJson as any,
                    minLat: g.minLat,
                    maxLat: g.maxLat,
                    minLng: g.minLng,
                    maxLng: g.maxLng,
                    centerLat: g.centerLat,
                    centerLng: g.centerLng,
                },
            }).catch(() => {});
        }

        const version = await ConfigurationVersionService.bumpVersion({
            entityType: "CONFIG",
            reason: summary,
            actorId: adminId,
            actorEmail: admin?.email,
            actorName: admin ? `${admin.firstName} ${admin.lastName || ""}`.trim() : undefined,
            changesSnapshot: {
                publishedDraftGeometriesCount: drafts.length,
                geometryIds: drafts.map((d: any) => d.id),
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
        return res.status(500).json({ message: error?.message || "Failed to publish configuration" });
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
        return res.status(500).json({ message: error?.message || "Failed to fetch configuration history" });
    }
};

export const updateAccuracyPolicy = async (req: Request, res: Response) => {
    try {
        const { excellentAccuracyMeters, acceptableAccuracyMeters, maxGpsAgeMs, allowBoundaryPoints } = req.body ?? {};
        const excellent = Math.max(5, Math.min(100, Number(excellentAccuracyMeters) || 20));
        const acceptable = Math.max(excellent, Math.min(500, Number(acceptableAccuracyMeters) || 50));
        const maxAge = Math.max(5000, Math.min(300_000, Number(maxGpsAgeMs) || 60_000));
        const allowBoundary = allowBoundaryPoints !== false;

        const updated = await (prisma as any).serviceabilityConfiguration.upsert({
            where: { key: "GLOBAL_POLICY" },
            update: {
                excellentAccuracyMeters: excellent,
                acceptableAccuracyMeters: acceptable,
                maxGpsAgeMs: maxAge,
                allowBoundaryPoints: allowBoundary,
            },
            create: {
                key: "GLOBAL_POLICY",
                activeVersion: await ConfigurationVersionService.getVersion(),
                excellentAccuracyMeters: excellent,
                acceptableAccuracyMeters: acceptable,
                maxGpsAgeMs: maxAge,
                allowBoundaryPoints: allowBoundary,
            },
        });

        const version = await ConfigurationVersionService.bumpVersion({
            entityType: "CONFIG",
            reason: `Updated GPS accuracy policy (${excellent}m / ${acceptable}m)`,
        });
        await logAudit(req, "CONFIG", "GLOBAL_POLICY", "UPDATE", null, updated, version);
        return res.status(200).json({ message: "Accuracy policy updated", policy: updated, configVersion: version });
    } catch (error: any) {
        return res.status(500).json({ message: error?.message || "Failed to update accuracy policy" });
    }
};
