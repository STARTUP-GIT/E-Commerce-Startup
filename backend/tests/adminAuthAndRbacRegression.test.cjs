const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

test('Admin Auth & RBAC Regression — Login, Invalid Rejection, Non-Admin Isolation, Permissions, Logout', async () => {
  const prevJwtSecret = process.env.JWT_SECRET_KEY;
  process.env.JWT_SECRET_KEY = 'test-jwt-secret-key-for-admin-auth-regression';

  const { prisma } = await import('../dist/src/config/prisma.js');
  const { signAccessToken } = await import('../dist/src/config/token.js');
  const { adminAuth } = await import('../dist/src/middleware/adminAuth.js');
  const { requirePermission } = await import('../dist/src/middleware/requirePermission.js');
  const adminAuthCtrl = await import('../dist/src/modules/admin/controllers/authController.js');

  const origAdminFindUnique = prisma.admin.findUnique;
  const origAdminUpdate = prisma.admin.update;
  const origAdminRoleFindUnique = prisma.adminRole.findUnique;
  const origRefreshCreate = prisma.refreshToken.create;
  const origRefreshDeleteMany = prisma.refreshToken.deleteMany;
  const origRefreshUpdateMany = prisma.refreshToken.updateMany;
  const origTransaction = prisma.$transaction;

  const passwordHash = await bcrypt.hash('CorrectAdminPass!123', 4);
  const superAdmin = {
    id: 'adm_super_test',
    email: 'superadmin@atlasbasket.com',
    firstName: 'Super',
    lastName: 'Admin',
    passwordHash,
    isActive: true,
    status: 'ACTIVE',
    isSuperAdmin: true,
    role: 'SUPER_ADMIN',
    roleId: null,
    adminRole: { name: 'SUPER_ADMIN', displayName: 'Super Admin', permissions: ['*'] },
  };
  const supportAdmin = {
    id: 'adm_support_test',
    email: 'support@atlasbasket.com',
    firstName: 'Support',
    lastName: 'Admin',
    passwordHash,
    isActive: true,
    status: 'ACTIVE',
    isSuperAdmin: false,
    role: 'CUSTOMER_SUPPORT',
    roleId: 'role_support',
    adminRole: {
      name: 'CUSTOMER_SUPPORT',
      displayName: 'Customer Support',
      permissions: ['customers.view', 'support_tickets.view'],
    },
  };
  const disabledAdmin = {
    id: 'adm_disabled_test',
    email: 'disabled@atlasbasket.com',
    firstName: 'Disabled',
    lastName: 'Admin',
    passwordHash,
    isActive: false,
    status: 'DISABLED',
    isSuperAdmin: false,
    role: 'ANALYST',
    roleId: null,
    adminRole: null,
  };

  const admins = [superAdmin, supportAdmin, disabledAdmin];
  const refreshTokens = [];

  prisma.admin.findUnique = async ({ where }) => {
    if (where?.email) return admins.find((a) => a.email === where.email) || null;
    if (where?.id) return admins.find((a) => a.id === where.id) || null;
    return null;
  };
  prisma.adminRole.findUnique = async ({ where }) => {
    if (where?.id === 'role_support' || where?.name === 'CUSTOMER_SUPPORT') {
      return {
        id: 'role_support',
        name: 'CUSTOMER_SUPPORT',
        displayName: 'Customer Support',
        permissions: ['customers.view', 'support_tickets.view'],
      };
    }
    return null;
  };
  prisma.admin.update = async ({ where, data }) => {
    const admin = admins.find((a) => a.id === where?.id);
    if (admin && data) Object.assign(admin, data);
    return admin;
  };
  prisma.refreshToken.create = async ({ data }) => {
    const row = { id: `rt_${refreshTokens.length + 1}`, revoked: false, ...data };
    refreshTokens.push(row);
    return row;
  };
  prisma.refreshToken.deleteMany = async () => ({ count: 0 });
  prisma.refreshToken.updateMany = async ({ where, data }) => {
    let count = 0;
    for (const row of refreshTokens) {
      if (
        (!where?.userId || row.userId === where.userId) &&
        (!where?.userType || row.userType === where.userType) &&
        (where?.revoked === undefined || row.revoked === where.revoked)
      ) {
        Object.assign(row, data);
        count += 1;
      }
    }
    return { count };
  };
  prisma.$transaction = async (ops) => Promise.all(ops);

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      cookiesSet: new Map(),
      cookiesCleared: [],
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
      cookie(name, val, opts) {
        this.cookiesSet.set(name, { val, opts });
        return this;
      },
      clearCookie(name, opts) {
        this.cookiesCleared.push({ name, opts });
        return this;
      },
    };
    return res;
  }

  try {
    // 1. Valid admin login succeeds and sets cookies
    {
      const res = makeRes();
      await adminAuthCtrl.login(
        { body: { email: 'superadmin@atlasbasket.com', password: 'CorrectAdminPass!123' }, headers: {} },
        res
      );
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.admin.id, superAdmin.id);
      assert.ok(res.cookiesSet.has('admin_session'));
      assert.ok(res.cookiesSet.has('admin_refresh'));
    }

    // 2. Invalid credentials rejected safely (401)
    {
      const res = makeRes();
      await adminAuthCtrl.login(
        { body: { email: 'superadmin@atlasbasket.com', password: 'WrongPassword!' }, headers: {} },
        res
      );
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.cookiesSet.size, 0);
    }

    // 3. Disabled admin rejected safely (403)
    {
      const res = makeRes();
      await adminAuthCtrl.login(
        { body: { email: 'disabled@atlasbasket.com', password: 'CorrectAdminPass!123' }, headers: {} },
        res
      );
      assert.strictEqual(res.statusCode, 403);
      assert.strictEqual(res.cookiesSet.size, 0);
    }

    // 4. Protected route rejects unauthenticated & non-admin (customer/seller) tokens
    {
      const unauthRes = makeRes();
      let nextCalled = false;
      await adminAuth({ headers: {}, cookies: {} }, unauthRes, () => {
        nextCalled = true;
      });
      assert.strictEqual(nextCalled, false);
      assert.strictEqual(unauthRes.statusCode, 401);

      const nonAdminToken = signAccessToken('customer_or_seller_id_999');
      const nonAdminRes = makeRes();
      nextCalled = false;
      await adminAuth(
        { headers: { cookie: `admin_session=${nonAdminToken}` }, cookies: {} },
        nonAdminRes,
        () => {
          nextCalled = true;
        }
      );
      assert.strictEqual(nextCalled, false);
      assert.strictEqual(nonAdminRes.statusCode, 401);
    }

    // 5. RBAC permission enforcement: limited admin blocked from admin.users.manage, Super Admin allowed
    {
      const supportToken = signAccessToken(supportAdmin.id);
      const req = { headers: { cookie: `admin_session=${supportToken}` }, cookies: {} };
      const authRes = makeRes();
      let authed = false;
      await adminAuth(req, authRes, () => {
        authed = true;
      });
      assert.strictEqual(authed, true);
      assert.strictEqual(req.adminId, supportAdmin.id);

      const permRes = makeRes();
      let allowed = false;
      await requirePermission('admin.users.manage')(req, permRes, () => {
        allowed = true;
      });
      assert.strictEqual(allowed, false);
      assert.strictEqual(permRes.statusCode, 403);

      const allowedRes = makeRes();
      let customerViewAllowed = false;
      await requirePermission('customers.view')(req, allowedRes, () => {
        customerViewAllowed = true;
      });
      assert.strictEqual(customerViewAllowed, true);
    }

    // 6. Logout clears cookies and revokes refresh tokens
    {
      const res = makeRes();
      await adminAuthCtrl.logout({ adminId: superAdmin.id }, res);
      assert.strictEqual(res.statusCode, 200);
      assert.ok(res.cookiesCleared.some((c) => c.name === 'admin_session'));
      assert.ok(res.cookiesCleared.some((c) => c.name === 'admin_refresh'));
      assert.ok(refreshTokens.every((t) => t.userId !== superAdmin.id || t.revoked === true));
    }
  } finally {
    prisma.admin.findUnique = origAdminFindUnique;
    prisma.admin.update = origAdminUpdate;
    prisma.adminRole.findUnique = origAdminRoleFindUnique;
    prisma.refreshToken.create = origRefreshCreate;
    prisma.refreshToken.deleteMany = origRefreshDeleteMany;
    prisma.refreshToken.updateMany = origRefreshUpdateMany;
    prisma.$transaction = origTransaction;
    if (prevJwtSecret === undefined) {
      delete process.env.JWT_SECRET_KEY;
    } else {
      process.env.JWT_SECRET_KEY = prevJwtSecret;
    }
  }
});
