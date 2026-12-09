import crypto from "crypto";
import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { getBackendVersion } from "../../config/healthCheck.js";
import { normalizeLocationSource, type CanonicalLocationSource, type PlatformType } from "../contracts.js";

export interface DiagnosticRecordInput {
  requestId?: string;
  appSource: string;
  platform?: PlatformType | string;
  acquisitionMethod?: CanonicalLocationSource | string;
  originalLatitude?: number | null;
  originalLongitude?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  freshnessMs?: number | null;
  geocodeStatus?: string | null;
  addressResolutionStatus?: string | null;
  serviceabilityStatus: string;
  matchedServiceAreaId?: string | null;
  matchedServiceAreaName?: string | null;
  failureReason?: string | null;
  errorCategory?: string | null;
  configurationVersion?: number | null;
}

export interface LocationDiagnosticEntry {
  requestId: string;
  timestamp: string;
  appSource: string;
  platform: string;
  acquisitionMethod: string;
  originalLatitude: number | null;
  originalLongitude: number | null;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  freshnessMs: number | null;
  geocodeStatus: string | null;
  addressResolutionStatus: string | null;
  serviceabilityStatus: string;
  matchedServiceAreaId: string | null;
  matchedServiceAreaName: string | null;
  failureReason: string | null;
  errorCategory: string | null;
  backendVersion: string;
  configurationVersion: number | null;
}

const MAX_BUFFER = 300;
const recentBuffer: LocationDiagnosticEntry[] = [];

export function generateRequestId(): string {
  if (typeof crypto.randomUUID === "function") {
    return `loc_${crypto.randomUUID()}`;
  }
  return `loc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export class LocationDiagnosticsEngine {
  static async record(input: DiagnosticRecordInput): Promise<LocationDiagnosticEntry> {
    const entry: LocationDiagnosticEntry = {
      requestId: input.requestId || generateRequestId(),
      timestamp: new Date().toISOString(),
      appSource: String(input.appSource || "UNKNOWN").slice(0, 50),
      platform: String(input.platform || "UNKNOWN").slice(0, 30),
      acquisitionMethod: normalizeLocationSource(input.acquisitionMethod),
      originalLatitude: finiteOrNull(input.originalLatitude),
      originalLongitude: finiteOrNull(input.originalLongitude),
      latitude: finiteOrNull(input.latitude),
      longitude: finiteOrNull(input.longitude),
      accuracyMeters:
        typeof input.accuracyMeters === "number" && Number.isFinite(input.accuracyMeters)
          ? Math.round(input.accuracyMeters)
          : null,
      freshnessMs:
        typeof input.freshnessMs === "number" && Number.isFinite(input.freshnessMs)
          ? Math.round(input.freshnessMs)
          : null,
      geocodeStatus: input.geocodeStatus ? String(input.geocodeStatus).slice(0, 50) : null,
      addressResolutionStatus: input.addressResolutionStatus ? String(input.addressResolutionStatus).slice(0, 40) : null,
      serviceabilityStatus: String(input.serviceabilityStatus || "UNKNOWN").slice(0, 50),
      matchedServiceAreaId: input.matchedServiceAreaId || null,
      matchedServiceAreaName: input.matchedServiceAreaName || null,
      failureReason: input.failureReason ? String(input.failureReason).slice(0, 120) : null,
      errorCategory: input.errorCategory ? String(input.errorCategory).slice(0, 60) : null,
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

    // Privacy-conscious structured log: never logs doorNo/street/name/phone/email/API keys
    logger.info(`[LocationPlatformTelemetry] ${JSON.stringify(entry)}`);

    const model = (prisma as any).locationDiagnosticLog;
    if (model && typeof model.create === "function") {
      Promise.resolve(
        model.create({
          data: {
            requestId: entry.requestId,
            appSource: entry.appSource,
            platform: entry.platform,
            acquisitionMethod: entry.acquisitionMethod,
            originalLatitude: entry.originalLatitude,
            originalLongitude: entry.originalLongitude,
            latitude: entry.latitude,
            longitude: entry.longitude,
            accuracyMeters: entry.accuracyMeters,
            freshnessMs: entry.freshnessMs,
            geocodeStatus: entry.geocodeStatus,
            addressResolutionStatus: entry.addressResolutionStatus,
            serviceabilityStatus: entry.serviceabilityStatus,
            matchedServiceAreaId: entry.matchedServiceAreaId,
            matchedServiceAreaName: entry.matchedServiceAreaName,
            failureReason: entry.failureReason,
            errorCategory: entry.errorCategory,
            backendVersion: entry.backendVersion,
            configurationVersion: entry.configurationVersion,
          },
        })
      ).catch(() => {
        // Ignore persistence errors in restricted test / offline environments
      });
    }

    return entry;
  }

  static async getRecent(
    opts: { limit?: number; appSource?: string; status?: string } = {}
  ): Promise<LocationDiagnosticEntry[]> {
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
            platform: r.platform || "UNKNOWN",
            acquisitionMethod: r.acquisitionMethod,
            originalLatitude: r.originalLatitude != null ? Number(r.originalLatitude) : null,
            originalLongitude: r.originalLongitude != null ? Number(r.originalLongitude) : null,
            latitude: r.latitude != null ? Number(r.latitude) : null,
            longitude: r.longitude != null ? Number(r.longitude) : null,
            accuracyMeters: r.accuracyMeters ?? null,
            freshnessMs: r.freshnessMs ?? null,
            geocodeStatus: r.geocodeStatus ?? null,
            addressResolutionStatus: r.addressResolutionStatus ?? null,
            serviceabilityStatus: r.serviceabilityStatus,
            matchedServiceAreaId: r.matchedServiceAreaId ?? null,
            matchedServiceAreaName: r.matchedServiceAreaName ?? null,
            failureReason: r.failureReason ?? null,
            errorCategory: r.errorCategory ?? null,
            backendVersion: r.backendVersion || getBackendVersion(),
            configurationVersion: r.configurationVersion ?? null,
          }));
        }
      } catch {
        // Fall through to ring buffer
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
