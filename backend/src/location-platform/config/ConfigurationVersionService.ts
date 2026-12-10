import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { cacheStore } from "../../services/cache/cache.service.js";
import { isRedisReady } from "../../config/redis.js";
import { invalidatePublicCacheAsync } from "../../middleware/cache.js";
import { broadcastLocationConfigUpdated, type LocationConfigUpdatePayload } from "../../services/chat/chat.service.js";
import { DEFAULT_ACCURACY_POLICY, type AccuracyPolicy } from "../contracts.js";

const CONFIG_VERSION_CACHE_KEY = "location:config:version";
const SERVICEABILITY_CACHE_PREFIX = "svc:check:";
const IN_MEMORY_SOFT_TTL_MS = 300;

let inMemoryConfigVersion: number | null = null;
let inMemoryFetchedAt = 0;
let isPinnedForUnitTest = false;

export interface PublishContext {
  entityType?: "STATE" | "DISTRICT" | "TOWN" | "LOCALITY" | "SERVICE_AREA" | "COVERAGE" | "SYSTEM" | "GEOMETRY" | "CONFIG";
  entityId?: string;
  districtId?: string;
  stateName?: string;
  reason?: string;
  actorId?: string;
  actorEmail?: string;
  actorName?: string;
  changesSnapshot?: Record<string, any>;
}

/**
 * Authoritative Serviceability Configuration & Version Manager.
 * Coordinates database policy, immutable published versions, Redis cache invalidation,
 * and cross-process WebSocket notifications.
 */
export class ConfigurationVersionService {
  static async getPolicy(): Promise<AccuracyPolicy> {
    try {
      const model = (prisma as any).serviceabilityConfiguration;
      if (model && typeof model.findUnique === "function") {
        const cfg = await model.findUnique({ where: { key: "GLOBAL_POLICY" } });
        if (cfg) {
          return {
            excellentMaxMeters: Number(cfg.excellentAccuracyMeters) || DEFAULT_ACCURACY_POLICY.excellentMaxMeters,
            acceptableMaxMeters: Number(cfg.acceptableAccuracyMeters) || DEFAULT_ACCURACY_POLICY.acceptableMaxMeters,
            hardMaxAccuracyMeters: Number(cfg.hardMaxAccuracyMeters) || DEFAULT_ACCURACY_POLICY.hardMaxAccuracyMeters,
            maxGpsAgeMs: Number(cfg.maxGpsAgeMs) || DEFAULT_ACCURACY_POLICY.maxGpsAgeMs,
            allowBoundaryPoints: cfg.allowBoundaryPoints !== false,
            pincodeFallbackEnabled: Boolean(cfg.pincodeFallbackEnabled),
          };
        }
      }
    } catch {
      // Fallback to default policy in unit test / offline mocks
    }
    return DEFAULT_ACCURACY_POLICY;
  }

  static async getVersion(): Promise<number> {
    if (isPinnedForUnitTest && inMemoryConfigVersion !== null && inMemoryConfigVersion > 0) {
      return inMemoryConfigVersion;
    }

    const now = Date.now();
    if (inMemoryConfigVersion !== null && inMemoryConfigVersion > 0 && now - inMemoryFetchedAt < IN_MEMORY_SOFT_TTL_MS) {
      return inMemoryConfigVersion;
    }

    if (isRedisReady()) {
      try {
        const cached = await cacheStore.get(CONFIG_VERSION_CACHE_KEY);
        if (cached) {
          const parsed = Number(cached);
          if (!Number.isNaN(parsed) && parsed > 0) {
            inMemoryConfigVersion = parsed;
            inMemoryFetchedAt = now;
            return parsed;
          }
        }
      } catch {
        // Fall through to DB
      }
    }

    try {
      const cfgModel = (prisma as any).serviceabilityConfiguration;
      if (cfgModel && typeof cfgModel.findUnique === "function") {
        const cfg = await cfgModel.findUnique({ where: { key: "GLOBAL_POLICY" } });
        if (cfg && Number(cfg.activeVersion) > 0) {
          const v = Number(cfg.activeVersion);
          inMemoryConfigVersion = v;
          inMemoryFetchedAt = now;
          await Promise.resolve(cacheStore.set(CONFIG_VERSION_CACHE_KEY, String(v), 86_400_000)).catch(() => {});
          return v;
        }
      }
    } catch {
      // Fall through to legacy marketplaceSetting
    }

    try {
      const setting = await prisma.marketplaceSetting.findUnique({ where: { id: 1 } });
      const rawData = setting?.data && typeof setting.data === "object" ? (setting.data as Record<string, any>) : {};
      const stored = Number(rawData.locationConfigVersion);
      if (!Number.isNaN(stored) && stored > 0) {
        inMemoryConfigVersion = stored;
        inMemoryFetchedAt = now;
        await Promise.resolve(cacheStore.set(CONFIG_VERSION_CACHE_KEY, String(stored), 86_400_000)).catch(() => {});
        return stored;
      }
    } catch {
      // Offline / unit test fallback
    }

    if (inMemoryConfigVersion !== null && inMemoryConfigVersion > 0) {
      return inMemoryConfigVersion;
    }
    inMemoryConfigVersion = 1;
    inMemoryFetchedAt = now;
    return 1;
  }

