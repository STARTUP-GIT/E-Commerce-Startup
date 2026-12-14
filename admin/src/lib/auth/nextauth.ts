import crypto from 'crypto';
import { NextAuthOptions, User } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import GoogleProvider from 'next-auth/providers/google';
import { cookies } from 'next/headers';
import axios from 'axios';
import { getAdminBackendUrl } from '@/lib/config/backendUrl';

interface BackendAdminRecord {
  id?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  isActive?: boolean;
  status?: string;
  role?: string;
  roleId?: string | null;
  roleName?: string;
  isSuperAdmin?: boolean;
  permissions?: string[];
}

const devEphemeralSecret =
  process.env.NODE_ENV !== 'production' ? crypto.randomBytes(32).toString('hex') : undefined;

let hasLoggedMissingSecretDiagnostic = false;

/**
 * Emits non-secret boolean diagnostics when required production auth env vars are missing.
 */
export function logAdminAuthConfigDiagnostics(): void {
  if (
    hasLoggedMissingSecretDiagnostic ||
    process.env.NODE_ENV !== 'production' ||
    process.env.NEXT_PHASE === 'phase-production-build'
  ) {
    return;
  }

  const hasNextAuthSecret = Boolean((process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || '').trim());
  const hasNextAuthUrl = Boolean((process.env.NEXTAUTH_URL || '').trim());
  const hasBackendUrl = Boolean((process.env.ADMIN_BACKEND_API_URL || process.env.BACKEND_API_URL || '').trim());
  const hasGoogleClientId = Boolean((process.env.GOOGLE_CLIENT_ID || '').trim());
  const hasGoogleClientSecret = Boolean((process.env.GOOGLE_CLIENT_SECRET || '').trim());

  if (!hasNextAuthSecret || !hasNextAuthUrl || !hasBackendUrl) {
    hasLoggedMissingSecretDiagnostic = true;
    console.error('[AdminAuth][Config] Incomplete production environment configuration', {
      hasNextAuthSecret,
      hasNextAuthUrl,
      hasBackendUrl,
      hasGoogleClientId,
      hasGoogleClientSecret,
      missingRequired: [
        ...(!hasNextAuthSecret ? ['NEXTAUTH_SECRET'] : []),
        ...(!hasNextAuthUrl ? ['NEXTAUTH_URL'] : []),
        ...(!hasBackendUrl ? ['ADMIN_BACKEND_API_URL'] : []),
      ],
    });
  }
}

/**
 * Resolves the NextAuth signing secret without throwing during module evaluation.
 * In production, NextAuth's assertConfig enforces that NEXTAUTH_SECRET (or AUTH_SECRET) is set.
 */
export function resolveNextAuthSecret(): string | undefined {
  const configured = (process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || '').trim();
  if (configured) {
    return configured;
  }
  logAdminAuthConfigDiagnostics();
  return devEphemeralSecret;
}

const parseSetCookiePairs = (cookieHeader: string[] | string | undefined): Array<{
  name: string;
  value: string;
  directives: string[];
}> => {
  if (!cookieHeader) return [];
  const cookieList: string[] = Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader];
  const parsed: Array<{ name: string; value: string; directives: string[] }> = [];

  for (const cookieStr of cookieList) {
    if (!cookieStr || typeof cookieStr !== 'string') continue;
    const [nameValue, ...directives] = cookieStr.split(';');
    if (!nameValue) continue;
    const eqIdx = nameValue.indexOf('=');
    if (eqIdx === -1) continue;
    const name = nameValue.slice(0, eqIdx).trim();
    const value = nameValue.slice(eqIdx + 1).trim();
    if (name === 'admin_session' || name === 'admin_refresh') {
      parsed.push({ name, value, directives });
    }
  }

  return parsed;
};

const extractForwardableCookieHeader = (cookieHeader: string[] | string | undefined): string => {
  const pairs = parseSetCookiePairs(cookieHeader);
  return pairs.map((p) => `${p.name}=${p.value}`).join('; ');
};

const setSessionCookies = async (cookieHeader: string[] | string | undefined) => {
  const entries = parseSetCookiePairs(cookieHeader);
  if (entries.length === 0) return;

  try {
    const cookieStore = await cookies();
    const isProduction = process.env.NODE_ENV === 'production';

    for (const { name, value, directives } of entries) {
      const options: {
        path: string;
        httpOnly: boolean;
        sameSite: 'lax';
        secure: boolean;
        maxAge: number;
        expires?: Date;
      } = {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: isProduction,
        maxAge: name === 'admin_refresh' ? 30 * 24 * 60 * 60 : 60 * 24 * 60 * 60,
      };

      directives.forEach((d) => {
        const trimmed = d.trim().toLowerCase();
        if (trimmed.startsWith('max-age=')) {
          const parsed = parseInt(trimmed.split('=')[1], 10);
          if (!isNaN(parsed)) options.maxAge = parsed;
        } else if (trimmed.startsWith('expires=')) {
          options.expires = new Date(trimmed.split('=')[1]);
        }
      });

      cookieStore.set(name, value, options);
    }
  } catch {
    // Outside a mutable Next.js request context (e.g. unit tests); ignore cookie store write
  }
};

