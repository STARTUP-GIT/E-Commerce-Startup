import type { Metadata, Viewport } from "next";
import "@/styles/globals.css";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { LocationProvider } from "@/components/location/LocationContext";
import { LocationSelectorModal } from "@/components/location/LocationSelectorModal";
import { LocationRequestModal } from "@/components/location/LocationRequestModal";
import { DynamicFavicon } from "@/components/layout/DynamicFavicon";
import { OfflineBanner } from "@/components/layout/OfflineBanner";

export async function generateMetadata(): Promise<Metadata> {
  const fallbackUrl =
    process.env.NODE_ENV === "production"
      ? "https://delivery-api.atlasbasket.com"
      : "http://localhost:3004";
  const backendUrl =
    process.env.BACKEND_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_DELIVERY_BACKEND_URL ||
    process.env.API_URL ||
    fallbackUrl;

  let brandName = "AtlasBasket Delivery";
  let brandFaviconUrl: string | null = null;

  try {
    const res = await fetch(`${backendUrl}/api/delivery/settings/public`, {
      next: { revalidate: 60 },
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.settings?.brandName) {
        brandName = data.settings.brandName;
      }
      if (data?.settings?.brandFaviconUrl) {
        brandFaviconUrl = data.settings.brandFaviconUrl;
      }
    }
  } catch {
    // Graceful fallback to default
  }

  const deliverySiteUrl = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXTAUTH_URL ||
    "https://delivery.atlasbasket.com"
  ).replace(/\/+$/, "");

  return {
    metadataBase: new URL(deliverySiteUrl),
    title: {
      default: `${brandName} — Partner Network`,
      template: `%s | ${brandName}`,
    },
    description:
      "Deliver with AtlasBasket. Flexible hours, fair payouts, and real-time navigation.",
    openGraph: {
      type: "website",
      url: deliverySiteUrl,
      title: `${brandName} — Partner Network`,
      description:
        "Deliver with AtlasBasket. Flexible hours, fair payouts, and real-time navigation.",
    },
    icons: brandFaviconUrl
      ? {
          icon: brandFaviconUrl,
          shortcut: brandFaviconUrl,
          apple: brandFaviconUrl,
        }
      : {
          icon: "/icon.svg",
        },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#07070a",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#07070a] text-zinc-100 min-h-screen antialiased flex flex-col selection:bg-white/20 selection:text-white">
        <AuthProvider>
          <OfflineBanner />
          <LocationProvider>
            <DynamicFavicon />
            {children}
            <LocationSelectorModal />
            <LocationRequestModal />
          </LocationProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
