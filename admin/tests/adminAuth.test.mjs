import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from 'next-auth/jwt';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminDir = path.resolve(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function parseSetCookies(res) {
  const raw = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [];
  const map = new Map();
  for (const entry of raw) {
    const first = entry.split(';')[0] || '';
    const eq = first.indexOf('=');
    if (eq > 0) {
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      map.set(name, value);
    }
  }
  return map;
}

function mergeCookieJar(jar, res) {
  const incoming = parseSetCookies(res);
  for (const [k, v] of incoming.entries()) {
    if (!v) {
      jar.delete(k);
    } else {
      jar.set(k, v);
    }
  }
}

function formatCookieHeader(jar) {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function createMockAdminBackend() {
  const validAdmin = {
    id: 'adm_test_super_1',
    email: 'super@atlasbasket.com',
    firstName: 'Super',
    lastName: 'Admin',
    isActive: true,
    status: 'ACTIVE',
    isSuperAdmin: true,
    role: 'SUPER_ADMIN',
    roleId: 'role_super_admin',
    roleName: 'Super Administrator',
    permissions: ['*'],
  };

  const limitedAdmin = {
    id: 'adm_test_support_2',
    email: 'support@atlasbasket.com',
    firstName: 'Support',
    lastName: 'Lead',
    isActive: true,
    status: 'ACTIVE',
    isSuperAdmin: false,
    role: 'CUSTOMER_SUPPORT',
    roleId: 'role_customer_support',
    roleName: 'Customer Support',
    permissions: ['customers.view', 'support_tickets.view'],
  };

  let logoutCalls = 0;
  const activeTokens = new Map();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let body = {};
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = {};
      }
    }

    const cookies = new Map();
    const cookieHeader = req.headers.cookie || '';
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        cookies.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/auth/login') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      let matched = null;
      if (email === validAdmin.email && password === 'ValidAdminPass!123') {
        matched = validAdmin;
      } else if (email === limitedAdmin.email && password === 'SupportAdminPass!123') {
        matched = limitedAdmin;
      } else if (email === 'disabled@atlasbasket.com') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Your account is disabled. Please contact an administrator.' }));
        return;
      }

      if (!matched) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Invalid email or password.' }));
        return;
      }

      const sessionToken = `tok_${matched.id}_${Date.now()}`;
      const refreshToken = `ref_${matched.id}_${Date.now()}`;
      activeTokens.set(sessionToken, matched);

      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': [
          `admin_session=${sessionToken}; Path=/; HttpOnly; Max-Age=3600`,
          `admin_refresh=${refreshToken}; Path=/; HttpOnly; Max-Age=86400`,
        ],
      });
      res.end(JSON.stringify({ message: 'Login successful', admin: matched }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/profile') {
      const token = cookies.get('admin_session');
      const admin = token ? activeTokens.get(token) : null;
      if (!admin) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ admin }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/auth/logout') {
      const token = cookies.get('admin_session');
      if (token) {
        activeTokens.delete(token);
      }
      logoutCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Logged out successfully' }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/auth/refresh') {
      const refresh = cookies.get('admin_refresh');
      if (!refresh) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'No refresh token' }));
        return;
      }
      const nextSession = `tok_refreshed_${Date.now()}`;
      const nextRefresh = `ref_rotated_${Date.now()}`;
      activeTokens.set(nextSession, validAdmin);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': [
          `admin_session=${nextSession}; Path=/; HttpOnly; Max-Age=3600`,
          `admin_refresh=${nextRefresh}; Path=/; HttpOnly; Max-Age=86400`,
        ],
      });
      res.end(JSON.stringify({ message: 'Refreshed' }));
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/api/branding/public' || url.pathname === '/api/branding')) {
      const app = url.searchParams.get('app') || 'customer';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        brandName: app === 'seller' ? 'AtlasBasket Seller' : 'AtlasBasket',
        marketplaceName: 'AtlasBasket',
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not found' }));
  });

  return {
    server,
    getLogoutCalls: () => logoutCalls,
  };
}

