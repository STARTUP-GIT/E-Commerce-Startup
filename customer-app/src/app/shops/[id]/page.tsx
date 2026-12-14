import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Footer } from '@/shared/components/Footer';
import { ShopDetailsPage } from '@/features/shops/shop-details/ui/ShopDetailsPage';
import { buildCanonicalUrl, fetchPublicShop, safeJsonLd } from '@/lib/seo';

interface ShopPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: ShopPageProps): Promise<Metadata> {
  const { id } = await params;
  const { status, shop } = await fetchPublicShop(id);

  if (status === 404 || (!shop && status === 200)) {
    return {
      title: 'Shop Not Found',
      robots: { index: false, follow: false },
    };
  }

  // Always canonicalize to the authoritative shop slug when available so UUID and slug URLs consolidate.
  const canonicalSlugOrId = shop?.slug || shop?.id || id;
  const canonical = buildCanonicalUrl(`/shops/${encodeURIComponent(canonicalSlugOrId)}`);

  if (!shop) {
    return {
      title: 'Shop Details',
      alternates: { canonical },
    };
  }

  const description =
    shop.description?.trim().slice(0, 160) ||
    `Explore products from ${shop.name} on AtlasBasket.`;
  const image = shop.bannerUrl || shop.logoUrl || undefined;

  return {
    title: shop.name,
    description,
    alternates: {
      canonical,
    },
    robots: { index: true, follow: true },
    openGraph: {
      type: 'website',
      url: canonical,
      title: shop.name,
      description,
      ...(image ? { images: [{ url: image, alt: shop.name }] } : {}),
    },
  };
}

export default async function ShopPage({ params }: ShopPageProps) {
  const resolvedParams = await params;
  const { status, shop } = await fetchPublicShop(resolvedParams.id);

  if (status === 404) {
    notFound();
  }

  const canonicalSlugOrId = shop?.slug || shop?.id || resolvedParams.id;
  const canonical = buildCanonicalUrl(`/shops/${encodeURIComponent(canonicalSlugOrId)}`);
  const shopJsonLd = shop
    ? {
        '@context': 'https://schema.org',
        '@type': 'Store',
        name: shop.name,
        description: shop.description || undefined,
        url: canonical,
        image: shop.logoUrl || shop.bannerUrl || undefined,
        ...(shop.defaultPickupAddress?.city || shop.defaultPickupAddress?.state
          ? {
              address: {
                '@type': 'PostalAddress',
                addressLocality: shop.defaultPickupAddress.city || undefined,
                addressRegion: shop.defaultPickupAddress.state || undefined,
                addressCountry: 'IN',
              },
            }
          : {}),
      }
    : null;

  return (
    <main className="bg-zinc-950/20 min-h-[calc(100dvh-64px)] flex flex-col justify-between">
      {shopJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(shopJsonLd) }}
        />
      )}
      <div className="flex-1 py-6">
        <ShopDetailsPage shopId={resolvedParams.id} />
      </div>
      <Footer />
    </main>
  );
}
