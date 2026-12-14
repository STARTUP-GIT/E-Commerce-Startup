import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Footer } from '@/shared/components/Footer';
import { ProductDetailsPage } from '@/features/products/product-details/ui/ProductDetailsPage';
import { buildCanonicalUrl, fetchPublicProduct, safeJsonLd } from '@/lib/seo';

interface ProductPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { id } = await params;
  const { status, product } = await fetchPublicProduct(id);

  if (status === 404 || (!product && status === 200)) {
    return {
      title: 'Product Not Found',
      robots: { index: false, follow: false },
    };
  }

  const canonical = buildCanonicalUrl(`/products/${encodeURIComponent(product?.id || id)}`);

  if (!product) {
    return {
      title: 'Product Details',
      alternates: { canonical },
    };
  }

  const primaryImage = product.images?.[0]?.url || product.imageUrl || undefined;
  const description =
    product.description?.trim().slice(0, 160) ||
    `Buy ${product.name} from ${product.seller?.shop?.name || 'verified local artisans'} on AtlasBasket.`;

  return {
    title: product.name,
    description,
    alternates: {
      canonical,
    },
    robots: { index: true, follow: true },
    openGraph: {
      type: 'website',
      url: canonical,
      title: product.name,
      description,
      ...(primaryImage ? { images: [{ url: primaryImage, alt: product.name }] } : {}),
    },
  };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const resolvedParams = await params;
  const { status, product } = await fetchPublicProduct(resolvedParams.id);

  if (status === 404) {
    notFound();
  }

  const canonical = buildCanonicalUrl(`/products/${encodeURIComponent(product?.id || resolvedParams.id)}`);
  const primaryImage = product?.images?.[0]?.url || product?.imageUrl || undefined;
  const numericPrice = product?.price !== undefined && product?.price !== null ? Number(product.price) : null;

  const productJsonLd = product
    ? {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.name,
        description: product.description || undefined,
        sku: product.sku || undefined,
        image: primaryImage ? [primaryImage] : undefined,
        url: canonical,
        ...(numericPrice !== null && Number.isFinite(numericPrice)
          ? {
              offers: {
                '@type': 'Offer',
                url: canonical,
                priceCurrency: 'INR',
                price: numericPrice.toFixed(2),
                availability:
                  (product.stockQuantity ?? 1) > 0
                    ? 'https://schema.org/InStock'
                    : 'https://schema.org/OutOfStock',
              },
            }
          : {}),
      }
    : null;

  return (
    <main className="bg-zinc-950/20 min-h-[calc(100dvh-64px)] flex flex-col justify-between">
      {productJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(productJsonLd) }}
        />
      )}
      <div className="flex-1 py-6">
        <ProductDetailsPage productId={resolvedParams.id} />
      </div>
      <Footer />
    </main>
  );
}
