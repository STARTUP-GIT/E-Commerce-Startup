import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { AUTHORITATIVE_LOCATION_CATALOGUE } from "../../../services/location/locationCatalogueData.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { extractBoundaryCircle, extractBoundaryPolygon } from "../../../services/location/serviceability.service.js";

// Sanitize geographic coverage boundary JSON stored in ServiceArea.boundaries
function normalizeCoverageBoundaries(raw: any): any | null {
    if (raw === null || raw === undefined || raw === "") return null;
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            throw new Error("Invalid boundaries JSON format.");
        }
    }
    if (typeof parsed !== "object") {
        throw new Error("Boundaries must be a valid JSON object.");
    }

    const polygon = extractBoundaryPolygon(parsed);
    const circle = extractBoundaryCircle(parsed);

    if (parsed.polygon !== undefined && Array.isArray(parsed.polygon) && parsed.polygon.length > 0 && (!polygon || polygon.length < 3)) {
        throw new Error("Coverage polygon requires at least 3 valid latitude/longitude vertices.");
    }

    const sanitized: Record<string, any> = {};
    if (polygon && polygon.length >= 3) {
        sanitized.polygon = polygon;
        sanitized.geoJson = {
            type: "Polygon",
            coordinates: [[...polygon.map(p => [p.lng, p.lat]), [polygon[0].lng, polygon[0].lat]]]
        };
    }
    if (circle) {
        sanitized.center = circle.center;
        if (circle.radiusMeters !== null) {
            sanitized.radiusMeters = Math.round(circle.radiusMeters);
        }
    }
    if (typeof parsed.notes === "string" && parsed.notes.trim()) {
        sanitized.notes = parsed.notes.trim();
    }

    return Object.keys(sanitized).length > 0 ? sanitized : null;
}

// Helper to record an audit log
const logAudit = async (
    req: Request,
    entityType: "STATE" | "DISTRICT" | "CITY_TOWN" | "SERVICE_AREA",
    entityId: string,
    action: string,
    previousValues?: any,
    newValues?: any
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

        // Compute hierarchical effective status per town and locality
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
            if (!a.boundaries) {
                missingBoundariesCount++;
            }
            const parentTown: any = a.cityTownId ? townMap.get(a.cityTownId) : null;
            const parentTownActive = parentTown ? Boolean(parentTown.isActive) : true;
            const effectiveIsActive = Boolean(isDistrictLive && parentTownActive && a.isActive);

            let effectiveReason = "ENABLED";
            if (!isParentStateActive) effectiveReason = "DISABLED_BY_STATE";
            else if (!district.isActive) effectiveReason = "DISABLED_BY_DISTRICT";
            else if (district.maintenanceMode) effectiveReason = "MAINTENANCE";
            else if (!parentTownActive) effectiveReason = "DISABLED_BY_TOWN";
            else if (!a.isActive) effectiveReason = "DISABLED_BY_LOCALITY";

            return {
                ...a,
                effectiveIsActive,
                effectiveReason,
                parentTownName: parentTown ? (parentTown.displayName || parentTown.name) : null,
                parentTownIsActive: parentTownActive,
            };
        });

        const overlappingPostalCodes = Array.from(pinToAreaNames.entries())
            .filter(([, names]) => names.length > 1)
            .map(([postalCode, areas]) => ({ postalCode, areas }));

        const uniquePostalCodes = Array.from(uniquePostalCodesSet).sort();

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({
            district: {
                ...district,
                cityTowns: annotatedTowns,
                serviceAreas: annotatedServiceAreas,
            },
            parentState: stateRecord,
            isParentStateActive,
            configurationVersion,
            coverageAnalysis: {
                uniquePostalCodes,
                uniquePostalCodesCount: uniquePostalCodes.length,
                overlappingPostalCodes,
                missingBoundariesCount,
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
        const { name, cityTownId, postalCodes, boundaries, isActive, deliveryEligible } = req.body;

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

        let normalizedBoundaries: any = null;
        try {
            normalizedBoundaries = normalizeCoverageBoundaries(boundaries);
        } catch (bErr: any) {
            return res.status(400).json({ message: bErr?.message || "Invalid coverage boundaries" });
        }

        const effectiveActive = isActive !== undefined ? Boolean(isActive) : false;
        const area = await prisma.serviceArea.create({
            data: {
                districtId,
                cityTownId: cityTownId || null,
                name: normalizedName,
                postalCodes: normalizedPostalCodes,
                boundaries: normalizedBoundaries,
                isActive: effectiveActive,
                deliveryEligible: deliveryEligible !== undefined ? Boolean(deliveryEligible) : effectiveActive,
            }
        });

        await logAudit(req, "SERVICE_AREA", area.id, "CREATE_SERVICE_AREA", null, area);
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: normalizedBoundaries ? "COVERAGE" : "SERVICE_AREA",
            entityId: area.id,
            districtId,
            reason: req.body?.reason || `Locality ${area.name} created`,
        });

        return res.status(201).json({ message: "Service area created successfully", serviceArea: area, configurationVersion });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateServiceArea = async (req: Request, res: Response) => {
    try {
        const { id, areaId } = req.params as { id: string; areaId: string };
        const { name, cityTownId, postalCodes, boundaries, isActive, deliveryEligible, reason } = req.body;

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
        if (postalCodes !== undefined) {
            data.postalCodes = Array.isArray(postalCodes)
                ? postalCodes.map((p: any) => String(p).trim()).filter(Boolean)
                : typeof postalCodes === "string"
                    ? postalCodes.split(",").map(p => p.trim()).filter(Boolean)
                    : [];
        }
        if (boundaries !== undefined) {
            try {
                data.boundaries = normalizeCoverageBoundaries(boundaries);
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

        const updated = await prisma.serviceArea.update({
            where: { id: areaId },
            data
        });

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
