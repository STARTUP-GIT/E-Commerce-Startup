import { apiClient } from "./apiClient";

export const MAX_RIDER_GPS_AGE_MS = 30_000;

export const HIGH_ACCURACY_GPS_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15_000,
  maximumAge: 0,
};

export interface ValidatedGpsReading {
  valid: true;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  reportedAt: string;
  isPoorAccuracy: boolean;
}

export interface RejectedGpsReading {
  valid: false;
  reason: "INVALID_COORDS" | "STALE_READING";
  message: string;
}

export function validateGpsPosition(
  pos: GeolocationPosition,
  maxAgeMs: number = MAX_RIDER_GPS_AGE_MS
): ValidatedGpsReading | RejectedGpsReading {
  const { latitude, longitude, accuracy } = pos.coords;

  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    (latitude === 0 && longitude === 0)
  ) {
    return {
      valid: false,
      reason: "INVALID_COORDS",
      message: "Device returned invalid GPS coordinates.",
    };
  }

  const ts =
    typeof pos.timestamp === "number" && Number.isFinite(pos.timestamp)
      ? pos.timestamp
      : Date.now();
  const ageMs = Date.now() - ts;
  if (ageMs > maxAgeMs) {
    return {
      valid: false,
      reason: "STALE_READING",
      message: `Stale GPS fix (${Math.round(ageMs / 1000)}s old). Waiting for fresh fix.`,
    };
  }

  const accuracyMeters =
    typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0
      ? accuracy
      : null;

  return {
    valid: true,
    latitude,
    longitude,
    accuracyMeters,
    reportedAt: new Date(ts).toISOString(),
    isPoorAccuracy: accuracyMeters !== null && accuracyMeters > 150,
  };
}

export interface RiderLocationSyncResult {
  synced: boolean;
  latitude?: number;
  longitude?: number;
  accuracyMeters: number | null;
  lastUpdatedAt: string | null;
  rejectedReason?: string;
  message?: string;
  offlineError?: string;
}

let lastAcceptedGpsTimestamp = 0;

export function resetRiderGpsTimestampGuard(): void {
  lastAcceptedGpsTimestamp = 0;
}

export async function reportRiderGpsPosition(
  pos: GeolocationPosition
): Promise<RiderLocationSyncResult> {
  const posTimestamp =
    typeof pos.timestamp === "number" && Number.isFinite(pos.timestamp)
      ? pos.timestamp
      : Date.now();
  if (posTimestamp < lastAcceptedGpsTimestamp) {
    return {
      synced: false,
      accuracyMeters: null,
      lastUpdatedAt: null,
      rejectedReason: "OUT_OF_ORDER",
      message: "Ignored older GPS fix behind a newer reading.",
    };
  }

  const checked = validateGpsPosition(pos);
  if (!checked.valid) {
    return {
      synced: false,
      accuracyMeters: null,
      lastUpdatedAt: null,
      rejectedReason: checked.reason,
      message: checked.message,
    };
  }
  lastAcceptedGpsTimestamp = posTimestamp;

  try {
    const res = await apiClient.post("/api/delivery/location", {
      latitude: checked.latitude,
      longitude: checked.longitude,
      accuracyMeters: checked.accuracyMeters,
      reportedAt: checked.reportedAt,
    });

    const loc = res.data?.location;
    if (loc && loc.tracked === false) {
      return {
        synced: false,
        latitude: checked.latitude,
        longitude: checked.longitude,
        accuracyMeters: checked.accuracyMeters,
        lastUpdatedAt: loc.lastLocationUpdatedAt || null,
        rejectedReason: loc.rejectedReason || "REJECTED",
        message:
          loc.message || "Location update ignored by tracking privacy/quality policy.",
      };
    }

    return {
      synced: true,
      // Always preserve the client's exact acquired GPS coordinates
      latitude: checked.latitude,
      longitude: checked.longitude,
      accuracyMeters:
        typeof loc?.lastLocationAccuracyMeters === "number"
          ? loc.lastLocationAccuracyMeters
          : checked.accuracyMeters,
      lastUpdatedAt: loc?.lastLocationUpdatedAt || checked.reportedAt,
      message: checked.isPoorAccuracy
        ? `Low GPS accuracy (±${Math.round(checked.accuracyMeters || 0)}m).`
        : undefined,
    };
  } catch (err) {
    return {
      synced: false,
      latitude: checked.latitude,
      longitude: checked.longitude,
      accuracyMeters: checked.accuracyMeters,
      lastUpdatedAt: null,
      offlineError:
        err instanceof Error
          ? err.message
          : "Network unavailable — showing last synced location.",
    };
  }
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