const isActiveAdminRecord = (admin: BackendAdminRecord | null | undefined): admin is BackendAdminRecord & { id: string } => {
  if (!admin?.id) return false;
  if (admin.isActive === false) return false;
  if (admin.status && admin.status !== 'ACTIVE') return false;
  return true;
};

const toNextAuthUser = (admin: BackendAdminRecord & { id: string }): User => {
  const fullName = `${admin.firstName || ''} ${admin.lastName || ''}`.trim();
  return {
    id: admin.id,
    email: admin.email || '',
    name: fullName || admin.email || 'Admin',
    role: admin.role,
    roleId: admin.roleId ?? null,
    roleName: admin.roleName,
    isSuperAdmin: Boolean(admin.isSuperAdmin),
    permissions: Array.isArray(admin.permissions) ? admin.permissions : [],
  };
};

const fetchVerifiedAdminProfile = async (
  backendUrl: string,
  cookieHeader: string
): Promise<(BackendAdminRecord & { id: string }) | null> => {
  if (!cookieHeader) return null;
  try {
    const response = await axios.get<{ admin?: BackendAdminRecord }>(`${backendUrl}/api/admin/profile`, {
      headers: { Cookie: cookieHeader },
    });
    const admin = response.data?.admin;
    return isActiveAdminRecord(admin) ? admin : null;
  } catch {
    return null;
  }
};

const ALLOWED_ADMIN_ORIGINS = new Set<string>([
  'https://e-commerce-startup-admin.vercel.app',
  'https://admin.atlasbasket.com',
  'http://localhost:8001',
]);

