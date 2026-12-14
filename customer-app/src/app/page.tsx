import type { Metadata } from 'next';
import { HomeClient } from '@/features/home/ui/HomeClient';
import { buildCanonicalUrl, getSiteUrl, safeJsonLd } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'AtlasBasket — Local Artisans, Craft Shops & Custom Products',
  description:
    'Discover local artisans, independent craft shops, customizable 3D prints, and fast neighborhood delivery on AtlasBasket.',
  alternates: {
    canonical: buildCanonicalUrl('/'),
  },
  openGraph: {
    type: 'website',
    url: buildCanonicalUrl('/'),
    title: 'AtlasBasket — Local Artisans, Craft Shops & Custom Products',
    description:
      'Discover local artisans, independent craft shops, customizable 3D prints, and fast neighborhood delivery on AtlasBasket.',
  },
};

export default function Home() {
  const siteUrl = getSiteUrl();
  const orgJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'AtlasBasket',
    url: siteUrl,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${siteUrl}/products?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(orgJsonLd) }}
      />
      <HomeClient />
    </>
  );
}
