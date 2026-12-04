import { prisma } from "../../../config/prisma.js";
import { logger } from "../../../config/logger.js";
import { Prisma } from "@prisma/client";
import { getRedisClient, isRedisReady } from "../../../config/redis.js";
import { DeliverySettingsService } from "./deliverySettings.service.js";
import { DeliveryLocationService } from "./deliveryLocation.service.js";
import { haversineDistanceMeters, type LatLng } from "./googleMaps.service.js";

const ACTIVE_DELIVERY_STATUSES = [
  "ASSIGNED",
  "ACCEPTED",
  "ARRIVING_AT_PICKUP",
  "ARRIVED_AT_PICKUP",
  "PICKUP_VERIFICATION",
  "PICKED_UP",
  "IN_TRANSIT",
  "ARRIVED_AT_DROPOFF",
  "DELIVERY_VERIFICATION",
] as const;

// In-memory fallback breadcrumb cache when Redis is unavailable
const fallbackPathCache = new Map<string, { points: Array<LatLng & { timestamp: number }>; expiresAt: number }>();

const MAX_STALE_AGE_MS = 2 * 60 * 1000; // Reject readings older than 2 minutes
const MAX_PLAUSIBLE_SPEED_MPS = 45; // ~162 km/h (reject impossible teleport jumps)
const MAX_ACCEPTABLE_ACCURACY_METERS = 1000;

export class RiderAvailabilityService {
  static async recordRiderBreadcrumb(riderId: string, point: LatLng & { timestamp: number }) {
    const key = `atlasbasket:rider:path:${riderId}`;
    try {
      if (isRedisReady()) {
        const redis = getRedisClient();
        if (redis) {
          const existingRaw = await redis.get(key);
          const existing: Array<LatLng & { timestamp: number }> = existingRaw ? JSON.parse(existingRaw) : [];
          const next = [...existing, point].slice(-40);
          await redis.setEx(key, 1800, JSON.stringify(next));
          return;
        }
      }
    } catch {
      // Fallback to memory below
    }

    const entry = fallbackPathCache.get(key);
    const existing = entry && entry.expiresAt > Date.now() ? entry.points : [];
    fallbackPathCache.set(key, {
      points: [...existing, point].slice(-40),
      expiresAt: Date.now() + 1800 * 1000,
    });
  }

  static async getRiderBreadcrumbs(riderId: string): Promise<LatLng[]> {
    const key = `atlasbasket:rider:path:${riderId}`;
    try {
      if (isRedisReady()) {
        const redis = getRedisClient();
        if (redis) {
          const raw = await redis.get(key);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              return parsed.map((p: any) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
            }
          }
        }
      }
    } catch {
      // Fallback below
    }

