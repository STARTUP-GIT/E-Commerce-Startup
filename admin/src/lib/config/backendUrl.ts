const DEFAULT_PROD_ADMIN_BACKEND_URL = 'https://admin-api.atlasbasket.com';
const DEFAULT_DEV_ADMIN_BACKEND_URL = 'http://localhost:3003';

/**
 * Resolves the Admin backend API base URL for server-side handlers and NextAuth callbacks.
 */
export function getAdminBackendUrl(): string {
  const configured = (
    process.env.ADMIN_BACKEND_API_URL ||
    process.env.BACKEND_API_URL ||
    ''
  ).trim();

  if (configured) {
    return configured.replace(/\/+$/, '');
  }

  return process.env.NODE_ENV === 'production'
    ? DEFAULT_PROD_ADMIN_BACKEND_URL
    : DEFAULT_DEV_ADMIN_BACKEND_URL;
}
