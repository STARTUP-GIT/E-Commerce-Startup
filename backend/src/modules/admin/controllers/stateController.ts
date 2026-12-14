import type { Request, Response } from "express";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { INDIA_STATES_AND_UTS_MASTER } from "../../../location-platform/master-data/indiaMasterDataset.js";
import { IndiaMasterDataImportService } from "../../../location-platform/master-data/IndiaMasterDataImportService.js";
import {
    assertRegionAccess,
    canAccessStateSync,
    getEffectiveRegionAccess,
    RegionPermissionError,
} from "../services/regionScopeService.js";

const MASTER_BY_NAME = new Map(
    INDIA_STATES_AND_UTS_MASTER.map((s) => [s.name.trim().toLowerCase(), s])
);

async function recordStateAudit(req: Request, entityId: string, action: string, prevVal: any, nextVal: any, stateName: string, version?: number) {
    try {
        const adminId = (req as any).adminId || null;
        let adminEmail: string | null = null;
        let adminName: string | null = null;
        if (adminId) {
            const admin = await prisma.admin.findUnique({ where: { id: adminId }, select: { email: true, firstName: true, lastName: true } });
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
                entityType: "STATE",
                entityId,
                action,
                previousValues: prevVal ? JSON.parse(JSON.stringify(prevVal)) : null,
                newValues: nextVal ? JSON.parse(JSON.stringify(nextVal)) : null,
                regionScope: `STATE / ${stateName}`,
                reason: typeof req.body?.reason === "string" ? req.body.reason.trim() : null,
                ...(version !== undefined ? { configurationVersion: version } : {}),
            },
        });
    } catch {
        // Non-blocking audit
    }
}