if (process.env.NEXTAUTH_URL) {
  try {
    ALLOWED_ADMIN_ORIGINS.add(new URL(process.env.NEXTAUTH_URL).origin);
  } catch {
    // Ignore malformed NEXTAUTH_URL when populating allowlist
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'text' },
        password: { label: 'Password', type: 'password' },
        isGoogleMock: { label: 'isGoogleMock', type: 'text' },
        firstName: { label: 'firstName', type: 'text' },
        lastName: { label: 'lastName', type: 'text' },
        avatarUrl: { label: 'avatarUrl', type: 'text' },
        googleId: { label: 'googleId', type: 'text' },
        isPreAuthenticated: { label: 'isPreAuthenticated', type: 'text' },
        adminId: { label: 'adminId', type: 'text' },
      },
      async authorize(credentials, req) {
        const backendUrl = getAdminBackendUrl();

        if (credentials?.isPreAuthenticated === 'true') {
          // Verify the real HttpOnly admin_session cookie against the backend instead of trusting client fields
          const cookieHeader = (req as { headers?: { cookie?: string } } | undefined)?.headers?.cookie;
          if (!cookieHeader) return null;
          const admin = await fetchVerifiedAdminProfile(backendUrl, cookieHeader);
          if (!admin) return null;
          if (credentials.adminId && admin.id !== credentials.adminId) return null;
          return toNextAuthUser(admin);
        }

        if (credentials?.isGoogleMock === 'true') {
          if (
            process.env.NODE_ENV === 'production' ||
            process.env.ALLOW_UNVERIFIED_GOOGLE !== 'true'
          ) {
            throw new Error('Mock Google login is disabled in production.');
          }
          try {
            const response = await axios.post<{ admin?: BackendAdminRecord }>(
              `${backendUrl}/api/admin/auth/google`,
              {
                email: credentials.email,
                firstName: credentials.firstName,
                lastName: credentials.lastName,
                avatarUrl: credentials.avatarUrl,
                googleId: credentials.googleId,
              }
            );

            const admin = response.data?.admin;
            if (!isActiveAdminRecord(admin)) return null;

            const setCookieHeader = response.headers['set-cookie'];
            await setSessionCookies(setCookieHeader);
            const forwardedCookies = extractForwardableCookieHeader(setCookieHeader);
            const enrichedAdmin =
              (await fetchVerifiedAdminProfile(backendUrl, forwardedCookies)) || admin;

            return toNextAuthUser(enrichedAdmin);
          } catch (error: unknown) {
            const errMsg = axios.isAxiosError<{ message?: string }>(error)
              ? error.response?.data?.message || error.message
              : error instanceof Error
                ? error.message
                : 'Google Auth Failed';
            throw new Error(errMsg || 'Google Auth Failed');
          }
        }

        const email = credentials?.email?.trim();
        const password = credentials?.password;
        if (!email || !password) return null;

        try {
          const response = await axios.post<{ admin?: BackendAdminRecord }>(
            `${backendUrl}/api/admin/auth/login`,
            { email, password }
          );

          const admin = response.data?.admin;
          if (!isActiveAdminRecord(admin)) return null;

          const setCookieHeader = response.headers['set-cookie'];
          await setSessionCookies(setCookieHeader);
          const forwardedCookies = extractForwardableCookieHeader(setCookieHeader);
          const enrichedAdmin =
            (await fetchVerifiedAdminProfile(backendUrl, forwardedCookies)) || admin;

          return toNextAuthUser(enrichedAdmin);
        } catch (error: unknown) {
          const errMsg = axios.isAxiosError<{ message?: string }>(error)
            ? error.response?.data?.message || error.message
            : error instanceof Error
              ? error.message
              : 'Invalid credentials';
          throw new Error(errMsg || 'Invalid credentials');
        }
      },
    }),
    GoogleProvider({
      clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
      clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    }),
  ],
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider === 'google') {
        try {
          const idToken = account.id_token;
          if (!idToken) return false;

          const backendUrl = getAdminBackendUrl();
          const response = await axios.post<{ admin?: BackendAdminRecord }>(
            `${backendUrl}/api/admin/auth/google`,
            { idToken }
          );

          const admin = response.data?.admin;
          if (!isActiveAdminRecord(admin)) return false;

          const setCookieHeader = response.headers['set-cookie'];
          await setSessionCookies(setCookieHeader);
          const forwardedCookies = extractForwardableCookieHeader(setCookieHeader);
          const enrichedAdmin =
            (await fetchVerifiedAdminProfile(backendUrl, forwardedCookies)) || admin;
          const mappedUser = toNextAuthUser(enrichedAdmin);

          user.id = mappedUser.id;
          user.email = mappedUser.email;
          user.name = mappedUser.name;
          user.role = mappedUser.role;
          user.roleId = mappedUser.roleId;
          user.roleName = mappedUser.roleName;
          user.isSuperAdmin = mappedUser.isSuperAdmin;
          user.permissions = mappedUser.permissions;
          return true;
        } catch (error: unknown) {
          console.error('Admin Google Auth Error:', error);
          const errData = axios.isAxiosError<{ message?: string; pendingApproval?: boolean }>(error)
            ? error.response?.data
            : undefined;
          const msg = errData?.message || 'Access denied. Administrator approval required.';
          if (errData?.pendingApproval) {
            return `/login?error=PendingApproval&message=${encodeURIComponent(msg)}`;
          }
          return `/login?error=AccessDenied&message=${encodeURIComponent(msg)}`;
        }
      }
      return true;
    },
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.email = user.email;
        token.name = user.name;
        token.role = user.role;
        token.roleId = user.roleId ?? null;
        token.roleName = user.roleName;
        token.isSuperAdmin = Boolean(user.isSuperAdmin);
        token.permissions = Array.isArray(user.permissions) ? user.permissions : [];
      }
      return token;
    },
    async session({ session, token }) {
      if (token && session.user) {
        session.user.id = token.id || session.user.id;
        session.user.email = token.email ?? session.user.email;
        session.user.name = token.name ?? session.user.name;
        session.user.role = token.role;
        session.user.roleId = token.roleId ?? null;
        session.user.roleName = token.roleName;
        session.user.isSuperAdmin = Boolean(token.isSuperAdmin);
        session.user.permissions = Array.isArray(token.permissions) ? token.permissions : [];
      }
      return session;
    },
    async redirect({ url, baseUrl }) {
      if (url.startsWith('/') && !url.startsWith('//')) {
        return `${baseUrl}${url}`;
      }
      try {
        const parsed = new URL(url);
        if (parsed.origin === baseUrl || ALLOWED_ADMIN_ORIGINS.has(parsed.origin)) {
          return parsed.toString();
        }
      } catch {
        // Fall through to safe baseUrl
      }
      return baseUrl;
    },
  },
  events: {
    async signOut() {
      try {
        const cookieStore = await cookies();
        const sessionCookie = cookieStore.get('admin_session')?.value;
        const refreshCookie = cookieStore.get('admin_refresh')?.value;
        const cookieParts: string[] = [];
        if (sessionCookie) cookieParts.push(`admin_session=${sessionCookie}`);
        if (refreshCookie) cookieParts.push(`admin_refresh=${refreshCookie}`);

        cookieStore.delete('admin_session');
        cookieStore.delete('admin_refresh');

        if (cookieParts.length > 0) {
          const backendUrl = getAdminBackendUrl();
          await axios.post(
            `${backendUrl}/api/admin/auth/logout`,
            {},
            { headers: { Cookie: cookieParts.join('; ') } }
          );
        }
      } catch (error) {
        console.error('Logout error on backend:', error);
      }
    },
  },
  pages: {
    signIn: '/login',
    error: '/login',
  },
  session: {
    strategy: 'jwt',
  },
  secret: resolveNextAuthSecret(),
};
