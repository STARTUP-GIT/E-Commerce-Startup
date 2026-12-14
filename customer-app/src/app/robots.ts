import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/seo';

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/products', '/shops', '/categories'],
        disallow: [
          '/api/',
          '/customer/',
          '/checkout',
          '/orders',
          '/profile',
          '/wishlist',
          '/notifications',
          '/support-chat',
          '/custom-orders',
          '/login',
          '/signup',
          '/forgot-password',
          '/maintenance',
          '/forbidden',
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
