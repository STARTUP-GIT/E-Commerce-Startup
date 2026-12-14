import { NextRequest, NextResponse } from 'next/server';
import { encode } from 'next-auth/jwt';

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

function redirectLoginError(origin: string, errorCode: string): NextResponse {
  const loginUrl = new URL('/login', origin);
  loginUrl.searchParams.set('error', errorCode || 'GoogleAuthFailed');
  return NextResponse.redirect(loginUrl, { status: 302 });
}

/**
 * GET /api/customer/google/complete
 * Receives the short-lived, single-use `exchange` token emitted by
 * `GET https://api.atlasbasket.com/api/auth/callback/google`, exchanges it
 * server-to-server with the backend for customer session tokens, mints the
 * NextAuth JWT cookie + backend session cookies on the customer frontend origin,
 * and redirects into the app.
 */
export async function GET(req: NextRequest) {
  const origin = resolveRequestOrigin(req);
  const errParam = req.nextUrl.searchParams.get('error');
  if (errParam) {
    return redirectLoginError(origin, errParam);
  }

  const exchange = req.nextUrl.searchParams.get('exchange')?.trim();
  if (!exchange) {
    return redirectLoginError(origin, 'GoogleAuthFailed');
  }

  const safeNext = sanitizeNextPath(req.nextUrl.searchParams.get('next'));
  const nextAuthSecret = process.env.NEXTAUTH_SECRET;
  if (!nextAuthSecret) {
    console.error('[/api/customer/google/complete] NEXTAUTH_SECRET is not configured');
    return redirectLoginError(origin, 'GoogleAuthFailed');
  }

  try {
    const backendRes = await fetch(`${BACKEND_URL}/users/api/auth/google/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exchange }),
      cache: 'no-store',
    });

    const data = await backendRes.json().catch(() => null);
    if (!backendRes.ok || !data?.user?.id || !data?.token) {
      return redirectLoginError(origin, 'GoogleAuthFailed');
    }

    const fullName = `${data.user.firstName || ''} ${data.user.lastName || ''}`.trim() || data.user.username || data.user.email;
    const maxAge = 60 * 60 * 24 * 30;
    const sessionJwt = await encode({
      token: {
        sub: String(data.user.id),
        id: String(data.user.id),
        email: String(data.user.email),
        name: fullName,
        backendToken: String(data.token),
        backendRefreshToken: data.refreshToken ? String(data.refreshToken) : undefined,
      },
      secret: nextAuthSecret,
      maxAge,
    });

    const isSecure =
      origin.startsWith('https://') ||
      req.headers.get('x-forwarded-proto') === 'https' ||
      process.env.NEXTAUTH_URL?.startsWith('https://') ||
      process.env.NODE_ENV === 'production';

    const nextAuthCookieName = isSecure
      ? '__Secure-next-auth.session-token'
      : 'next-auth.session-token';

    const response = NextResponse.redirect(new URL(safeNext, origin), { status: 302 });

    response.cookies.set(nextAuthCookieName, sessionJwt, {
      httpOnly: true,
      secure: Boolean(isSecure),
      sameSite: 'lax',
      path: '/',
      maxAge,
    });

    response.cookies.set('customer_session', String(data.token), {
      httpOnly: true,
      secure: Boolean(isSecure),
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    if (data.refreshToken) {
      response.cookies.set('customer_refresh', String(data.refreshToken), {
        httpOnly: true,
        secure: Boolean(isSecure),
        sameSite: 'lax',
        path: '/',
        maxAge,
      });
    }

    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[/api/customer/google/complete] Exchange failed:', message);
    return redirectLoginError(origin, 'GoogleAuthFailed');
  }
}