export const createState = async (req: Request, res: Response) => {
    try {
        await assertRegionAccess((req as any).adminId, {}, "WRITE");

        const { name, isActive, code, stateType, subdivisionLabel, lgdCode } = req.body;
        if (!name?.trim()) {
            return res.status(400).json({ message: "State name is required" });
        }

        const normalized = name.trim();
        const existing = await prisma.state.findUnique({ where: { name: normalized } });
        if (existing) {
            return res.status(400).json({ message: "State already exists" });
        }

        const master = MASTER_BY_NAME.get(normalized.toLowerCase());
        const state = await (prisma.state as any).create({
            data: {
                name: normalized,
                code: typeof code === "string" && code.trim() ? code.trim().toUpperCase() : master?.code || null,
                stateType: stateType === "UNION_TERRITORY" ? "UNION_TERRITORY" : master?.stateType || "STATE",
                countryCode: "IN",
                countryName: "India",
                subdivisionLabel:
                    typeof subdivisionLabel === "string" && subdivisionLabel.trim()
                        ? subdivisionLabel.trim()
                        : master?.subdivisionLabel || "Subdistrict / Taluk",
                lgdCode: typeof lgdCode === "string" && lgdCode.trim() ? lgdCode.trim() : master?.lgdCode || null,
                isActive: isActive !== undefined ? !!isActive : false,
            },
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: state.id,
            stateName: state.name,
            reason: req.body?.reason || "State created",
        });

        await recordStateAudit(req, state.id, "CREATE_STATE", null, state, state.name, configurationVersion);

        return res.status(201).json({ message: "State created successfully", state, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("CREATE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getStates = async (req: Request, res: Response) => {
    try {
        const access = await getEffectiveRegionAccess((req as any).adminId);
        const search = String(req.query.search || "").trim().toLowerCase();
        const stateTypeFilter = String(req.query.stateType || "ALL").trim().toUpperCase();
        const statusFilter = String(req.query.status || "ALL").trim().toUpperCase();
        const sortBy = String(req.query.sortBy || "name").trim();
        const sortOrder = String(req.query.sortOrder || "asc").trim().toLowerCase() === "desc" ? "desc" : "asc";

        const [states, districts, subdivisions, towns, localities, serviceAreas, geometries] = await Promise.all([
            prisma.state.findMany({ orderBy: { name: "asc" } }),
            prisma.city.findMany({ select: { id: true, state: true, isActive: true } }),
            (prisma as any).subdivision?.findMany ? (prisma as any).subdivision.findMany({ select: { id: true, districtId: true } }) : Promise.resolve([]),
            prisma.cityTown.findMany({ select: { id: true, districtId: true, settlementType: true } }),
            (prisma as any).locality?.findMany ? (prisma as any).locality.findMany({ select: { id: true, districtId: true } }) : Promise.resolve([]),
            prisma.serviceArea.findMany({ select: { id: true, districtId: true, isActive: true, deliveryEligible: true } }),
            (prisma as any).serviceAreaGeometry?.findMany
                ? (prisma as any).serviceAreaGeometry.findMany({
                      where: { isActive: true, isDraft: false },
                      select: { id: true, serviceAreaId: true },
                  })
                : Promise.resolve([]),
        ]);

        const districtToStateKey = new Map(districts.map((d) => [d.id, d.state.trim().toLowerCase()]));
        const publishedAreaIds = new Set((geometries as any[]).map((g) => g.serviceAreaId));

        const countsByState = new Map<string, {
            districtsCount: number;
            activeDistrictsCount: number;
            subdivisionsCount: number;
            townsCount: number;
            villagesCount: number;
            localitiesCount: number;
            serviceAreasCount: number;
            publishedCoverageAreasCount: number;
        }>();

        const ensureBucket = (stateKey: string) => {
            if (!countsByState.has(stateKey)) {
                countsByState.set(stateKey, {
                    districtsCount: 0,
                    activeDistrictsCount: 0,
                    subdivisionsCount: 0,
                    townsCount: 0,
                    villagesCount: 0,
                    localitiesCount: 0,
                    serviceAreasCount: 0,
                    publishedCoverageAreasCount: 0,
                });
            }
            return countsByState.get(stateKey)!;
        };

        for (const d of districts) {
            const bucket = ensureBucket(d.state.trim().toLowerCase());
            bucket.districtsCount++;
            if (d.isActive) bucket.activeDistrictsCount++;
        }
        for (const s of subdivisions as any[]) {
            const st = districtToStateKey.get(s.districtId);
            if (st) ensureBucket(st).subdivisionsCount++;
        }
        for (const t of towns) {
            const st = districtToStateKey.get(t.districtId);
            if (st) {
                const b = ensureBucket(st);
                if (t.settlementType === "VILLAGE") b.villagesCount++;
                else b.townsCount++;
            }
        }
        for (const l of localities as any[]) {
            const st = districtToStateKey.get(l.districtId);
            if (st) ensureBucket(st).localitiesCount++;
        }
        for (const sa of serviceAreas) {
            const st = districtToStateKey.get(sa.districtId);
            if (st) {
                const b = ensureBucket(st);
                b.serviceAreasCount++;
                if (sa.isActive && sa.deliveryEligible && publishedAreaIds.has(sa.id)) {
                    b.publishedCoverageAreasCount++;
                }
            }
        }

        const visibleStates = states.filter((s) => canAccessStateSync(access, s));

        let enriched = visibleStates.map((s: any) => {
            const key = s.name.trim().toLowerCase();
            const master = MASTER_BY_NAME.get(key);
            const counts = ensureBucket(key);
            const configuredStatus =
                counts.publishedCoverageAreasCount > 0 || counts.activeDistrictsCount > 0
                    ? "CONFIGURED"
                    : counts.districtsCount > 0
                        ? "PARTIAL"
                        : "UNCONFIGURED";
            return {
                ...s,
                code: s.code || master?.code || null,
                stateType: s.stateType || master?.stateType || "STATE",
                countryCode: s.countryCode || "IN",
                countryName: s.countryName || "India",
                subdivisionLabel: s.subdivisionLabel || master?.subdivisionLabel || "Subdistrict / Taluk",
                lgdCode: s.lgdCode || master?.lgdCode || null,
                masterDistrictsCount: master?.districts.length || 0,
                dataCompleteness: master?.dataCompleteness || "CUSTOM",
                configuredStatus,
                effectiveStatus: s.isActive ? "ENABLED" : "DISABLED",
                ...counts,
            };
        });

        const summary = {
            totalStatesAndUts: enriched.length,
            statesCount: enriched.filter((s) => s.stateType === "STATE").length,
            unionTerritoriesCount: enriched.filter((s) => s.stateType === "UNION_TERRITORY").length,
            activeStatesCount: enriched.filter((s) => s.isActive).length,
            configuredStatesCount: enriched.filter((s) => s.configuredStatus === "CONFIGURED").length,
        };

        if (search) {
            enriched = enriched.filter(
                (s) =>
                    s.name.toLowerCase().includes(search) ||
                    (s.code && s.code.toLowerCase().includes(search)) ||
                    (s.lgdCode && s.lgdCode.toLowerCase().includes(search))
            );
        }
        if (stateTypeFilter !== "ALL") {
            enriched = enriched.filter((s) => s.stateType === stateTypeFilter);
        }
        if (statusFilter === "ENABLED") {
            enriched = enriched.filter((s) => s.isActive);
        } else if (statusFilter === "DISABLED") {
            enriched = enriched.filter((s) => !s.isActive);
        }

        enriched.sort((a: any, b: any) => {
            const dir = sortOrder === "desc" ? -1 : 1;
            if (sortBy === "name") return a.name.localeCompare(b.name) * dir;
            const av = Number(a[sortBy] ?? 0);
            const bv = Number(b[sortBy] ?? 0);
            return (av - bv) * dir || a.name.localeCompare(b.name);
        });

        return res.status(200).json({ states: enriched, summary });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("GET STATES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const getStateDetail = async (req: Request, res: Response) => {
    try {
        const rawParam = decodeURIComponent(String(req.params.idOrName || "")).trim();
        if (!rawParam) {
            return res.status(400).json({ message: "State ID or name is required" });
        }

        const state = await prisma.state.findFirst({
            where: {
                OR: [
                    { id: rawParam },
                    { name: { equals: rawParam, mode: "insensitive" } },
                    { code: { equals: rawParam, mode: "insensitive" } } as any,
                ],
            },
        });

        if (!state) {
            return res.status(404).json({ message: "State or Union Territory not found" });
        }

        await assertRegionAccess((req as any).adminId, { stateId: state.id, stateName: state.name }, "READ");

        const districts = await prisma.city.findMany({
            where: { state: { equals: state.name, mode: "insensitive" } },
            orderBy: { name: "asc" },
        });
        const districtIds = districts.map((d) => d.id);

        const [subdivisions, towns, localities, serviceAreas, geometries, pincodes, importHistory, auditHistory] =
            await Promise.all([
                districtIds.length && (prisma as any).subdivision?.findMany
                    ? (prisma as any).subdivision.findMany({
                          where: { districtId: { in: districtIds } },
                          orderBy: { name: "asc" },
                      })
                    : Promise.resolve([]),
                districtIds.length
                    ? prisma.cityTown.findMany({
                          where: { districtId: { in: districtIds } },
                          orderBy: { name: "asc" },
                      })
                    : Promise.resolve([]),
                districtIds.length && (prisma as any).locality?.findMany
                    ? (prisma as any).locality.findMany({
                          where: { districtId: { in: districtIds } },
                          orderBy: { name: "asc" },
                      })
                    : Promise.resolve([]),
                districtIds.length
                    ? prisma.serviceArea.findMany({
                          where: { districtId: { in: districtIds } },
                          orderBy: { name: "asc" },
                      })
                    : Promise.resolve([]),
                districtIds.length && (prisma as any).serviceAreaGeometry?.findMany
                    ? (prisma as any).serviceAreaGeometry.findMany({
                          where: { serviceArea: { districtId: { in: districtIds } } },
                          orderBy: { updatedAt: "desc" },
                      })
                    : Promise.resolve([]),
                (prisma as any).pincode?.findMany
                    ? (prisma as any).pincode.findMany({
                          where: {
                              OR: [
                                  { stateName: { equals: state.name, mode: "insensitive" } },
                                  ...(districtIds.length ? [{ districtId: { in: districtIds } }] : []),
                              ],
                          },
                          orderBy: { code: "asc" },
                      })
                    : Promise.resolve([]),
                (prisma as any).geoImportBatch?.findMany
                    ? (prisma as any).geoImportBatch.findMany({
                          where: {
                              OR: [
                                  { stateName: { equals: state.name, mode: "insensitive" } },
                                  { stateName: { contains: "India", mode: "insensitive" } },
                              ],
                          },
                          orderBy: { createdAt: "desc" },
                          take: 20,
                      })
                    : Promise.resolve([]),
                prisma.locationAuditLog.findMany({
                    where: {
                        OR: [
                            { regionScope: { contains: state.name, mode: "insensitive" } },
                            { entityId: state.id },
                            ...(districtIds.length ? [{ entityId: { in: districtIds } }] : []),
                        ],
                    },
                    orderBy: { createdAt: "desc" },
                    take: 40,
                }),
            ]);

        const publishedAreaIds = new Set(
            (geometries as any[]).filter((g) => g.isActive && !g.isDraft).map((g) => g.serviceAreaId)
        );
        const master = MASTER_BY_NAME.get(state.name.trim().toLowerCase());

        const enrichedDistricts = districts.map((d) => {
            const dSubs = (subdivisions as any[]).filter((s) => s.districtId === d.id);
            const dTowns = towns.filter((t) => t.districtId === d.id);
            const dLocs = (localities as any[]).filter((l) => l.districtId === d.id);
            const dAreas = serviceAreas.filter((a) => a.districtId === d.id);
            const dPublished = dAreas.filter((a) => a.isActive && a.deliveryEligible && publishedAreaIds.has(a.id));
            return {
                ...d,
                subdivisionsCount: dSubs.length,
                townsCount: dTowns.filter((t) => t.settlementType !== "VILLAGE").length,
                villagesCount: dTowns.filter((t) => t.settlementType === "VILLAGE").length,
                localitiesCount: dLocs.length,
                serviceAreasCount: dAreas.length,
                publishedCoverageAreasCount: dPublished.length,
                effectiveServiceable: state.isActive && d.isActive && dPublished.length > 0,
            };
        });

        const publishedCoverageAreasCount = serviceAreas.filter(
            (a) => a.isActive && a.deliveryEligible && publishedAreaIds.has(a.id)
        ).length;

        return res.status(200).json({
            state: {
                ...(state as any),
                code: (state as any).code || master?.code || null,
                stateType: (state as any).stateType || master?.stateType || "STATE",
                countryCode: (state as any).countryCode || "IN",
                countryName: (state as any).countryName || "India",
                subdivisionLabel: (state as any).subdivisionLabel || master?.subdivisionLabel || "Subdistrict / Taluk",
                lgdCode: (state as any).lgdCode || master?.lgdCode || null,
                effectiveStatus: state.isActive ? "ENABLED" : "DISABLED",
                configuredStatus:
                    publishedCoverageAreasCount > 0 || districts.some((d) => d.isActive)
                        ? "CONFIGURED"
                        : districts.length > 0
                            ? "PARTIAL"
                            : "UNCONFIGURED",
            },
            dataCompleteness: {
                districtsInMaster: master?.districts.length || 0,
                districtsImported: districts.length,
                subdivisionsCount: subdivisions.length,
                townsCount: towns.filter((t) => t.settlementType !== "VILLAGE").length,
                villagesCount: towns.filter((t) => t.settlementType === "VILLAGE").length,
                localitiesCount: localities.length,
                pincodesCount: pincodes.length,
                serviceAreasCount: serviceAreas.length,
                publishedCoverageAreasCount,
                completenessLevel: master?.dataCompleteness || "CUSTOM",
            },
            districts: enrichedDistricts,
            subdivisions,
            towns,
            localities,
            serviceAreas,
            geometries,
            pincodes,
            importHistory,
            auditHistory,
        });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("GET STATE DETAIL ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const syncIndiaStates = async (req: Request, res: Response) => {
    try {
        await assertRegionAccess((req as any).adminId, {}, "WRITE");
        const result = await IndiaMasterDataImportService.ensureAllIndianStatesSeeded();
        invalidatePublicCache();
        return res.status(200).json({
            message: "All 28 Indian States and 8 Union Territories synchronized.",
            ...result,
        });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("SYNC INDIA STATES ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const updateState = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const { name, isActive, code, stateType, subdivisionLabel, lgdCode } = req.body;

        if (!id) {
            return res.status(400).json({ message: "State ID is required" });
        }

        const existing = await prisma.state.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "State not found" });
        }

        await assertRegionAccess((req as any).adminId, { stateId: id, stateName: existing.name }, "WRITE");

        const data: any = {};
        if (name?.trim()) {
            const normalized = name.trim();
            const duplicate = await prisma.state.findFirst({ where: { name: normalized, NOT: { id } } });
            if (duplicate) {
                return res.status(400).json({ message: "Another state with this name already exists" });
            }
            data.name = normalized;
        }

        if (isActive !== undefined) {
            data.isActive = !!isActive;
        }
        if (typeof code === "string") {
            data.code = code.trim() ? code.trim().toUpperCase() : null;
        }
        if (stateType === "STATE" || stateType === "UNION_TERRITORY") {
            data.stateType = stateType;
        }
        if (typeof subdivisionLabel === "string" && subdivisionLabel.trim()) {
            data.subdivisionLabel = subdivisionLabel.trim();
        }
        if (typeof lgdCode === "string") {
            data.lgdCode = lgdCode.trim() || null;
        }

        const updated = await prisma.state.update({
            where: { id },
            data,
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: updated.id,
            stateName: updated.name,
            reason: req.body?.reason || (isActive !== undefined ? `State ${Boolean(isActive) ? "enabled" : "disabled"}` : "State updated"),
        });

        await recordStateAudit(
            req,
            id,
            isActive !== undefined ? (Boolean(isActive) ? "ENABLE_STATE" : "DISABLE_STATE") : "UPDATE_STATE",
            existing,
            updated,
            updated.name,
            configurationVersion
        );

        return res.status(200).json({ message: "State updated successfully", state: updated, configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("UPDATE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

export const deleteState = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        if (!id) {
            return res.status(400).json({ message: "State ID is required" });
        }

        const existing = await prisma.state.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "State not found" });
        }

        await assertRegionAccess((req as any).adminId, { stateId: id, stateName: existing.name }, "WRITE");

        await prisma.state.delete({ where: { id } });
        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "STATE",
            entityId: id,
            stateName: existing.name,
            reason: req.body?.reason || "State deleted",
        });

        await recordStateAudit(req, id, "DELETE_STATE", existing, null, existing.name, configurationVersion);

        return res.status(200).json({ message: "State deleted successfully", configurationVersion });
    } catch (error: any) {
        if (error instanceof RegionPermissionError) {
            return res.status(error.statusCode).json({ message: error.message, code: error.code });
        }
        console.error("DELETE STATE ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