  static syncVersionFromRemote(version?: number | null): void {
    if (typeof version === "number" && Number.isFinite(version) && version > 0) {
      inMemoryConfigVersion = version;
      inMemoryFetchedAt = Date.now();
    } else {
      inMemoryFetchedAt = 0;
    }
  }

  static async bumpVersion(context?: PublishContext): Promise<number> {
    const current = await this.getVersion();
    const nextVersion = Math.max(current + 1, Math.floor(Date.now() / 1000));
    inMemoryConfigVersion = nextVersion;
    inMemoryFetchedAt = Date.now();

    try {
      await cacheStore.set(CONFIG_VERSION_CACHE_KEY, String(nextVersion), 86_400_000);
      if (typeof (cacheStore as any).delByPrefix === "function") {
        await (cacheStore as any).delByPrefix(SERVICEABILITY_CACHE_PREFIX);
      }
    } catch (err: any) {
      logger.warn(`[ConfigurationVersionService] Cache update warning: ${err?.message}`);
    }

    try {
      const cfgModel = (prisma as any).serviceabilityConfiguration;
      if (cfgModel && typeof cfgModel.upsert === "function") {
        await cfgModel.upsert({
          where: { key: "GLOBAL_POLICY" },
          update: {
            activeVersion: nextVersion,
            draftChangesCount: 0,
            updatedByAdminId: context?.actorId || null,
            updatedByEmail: context?.actorEmail || null,
          },
          create: {
            key: "GLOBAL_POLICY",
            activeVersion: nextVersion,
            excellentAccuracyMeters: DEFAULT_ACCURACY_POLICY.excellentMaxMeters,
            acceptableAccuracyMeters: DEFAULT_ACCURACY_POLICY.acceptableMaxMeters,
            hardMaxAccuracyMeters: DEFAULT_ACCURACY_POLICY.hardMaxAccuracyMeters,
            maxGpsAgeMs: DEFAULT_ACCURACY_POLICY.maxGpsAgeMs,
            allowBoundaryPoints: DEFAULT_ACCURACY_POLICY.allowBoundaryPoints,
            pincodeFallbackEnabled: DEFAULT_ACCURACY_POLICY.pincodeFallbackEnabled,
            draftChangesCount: 0,
            updatedByAdminId: context?.actorId || null,
            updatedByEmail: context?.actorEmail || null,
          },
        });
      }

      const verModel = (prisma as any).serviceabilityConfigurationVersion;
      if (verModel && typeof verModel.upsert === "function") {
        await verModel.upsert({
          where: { version: nextVersion },
          update: {
            summary: context?.reason?.slice(0, 500) || null,
            changesSnapshot: context?.changesSnapshot || undefined,
          },
          create: {
            version: nextVersion,
            publishedByAdminId: context?.actorId || null,
            publishedByEmail: context?.actorEmail || null,
            publishedByName: context?.actorName || null,
            summary: context?.reason?.slice(0, 500) || "Region configuration published",
            changesSnapshot: context?.changesSnapshot || undefined,
          },
        });
      }
    } catch (err: any) {
      logger.warn(`[ConfigurationVersionService] Version table persistence warning: ${err?.message}`);
    }

    // Keep MarketplaceSetting in sync for backward compatibility
    try {
      const existing = await prisma.marketplaceSetting.findUnique({ where: { id: 1 } });
      const existingData =
        existing?.data && typeof existing.data === "object" ? (existing.data as Record<string, any>) : {};
      const updatedData = {
        ...existingData,
        locationConfigVersion: nextVersion,
        locationConfigUpdatedAt: new Date().toISOString(),
      };
      if (existing) {
        await prisma.marketplaceSetting.update({ where: { id: 1 }, data: { data: updatedData } });
      } else {
        await prisma.marketplaceSetting.create({ data: { id: 1, data: updatedData } });
      }
    } catch (err: any) {
      logger.warn(`[ConfigurationVersionService] Legacy setting sync warning: ${err?.message}`);
    }

    try {
      await invalidatePublicCacheAsync();
    } catch (err: any) {
      logger.warn(`[ConfigurationVersionService] Public cache invalidation warning: ${err?.message}`);
    }

    const wsPayload: LocationConfigUpdatePayload = {
      version: nextVersion,
      entityType: (context?.entityType === "GEOMETRY" || context?.entityType === "CONFIG" ? "COVERAGE" : context?.entityType) || "SYSTEM",
      entityId: context?.entityId,
      districtId: context?.districtId,
      stateName: context?.stateName,
      reason: context?.reason,
    };

    try {
      await broadcastLocationConfigUpdated(wsPayload);
    } catch (err: any) {
      logger.warn(`[ConfigurationVersionService] WebSocket broadcast warning: ${err?.message}`);
    }

    return nextVersion;
  }

  static resetInMemoryForTest(version: number | null = null): void {
    inMemoryConfigVersion = version;
    inMemoryFetchedAt = Date.now();
    isPinnedForUnitTest = version !== null;
  }
}
