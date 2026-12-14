import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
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
    const backendUrl = process.env.BACKEND_API_URL || 'https://seller-api.atlasbasket.com';

    return [
      {
        source: '/seller/api/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/seller/api/:path*`,
      },
      {
        source: '/api/storage/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/api/storage/:path*`,
      },
      {
        source: '/api/branding',
        destination: `${backendUrl.replace(/\/$/, '')}/api/branding`,
      },
      {
        source: '/api/branding/:path*',
        destination: `${backendUrl.replace(/\/$/, '')}/api/branding/:path*`,
      },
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
    ];
  },
};

export default nextConfig;
