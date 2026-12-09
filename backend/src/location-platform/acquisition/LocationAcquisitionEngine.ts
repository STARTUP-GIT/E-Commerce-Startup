import {
  classifyAccuracyTier,
  DEFAULT_ACCURACY_POLICY,
  isExactValidCoordinatePair,
  normalizeLocationSource,
  type AccuracyPolicy,
  type AccuracyTier,
  type CanonicalLocationSource,
  type CanonicalServiceabilityStatus,
  type PlatformType,
} from "../contracts.js";
import { ConfigurationVersionService } from "../config/ConfigurationVersionService.js";
import { generateRequestId, LocationDiagnosticsEngine } from "../diagnostics/LocationDiagnosticsEngine.js";

/**
 * System A — Location Acquisition Engine
 *
 * Responsibilities ONLY:
 * - Validate client-acquired GPS coordinates & telemetry
 * - Measure & classify accuracy tier (0-20m EXCELLENT, 20-50m ACCEPTABLE, >50m POOR, UNAVAILABLE)
 * - Validate GPS freshness against maxGpsAgeMs
 * - Handle permission / GPS disabled / timeout / network device states cleanly
 * - Preserve exact coordinates without rounding, averaging, snapping, or substitution
 *
 * MUST NEVER determine regional serviceability.
 */

export type DeviceAcquisitionErrorCode =
  | "PERMISSION_DENIED"
  | "PERMISSION_PERMANENTLY_DENIED"
  | "GPS_DISABLED"
  | "LOCATION_TIMEOUT"
  | "NETWORK_ERROR"
  | "DEVICE_UNAVAILABLE"
  | "STALE_READING"
  | "POOR_ACCURACY"
  | "INVALID_COORDINATES";

export interface AcquireLocationInput {
  latitude?: unknown;
  longitude?: unknown;
  accuracyMeters?: number | null;
  capturedAt?: string | number | null;
  source?: string | null;
  platform?: PlatformType | string | null;
  appSource?: string | null;
  permissionState?: "GRANTED" | "DENIED" | "PERMANENTLY_DENIED" | "PROMPT" | "UNKNOWN" | string;
  deviceError?: DeviceAcquisitionErrorCode | string | null;
  placeId?: string | null;
}

export interface AcquireLocationResult {
  success: boolean;
  requestId: string;
  status: Extract<
    CanonicalServiceabilityStatus,
    "AVAILABLE" | "LOCATION_REQUIRED" | "LOCATION_UNAVAILABLE" | "LOCATION_VERIFICATION_REQUIRED"
  >;
  acquisitionValid: boolean;
  reason: string;
  message: string;
  originalLatitude: number | null;
  originalLongitude: number | null;
  selectedLatitude: number | null;
  selectedLongitude: number | null;
  accuracyMeters: number | null;
  accuracyTier: AccuracyTier;
  freshnessMs: number | null;
  isStale: boolean;
  capturedAt: string | null;
  locationSource: CanonicalLocationSource;
  platform: string;
  placeId: string | null;
  policy: AccuracyPolicy;
}

