const DEFAULT_SITE_URL = 'https://atlasbasket.com';

export function getSiteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    process.env.NEXTAUTH_URL ||
    DEFAULT_SITE_URL;

  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    if (
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '127.0.0.1' &&
      parsed.protocol === 'http:'
    ) {
      parsed.protocol = 'https:';
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function getBackendApiUrl(): string {
  return (process.env.BACKEND_API_URL || 'https://api.atlasbasket.com').replace(/\/+$/, '');
}

export function buildCanonicalUrl(path: string): string {
  const base = getSiteUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function safeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export interface PublicProductSeo {
  id: string;
  name: string;
  description?: string | null;
  price?: number | string | null;
  stockQuantity?: number | null;
  sku?: string | null;
  imageUrl?: string | null;
  images?: Array<{ url?: string | null }>;
  category?: { id: string; name: string; slug?: string | null } | null;
  seller?: {
    shop?: {
      id: string;
      name: string;
      slug?: string | null;
    } | null;
  } | null;
}

export interface PublicShopSeo {
  id: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  defaultPickupAddress?: {
    city?: string | null;
    state?: string | null;
  } | null;
}

export interface PublicCategorySeo {
  id: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  imageUrl?: string | null;
}

export async function fetchPublicProduct(
  productId: string
): Promise<{ status: number; product: PublicProductSeo | null }> {
  try {
    const res = await fetch(
      `${getBackendApiUrl()}/users/api/products/${encodeURIComponent(productId)}`,
      {
        next: { revalidate: 120 },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (res.status === 404) return { status: 404, product: null };
    if (!res.ok) return { status: res.status, product: null };
    const data = await res.json();
    return { status: 200, product: data?.product ?? null };
  } catch {
    return { status: 503, product: null };
  }
}

export async function fetchPublicShop(
  shopIdOrSlug: string
): Promise<{ status: number; shop: PublicShopSeo | null }> {
  try {
    const res = await fetch(
      `${getBackendApiUrl()}/users/api/shops/${encodeURIComponent(shopIdOrSlug)}`,
      {
        next: { revalidate: 120 },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (res.status === 404) return { status: 404, shop: null };
    if (!res.ok) return { status: res.status, shop: null };
    const data = await res.json();
    return { status: 200, shop: data?.shop ?? null };
  } catch {
    return { status: 503, shop: null };
  }
}

export async function fetchPublicCategories(): Promise<PublicCategorySeo[]> {
  try {
    const res = await fetch(`${getBackendApiUrl()}/users/api/categories/allowed`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.categories) ? data.categories : [];
  } catch {
    return [];
  }
}
