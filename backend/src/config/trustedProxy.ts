import net from 'net';
import type { Express, Request } from 'express';
import type { Server as HttpServer } from 'http';

const DEFAULT_TRUSTED_PROXIES = [
  '127.0.0.1',
  '::1',
  '192.168.122.1', // KVM host bridge (serversforplan cloudflared tunnel)
];

export function normalizeIpAddress(ip: string | undefined | null): string {
  if (!ip) return '';
  let trimmed = String(ip).trim();
  if (trimmed.startsWith('::ffff:')) {
    trimmed = trimmed.slice(7);
  }
  const zoneIdx = trimmed.indexOf('%');
  if (zoneIdx !== -1) {
    trimmed = trimmed.slice(0, zoneIdx);
  }
  return trimmed;
}

export function getTrustedProxyIps(): Set<string> {
  const configured = (process.env.TRUSTED_PROXY_IPS || '')
    .split(',')
    .map((entry) => normalizeIpAddress(entry))
    .filter(Boolean);

  return new Set([...DEFAULT_TRUSTED_PROXIES, ...configured]);
}

export function isTrustedProxyPeer(remoteAddress: string | undefined | null): boolean {
  const normalized = normalizeIpAddress(remoteAddress);
  if (!normalized) return false;
  return getTrustedProxyIps().has(normalized);
}

/**
 * Configure Express `trust proxy` using an explicit trusted-peer predicate so
 * X-Forwarded-For / CF-Connecting-IP headers are only honoured when the direct
 * TCP socket peer is loopback or the configured Cloudflare Tunnel host.
 */
export function configureExpressTrustProxy(app: Express): void {
  app.set('trust proxy', (ip: string) => isTrustedProxyPeer(ip));
}

/**
 * Resolve the authoritative client IP for rate-limiting and audit logging.
 * Ignores forwarding headers unless the direct socket peer is a trusted proxy.
 */
export function resolveClientIp(req: Request): string {
  const socketIp = normalizeIpAddress(req.socket?.remoteAddress);

  if (!isTrustedProxyPeer(socketIp)) {
    return socketIp || normalizeIpAddress(req.ip) || '127.0.0.1';
  }

  const cfConnectingIp = req.headers['cf-connecting-ip'];
  const rawCfIp = Array.isArray(cfConnectingIp) ? cfConnectingIp[0] : cfConnectingIp;
  const normalizedCfIp = normalizeIpAddress(rawCfIp);
  if (normalizedCfIp && net.isIP(normalizedCfIp) !== 0) {
    return normalizedCfIp;
  }

  const expressIp = normalizeIpAddress(req.ip);
  if (expressIp && net.isIP(expressIp) !== 0) {
    return expressIp;
  }

  return socketIp || '127.0.0.1';
}

/**
 * Apply HTTP/1.1 Slowloris and resource-exhaustion safeguards on Node HTTP servers.
 */
export function hardenHttpServer(server: HttpServer): void {
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 65_000;
  server.maxRequestsPerSocket = 1000;
}
