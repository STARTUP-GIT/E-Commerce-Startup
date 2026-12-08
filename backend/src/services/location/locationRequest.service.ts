import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { computeDistanceMeters, isValidCoordinatePair } from "./spatial.service.js";

const PROXIMITY_DEDUP_METERS = 250;

export function normalizeTextKey(val?: string | null): string {
    if (!val) return "";
    return val
        .toLowerCase()
        .replace(/\b(district|dist|taluk|taluka|city|town|stage|phase|block|extension|extn|layout|nagar|nagara|colony)\b/g, "")
        .replace(/[^a-z0-9]/g, "")
        .trim();
}

export function buildNormalizedLocationKey(params: {
    state?: string | null;
    district?: string | null;
    city?: string | null;
    locality?: string | null;
    postalCode?: string | null;
}): string {
    const parts = [
        normalizeTextKey(params.state),
        normalizeTextKey(params.district || params.city),
        normalizeTextKey(params.locality || params.city),
        (params.postalCode || "").replace(/\D/g, ""),
    ];
    return parts.join("|");
}

export interface RecordUnknownLocationParams {
    requestType?: "CUSTOMER" | "SELLER" | "DELIVERY";
    source?: string;
    classification?: "UNCONFIGURED" | "DISABLED" | "MANUAL_REQUEST";
    customerId?: string | null;
    sellerId?: string | null;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    state?: string | null;
    district?: string | null;
    city?: string | null;
    locality?: string | null;
    road?: string | null;
    address?: string | null;
    postalCode?: string | null;
    placeId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    notes?: string | null;
}

