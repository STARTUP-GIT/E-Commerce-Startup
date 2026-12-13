import type { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma.js";
import { invalidatePublicCache } from "../../../middleware/cache.js";
import { LocationConfigService } from "../../../services/location/locationConfig.service.js";
import { LocationRequestService, buildNormalizedLocationKey, normalizeTextKey } from "../../../services/location/locationRequest.service.js";
import { computeDistanceMeters, normalizeGeometryFromInput } from "../../../services/location/spatial.service.js";
import { isPostGisAvailable, validatePolygonGeometry } from "../../../location-platform/spatial/SpatialGeometryEngine.js";
import { getAdminPermissions, matchesPermission } from "../services/permissionService.js";
import { assertRegionAccess, getEffectiveRegionAccess, RegionPermissionError } from "../services/regionScopeService.js";

/**
 * GET /api/admin/location-requests
 * Filterable list of customer, seller, and delivery location requests (with privacy protection).
 */
export const listLocationRequests = async (req: Request, res: Response) => {
    try {
        const {
            requestType,
            status,
            classification,
            state,
            district,
            search,
            hasCoordinates,
            includeIdentity,
            page = "1",
            limit = "50",
        } = req.query;

        const where: any = {};

        if (requestType && ["CUSTOMER", "SELLER", "DELIVERY"].includes(String(requestType).toUpperCase())) {
            where.requestType = String(requestType).toUpperCase();
        }
        if (status) {
            where.status = String(status).toUpperCase();
        }
        if (classification) {
            where.classification = String(classification).toUpperCase();
        }
        if (state) {
            where.state = { equals: String(state).trim(), mode: "insensitive" };
        }
        if (district) {
            where.district = { equals: String(district).trim(), mode: "insensitive" };
        }
        if (hasCoordinates === "true") {
            where.latitude = { not: null };
            where.longitude = { not: null };
        }
        if (search) {
            const query = String(search).trim();
            where.OR = [
                { locality: { contains: query, mode: "insensitive" } },
                { road: { contains: query, mode: "insensitive" } },
                { address: { contains: query, mode: "insensitive" } },
                { city: { contains: query, mode: "insensitive" } },
                { district: { contains: query, mode: "insensitive" } },
                { state: { contains: query, mode: "insensitive" } },
                { postalCode: { contains: query, mode: "insensitive" } },
            ];
        }

        const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(String(limit), 10) || 50));
        const skip = (pageNum - 1) * limitNum;

        const adminId = (req as any).adminId as string | undefined;
        const access = await getEffectiveRegionAccess(adminId!);
        const perms = adminId ? await getAdminPermissions(adminId) : [];
        const canViewIdentity =
            includeIdentity === "true" &&
            (access.isSuperAdmin ||
                matchesPermission(perms, "customers.view") ||
                matchesPermission(perms, "sellers.view"));

        const [rawRequests, totalCount] = await Promise.all([
            prisma.locationRequest.findMany({
                where,
                include: canViewIdentity
                    ? {
                          customer: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, createdAt: true } },
                          seller: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, createdAt: true } },
                      }
                    : undefined,
                orderBy: [{ priority: "desc" }, { occurrenceCount: "desc" }, { lastRequestedAt: "desc" }],
                skip,
                take: limitNum,
            }),
            prisma.locationRequest.count({ where }),
        ]);

        const requests = rawRequests.map((r: any) => LocationRequestService.sanitizeForAdmin(r, canViewIdentity));

        const [pendingCount, reviewedCount, approvedCount, rejectedCount, dismissedCount, unconfiguredCount] = await Promise.all([
            prisma.locationRequest.count({ where: { status: "PENDING" } }),
            prisma.locationRequest.count({ where: { status: "REVIEWED" } }),
            prisma.locationRequest.count({ where: { status: { in: ["APPROVED", "APPROVED_FOR_FUTURE"] } } }),
            prisma.locationRequest.count({ where: { status: "REJECTED" } }),
            prisma.locationRequest.count({ where: { status: "DISMISSED" } }),
            prisma.locationRequest.count({ where: { classification: "UNCONFIGURED", status: { in: ["PENDING", "REVIEWED"] } } }),
        ]);

        return res.status(200).json({
            requests,
            pagination: {
                total: totalCount,
                page: pageNum,
                limit: limitNum,
                totalPages: Math.ceil(totalCount / limitNum),
            },
            counts: {
                total: totalCount,
                pending: pendingCount,
                reviewed: reviewedCount,
                approvedForFuture: approvedCount,
                approved: approvedCount,
                rejected: rejectedCount,
                dismissed: dismissedCount,
                unconfigured: unconfiguredCount,
            },
        });
    } catch (error: any) {
        console.error("LIST LOCATION REQUESTS ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * PATCH /api/admin/location-requests/:id
 */
export const updateLocationRequest = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const { status, adminNotes, priority } = req.body;

        const existing = await prisma.locationRequest.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ message: "Location request not found" });
        }

        const validStatuses = ["PENDING", "REVIEWED", "APPROVED", "APPROVED_FOR_FUTURE", "REJECTED", "DISMISSED"];
        if (status && !validStatuses.includes(status)) {
            return res.status(400).json({ message: `Invalid status. Must be one of: ${validStatuses.join(", ")}` });
        }

        const data: any = {};
        if (status) {
            data.status = status;
            data.reviewedByAdminId = (req as any).adminId || null;
            data.reviewedAt = new Date();
        }
        if (adminNotes !== undefined) data.adminNotes = adminNotes?.trim() || null;
        if (priority !== undefined) data.priority = Number(priority);

        const updated = await prisma.locationRequest.update({
            where: { id },
            data,
        });

        return res.status(200).json({
            message: "Location request updated successfully",
            request: LocationRequestService.sanitizeForAdmin(updated, false),
        });
    } catch (error: any) {
        console.error("UPDATE LOCATION REQUEST ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * POST /api/admin/location-requests/:id/create-service-area
 * Creates a new geographic ServiceArea (plus District / Town / Locality if needed) from a LocationRequest.
 */
export const createServiceAreaFromRequest = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const {
            districtId,
            townId,
            townName,
            localityId,
            localityName,
            serviceAreaName,
            postalCodes,
            boundaries,
            isActive = false,
            deliveryEligible,
            priority = 0,
        } = req.body;

        const locReq = await prisma.locationRequest.findUnique({ where: { id } });
        if (!locReq) {
            return res.status(404).json({ message: "Location request not found" });
        }

        let geom: ReturnType<typeof normalizeGeometryFromInput>;
        try {
            geom = normalizeGeometryFromInput(boundaries);
        } catch (err: any) {
            return res.status(400).json({ message: err?.message || "Invalid geographic boundaries" });
        }

        const targetStateName = locReq.state || "Karnataka";
        const targetDistrictName = (locReq.district || locReq.city || "").trim();

        let district = districtId
            ? await prisma.city.findUnique({ where: { id: districtId } })
            : targetDistrictName
            ? await prisma.city.findFirst({
                  where: {
                      state: { equals: targetStateName, mode: "insensitive" },
                      name: { equals: targetDistrictName, mode: "insensitive" },
                  },
              })
            : null;

        if (!district) {
            if (!targetDistrictName) {
                return res.status(400).json({ message: "districtId or a valid district name is required" });
            }
            district = await prisma.city.create({
                data: {
                    name: targetDistrictName,
                    state: targetStateName,
                    isActive: false,
                    launchStatus: "COMING_SOON",
                },
            });
        }

        let targetTownId = townId || null;
        if (!targetTownId && (townName || locReq.city)) {
            const tName = (townName || locReq.city || district.name).trim();
            let town = await prisma.cityTown.findFirst({
                where: { districtId: district.id, name: { equals: tName, mode: "insensitive" } },
            });
            if (!town) {
                town = await prisma.cityTown.create({
                    data: {
                        districtId: district.id,
                        name: tName,
                        displayName: tName,
                        isActive: false,
                        launchStatus: "COMING_SOON",
                    },
                });
            }
            targetTownId = town.id;
        }

        const locLabel = (localityName || locReq.locality || serviceAreaName || locReq.city || "").trim();
        let targetLocalityId = localityId || null;
        if (!targetLocalityId && locLabel && (prisma as any).locality) {
            const norm = normalizeTextKey(locLabel) || locLabel.toLowerCase().replace(/[^a-z0-9]/g, "");
            let loc = await (prisma as any).locality.findFirst({
                where: { districtId: district.id, normalizedName: norm },
            });
            if (!loc) {
                loc = await (prisma as any).locality.create({
                    data: {
                        districtId: district.id,
                        cityTownId: targetTownId,
                        name: locLabel,
                        normalizedName: norm,
                        displayName: locLabel,
                        postalCodes: locReq.postalCode ? [locReq.postalCode] : [],
                        isActive: Boolean(isActive),
                        latitude: locReq.latitude,
                        longitude: locReq.longitude,
                    },
                });
            }
            targetLocalityId = loc.id;
        }

        const areaName = (serviceAreaName || locLabel || `Area ${locReq.id.slice(-6)}`).trim();
        const existingArea = await prisma.serviceArea.findFirst({
            where: { districtId: district.id, name: { equals: areaName, mode: "insensitive" } },
        });
        if (existingArea) {
            return res.status(400).json({ message: `Service area "${areaName}" already exists in ${district.name}` });
        }

        const parsedPins: string[] = Array.isArray(postalCodes)
            ? postalCodes.map((p: any) => String(p).trim()).filter(Boolean)
            : typeof postalCodes === "string"
            ? postalCodes.split(",").map((p) => p.trim()).filter(Boolean)
            : locReq.postalCode
            ? [locReq.postalCode]
            : [];

        const area = await prisma.serviceArea.create({
            data: {
                districtId: district.id,
                cityTownId: targetTownId,
                localityId: targetLocalityId,
                name: areaName,
                postalCodes: parsedPins,
                boundaries: geom.boundaries ?? Prisma.JsonNull,
                geometryType: geom.geometryType,
                polygonGeoJson: geom.polygonGeoJson ?? Prisma.JsonNull,
                centerLat: geom.centerLat ?? (locReq.latitude ? Number(locReq.latitude) : null),
                centerLng: geom.centerLng ?? (locReq.longitude ? Number(locReq.longitude) : null),
                radiusMeters: geom.radiusMeters,
                minLat: geom.minLat,
                maxLat: geom.maxLat,
                minLng: geom.minLng,
                maxLng: geom.maxLng,
                priority: Number(priority) || 0,
                source: "REQUEST_PROMOTED",
                isActive: Boolean(isActive),
                deliveryEligible: deliveryEligible !== undefined ? Boolean(deliveryEligible) : Boolean(isActive),
            },
        });

        if ((String(geom.geometryType) === "POLYGON" || String(geom.geometryType) === "MULTIPOLYGON") && geom.polygonGeoJson) {
            try {
                const v = validatePolygonGeometry(geom.polygonGeoJson);
                if (v.valid && v.normalized && (prisma as any).serviceAreaGeometry) {
                    const createdGeom = await (prisma as any).serviceAreaGeometry.create({
                        data: {
                            serviceAreaId: area.id,
                            name: area.name,
                            geometryType: v.normalized.geometryType,
                            geoJson: v.normalized.geoJson as any,
                            minLat: v.normalized.minLat,
                            maxLat: v.normalized.maxLat,
                            minLng: v.normalized.minLng,
                            maxLng: v.normalized.maxLng,
                            centerLat: v.normalized.centerLat,
                            centerLng: v.normalized.centerLng,
                            areaSqMeters: v.normalized.areaSqMeters,
                            priority: area.priority,
                            isActive: area.isActive,
                            isDraft: false,
                        },
                    });
                    if (createdGeom?.id && (await isPostGisAvailable().catch(() => false))) {
                        const multiPoly =
                            v.normalized.geoJson.type === "MultiPolygon"
                                ? v.normalized.geoJson
                                : { type: "MultiPolygon", coordinates: [v.normalized.geoJson.coordinates] };
                        await prisma
                            .$executeRawUnsafe(
                                `UPDATE service_area_geometries SET geom = ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) WHERE id = $2`,
                                JSON.stringify(multiPoly),
                                createdGeom.id
                            )
                            .catch(() => {});
                    }
                }
            } catch {
                // Non-blocking in mock
            }
        }

        const updatedRequest = await prisma.locationRequest.update({
            where: { id },
            data: {
                status: "APPROVED",
                matchedServiceAreaId: area.id,
                reviewedByAdminId: (req as any).adminId || null,
                reviewedAt: new Date(),
            },
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "COVERAGE",
            entityId: area.id,
            districtId: district.id,
            stateName: district.state,
            reason: `Created service area ${area.name} from location request`,
        });

        return res.status(201).json({
            message: `Service area "${area.name}" created from location request`,
            serviceArea: area,
            request: LocationRequestService.sanitizeForAdmin(updatedRequest, false),
            configurationVersion,
        });
    } catch (error: any) {
        console.error("CREATE AREA FROM REQUEST ERROR:", error);
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * POST /api/admin/location-requests/:id/assign-area
 * Associates an unknown location request with an existing ServiceArea (and optionally merges PIN / alias / boundaries).
 */
export const assignRequestToServiceArea = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const { serviceAreaId, addPostalCode, addLocalityAlias, boundaries } = req.body;

        if (!serviceAreaId) {
            return res.status(400).json({ message: "serviceAreaId is required" });
        }

        const [locReq, area] = await Promise.all([
            prisma.locationRequest.findUnique({ where: { id } }),
            prisma.serviceArea.findUnique({ where: { id: serviceAreaId }, include: { district: true, locality: true } }),
        ]);

        if (!locReq) return res.status(404).json({ message: "Location request not found" });
        if (!area) return res.status(404).json({ message: "Target service area not found" });

        const areaUpdates: any = {};
        if (addPostalCode && locReq.postalCode) {
            const pins = new Set(area.postalCodes || []);
            pins.add(locReq.postalCode);
            areaUpdates.postalCodes = Array.from(pins);
        }
        if (boundaries) {
            const geom = normalizeGeometryFromInput(boundaries);
            areaUpdates.boundaries = geom.boundaries ?? Prisma.JsonNull;
            areaUpdates.geometryType = geom.geometryType;
            areaUpdates.polygonGeoJson = geom.polygonGeoJson ?? Prisma.JsonNull;
            areaUpdates.centerLat = geom.centerLat;
            areaUpdates.centerLng = geom.centerLng;
            areaUpdates.radiusMeters = geom.radiusMeters;
            areaUpdates.minLat = geom.minLat;
            areaUpdates.maxLat = geom.maxLat;
            areaUpdates.minLng = geom.minLng;
            areaUpdates.maxLng = geom.maxLng;
        }

        if (Object.keys(areaUpdates).length > 0) {
            areaUpdates.version = Number((area as any).version || 1) + 1;
            await prisma.serviceArea.update({ where: { id: area.id }, data: areaUpdates });
        }

        if (addLocalityAlias && locReq.locality && area.localityId && (prisma as any).locality) {
            const loc = await (prisma as any).locality.findUnique({ where: { id: area.localityId } });
            if (loc) {
                const aliases = new Set(loc.aliases || []);
                aliases.add(locReq.locality);
                await (prisma as any).locality.update({
                    where: { id: loc.id },
                    data: { aliases: Array.from(aliases) },
                });
            }
        }

        const updatedRequest = await prisma.locationRequest.update({
            where: { id },
            data: {
                status: "APPROVED",
                matchedServiceAreaId: area.id,
                reviewedByAdminId: (req as any).adminId || null,
                reviewedAt: new Date(),
            },
        });

        invalidatePublicCache();
        const configurationVersion = await LocationConfigService.bumpVersion({
            entityType: "COVERAGE",
            entityId: area.id,
            districtId: area.districtId,
            stateName: area.district?.state,
            reason: `Associated location request with ${area.name}`,
        });

        return res.status(200).json({
            message: `Location request associated with "${area.name}"`,
            request: LocationRequestService.sanitizeForAdmin(updatedRequest, false),
            configurationVersion,
        });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * POST /api/admin/location-requests/:id/dismiss-duplicates
 * Merges nearby (<= 250m) or matching-key open requests into this primary request and marks duplicates DISMISSED.
 */
export const dismissDuplicateRequests = async (req: Request, res: Response) => {
    try {
        const id = req.params.id as string;
        const primary = await prisma.locationRequest.findUnique({ where: { id } });
        if (!primary) return res.status(404).json({ message: "Location request not found" });

        const primaryKey =
            primary.normalizedKey ||
            buildNormalizedLocationKey({
                state: primary.state,
                district: primary.district,
                city: primary.city,
                locality: primary.locality,
                postalCode: primary.postalCode,
            });
        const pLat = primary.latitude !== null ? Number(primary.latitude) : null;
        const pLng = primary.longitude !== null ? Number(primary.longitude) : null;

        const candidates = await prisma.locationRequest.findMany({
            where: {
                id: { not: id },
                status: { in: ["PENDING", "REVIEWED"] },
                state: { equals: primary.state, mode: "insensitive" },
            },
        });

        const dupIds: string[] = [];
        let extraOccurrences = 0;

        for (const cand of candidates) {
            const cLat = cand.latitude !== null ? Number(cand.latitude) : null;
            const cLng = cand.longitude !== null ? Number(cand.longitude) : null;
            const closeByCoords = pLat !== null && pLng !== null && cLat !== null && cLng !== null && computeDistanceMeters(pLat, pLng, cLat, cLng) <= 250;
            const sameKey = Boolean(primaryKey && primaryKey !== "|||" && cand.normalizedKey === primaryKey);
            if (closeByCoords || sameKey) {
                dupIds.push(cand.id);
                extraOccurrences += cand.occurrenceCount || 1;
            }
        }

        if (dupIds.length > 0) {
            await prisma.$transaction([
                prisma.locationRequest.updateMany({
                    where: { id: { in: dupIds } },
                    data: {
                        status: "DISMISSED",
                        adminNotes: `Merged into duplicate primary request ${id}`,
                        reviewedByAdminId: (req as any).adminId || null,
                        reviewedAt: new Date(),
                    },
                }),
                prisma.locationRequest.update({
                    where: { id },
                    data: {
                        occurrenceCount: (primary.occurrenceCount || 1) + extraOccurrences,
                    },
                }),
            ]);
        }

        return res.status(200).json({
            message: dupIds.length > 0 ? `Dismissed ${dupIds.length} duplicate requests` : "No duplicate requests found",
            dismissedCount: dupIds.length,
        });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};

/**
 * GET /api/admin/location-requests/summary
 */
export const getLocationRequestsSummary = async (req: Request, res: Response) => {
    try {
        const requests = await prisma.locationRequest.findMany({
            where: { status: { in: ["PENDING", "REVIEWED"] } },
            select: {
                state: true,
                district: true,
                city: true,
                locality: true,
                status: true,
                requestType: true,
                occurrenceCount: true,
                classification: true,
            },
        });

        const countsMap: Record<
            string,
            { state: string; district: string; locality: string | null; customerCount: number; sellerCount: number; total: number }
        > = {};

        for (const r of requests) {
            const districtName = r.district || r.city || "Unknown";
            const locName = r.locality || null;
            const key = `${r.state}::${districtName}::${locName || ""}`;
            const weight = r.occurrenceCount || 1;
            if (!countsMap[key]) {
                countsMap[key] = {
                    state: r.state,
                    district: districtName,
                    locality: locName,
                    customerCount: 0,
                    sellerCount: 0,
                    total: 0,
                };
            }
            if (r.requestType === "SELLER") countsMap[key].sellerCount += weight;
            else countsMap[key].customerCount += weight;
            countsMap[key].total += weight;
        }

        const topRequested = Object.values(countsMap).sort((a, b) => b.total - a.total).slice(0, 20);

        return res.status(200).json({
            summary: topRequested,
            totalRequests: requests.length,
        });
    } catch (error: any) {
        return res.status(500).json({ message: error.message || "Internal Server Error" });
    }
};
