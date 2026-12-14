import type { NextConfig } from 'next';

/**
 * BACKEND PROXY via Next.js Rewrites
 * ─────────────────────────────────────────────────────────────────────────────
 * All requests from the browser hit  /api/*  on THIS domain.
 * Next.js silently forwards them server-side to BACKEND_API_URL.
 *
 * ✅ The real backend URL never reaches the browser (no NEXT_PUBLIC_ needed).
 * ✅ To switch backends on deploy, change only BACKEND_API_URL in .env.
 * ✅ Avoids CORS issues — same-origin from the browser's perspective.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        ],
      },
    ];
  },
  async rewrites() {
    const backendUrl = process.env.BACKEND_API_URL || 'https://api.atlasbasket.com';

    return [
      {
        source: '/customer/api/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/customer/api/:path*`,
      },
      {
        source: '/customer/addresses/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/customer/addresses/:path*`,
      },
      {
        source: '/customer/addresses',
        destination: `${backendUrl.replace(/\/$/, '')}/customer/addresses`,
      },
      {
        source: '/api/storage/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/api/storage/:path*`,
      },
      // Backend customer auth routes (must come before NextAuth catch-all)
      {
        source: '/api/auth/profile/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/users/api/auth/profile/:path*`,
      },
      {
        source: '/api/auth/profile',
        destination: `${backendUrl.replace(/\/$/, '')}/users/api/auth/profile`,
      },
      {
        source: '/api/auth/register',
        destination: `${backendUrl.replace(/\/$/, '')}/users/api/auth/register`,
      },
      {
        source: '/api/auth/forgot-password',
        destination: `${backendUrl.replace(/\/$/, '')}/users/api/auth/forgot-password`,
      },
      {
        source: '/api/auth/reset-password',
        destination: `${backendUrl.replace(/\/$/, '')}/users/api/auth/reset-password`,
      },
      {
        // /api/auth/** is handled by NextAuth — don't proxy those
        source: '/api/auth/:path*',
        destination: '/api/auth/:path*',
      },
      // ── Our own Route Handlers that set customer_session cookie ──────────
      // These MUST come before the /api/:path* catch-all or they'd be
      // proxied to the backend instead of handled by Next.js.
      {
        source: '/api/customer/login',
        destination: '/api/customer/login',
      },
      {
        source: '/api/customer/google',
        destination: '/api/customer/google',
      },
      {
        source: '/api/customer/google/:path*',
        destination: '/api/customer/google/:path*',
      },
      {
        source: '/api/customer/logout',
        destination: '/api/customer/logout',
      },
      {
        source: '/api/customer/refresh',
        destination: '/api/customer/refresh',
      },
      // ── Admin-owned branding (single source of truth) ────────────────────
      // Explicit rules so /api/branding never falls through to the
      // /api/:path* catch-all (which would send it to /users/api/branding).
      {
        source: '/api/branding',
        destination: `${backendUrl.replace(/\/$/, '')}/api/branding`,
      },
      {
        source: '/api/branding/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/api/branding/:path*`,
      },
      // ── Shared locations & serviceability ──────────────────────────────
      {
        source: '/api/locations',
        destination: `${backendUrl.replace(/\/$/, '')}/api/locations`,
      },
      {
        source: '/api/locations/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/api/locations/:path*`,
      },
      {
        source: '/api/serviceability/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/api/serviceability/:path*`,
      },
      {
        // Everything else under /api/** → backend
        source: '/api/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/users/api/:path*`,
      },
    ];
  },
  transpilePackages: ["@repo/ui"],
};  

export default nextConfig;
