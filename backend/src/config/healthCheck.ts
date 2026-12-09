import type { Request, Response } from 'express';
import { prisma } from './prisma.js';
import { getRedisClient, isRedisReady } from './redis.js';

export function getBackendVersion(): string {
  return (
    process.env.APP_VERSION ||
    process.env.COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.npm_package_version ||
    '2.0.0-location-rebuild'
  );
}

export interface ReadinessResult {
  healthy: boolean;
  status: 'OK' | 'DEGRADED' | 'UNHEALTHY';
  service: string;
  version: string;
  checks: {
    database: 'ok' | 'error';
    redis: 'ready' | 'degraded' | 'not_initialized';
  };
  timestamp: string;
}

const DB_HEALTH_TIMEOUT_MS = 2000;

/**
 * Evaluates live service readiness by probing PostgreSQL and inspecting Redis state.
 * Returns healthy=false (HTTP 503) if the database check fails or times out.
 */
export async function checkReadiness(
  service = 'api',
  dbCheck: () => Promise<unknown> = () => prisma.$queryRaw`SELECT 1`
): Promise<ReadinessResult> {
  let dbOk = false;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      dbCheck(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Database health check timeout')), DB_HEALTH_TIMEOUT_MS);
      }),
    ]);
    dbOk = true;
  } catch {
    dbOk = false;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const redisClient = getRedisClient();
  const redisStatus: 'ready' | 'degraded' | 'not_initialized' = !redisClient
    ? 'not_initialized'
    : isRedisReady()
      ? 'ready'
      : 'degraded';

  const status: 'OK' | 'DEGRADED' | 'UNHEALTHY' = !dbOk
    ? 'UNHEALTHY'
    : redisStatus === 'degraded'
      ? 'DEGRADED'
      : 'OK';

  return {
    healthy: dbOk,
    status,
    service,
    version: getBackendVersion(),
    checks: {
      database: dbOk ? 'ok' : 'error',
      redis: redisStatus,
    },
    timestamp: new Date().toISOString(),
  };
}

export function createHealthHandler(service = 'api') {
  return async (_req: Request, res: Response) => {
    const result = await checkReadiness(service);
    return res.status(result.healthy ? 200 : 503).json({
      status: result.status,
      service: result.service,
      version: result.version,
      checks: result.checks,
      timestamp: result.timestamp,
    });
  };
}
