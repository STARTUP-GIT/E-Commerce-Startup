import type { MetadataRoute } from 'next';
import { buildCanonicalUrl, fetchPublicCategories, getBackendApiUrl } from '@/lib/seo';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    {
      url: buildCanonicalUrl('/'),
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      url: buildCanonicalUrl('/products'),
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: buildCanonicalUrl('/shops'),
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: buildCanonicalUrl('/categories'),
      changeFrequency: 'weekly',
      priority: 0.8,
    },
  ];

  const backendUrl = getBackendApiUrl();

  // Categories
  const categories = await fetchPublicCategories();
  for (const cat of categories) {
    entries.push({
      url: buildCanonicalUrl(`/products?category=${encodeURIComponent(cat.id)}`),
      changeFrequency: 'weekly',
      priority: 0.7,
    });
  }

  // Active products (up to 500 recent)
  try {
    for (let page = 1; page <= 5; page++) {
      const res = await fetch(
        `${backendUrl}/users/api/products?page=${page}&limit=100`,
        { next: { revalidate: 3600 }, signal: AbortSignal.timeout(3000) }
      );
      if (!res.ok) break;
      const data = await res.json();
      const products = Array.isArray(data?.products) ? data.products : [];
      for (const p of products) {
        if (p?.id) {
          entries.push({
            url: buildCanonicalUrl(`/products/${encodeURIComponent(p.id)}`),
            lastModified: p.updatedAt ? new Date(p.updatedAt) : undefined,
            changeFrequency: 'daily',
            priority: 0.8,
          });
        }
      }
      if (!data?.totalPages || page >= Number(data.totalPages)) break;
    }
  } catch {
    // Graceful fallback if backend is unreachable at build time
  }

  // Approved shops
  try {
    const res = await fetch(`${backendUrl}/users/api/shops/featured?limit=100`, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const data = await res.json();
      const shops = Array.isArray(data?.shops) ? data.shops : [];
      for (const s of shops) {
        const slugOrId = s?.slug || s?.id;
        if (slugOrId) {
          entries.push({
            url: buildCanonicalUrl(`/shops/${encodeURIComponent(slugOrId)}`),
            lastModified: s.updatedAt ? new Date(s.updatedAt) : undefined,
            changeFrequency: 'daily',
            priority: 0.8,
          });
        }
      }
    }
  } catch {
    // Graceful fallback
  }

  return entries;
}
