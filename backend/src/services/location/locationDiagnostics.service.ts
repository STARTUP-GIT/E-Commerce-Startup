import crypto from "crypto";
import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { getBackendVersion } from "../../config/healthCheck.js";

export type LocationAcquisitionMethod =
  | "DEVICE_GPS"
  | "GPS_DETECTED"
  | "GPS_APPROXIMATE"
  | "GOOGLE_PLACES"
  | "ADDRESS_SEARCHED"
  | "MAP_PIN_SELECTED"
  | "MANUALLY_ENTERED"
  | "REVERSE_GEOCODED"
  | "UNKNOWN";

export interface LocationDiagnosticEntry {
  requestId: string;
  timestamp: string;
  appSource: string;
  acquisitionMethod: LocationAcquisitionMethod | string;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  geocodeStatus: string | null;
  serviceabilityStatus: string;
  matchedServiceAreaId: string | null;
  matchedServiceAreaName: string | null;
  failureReason: string | null;
  backendVersion: string;
  configurationVersion: number | null;
}

const MAX_BUFFER = 200;
const recentBuffer: LocationDiagnosticEntry[] = [];

export function generateLocationRequestId(): string {
  if (typeof crypto.randomUUID === "function") {
    return `loc_${crypto.randomUUID()}`;
  }
  return `loc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeAcquisitionMethod(raw?: string | null): LocationAcquisitionMethod {
  const upper = String(raw || "").trim().toUpperCase();
  if (
    upper === "DEVICE_GPS" ||
    upper === "GPS_DETECTED" ||
    upper === "GPS_APPROXIMATE" ||
    upper === "GOOGLE_PLACES" ||
    upper === "ADDRESS_SEARCHED" ||
    upper === "MAP_PIN_SELECTED" ||
    upper === "MANUALLY_ENTERED" ||
    upper === "REVERSE_GEOCODED"
  ) {
    return upper as LocationAcquisitionMethod;
  }
  if (upper.includes("PLACE")) return "GOOGLE_PLACES";
  if (upper.includes("PIN")) return "MAP_PIN_SELECTED";
  if (upper.includes("GPS")) return "DEVICE_GPS";
  if (upper.includes("MANUAL")) return "MANUALLY_ENTERED";
  return "UNKNOWN";
}

export class LocationDiagnosticsService {
  static async record(input: {
    requestId?: string;
    appSource?: string;
    acquisitionMethod?: string;
    latitude?: number | null;
    longitude?: number | null;
    accuracyMeters?: number | null;
    geocodeStatus?: string | null;
    serviceabilityStatus: string;
    matchedServiceAreaId?: string | null;
    matchedServiceAreaName?: string | null;
    failureReason?: string | null;
    configurationVersion?: number | null;
  }): Promise<LocationDiagnosticEntry> {
    const entry: LocationDiagnosticEntry = {
      requestId: input.requestId || generateLocationRequestId(),
      timestamp: new Date().toISOString(),
      appSource: String(input.appSource || "UNKNOWN").slice(0, 50),
      acquisitionMethod: normalizeAcquisitionMethod(input.acquisitionMethod),
      latitude:
        typeof input.latitude === "number" && Number.isFinite(input.latitude)
          ? Number(input.latitude.toFixed(6))
          : null,
      longitude:
        typeof input.longitude === "number" && Number.isFinite(input.longitude)
          ? Number(input.longitude.toFixed(6))
          : null,
      accuracyMeters:
        typeof input.accuracyMeters === "number" && Number.isFinite(input.accuracyMeters)
          ? Math.round(input.accuracyMeters)
          : null,
      geocodeStatus: input.geocodeStatus ? String(input.geocodeStatus).slice(0, 50) : null,
      serviceabilityStatus: String(input.serviceabilityStatus || "UNKNOWN").slice(0, 50),
      matchedServiceAreaId: input.matchedServiceAreaId || null,
      matchedServiceAreaName: input.matchedServiceAreaName || null,
      failureReason: input.failureReason ? String(input.failureReason).slice(0, 120) : null,
      backendVersion: getBackendVersion(),
      configurationVersion:
        typeof input.configurationVersion === "number" && Number.isFinite(input.configurationVersion)
          ? input.configurationVersion
          : null,
    };

    recentBuffer.unshift(entry);
    if (recentBuffer.length > MAX_BUFFER) {
      recentBuffer.length = MAX_BUFFER;
    }

    // Structured log (zero PII, zero API secrets)
    logger.info(`[LocationDiagnostics] ${JSON.stringify(entry)}`);

    // Best-effort non-blocking DB persistence when table is available
    const model = (prisma as any).locationDiagnosticLog;
    if (model && typeof model.create === "function") {
      Promise.resolve(
        model.create({
          data: {
            requestId: entry.requestId,
            appSource: entry.appSource,
            acquisitionMethod: entry.acquisitionMethod,
            latitude: entry.latitude,
            longitude: entry.longitude,
            accuracyMeters: entry.accuracyMeters,
            geocodeStatus: entry.geocodeStatus,
            serviceabilityStatus: entry.serviceabilityStatus,
            matchedServiceAreaId: entry.matchedServiceAreaId,
            matchedServiceAreaName: entry.matchedServiceAreaName,
            failureReason: entry.failureReason,
            backendVersion: entry.backendVersion,
            configurationVersion: entry.configurationVersion,
          },
        })
      ).catch(() => {
        // Ignore persistence failures in restricted test/offline environments
      });
    }

    return entry;
  }

  static async getRecent(
    limitOrOptions: number | { limit?: number; appSource?: string; status?: string } = 50
  ): Promise<LocationDiagnosticEntry[]> {
    const opts = typeof limitOrOptions === "number" ? { limit: limitOrOptions } : limitOrOptions || {};
    const boundedLimit = Math.max(1, Math.min(opts.limit ?? 50, 200));
    const appSourceFilter = opts.appSource?.trim();
    const statusFilter = opts.status?.trim();
    const model = (prisma as any).locationDiagnosticLog;
    if (model && typeof model.findMany === "function") {
      try {
        const where: any = {};
        if (appSourceFilter) where.appSource = appSourceFilter;
        if (statusFilter) where.serviceabilityStatus = statusFilter;
        const rows = await model.findMany({
          where: Object.keys(where).length > 0 ? where : undefined,
          orderBy: { createdAt: "desc" },
          take: boundedLimit,
        });
        if (Array.isArray(rows) && rows.length > 0) {
          return rows.map((r: any) => ({
            requestId: r.requestId,
            timestamp: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
            appSource: r.appSource,
            acquisitionMethod: r.acquisitionMethod,
            latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
            longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
            accuracyMeters: r.accuracyMeters ?? null,
            geocodeStatus: r.geocodeStatus ?? null,
            serviceabilityStatus: r.serviceabilityStatus,
            matchedServiceAreaId: r.matchedServiceAreaId ?? null,
            matchedServiceAreaName: r.matchedServiceAreaName ?? null,
            failureReason: r.failureReason ?? null,
            backendVersion: r.backendVersion || getBackendVersion(),
            configurationVersion: r.configurationVersion ?? null,
          }));
        }
      } catch {
        // Fall through to memory buffer
      }
    }
    return recentBuffer
      .filter((item) => {
        if (appSourceFilter && item.appSource !== appSourceFilter) return false;
        if (statusFilter && item.serviceabilityStatus !== statusFilter) return false;
        return true;
      })
      .slice(0, boundedLimit);
  }

  static clearBufferForTest(): void {
    recentBuffer.length = 0;
  }
}