    const entry = fallbackPathCache.get(key);
    if (entry && entry.expiresAt > Date.now()) {
      return entry.points.map((p) => ({ lat: p.lat, lng: p.lng }));
    }
    return [];
  }

  static async toggleAvailability(
    riderId: string,
    isAvailable: boolean,
    coords?: { latitude?: number; longitude?: number; accuracyMeters?: number }
  ) {
    const rider = await prisma.deliveryPartner.findUnique({
      where: { id: riderId },
    });

    if (!rider) {
      throw new Error("Rider not found.");
    }

    if (isAvailable) {
      // Must be approved by admin
      if (rider.verificationStatus !== "APPROVED") {
        throw new Error(
          `Cannot go online. Verification status is '${rider.verificationStatus}'. Admin approval is required.`
        );
      }

      if (rider.status !== "ACTIVE") {
        throw new Error(
          `Account is currently ${rider.status.toLowerCase()}. You cannot receive delivery offers.`
        );
      }

      // Check global delivery operations status
      const settings = await DeliverySettingsService.getEffectiveSettings();
      if (settings.isDeliveryServiceEnabled === false) {
        throw new Error("Delivery operations are temporarily paused across the platform.");
      }

      // Validate rider is within an eligible, operational delivery coverage area
      await DeliveryLocationService.validateRiderOnlineLocation(riderId, coords);
    } else {
      // If going offline, check if rider has an ongoing active delivery
      const activeDelivery = await prisma.delivery.findFirst({
        where: {
          deliveryPartnerId: riderId,
          status: { in: [...ACTIVE_DELIVERY_STATUSES] as any },
        },
      });

      if (activeDelivery) {
        logger.info(
          `[RiderAvailability] Rider ${riderId} going offline with active delivery ${activeDelivery.deliveryNumber}`
        );
      }
    }

    const updateData: any = { isAvailable };
    if (coords?.latitude !== undefined && coords?.longitude !== undefined) {
      updateData.currentLat = new Prisma.Decimal(coords.latitude);
      updateData.currentLng = new Prisma.Decimal(coords.longitude);
      updateData.lastLocationUpdatedAt = new Date();
      if (typeof coords.accuracyMeters === "number" && Number.isFinite(coords.accuracyMeters)) {
        updateData.lastLocationAccuracyMeters = coords.accuracyMeters;
      }
    }

    const updated = await prisma.deliveryPartner.update({
      where: { id: riderId },
      data: updateData,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        city: true,
        isAvailable: true,
        verificationStatus: true,
        currentLat: true,
        currentLng: true,
        lastLocationUpdatedAt: true,
        lastLocationAccuracyMeters: true,
      },
    });

    return updated;
  }

  static async updateLocation(
    riderId: string,
    lat: number,
    lng: number,
    accuracyMeters?: number,
    reportedAt?: string | number | Date
  ) {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      throw new Error("Invalid GPS coordinates.");
    }

    const rider = await prisma.deliveryPartner.findUnique({
      where: { id: riderId },
      select: {
        id: true,
        city: true,
        isAvailable: true,
        verificationStatus: true,
        currentLat: true,
        currentLng: true,
        lastLocationUpdatedAt: true,
        deliveries: {
          where: {
            status: { in: [...ACTIVE_DELIVERY_STATUSES] as any },
          },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!rider) {
      throw new Error("Rider not found.");
    }

    // Privacy rule: track riders ONLY while online OR on an active delivery
    const hasActiveDelivery = rider.deliveries.length > 0;
    if (!rider.isAvailable && !hasActiveDelivery) {
      return {
        id: rider.id,
        tracked: false,
        rejectedReason: "PRIVACY_OFFLINE_NO_ACTIVE_DELIVERY",
        message: "Location tracking is disabled while offline without an active delivery.",
      };
    }

    // Validate timestamp freshness
    const nowMs = Date.now();
    let readingTimeMs = nowMs;
    if (reportedAt !== undefined && reportedAt !== null) {
      const parsedMs = typeof reportedAt === "number" ? reportedAt : new Date(reportedAt).getTime();
      if (!Number.isFinite(parsedMs)) {
        throw new Error("Invalid GPS timestamp.");
      }
      if (nowMs - parsedMs > MAX_STALE_AGE_MS) {
        return {
          id: rider.id,
          tracked: false,
          rejectedReason: "STALE_READING",
          message: "Stale GPS reading rejected.",
        };
      }
      if (rider.lastLocationUpdatedAt && parsedMs < new Date(rider.lastLocationUpdatedAt).getTime()) {
        return {
          id: rider.id,
          tracked: false,
          rejectedReason: "OUT_OF_ORDER_READING",
          message: "Out-of-order GPS reading ignored.",
        };
      }
      readingTimeMs = Math.min(parsedMs, nowMs);
    }

    // Reject wildly inaccurate readings without fabricating better accuracy
    if (
      typeof accuracyMeters === "number" &&
      Number.isFinite(accuracyMeters) &&
      accuracyMeters > MAX_ACCEPTABLE_ACCURACY_METERS
    ) {
      return {
        id: rider.id,
        tracked: false,
        rejectedReason: "POOR_ACCURACY",
        accuracyMeters,
        message: `GPS reading rejected due to poor reported accuracy (±${Math.round(accuracyMeters)}m).`,
      };
    }

    // Reject impossible location jumps (teleportation / GPS glitches)
    if (rider.currentLat != null && rider.currentLng != null && rider.lastLocationUpdatedAt) {
      const prevLat = Number(rider.currentLat);
      const prevLng = Number(rider.currentLng);
      const prevMs = new Date(rider.lastLocationUpdatedAt).getTime();
      const elapsedSec = Math.max(1, (readingTimeMs - prevMs) / 1000);
      const jumpMeters = haversineDistanceMeters({ lat: prevLat, lng: prevLng }, { lat, lng });
      const speedMps = jumpMeters / elapsedSec;

      if (jumpMeters > 500 && elapsedSec < 120 && speedMps > MAX_PLAUSIBLE_SPEED_MPS) {
        logger.warn(
          `[RiderAvailability] Rejected impossible jump for rider ${riderId}: ${jumpMeters}m in ${elapsedSec}s (${Math.round(speedMps * 3.6)} km/h)`
        );
        return {
          id: rider.id,
          tracked: false,
          rejectedReason: "IMPOSSIBLE_JUMP",
          message: "GPS reading rejected due to implausible location jump.",
        };
      }
    }

    const updated = await prisma.deliveryPartner.update({
      where: { id: riderId },
      data: {
        currentLat: new Prisma.Decimal(lat),
        currentLng: new Prisma.Decimal(lng),
        lastLocationUpdatedAt: new Date(readingTimeMs),
        lastLocationAccuracyMeters:
          typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters) ? accuracyMeters : null,
      },
      select: {
        id: true,
        city: true,
        currentLat: true,
        currentLng: true,
        lastLocationUpdatedAt: true,
        lastLocationAccuracyMeters: true,
      },
    });

    // Record breadcrumb for road-network snapping during active delivery
    if (hasActiveDelivery) {
      await this.recordRiderBreadcrumb(riderId, { lat, lng, timestamp: readingTimeMs });
    }

    // Evaluate whether coordinates are currently within operational delivery coverage
    const coverageCheck = await DeliveryLocationService.checkDeliveryEligibility({
      latitude: lat,
      longitude: lng,
    });

    return {
      ...updated,
      tracked: true,
      isWithinCoverage: coverageCheck.isDeliveryEligible,
      coverageStatus: coverageCheck.status,
      coverageMessage: coverageCheck.message,
    };
  }
}