async function startAdminServer({ port, envOverrides }) {
  const nextBin = path.join(adminDir, 'node_modules', 'next', 'dist', 'bin', 'next');
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: adminDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      ...envOverrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const startTime = Date.now();
  while (Date.now() - startTime < 15000) {
    try {
      const res = await fetch(`${baseUrl}/api/auth/providers`);
      if (res.status > 0) {
        return { child, baseUrl };
      }
    } catch {
      // Wait for Next.js to listen
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill('SIGKILL');
  throw new Error('Timed out waiting for admin Next.js server to start');
}

async function stopProcess(child) {
  if (!child || child.killed) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  if (!child.killed) {
    child.kill('SIGKILL');
  }
}

test('Admin NextAuth endpoints, login, JWT/session permissions, branding rewrites, and logout', async () => {
  const mockBackend = createMockAdminBackend();
  await new Promise((resolve) => mockBackend.server.listen(0, '127.0.0.1', resolve));
  const backendAddr = mockBackend.server.address();
  const backendUrl = `http://127.0.0.1:${backendAddr.port}`;
  const adminPort = await getFreePort();
  const testSecret = 'test-nextauth-secret-32-chars-minimum-value';

  const { child, baseUrl } = await startAdminServer({
    port: adminPort,
    envOverrides: {
      NEXTAUTH_SECRET: testSecret,
      NEXTAUTH_URL: `http://127.0.0.1:${adminPort}`,
      ADMIN_BACKEND_API_URL: backendUrl,
      BACKEND_API_URL: backendUrl,
      GOOGLE_CLIENT_ID: 'test-google-client-id',
      GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
    },
  });

  try {
    // 1. /api/auth/providers returns 200 with credentials + google
    const providersRes = await fetch(`${baseUrl}/api/auth/providers`);
    assert.strictEqual(providersRes.status, 200);
    const providers = await providersRes.json();
    assert.ok(providers.credentials, 'credentials provider must be configured');
    assert.ok(providers.google, 'google provider must be configured');

    // 2. /api/auth/csrf works
    const jar = new Map();
    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
    assert.strictEqual(csrfRes.status, 200);
    mergeCookieJar(jar, csrfRes);
    const csrfJson = await csrfRes.json();
    assert.ok(csrfJson.csrfToken, 'csrfToken must be returned');

    // 3. /api/auth/session works when unauthenticated
    const anonSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: formatCookieHeader(jar) },
    });
    assert.strictEqual(anonSessionRes.status, 200);
    assert.deepStrictEqual(await anonSessionRes.json(), {});

    // 4. Built routes manifest includes /api/branding and /api/admin rewrites (no 404)
    const routesManifest = JSON.parse(
      fs.readFileSync(path.join(adminDir, '.next', 'routes-manifest.json'), 'utf8')
    );
    const afterFiles = routesManifest.rewrites?.afterFiles || [];
    const beforeFiles = routesManifest.rewrites?.beforeFiles || [];
    const fallback = routesManifest.rewrites?.fallback || [];
    const allRewrites = [...beforeFiles, ...afterFiles, ...fallback];
    assert.ok(
      allRewrites.some((r) => r.source === '/api/branding' && String(r.destination).endsWith('/api/branding')),
      'Next.js rewrites must include /api/branding'
    );
    assert.ok(
      allRewrites.some((r) => r.source.startsWith('/api/branding/') && String(r.destination).includes('/api/branding/')),
      'Next.js rewrites must include /api/branding/:path*'
    );

    // 5. Protected backend profile endpoint rejects unauthenticated requests
    const unauthProfileRes = await fetch(`${backendUrl}/api/admin/profile`);
    assert.strictEqual(unauthProfileRes.status, 401);

    // 6. Invalid & disabled credentials are rejected safely without HTTP 500 or session cookies
    const badLoginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@atlasbasket.com', password: 'WrongPassword!' }),
    });
    assert.strictEqual(badLoginRes.status, 401);
    assert.strictEqual(parseSetCookies(badLoginRes).has('admin_session'), false);

    const disabledLoginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'disabled@atlasbasket.com', password: 'ValidAdminPass!123' }),
    });
    assert.strictEqual(disabledLoginRes.status, 403);
    assert.strictEqual(parseSetCookies(disabledLoginRes).has('admin_session'), false);

    const badNextAuthSignInRes = await fetch(`${baseUrl}/api/auth/callback/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: formatCookieHeader(jar),
      },
      body: new URLSearchParams({
        csrfToken: csrfJson.csrfToken,
        callbackUrl: `${baseUrl}/dashboard`,
        json: 'true',
        email: 'super@atlasbasket.com',
        password: 'WrongPassword!',
      }),
    });
    assert.ok(badNextAuthSignInRes.status < 500, 'invalid credentials signIn must not return HTTP 500');
    const badNextAuthBody = await badNextAuthSignInRes.json();
    assert.ok(badNextAuthBody.url.includes('error='), 'invalid credentials must return an error redirect');
    assert.strictEqual(parseSetCookies(badNextAuthSignInRes).has('next-auth.session-token'), false);

    // Pre-authenticated NextAuth signIn without a valid admin_session cookie is rejected
    const forgedSignInRes = await fetch(`${baseUrl}/api/auth/callback/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: formatCookieHeader(jar),
      },
      body: new URLSearchParams({
        csrfToken: csrfJson.csrfToken,
        callbackUrl: `${baseUrl}/dashboard`,
        json: 'true',
        isPreAuthenticated: 'true',
        adminId: 'adm_test_super_1',
      }),
    });
    assert.ok(forgedSignInRes.status < 500, 'forged signIn must not return HTTP 500');
    const forgedBody = await forgedSignInRes.json();
    assert.ok(forgedBody.url.includes('error='), 'forged signIn must return an error redirect');
    assert.strictEqual(parseSetCookies(forgedSignInRes).has('next-auth.session-token'), false);

    // 7. Valid admin credentials authenticate via /api/admin/auth/login + NextAuth credentials callback
    const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@atlasbasket.com', password: 'ValidAdminPass!123' }),
    });
    assert.strictEqual(loginRes.status, 200);
    mergeCookieJar(jar, loginRes);
    assert.ok(jar.has('admin_session'), 'admin_session cookie must be set');
    assert.ok(jar.has('admin_refresh'), 'admin_refresh cookie must be set');

    const nextAuthSignInRes = await fetch(`${baseUrl}/api/auth/callback/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: formatCookieHeader(jar),
      },
      body: new URLSearchParams({
        csrfToken: csrfJson.csrfToken,
        callbackUrl: `${baseUrl}/dashboard`,
        json: 'true',
        isPreAuthenticated: 'true',
        adminId: 'adm_test_super_1',
      }),
    });
    assert.strictEqual(nextAuthSignInRes.status, 200);
    mergeCookieJar(jar, nextAuthSignInRes);
    const signInPayload = await nextAuthSignInRes.json();
    assert.ok(!signInPayload.url.includes('error='), `unexpected signIn error: ${signInPayload.url}`);
    assert.ok(jar.has('next-auth.session-token'), 'NextAuth session cookie must be issued');

    // 8. Admin session & JWT contain identity, role, and permissions
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: formatCookieHeader(jar) },
    });
    assert.strictEqual(sessionRes.status, 200);
    const sessionJson = await sessionRes.json();
    assert.strictEqual(sessionJson.user.id, 'adm_test_super_1');
    assert.strictEqual(sessionJson.user.email, 'super@atlasbasket.com');
    assert.strictEqual(sessionJson.user.role, 'SUPER_ADMIN');
    assert.strictEqual(sessionJson.user.isSuperAdmin, true);
    assert.deepStrictEqual(sessionJson.user.permissions, ['*']);

    const decodedJwt = await decode({
      token: jar.get('next-auth.session-token'),
      secret: testSecret,
    });
    assert.ok(decodedJwt, 'NextAuth JWT must decode cleanly');
    assert.strictEqual(decodedJwt.id, 'adm_test_super_1');
    assert.strictEqual(decodedJwt.role, 'SUPER_ADMIN');
    assert.strictEqual(decodedJwt.isSuperAdmin, true);
    assert.deepStrictEqual(decodedJwt.permissions, ['*']);

    // 8b. Refresh endpoint rotates admin cookies
    const refreshRes = await fetch(`${baseUrl}/api/admin/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: formatCookieHeader(jar) },
    });
    assert.strictEqual(refreshRes.status, 200);
    mergeCookieJar(jar, refreshRes);
    assert.ok(jar.has('admin_session'));
    assert.ok(jar.has('admin_refresh'));

    // 9. Logout clears backend + frontend cookies and destroys NextAuth session
    const logoutRes = await fetch(`${baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: { Cookie: formatCookieHeader(jar) },
    });
    assert.strictEqual(logoutRes.status, 200);
    mergeCookieJar(jar, logoutRes);
    assert.strictEqual(jar.has('admin_session'), false);

    const signoutRes = await fetch(`${baseUrl}/api/auth/signout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: formatCookieHeader(jar),
      },
      body: new URLSearchParams({
        csrfToken: csrfJson.csrfToken,
        callbackUrl: `${baseUrl}/login`,
        json: 'true',
      }),
    });
    assert.strictEqual(signoutRes.status, 200);
    mergeCookieJar(jar, signoutRes);

    const postLogoutSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: formatCookieHeader(jar) },
    });
    assert.strictEqual(postLogoutSessionRes.status, 200);
    assert.deepStrictEqual(await postLogoutSessionRes.json(), {});
    assert.ok(mockBackend.getLogoutCalls() >= 1);
  } finally {
    await stopProcess(child);
    await new Promise((resolve) => mockBackend.server.close(resolve));
  }
});

test('Missing NEXTAUTH_SECRET in production does not crash module import and redirects /api/auth/error safely', async () => {
  const adminPort = await getFreePort();
  const { child, baseUrl } = await startAdminServer({
    port: adminPort,
    envOverrides: {
      NEXTAUTH_SECRET: '',
      AUTH_SECRET: '',
      NEXTAUTH_URL: `http://127.0.0.1:${adminPort}`,
    },
  });

  try {
    const errorRes = await fetch(`${baseUrl}/api/auth/error`, { redirect: 'manual' });
    assert.strictEqual(errorRes.status, 302);
    assert.ok(
      (errorRes.headers.get('location') || '').includes('/login?error=Configuration'),
      `expected redirect to /login?error=Configuration, got ${errorRes.headers.get('location')}`
    );

    const loginPageRes = await fetch(`${baseUrl}/login?error=Configuration`);
    assert.strictEqual(loginPageRes.status, 200);

    const providersRes = await fetch(`${baseUrl}/api/auth/providers`);
    assert.strictEqual(providersRes.status, 500);
    const body = await providersRes.json();
    assert.ok(body.message && body.message.includes('server configuration'));
  } finally {
    await stopProcess(child);
  }
});
