import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL = (process.env.BACKEND_API_URL || 'https://api.atlasbasket.com').replace(/\/+$/, '');

function sanitizeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

function resolveRequestOrigin(req: NextRequest): string {
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedHost) {
    const proto =
      forwardedProto === 'http' || forwardedProto === 'https'
        ? forwardedProto
        : forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1')
          ? 'http'
          : 'https';
    return `${proto}://${forwardedHost}`;
  }
  return req.nextUrl.origin;
}

/**
 * GET /api/customer/google/start
 * Initiates customer Google OAuth via the backend (`GET /api/auth/google`),
 * ensuring state + PKCE cookies live on `api.atlasbasket.com` alongside the registered
 * Google callback URI `https://api.atlasbasket.com/api/auth/callback/google`.
 */
export async function GET(req: NextRequest) {
  const safeNext = sanitizeNextPath(req.nextUrl.searchParams.get('callbackUrl'));
  const origin = resolveRequestOrigin(req);
  const startUrl = new URL(`${BACKEND_URL}/api/auth/google`);
  startUrl.searchParams.set('redirect_to', origin);
  startUrl.searchParams.set('next', safeNext);

  return NextResponse.redirect(startUrl.toString(), { status: 302 });
}
