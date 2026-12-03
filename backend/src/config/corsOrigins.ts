/**
 * Shared CORS & CSRF origin normalization and allowlist resolution.
 * Ensures Express CORS and csrfOriginCheck enforce the exact same origin set.
 */
export const normalizeOrigin = (origin: string): string =>
  origin.replace(/\/+$/, '').toLowerCase();

export const extractOriginFromHeader = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return normalizeOrigin(new URL(trimmed).origin);
  } catch {
    return normalizeOrigin(trimmed);
  }
};

const LOCAL_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3003',
  'http://localhost:5173',
  'http://localhost:8001',
  'http://localhost:8004',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
  'http://127.0.0.1:3002',
  'http://127.0.0.1:3003',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:8001',
  'http://127.0.0.1:8004',
].map(normalizeOrigin);

const CANONICAL_PROD_ORIGINS = [
  'https://atlasbasket.com',
  'https://www.atlasbasket.com',
  'https://seller.atlasbasket.com',
  'https://sellers.atlasbasket.com',
  'https://admin.atlasbasket.com',
  'https://delivery.atlasbasket.com',
];

export const getAllowedOrigins = (): Set<string> => {
  const configured = [
    process.env.CORS_ORIGINS,
    process.env.CUSTOMER_FRONTEND_URL,
    process.env.FRONTEND_CUSTOMER_URL,
    process.env.SELLER_FRONTEND_URL,
    process.env.FRONTEND_SELLER_URL,
    process.env.ADMIN_FRONTEND_URL,
    process.env.FRONTEND_ADMIN_URL,
    process.env.DELIVERY_FRONTEND_URL,
    process.env.FRONTEND_DELIVERY_URL,
    ...CANONICAL_PROD_ORIGINS,
  ]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map((entry) => extractOriginFromHeader(entry))
    .filter((entry): entry is string => Boolean(entry));

  return new Set([...configured, ...LOCAL_DEV_ORIGINS]);
};
