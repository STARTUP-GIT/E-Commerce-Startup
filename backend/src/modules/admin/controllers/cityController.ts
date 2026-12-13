import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { ensureDistrictLocationsPopulated } from "./districtDetailController.js";
import {
    assertRegionAccess,
    canAccessDistrictSync,
    getEffectiveRegionAccess,
    RegionPermissionError,
} from "../services/regionScopeService.js";

export const createCity = async (req: Request, res: Response) => {
    try {
        const { name, state, isActive } = req.body;
        if (!name?.trim()) {
            return res.status(400).json({ message: "City name is required" });
        }
        const targetStateName = state?.trim() || "Karnataka";
        await assertRegionAccess((req as any).adminId, { stateName: targetStateName }, "WRITE");

        const normalized = name.trim();
        const existing = await prisma.city.findUnique({ where: { name: normalized } });
        if (existing) {
            return res.status(400).json({ message: "City already exists" });
        }

        const targetActive = isActive !== undefined ? !!isActive : false;
        const city = await prisma.city.create({
            data: {
                name: normalized,
                state: targetStateName,
                isActive: targetActive,
                ...(targetActive
                    ? { launchStatus: "LAUNCHED", isCustomerEnabled: true, isSellerEnabled: true, isDeliveryEnabled: true }
                    : {}),
            },
        });

        await ensureDistrictLocationsPopulated(city.id, city.name);

        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: city.id,
            districtId: city.id,
            stateName: city.state,
            reason: req.body?.reason || "District created",
        });

        try {
            await (prisma.locationAuditLog as any).create({
                data: {
                    adminId: (req as any).adminId || null,
                    entityType: "DISTRICT",
                    entityId: city.id,
                    action: "CREATE_DISTRICT",
                    previousValues: null,
                    newValues: city,
                    regionScope: `DISTRICT / ${city.state} / ${city.name}`,
                    reason: req.body?.reason || null,
                    configurationVersion,
                },
            });
        } catch {
            // Non-blocking
        }

        return res.status(201).json({ message: "City created successfully", city, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("CREATE CITY ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getCities = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);

        const [cities, states, configurationVersion] = await Promise.all([
            prisma.city.findMany({
                include: {
                    cityTowns: { select: { id: true, isActive: true, launchStatus: true } },
                    localities: { select: { id: true, isActive: true } },
                    serviceAreas: { select: { id: true, isActive: true, cityTownId: true, localityId: true, postalCodes: true } },
                },
                orderBy: { name: "asc" },
            }),
            prisma.state.findMany({ select: { name: true, isActive: true } }),
            LocationConfigService.getVersion(),
        ]);

        const stateActiveMap = new Map(states.map((s) => [s.name.toLowerCase(), s.isActive]));

        const visibleCities = cities.filter((c: any) =>
            canAccessDistrictSync(access, { id: c.id, state: c.state }) ||
            access.scopes.some((s) => (s.scopeLevel === "TOWN" || s.scopeLevel === "LOCALITY" || s.scopeLevel === "SERVICE_AREA") && s.districtId === c.id)
        );

        const enrichedCities = visibleCities.map((c: any) => {
            const towns = c.cityTowns || [];
            const realLocalities = c.localities || [];
            const areas = c.serviceAreas || [];
            const townActiveMap = new Map(
                towns.map((t: any) => [
                    t.id,
                    Boolean(t.isActive && t.launchStatus !== "COMING_SOON" && t.launchStatus !== "PLANNED" && t.launchStatus !== "MAINTENANCE"),
                ])
            );
            const locActiveMap = new Map(realLocalities.map((l: any) => [l.id, Boolean(l.isActive)]));
            const parentStateActive = stateActiveMap.has(c.state.toLowerCase()) ? stateActiveMap.get(c.state.toLowerCase()) : true;
            const districtOperational = Boolean(parentStateActive && c.isActive && !c.maintenanceMode && c.launchStatus === "LAUNCHED");

            const uniquePins = new Set<string>();
            let effectiveActiveAreasCount = 0;
            for (const a of areas) {
                for (const pin of a.postalCodes || []) {
                    if (pin) uniquePins.add(String(pin));
                }
                const parentTownActive = a.cityTownId ? (townActiveMap.get(a.cityTownId) ?? true) : true;
                const parentLocActive = a.localityId ? (locActiveMap.get(a.localityId) ?? true) : true;
                if (districtOperational && parentTownActive && parentLocActive && a.isActive) {
                    effectiveActiveAreasCount++;
                }
            }

            const { cityTowns: _ct, localities: _loc, serviceAreas: _sa, ...rest } = c;
            return {
                ...rest,
                parentStateActive,
                effectiveIsActive: districtOperational,
                townsCount: towns.length,
                activeTownsCount: towns.filter((t: any) => t.isActive).length,
                realLocalitiesCount: realLocalities.length,
                activeRealLocalitiesCount: realLocalities.filter((l: any) => l.isActive).length,
                serviceAreasCount: areas.length,
                localitiesCount: areas.length,
                activeLocalitiesCount: areas.filter((a: any) => a.isActive).length,
                disabledLocalitiesCount: areas.filter((a: any) => !a.isActive).length,
                effectiveActiveLocalitiesCount: effectiveActiveAreasCount,
                postalCodesCount: uniquePins.size,
            };
        });

        res.setHeader("Cache-Control", "no-store, max-age=0");
        return res.status(200).json({ cities: enrichedCities, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("GET CITIES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateCity = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const { name, state, isActive, bulkApplyToChildren, reason } = req.body;

        if (!id) {
            return res.status(400).json({ message: "City ID is required" });
        }

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "City not found" });
        }

        await assertRegionAccess((req as any).adminId, { districtId: id, stateName: existing.state }, "WRITE");

        const data: any = {};
        if (name?.trim()) {
            const normalized = name.trim();
            const duplicate = await prisma.city.findFirst({ where: { name: normalized, NOT: { id } } });
            if (duplicate) {
                return res.status(400).json({ message: "Another city with this name already exists" });
            }
            data.name = normalized;
        }

        if (state?.trim()) {
            data.state = state.trim();
        }

        if (isActive !== undefined) {
            const targetActive = Boolean(isActive);
            data.isActive = targetActive;
            if (targetActive) {
                data.launchStatus = "LAUNCHED";
                data.isCustomerEnabled = true;
                data.isSellerEnabled = true;
                data.isDeliveryEnabled = true;
                data.allowCustomerBrowsing = true;
                data.allowCustomerOrdering = true;
                data.allowSellerRegistration = true;
                data.allowShopCreation = true;
            } else {
                data.isCustomerEnabled = false;
                data.isSellerEnabled = false;
                data.isDeliveryEnabled = false;
                data.allowCustomerOrdering = false;
            }
        }

        const updated = await prisma.$transaction(async (tx) => {
            const cityUpdated = await tx.city.update({
                where: { id },
                data,
            });

            if (isActive !== undefined && bulkApplyToChildren === true) {
                const targetActive = Boolean(isActive);
                await tx.serviceArea.updateMany({
                    where: { districtId: id },
                    data: {
                        isActive: targetActive,
                        deliveryEligible: targetActive,
                    },
                });
                await tx.cityTown.updateMany({
                    where: { districtId: id },
                    data: {
                        isActive: targetActive,
                        ...(targetActive ? { launchStatus: "LAUNCHED" } : {}),
                    },
                });
            }

            return cityUpdated;
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: updated.state,
            reason: reason || (isActive !== undefined ? `District ${Boolean(isActive) ? "enabled" : "disabled"}` : "District updated"),
        });

        try {
            const adminId = (req as any).adminId || null;
            await (prisma.locationAuditLog as any).create({
                data: {
                    adminId,
                    entityType: "DISTRICT",
                    entityId: id,
                    action: isActive !== undefined ? (Boolean(isActive) ? "ENABLE_DISTRICT" : "DISABLE_DISTRICT") : "UPDATE_DISTRICT",
                    previousValues: existing,
                    newValues: reason ? { ...updated, reason } : updated,
                    regionScope: `DISTRICT / ${updated.state} / ${updated.name}`,
                    reason: reason || null,
                    configurationVersion,
                },
            });
        } catch {
            // Non-blocking audit log
        }

        return res.status(200).json({ message: "City updated successfully", city: updated, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("UPDATE CITY ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const deleteCity = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        if (!id) {
            return res.status(400).json({ message: "City ID is required" });
        }

        const existing = await prisma.city.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "City not found" });
        }

        await assertRegionAccess((req as any).adminId, { districtId: id, stateName: existing.state }, "WRITE");

        await prisma.city.delete({ where: { id } });
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "DISTRICT",
            entityId: id,
            districtId: id,
            stateName: existing.state,
            reason: req.body?.reason || "District deleted",
        });

        try {
            await (prisma.locationAuditLog as any).create({
                data: {
                    adminId: (req as any).adminId || null,
                    entityType: "DISTRICT",
                    entityId: id,
                    action: "DELETE_DISTRICT",
                    previousValues: existing,
                    newValues: null,
                    regionScope: `DISTRICT / ${existing.state} / ${existing.name}`,
                    reason: req.body?.reason || null,
                    configurationVersion,
                },
            });
        } catch {
            // Non-blocking
        }

        return res.status(200).json({ message: "City deleted successfully", configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("DELETE CITY ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
