import type { Response } from 'express';

export type CookieName = 'customer_session' | 'seller_session' | 'admin_session' | 'delivery_partner_session';
export type RefreshCookieName = 'customer_refresh' | 'seller_refresh' | 'admin_refresh';

const isProductionEnv = () =>
  (process.env.NODE_ENV || '').toLowerCase() === 'production' ||
  process.env.VERCEL === '1' ||
  process.env.RENDER === 'true';

const cookieOptions = (isProduction: boolean) => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: (isProduction ? 'none' : 'lax') as 'none' | 'lax',
  ...(isProduction ? { partitioned: true } : {}),
} as const);

const maxAges: Record<CookieName, number> = {
  customer_session: 1000 * 60 * 60 * 24 * 7,       // 7 days
  seller_session: 1000 * 60 * 60 * 24 * 7,          // 7 days
  admin_session: 1000 * 60 * 60 * 24 * 60,          // 60 days
  delivery_partner_session: 1000 * 60 * 60 * 24 * 30, // 30 days
};

export const setAuthCookie = (res: Response, name: CookieName, token: string) => {
  const isProduction = isProductionEnv();
  res.cookie(name, token, {
    ...cookieOptions(isProduction),
    maxAge: maxAges[name],
    path: '/',
  });
};

export const clearAuthCookie = (res: Response, name: CookieName) => {
  const isProduction = isProductionEnv();
  res.clearCookie(name, {
    httpOnly: true,
    secure: isProduction,
    sameSite: (isProduction ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
  });
  if (isProduction) {
    res.clearCookie(name, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    } as any);
  }
};

export const setRefreshCookie = (res: Response, token: string, name: RefreshCookieName = 'admin_refresh') => {
  const isProduction = isProductionEnv();
  res.cookie(name, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: (isProduction ? 'none' : 'lax') as 'none' | 'lax',
    ...(isProduction ? { partitioned: true } : {}),
    maxAge: 1000 * 60 * 60 * 24 * 30, // 30 days
    path: '/',
  });
};

export const clearRefreshCookie = (res: Response, name: RefreshCookieName = 'admin_refresh') => {
  const isProduction = isProductionEnv();
  res.clearCookie(name, {
    httpOnly: true,
    secure: isProduction,
    sameSite: (isProduction ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
  });
  if (isProduction) {
    res.clearCookie(name, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    } as any);
  }
};

export const customersessionCookie = () => ({
  name: 'customer_session' as CookieName,
  options: cookieOptions(isProductionEnv()),
});

export const sellersessionCookie = () => ({
  name: 'seller_session' as CookieName,
  options: cookieOptions(isProductionEnv()),
});

export const adminsessionCookie = () => ({
  name: 'admin_session' as CookieName,
  options: cookieOptions(isProductionEnv()),
});