export class LocationAcquisitionEngine {
  static async acquire(input: AcquireLocationInput): Promise<AcquireLocationResult> {
    const requestId = generateRequestId();
    const policy = await ConfigurationVersionService.getPolicy().catch(() => DEFAULT_ACCURACY_POLICY);
    const locationSource = normalizeLocationSource(input.source || "DEVICE_GPS");
    const platform = String(input.platform || "UNKNOWN").toUpperCase();
    const appSource = String(input.appSource || `${platform}_CLIENT`);
    const placeId = typeof input.placeId === "string" && input.placeId.trim() ? input.placeId.trim() : null;

    // 1. Handle explicit permission / device failure reported by client
    const perm = String(input.permissionState || "").toUpperCase();
    const devErr = String(input.deviceError || "").toUpperCase();

    if (perm === "DENIED" || perm === "PERMANENTLY_DENIED" || devErr === "PERMISSION_DENIED" || devErr === "PERMISSION_PERMANENTLY_DENIED") {
      const reason = perm === "PERMANENTLY_DENIED" || devErr === "PERMISSION_PERMANENTLY_DENIED"
        ? "PERMISSION_PERMANENTLY_DENIED"
        : "PERMISSION_DENIED";
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        serviceabilityStatus: "LOCATION_UNAVAILABLE",
        failureReason: reason,
        errorCategory: "PERMISSION",
      });
      return {
        success: true,
        requestId,
        status: "LOCATION_UNAVAILABLE",
        acquisitionValid: false,
        reason,
        message:
          reason === "PERMISSION_PERMANENTLY_DENIED"
            ? "Location permission is permanently denied. Enable location access in device/browser settings or select your location manually."
            : "Location permission was denied. Grant access to retry or search/pin your location manually.",
        originalLatitude: null,
        originalLongitude: null,
        selectedLatitude: null,
        selectedLongitude: null,
        accuracyMeters: null,
        accuracyTier: "UNAVAILABLE",
        freshnessMs: null,
        isStale: false,
        capturedAt: null,
        locationSource,
        platform,
        placeId,
        policy,
      };
    }

    if (devErr === "GPS_DISABLED" || devErr === "LOCATION_TIMEOUT" || devErr === "NETWORK_ERROR" || devErr === "DEVICE_UNAVAILABLE") {
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        serviceabilityStatus: "LOCATION_UNAVAILABLE",
        failureReason: devErr,
        errorCategory: "GPS_HARDWARE",
      });
      return {
        success: true,
        requestId,
        status: "LOCATION_UNAVAILABLE",
        acquisitionValid: false,
        reason: devErr,
        message:
          devErr === "GPS_DISABLED"
            ? "Device location services (GPS) are turned off. Please enable GPS or select your address manually."
            : devErr === "LOCATION_TIMEOUT"
            ? "Could not acquire a GPS fix within the timeout window. Please retry or select your location on the map."
            : "Device location could not be obtained. Please retry or choose your location manually.",
        originalLatitude: null,
        originalLongitude: null,
        selectedLatitude: null,
        selectedLongitude: null,
        accuracyMeters: null,
        accuracyTier: "UNAVAILABLE",
        freshnessMs: null,
        isStale: false,
        capturedAt: null,
        locationSource,
        platform,
        placeId,
        policy,
      };
    }

    // 2. Validate exact coordinate pair (never alters coordinates)
    const coordCheck = isExactValidCoordinatePair(input.latitude, input.longitude);
    if (!coordCheck.valid) {
      const status =
        coordCheck.reason === "MISSING_COORDINATES" ? "LOCATION_REQUIRED" : "LOCATION_UNAVAILABLE";
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        serviceabilityStatus: status,
        failureReason: coordCheck.reason,
        errorCategory: "COORDINATE_VALIDATION",
      });
      return {
        success: true,
        requestId,
        status,
        acquisitionValid: false,
        reason: coordCheck.reason,
        message: "Valid GPS or map coordinates are required.",
        originalLatitude: null,
        originalLongitude: null,
        selectedLatitude: null,
        selectedLongitude: null,
        accuracyMeters: null,
        accuracyTier: "UNAVAILABLE",
        freshnessMs: null,
        isStale: false,
        capturedAt: null,
        locationSource,
        platform,
        placeId,
        policy,
      };
    }

    const { latitude, longitude } = coordCheck;

    // 3. Measure freshness
    let capturedDate: Date | null = null;
    if (typeof input.capturedAt === "number" && Number.isFinite(input.capturedAt)) {
      capturedDate = new Date(input.capturedAt);
    } else if (typeof input.capturedAt === "string" && input.capturedAt.trim()) {
      const d = new Date(input.capturedAt);
      if (!Number.isNaN(d.getTime())) capturedDate = d;
    }
    const nowMs = Date.now();
    const freshnessMs = capturedDate ? Math.max(0, nowMs - capturedDate.getTime()) : null;
    const isStale = Boolean(
      locationSource === "DEVICE_GPS" && freshnessMs !== null && freshnessMs > policy.maxGpsAgeMs
    );

    if (isStale) {
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        originalLatitude: latitude,
        originalLongitude: longitude,
        latitude,
        longitude,
        accuracyMeters: input.accuracyMeters ?? null,
        freshnessMs,
        serviceabilityStatus: "LOCATION_VERIFICATION_REQUIRED",
        failureReason: "STALE_GPS_READING",
        errorCategory: "GPS_STALE",
      });
      return {
        success: true,
        requestId,
        status: "LOCATION_VERIFICATION_REQUIRED",
        acquisitionValid: false,
        reason: "STALE_GPS_READING",
        message: "The GPS reading is stale. Please retry GPS acquisition or confirm your pin on the map.",
        originalLatitude: latitude,
        originalLongitude: longitude,
        selectedLatitude: latitude,
        selectedLongitude: longitude,
        accuracyMeters:
          typeof input.accuracyMeters === "number" && Number.isFinite(input.accuracyMeters)
            ? Math.round(input.accuracyMeters)
            : null,
        accuracyTier: classifyAccuracyTier(input.accuracyMeters, policy),
        freshnessMs,
        isStale: true,
        capturedAt: capturedDate ? capturedDate.toISOString() : null,
        locationSource,
        platform,
        placeId,
        policy,
      };
    }

    // 4. Evaluate accuracy tier
    const accuracyMeters =
      typeof input.accuracyMeters === "number" && Number.isFinite(input.accuracyMeters)
        ? Math.round(input.accuracyMeters)
        : null;
    const accuracyTier = classifyAccuracyTier(accuracyMeters, policy);
    const poorGps = locationSource === "DEVICE_GPS" && accuracyTier === "POOR";

    await LocationDiagnosticsEngine.record({
      requestId,
      appSource,
      platform,
      acquisitionMethod: locationSource,
      originalLatitude: latitude,
      originalLongitude: longitude,
      latitude,
      longitude,
      accuracyMeters,
      freshnessMs,
      serviceabilityStatus: poorGps ? "LOCATION_VERIFICATION_REQUIRED" : "AVAILABLE",
      failureReason: poorGps ? "POOR_GPS_ACCURACY" : null,
      errorCategory: poorGps ? "GPS_ACCURACY" : null,
    });

    return {
      success: true,
      requestId,
      status: poorGps ? "LOCATION_VERIFICATION_REQUIRED" : "AVAILABLE",
      acquisitionValid: !poorGps,
      reason: poorGps ? "POOR_GPS_ACCURACY" : "LOCATION_ACQUIRED",
      message: poorGps
        ? `GPS accuracy is ±${accuracyMeters}m (above ${policy.acceptableMaxMeters}m threshold). Please retry or confirm your pin on the map.`
        : "Location acquired cleanly.",
      originalLatitude: latitude,
      originalLongitude: longitude,
      selectedLatitude: latitude,
      selectedLongitude: longitude,
      accuracyMeters,
      accuracyTier,
      freshnessMs,
      isStale: false,
      capturedAt: capturedDate ? capturedDate.toISOString() : new Date().toISOString(),
      locationSource,
      platform,
      placeId,
      policy,
    };
  }
}
