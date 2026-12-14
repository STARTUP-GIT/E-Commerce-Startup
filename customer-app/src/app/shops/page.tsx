import type { Metadata } from 'next';
import { Footer } from '@/shared/components/Footer';
import { ShopListPage } from '@/features/shops/shop-list/ui/ShopListPage';
import { buildCanonicalUrl } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Local Craft Shops',
  description: 'Find local artisans, craft makers, and 3D printing vendors near you.',
  alternates: {
    canonical: buildCanonicalUrl('/shops'),
  },
  openGraph: {
    type: 'website',
    url: buildCanonicalUrl('/shops'),
    title: 'Local Craft Shops',
    description: 'Find local artisans, craft makers, and 3D printing vendors near you.',
  },
};

export default function ShopsRoutePage() {
  return (
    <main className="bg-zinc-950/20 min-h-[calc(100dvh-64px)] flex flex-col justify-between">
      <div className="flex-1">
        <ShopListPage />
      </div>
      <Footer />
    </main>
  );
}
