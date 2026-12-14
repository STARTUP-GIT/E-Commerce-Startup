import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Footer } from '@/shared/components/Footer';
import { ProductListPage } from '@/features/products/product-list/ui/ProductListPage';
import { buildCanonicalUrl, fetchPublicCategories } from '@/lib/seo';

interface ProductsRouteProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return (val[0] || '').trim();
  return (val || '').trim();
}

export async function generateMetadata({ searchParams }: ProductsRouteProps): Promise<Metadata> {
  const sp = await searchParams;
  const categoryId = firstParam(sp.category);
  const query = firstParam(sp.q);
  const minPrice = firstParam(sp.minPrice);
  const maxPrice = firstParam(sp.maxPrice);
  const rating = firstParam(sp.rating);
  const rawPage = parseInt(firstParam(sp.page), 10);
  const page = Number.isFinite(rawPage) && rawPage > 1 ? rawPage : 1;

  const hasSearchOrFacetFilter = Boolean(query || minPrice || maxPrice || rating);

  let categoryName: string | null = null;
  if (categoryId) {
    const categories = await fetchPublicCategories();
    const matched = categories.find((c) => c.id === categoryId || c.slug === categoryId);
    categoryName = matched?.name || null;
  }

  const canonicalParams = new URLSearchParams();
  if (categoryId) canonicalParams.set('category', categoryId);
  if (!hasSearchOrFacetFilter && page > 1) canonicalParams.set('page', String(page));
  const canonicalPath = canonicalParams.toString()
    ? `/products?${canonicalParams.toString()}`
    : '/products';
  const canonical = buildCanonicalUrl(canonicalPath);

  const baseTitle = categoryName ? `${categoryName} Products` : 'Explore Products';
  const title = !hasSearchOrFacetFilter && page > 1 ? `${baseTitle} — Page ${page}` : baseTitle;
  const description = categoryName
    ? `Browse ${categoryName} products from verified local shops and artisans on AtlasBasket.`
    : 'Browse handcrafted goods, local shop products, and custom 3D prints on AtlasBasket.';

  return {
    title,
    description,
    alternates: {
      canonical,
    },
    robots: hasSearchOrFacetFilter
      ? { index: false, follow: true }
      : { index: true, follow: true },
    openGraph: {
      type: 'website',
      url: canonical,
      title,
      description,
    },
  };
}

export default function ProductsPage() {
  return (
    <main className="bg-zinc-950/20 min-h-[calc(100dvh-64px)] flex flex-col justify-between">
      <div className="flex-1 py-6">
        <Suspense
          fallback={
            <div className="max-w-7xl mx-auto px-6 py-8 text-center text-sm text-muted-foreground">
              Loading products...
            </div>
          }
        >
          <ProductListPage />
        </Suspense>
      </div>
      <Footer />
    </main>
  );
}
