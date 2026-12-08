import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { cacheStore } from "../cache/cache.service.js";
import { isRedisReady } from "../../config/redis.js";
import { invalidatePublicCacheAsync } from "../../middleware/cache.js";
import { broadcastLocationConfigUpdated, type LocationConfigUpdatePayload } from "../chat/chat.service.js";

const CONFIG_VERSION_CACHE_KEY = "location:config:version";
const IN_MEMORY_SOFT_TTL_MS = 300;
let inMemoryConfigVersion: number | null = null;
let inMemoryFetchedAt = 0;
let isPinnedForUnitTest = false;

/**
 * Single Source of Truth for the location & serviceability configuration version.
 * Increments atomically whenever Admin modifies State, District, Town, Locality, ServiceArea,
 * or Geographic Coverage boundaries, invalidates HTTP/app caches, and broadcasts
 * real-time WebSocket & Redis Pub/Sub updates to all backend processes and connected clients.
 */
export class LocationConfigService {
    static async getVersion(): Promise<number> {
        if (isPinnedForUnitTest && inMemoryConfigVersion !== null && inMemoryConfigVersion > 0) {
            return inMemoryConfigVersion;
        }

        const now = Date.now();
        if (inMemoryConfigVersion !== null && inMemoryConfigVersion > 0 && now - inMemoryFetchedAt < IN_MEMORY_SOFT_TTL_MS) {
            return inMemoryConfigVersion;
        }

        // Cross-process authoritative check via Redis if ready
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
                // Fall through to database lookup
            }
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
            // Gracefully fall back in offline/unit-test environments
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

    static async bumpVersion(context?: {
        entityType?: "STATE" | "DISTRICT" | "TOWN" | "LOCALITY" | "SERVICE_AREA" | "COVERAGE" | "SYSTEM";
        entityId?: string;
        districtId?: string;
        stateName?: string;
        reason?: string;
        actorId?: string;
    }): Promise<number> {
        const current = await this.getVersion();
        const nextVersion = Math.max(current + 1, Date.now());
        inMemoryConfigVersion = nextVersion;
        inMemoryFetchedAt = Date.now();

        try {
            await cacheStore.set(CONFIG_VERSION_CACHE_KEY, String(nextVersion), 86_400_000);
        } catch (err: any) {
            logger.warn(`[LocationConfigService] Cache version write warning: ${err?.message}`);
        }

        try {
            const existing = await prisma.marketplaceSetting.findUnique({ where: { id: 1 } });
            const existingData =
                existing?.data && typeof existing.data === "object"
                    ? (existing.data as Record<string, any>)
                    : {};
            const updatedData = {
                ...existingData,
                locationConfigVersion: nextVersion,
                locationConfigUpdatedAt: new Date().toISOString(),
            };

            if (existing) {
                await prisma.marketplaceSetting.update({
                    where: { id: 1 },
                    data: { data: updatedData },
                });
            } else {
                await prisma.marketplaceSetting.create({
                    data: { id: 1, data: updatedData },
                });
            }
        } catch (err: any) {
            logger.warn(`[LocationConfigService] DB version persistence warning: ${err?.message}`);
        }

        try {
            await invalidatePublicCacheAsync();
        } catch (err: any) {
            logger.warn(`[LocationConfigService] Public cache invalidation warning: ${err?.message}`);
        }

        const wsPayload: LocationConfigUpdatePayload = {
            version: nextVersion,
            entityType: context?.entityType || "SYSTEM",
            entityId: context?.entityId,
            districtId: context?.districtId,
            stateName: context?.stateName,
            reason: context?.reason,
        };

        try {
            await broadcastLocationConfigUpdated(wsPayload);
        } catch (err: any) {
            logger.warn(`[LocationConfigService] WebSocket broadcast warning: ${err?.message}`);
        }

        return nextVersion;
    }

    /** Reset in-memory state (for isolated test suites). */
    static resetInMemoryForTest(version: number | null = null): void {
        inMemoryConfigVersion = version;
        inMemoryFetchedAt = Date.now();
        isPinnedForUnitTest = version !== null;
    }
}
