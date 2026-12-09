import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
