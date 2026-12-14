import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    const noindexHeader = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [
      {
        source: "/(dashboard|delivery|earnings|history|offers|profile|support|login|register|maintenance|forbidden)/:path*",
        headers: noindexHeader,
      },
      {
        source: "/(dashboard|earnings|history|offers|profile|support|login|register|maintenance|forbidden)",
        headers: noindexHeader,
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "img-src 'self' data: blob: https://res.cloudinary.com https://maps.gstatic.com https://maps.googleapis.com https://*.googleusercontent.com",
              "font-src 'self' data: https://fonts.gstatic.com",
              "connect-src 'self' https://delivery-api.atlasbasket.com wss://delivery-api.atlasbasket.com https://maps.googleapis.com https://maps.gstatic.com",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self' https://accounts.google.com",
              "upgrade-insecure-requests",
            ].join("; "),
          },
        ],
      },
    ];
  },
  async rewrites() {
    const fallbackUrl =
      process.env.NODE_ENV === "production"
        ? "https://delivery-api.atlasbasket.com"
        : "http://localhost:3004";
    const backendUrl = (
      process.env.BACKEND_API_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      fallbackUrl
    ).replace(/\/$/, "");

    return [
      {
        source: "/api/delivery/:path*",
        destination: `${backendUrl}/api/delivery/:path*`,
      },
      {
        source: "/api/locations",
        destination: `${backendUrl}/api/locations`,
      },
      {
        source: "/api/locations/:path*",
        destination: `${backendUrl}/api/locations/:path*`,
      },
      {
        source: "/api/serviceability/:path*",
        destination: `${backendUrl}/api/serviceability/:path*`,
      },
    ];
  },
};

export default nextConfig;