export class LocationRequestService {
    /**
     * Records or deduplicates an unmatched / unconfigured location request.
     * Deduplicates open requests within 250m OR matching normalized address key.
     * Never automatically enables coverage.
     */
    static async recordLocationRequest(params: RecordUnknownLocationParams) {
        if (!prisma.locationRequest?.findMany || !prisma.locationRequest?.create) {
            return { request: null, deduplicated: false };
        }

        const state = (params.state || "").trim() || "Unknown";
        const district = (params.district || params.city || "").trim() || null;
        const city = (params.city || district || "").trim() || null;
        const locality = (params.locality || "").trim() || null;
        const road = (params.road || "").trim() || null;
        const address = (params.address || "").trim() || null;
        const postalCode = (params.postalCode || "").trim() || null;
        const placeId = (params.placeId || "").trim() || null;
        const hasCoords = isValidCoordinatePair(params.latitude, params.longitude);
        const lat = hasCoords ? Number(params.latitude) : null;
        const lng = hasCoords ? Number(params.longitude) : null;

        const requestType = params.requestType || "CUSTOMER";
        const source =
            params.source ||
            (requestType === "SELLER"
                ? "SELLER_WEB"
                : requestType === "DELIVERY"
                ? "DELIVERY_WEB"
                : "CUSTOMER_WEB");
        const classification = params.classification || "UNCONFIGURED";
        const normalizedKey = buildNormalizedLocationKey({
            state,
            district,
            city,
            locality,
            postalCode,
        });

        // Search candidate open requests for deduplication
        const bboxDelta = 0.003; // ~330m prefilter
        const orClauses: any[] = [];
        if (normalizedKey && normalizedKey !== "|||") {
            orClauses.push({ normalizedKey });
        }
        if (placeId) {
            orClauses.push({ placeId });
        }
        if (lat !== null && lng !== null) {
            orClauses.push({
                latitude: { gte: lat - bboxDelta, lte: lat + bboxDelta },
                longitude: { gte: lng - bboxDelta, lte: lng + bboxDelta },
            });
        }

        let existingMatch: any = null;
        if (orClauses.length > 0) {
            try {
                const candidates = await prisma.locationRequest.findMany({
                    where: {
                        status: { in: ["PENDING", "REVIEWED"] },
                        OR: orClauses,
                    },
                    orderBy: { lastRequestedAt: "desc" },
                    take: 25,
                });

                for (const cand of candidates) {
                    const candLat = cand.latitude !== null && cand.latitude !== undefined ? Number(cand.latitude) : null;
                    const candLng = cand.longitude !== null && cand.longitude !== undefined ? Number(cand.longitude) : null;

                    if (lat !== null && lng !== null && candLat !== null && candLng !== null) {
                        const dist = computeDistanceMeters(lat, lng, candLat, candLng);
                        if (dist <= PROXIMITY_DEDUP_METERS) {
                            existingMatch = cand;
                            break;
                        }
                    } else if (placeId && cand.placeId === placeId) {
                        existingMatch = cand;
                        break;
                    } else if (normalizedKey && normalizedKey !== "|||" && cand.normalizedKey === normalizedKey) {
                        existingMatch = cand;
                        break;
                    }
                }
            } catch (err: any) {
                logger.warn(`[LocationRequestService] Deduplication lookup warning: ${err?.message}`);
            }
        }

        if (existingMatch) {
            const updateData: any = {
                occurrenceCount: (existingMatch.occurrenceCount || 1) + 1,
                lastRequestedAt: new Date(),
                priority: Math.max(existingMatch.priority || 0, Math.min(100, (existingMatch.occurrenceCount || 1) + 1)),
            };
            if (!existingMatch.address && address) updateData.address = address;
            if (!existingMatch.road && road) updateData.road = road;
            if (!existingMatch.locality && locality) updateData.locality = locality;
            if (!existingMatch.city && city) updateData.city = city;
            if (!existingMatch.district && district) updateData.district = district;
            if (!existingMatch.postalCode && postalCode) updateData.postalCode = postalCode;
            if (!existingMatch.placeId && placeId) updateData.placeId = placeId;
            if (existingMatch.latitude === null && lat !== null) updateData.latitude = lat;
            if (existingMatch.longitude === null && lng !== null) updateData.longitude = lng;
            if (!existingMatch.normalizedKey && normalizedKey) updateData.normalizedKey = normalizedKey;

            const updated = await prisma.locationRequest.update({
                where: { id: existingMatch.id },
                data: updateData,
            });
            return { request: updated, deduplicated: true };
        }

        const created = await prisma.locationRequest.create({
            data: {
                requestType,
                source,
                classification,
                customerId: params.customerId || null,
                sellerId: params.sellerId || null,
                name: params.name?.trim() || null,
                email: params.email?.trim().toLowerCase() || null,
                phone: params.phone?.trim() || null,
                state,
                district,
                city,
                locality,
                road,
                address,
                postalCode,
                placeId,
                latitude: lat,
                longitude: lng,
                normalizedKey: normalizedKey || null,
                occurrenceCount: 1,
                lastRequestedAt: new Date(),
                status: "PENDING",
                adminNotes: params.notes?.trim() || null,
            },
        });

        return { request: created, deduplicated: false };
    }

    /**
     * Sanitizes requester PII for Admin display unless explicitly authorized to view personal identities.
     */
    static sanitizeForAdmin(req: any, includeIdentity = false) {
        if (!req) return req;
        if (includeIdentity) return req;

        const maskEmail = (e?: string | null) => {
            if (!e) return null;
            const [user, domain] = e.split("@");
            if (!domain) return "***";
            return `${user.slice(0, 2)}***@${domain}`;
        };
        const maskPhone = (p?: string | null) => {
            if (!p) return null;
            return p.length > 4 ? `***${p.slice(-4)}` : "***";
        };

        const { customer: _c, seller: _s, email, phone, name, ...rest } = req;
        return {
            ...rest,
            requesterLabel:
                req.requestType === "SELLER"
                    ? "Seller (Identity Protected)"
                    : req.requestType === "DELIVERY"
                    ? "Delivery (Identity Protected)"
                    : "Customer (Identity Protected)",
            maskedEmail: maskEmail(email),
            maskedPhone: maskPhone(phone),
            hasIdentityRedacted: true,
        };
    }
}
