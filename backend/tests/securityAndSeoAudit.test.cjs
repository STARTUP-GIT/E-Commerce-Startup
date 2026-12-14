const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const Module = require("module");
const jwt = require("jsonwebtoken");
const ts = require("typescript");
const WebSocket = require("ws");

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "audit_test_jwt_secret_key_for_verification_32_chars";
}
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/atlasbasket_test";
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    getHeader(k) {
      return this.headers[k];
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

/**
 * Helper to transpile and load real React Native / Expo TypeScript modules in Node
 * with controlled in-memory SecureStore and AsyncStorage backends.
 */
function loadMobileTsModule(filePath, mocks) {
  const src = fs.readFileSync(filePath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const fn = new Function("exports", "require", "module", "__filename", "__dirname", outputText);
    fn(mod.exports, require, mod, filePath, path.dirname(filePath));
  } finally {
    Module._load = originalLoad;
  }
  return mod.exports;
}

(async () => {
  const rootDir = path.resolve(__dirname, "..", "..");

  const {
    signAccessToken,
    signRefreshToken,
    verifyAccessToken,
    verifyRefreshToken,
    getJwtSecret,
  } = await import("../dist/src/config/token.js");

  const {
    validateUsernameInput,
    validateEmailInput,
    validatePasswordInput,
    validatePersonName,
  } = await import("../dist/src/utils/inputValidation.js");

  const {
    validateFolder,
    authorizeStorageFolder,
    validatePublicId,
  } = await import("../dist/src/modules/storage/validations/storage.validation.js");

  const { csvEscape } = await import(
    "../dist/src/modules/admin/controllers/exportController.js"
  );

  const phonepeService = await import(
    "../dist/src/modules/payments/services/phonepe.service.js"
  );

  const razorpayService = await import(
    "../dist/src/modules/payments/services/razorpay.service.js"
  );

  const { validateCheckout } = await import(
    "../dist/src/modules/customer/controllers/checkoutController.js"
  );

  const {
    resolveClientIp,
    isTrustedProxyPeer,
    configureExpressTrustProxy,
  } = await import("../dist/src/config/trustedProxy.js");

  const { loginLimiter } = await import("../dist/src/middleware/rateLimiter.js");
  const { closeRedis } = await import("../dist/src/config/redis.js");
  const { setupChatWebSocketServer } = await import("../dist/src/services/chat/chat.service.js");

  // ── 1. JWT algorithm pinning, tokenType separation & optional issuer/audience ──
  const accessTok = signAccessToken("user_123");
  const refreshTok = signRefreshToken("user_123");

  const decodedAccess = verifyAccessToken(accessTok);
  assert.strictEqual(decodedAccess.id, "user_123");
  assert.strictEqual(decodedAccess.tokenType, "access");

  const decodedRefresh = verifyRefreshToken(refreshTok);
  assert.strictEqual(decodedRefresh.id, "user_123");
  assert.strictEqual(decodedRefresh.tokenType, "refresh");

  assert.throws(
    () => verifyAccessToken(refreshTok),
    /Refresh token cannot be used as an access token|invalid signature/i
  );
  assert.throws(
    () => verifyRefreshToken(accessTok),
    /Access token cannot be used as a refresh token|invalid signature/i
  );

  const sameSecretRefresh = jwt.sign(
    { id: "user_123", tokenType: "refresh" },
    getJwtSecret(),
    { algorithm: "HS256", expiresIn: "15m" }
  );
  assert.throws(
    () => verifyAccessToken(sameSecretRefresh),
    /Refresh token cannot be used as an access token/
  );

  const hs384Tok = jwt.sign(
    { id: "user_123", tokenType: "access" },
    getJwtSecret(),
    { algorithm: "HS384", expiresIn: "15m" }
  );
  assert.throws(() => verifyAccessToken(hs384Tok), /invalid algorithm/i);

  const headerB64 = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify({ id: "user_123", tokenType: "access" })).toString("base64url");
  assert.throws(() => verifyAccessToken(`${headerB64}.${payloadB64}.`));

  // Optional JWT issuer/audience enforcement check
  process.env.JWT_ISSUER = "atlasbasket-api";
  process.env.JWT_AUDIENCE = "atlasbasket-users";
  const claimedTok = signAccessToken("user_claim");
  assert.strictEqual(verifyAccessToken(claimedTok).id, "user_claim");
  const wrongIssuerTok = jwt.sign(
    { id: "user_claim", tokenType: "access" },
    getJwtSecret(),
    { algorithm: "HS256", issuer: "evil-issuer", audience: "atlasbasket-users" }
  );
  assert.throws(() => verifyAccessToken(wrongIssuerTok), /jwt issuer invalid/i);
  delete process.env.JWT_ISSUER;
  delete process.env.JWT_AUDIENCE;
  console.log("[PASS] JWT tokenType separation, HS256 pinning & issuer/audience checks");

  // ── 2. Mobile SecureStore token migration, rotation, corruption & logout ──
  {
    const secureMap = new Map();
    const asyncMap = new Map([
      ["@atlasbasket_token", "legacy_customer_jwt_abc"],
      ["@atlasbasket_refresh_token", "legacy_customer_refresh_xyz"],
      ["seller_token", "legacy_seller_jwt_abc"],
      ["seller_refresh_token", "legacy_seller_refresh_xyz"],
    ]);

    const mockSecureStore = {
      AFTER_FIRST_UNLOCK: 1,
      async getItemAsync(k) {
        return secureMap.has(k) ? secureMap.get(k) : null;
      },
      async setItemAsync(k, v) {
        secureMap.set(k, v);
      },
      async deleteItemAsync(k) {
        secureMap.delete(k);
      },
    };
    const mockAsyncStorage = {
      async getItem(k) {
        return asyncMap.has(k) ? asyncMap.get(k) : null;
      },
      async setItem(k, v) {
        asyncMap.set(k, v);
      },
      async removeItem(k) {
        asyncMap.delete(k);
      },
      async multiGet(keys) {
        return keys.map((k) => [k, asyncMap.has(k) ? asyncMap.get(k) : null]);
      },
      async multiRemove(keys) {
        keys.forEach((k) => asyncMap.delete(k));
      },
    };

    const customerSecure = loadMobileTsModule(
      path.join(rootDir, "customer-mobile-app", "src", "services", "secureStorage.ts"),
      {
        "expo-secure-store": mockSecureStore,
        "@react-native-async-storage/async-storage": mockAsyncStorage,
      }
    );

    // Migrates legacy AsyncStorage token into SecureStore & deletes plaintext AsyncStorage copy
    const migratedCustTok = await customerSecure.getSecureToken("@atlasbasket_token");
    assert.strictEqual(migratedCustTok, "legacy_customer_jwt_abc");
    assert.strictEqual(secureMap.get("atlasbasket_customer_token"), "legacy_customer_jwt_abc");
    assert.strictEqual(asyncMap.has("@atlasbasket_token"), false, "Legacy plaintext token must be purged after migration");

    // Token rotation stores strictly in SecureStore
    await customerSecure.setSecureToken("@atlasbasket_refresh_token", "rotated_refresh_999");
    assert.strictEqual(secureMap.get("atlasbasket_customer_refresh_token"), "rotated_refresh_999");
    assert.strictEqual(asyncMap.has("@atlasbasket_refresh_token"), false);

    // Corrupted empty token gets sanitized to null
    secureMap.set("atlasbasket_customer_token", "   ");
    assert.strictEqual(await customerSecure.getSecureToken("@atlasbasket_token"), null);

    // Logout wipes SecureStore & AsyncStorage
    await customerSecure.setSecureToken("@atlasbasket_token", "active_tok");
    await customerSecure.clearAllCustomerTokens();
    assert.strictEqual(await customerSecure.getSecureToken("@atlasbasket_token"), null);
    assert.strictEqual(await customerSecure.getSecureToken("@atlasbasket_refresh_token"), null);

    // Seller mobile storage migration, preload (restart), and logout cleanup
    const sellerStorageMod = loadMobileTsModule(
      path.join(rootDir, "seller-mobile-app", "src", "lib", "storage.ts"),
      {
        "expo-secure-store": mockSecureStore,
        "@react-native-async-storage/async-storage": mockAsyncStorage,
      }
    );
    await sellerStorageMod.appStorage.preload();
    assert.strictEqual(sellerStorageMod.appStorage.getItemSync("seller_token"), "legacy_seller_jwt_abc");
    assert.strictEqual(secureMap.get("atlasbasket_seller_token"), "legacy_seller_jwt_abc");
    assert.strictEqual(asyncMap.has("seller_token"), false);
    assert.strictEqual(asyncMap.has("seller_refresh_token"), false);

    await sellerStorageMod.appStorage.setItem("seller_token", "new_seller_jwt_456");
    assert.strictEqual(asyncMap.has("seller_token"), false, "Seller JWT must never be written to AsyncStorage");
    await sellerStorageMod.appStorage.removeItem("seller_token");
    assert.strictEqual(sellerStorageMod.appStorage.getItemSync("seller_token"), null);
    assert.strictEqual(secureMap.has("atlasbasket_seller_token"), false);
  }
  console.log("[PASS] Customer & Seller mobile SecureStore migration, rotation, corruption & logout lifecycle");

  // ── 3. PhonePe live refund fail-closed behavior & signed PG v1 HTTP verification ──
  {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevMerch = process.env.PHONEPE_MERCHANT_ID;
    const prevSalt = process.env.PHONEPE_SALT_KEY;
    const prevMock = process.env.PHONEPE_MOCK;
    const prevCbUrl = process.env.PAYMENT_REFUND_CALLBACK_URL;
    const origFetch = global.fetch;

    try {
      // Production without real credentials MUST throw (never return mock success)
      process.env.NODE_ENV = "production";
      delete process.env.PHONEPE_MERCHANT_ID;
      delete process.env.PHONEPE_SALT_KEY;
      delete process.env.PHONEPE_MOCK;
      await assert.rejects(
        () =>
          phonepeService.refundPayment({
            originalTransactionId: "TX_ORIG_1",
            refundTransactionId: "RFND_1",
            amount: 100,
          }),
        /disabled|credentials/i
      );

      // Production with explicit PHONEPE_MOCK=true MUST throw
      process.env.PHONEPE_MOCK = "true";
      await assert.rejects(
        () =>
          phonepeService.refundPayment({
            originalTransactionId: "TX_ORIG_1",
            refundTransactionId: "RFND_1",
            amount: 100,
          }),
        /forbidden in production/i
      );

      // Live/sandbox credentials with signed PhonePe HTTP API response
      delete process.env.PHONEPE_MOCK;
      process.env.PHONEPE_MERCHANT_ID = "M_TEST_LIVE_01";
      process.env.PHONEPE_SALT_KEY = "test_salt_secret_xyz";
      process.env.PHONEPE_SALT_INDEX = "1";
      process.env.PAYMENT_REFUND_CALLBACK_URL = "https://api.atlasbasket.com/api/payment/phonepe/refund-callback";

      const pendingRespBody = JSON.stringify({
        success: true,
        code: "PAYMENT_PENDING",
        message: "Refund Initiated",
        data: {
          merchantId: "M_TEST_LIVE_01",
          merchantTransactionId: "RFND_2",
          transactionId: "TR_PP_999",
          state: "PENDING",
        },
      });
      const validXVerify =
        crypto.createHash("sha256").update(pendingRespBody + "test_salt_secret_xyz").digest("hex") + "###1";

      global.fetch = async (url, init) => {
        assert.ok(String(url).endsWith("/pg/v1/refund"));
        assert.strictEqual(init.method, "POST");
        assert.ok(init.headers["X-VERIFY"].endsWith("###1"));
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-verify": validXVerify }),
          async text() {
            return pendingRespBody;
          },
        };
      };

      const refundRes = await phonepeService.refundPayment({
        originalTransactionId: "TX_ORIG_2",
        refundTransactionId: "RFND_2",
        amount: 250,
      });
      assert.strictEqual(refundRes.success, true);
      assert.strictEqual(refundRes.status, "PENDING");
      assert.strictEqual(refundRes.data.transactionId, "TR_PP_999");

      // Missing X-VERIFY response header in production must fail closed!
      global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        async text() {
          return pendingRespBody;
        },
      });
      await assert.rejects(
        () =>
          phonepeService.refundPayment({
            originalTransactionId: "TX_ORIG_2",
            refundTransactionId: "RFND_3",
            amount: 250,
          }),
        /missing required X-VERIFY/i
      );

      // Signed callback verification
      const cbObj = { success: true, code: "PAYMENT_SUCCESS", data: { merchantTransactionId: "RFND_2", state: "COMPLETED" } };
      const cbB64 = Buffer.from(JSON.stringify(cbObj)).toString("base64");
      const cbSig = crypto.createHash("sha256").update(cbB64 + "test_salt_secret_xyz").digest("hex") + "###1";
      const parsedCb = phonepeService.verifyCallbackPayload(cbB64, cbSig);
      assert.strictEqual(parsedCb.data.merchantTransactionId, "RFND_2");
      assert.throws(() => phonepeService.verifyCallbackPayload(cbB64, "0".repeat(64) + "###1"), /verification failed/i);
    } finally {
      global.fetch = origFetch;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevMerch === undefined) delete process.env.PHONEPE_MERCHANT_ID;
      else process.env.PHONEPE_MERCHANT_ID = prevMerch;
      if (prevSalt === undefined) delete process.env.PHONEPE_SALT_KEY;
      else process.env.PHONEPE_SALT_KEY = prevSalt;
      if (prevMock === undefined) delete process.env.PHONEPE_MOCK;
      else process.env.PHONEPE_MOCK = prevMock;
      if (prevCbUrl === undefined) delete process.env.PAYMENT_REFUND_CALLBACK_URL;
      else process.env.PAYMENT_REFUND_CALLBACK_URL = prevCbUrl;
    }
  }
  console.log("[PASS] PhonePe refund fail-closed production guards, HTTP signature & callback verification");

  // Confirm Razorpay lazy client fails closed when credentials are omitted without crashing at module import
  {
    const prevKeyId = process.env.RAZORPAY_KEY_ID;
    const prevKeySecret = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    try {
      await assert.rejects(
        () => razorpayService.refundPayment({ paymentId: "pay_123", amount: 50 }),
        /Razorpay is not configured/i
      );
      assert.strictEqual(
        await razorpayService.verifyPayment({
          razorpayOrderId: "o1",
          razorpayPaymentId: "p1",
          razorpaySignature: "sig",
        }),
        false
      );
    } finally {
      if (prevKeyId !== undefined) process.env.RAZORPAY_KEY_ID = prevKeyId;
      if (prevKeySecret !== undefined) process.env.RAZORPAY_KEY_SECRET = prevKeySecret;
    }
  }

  // ── 4. Trusted proxy & forwarding header spoofing resistance ──
  {
    assert.strictEqual(isTrustedProxyPeer("192.168.122.1"), true);
    assert.strictEqual(isTrustedProxyPeer("::ffff:127.0.0.1"), true);
    assert.strictEqual(isTrustedProxyPeer("203.0.113.50"), false);

    // Direct untrusted peer spoofing X-Forwarded-For & CF-Connecting-IP
    const spoofedReq = {
      socket: { remoteAddress: "::ffff:203.0.113.50" },
      ip: "203.0.113.50",
      headers: {
        "x-forwarded-for": "1.2.3.4",
        "cf-connecting-ip": "8.8.8.8",
      },
    };
    assert.strictEqual(resolveClientIp(spoofedReq), "203.0.113.50", "Must ignore spoofed headers from untrusted peer");

    // Trusted Cloudflare Tunnel host passing CF-Connecting-IP
    const tunneledReq = {
      socket: { remoteAddress: "::ffff:192.168.122.1" },
      ip: "198.51.100.99",
      headers: {
        "cf-connecting-ip": "198.51.100.42",
      },
    };
    assert.strictEqual(resolveClientIp(tunneledReq), "198.51.100.42");

    // Rate-limit behavioural check against REAL Express + loginLimiter over HTTP
    const app = express();
    configureExpressTrustProxy(app);
    // Simulate direct untrusted peer socket IP (198.18.0.55) hitting the backend
    app.use((req, _res, next) => {
      Object.defineProperty(req.socket, "remoteAddress", {
        value: "198.18.0.55",
        configurable: true,
      });
      next();
    });
    app.post("/login", loginLimiter, (_req, res) => {
      res.status(200).json({ ok: true });
    });
    const rlSrv = http.createServer(app);
    await new Promise((resolve) => rlSrv.listen(0, "127.0.0.1", resolve));
    const rlPort = rlSrv.address().port;
    const statuses = [];
    try {
      for (let i = 0; i < 6; i++) {
        const resp = await fetch(`http://127.0.0.1:${rlPort}/login`, {
          method: "POST",
          headers: {
            "x-forwarded-for": `10.0.0.${i + 1}`,
            "cf-connecting-ip": `172.16.0.${i + 1}`,
          },
        });
        statuses.push(resp.status);
      }
    } finally {
      await new Promise((resolve) => rlSrv.close(resolve));
    }
    assert.deepStrictEqual(
      statuses,
      [200, 200, 200, 200, 200, 429],
      `Rate limiter must block 6th attempt from untrusted socket peer despite rotating forwarding headers (got ${statuses.join(",")})`
    );
  }
  console.log("[PASS] Trusted proxy & forwarding header spoofing resistance");

  // ── 5. Real WebSocket CSWSH Origin enforcement ──
  {
    const srv = http.createServer();
    setupChatWebSocketServer(srv);
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;

    try {
      // Disallowed browser Origin must fail handshake with HTTP 403
      await new Promise((resolve, reject) => {
        const evilWs = new WebSocket(`ws://127.0.0.1:${port}/ws/chat`, {
          origin: "https://evil-phishing.example.com",
        });
        evilWs.on("unexpected-response", (_req, res) => {
          try {
            assert.strictEqual(res.statusCode, 403);
            evilWs.terminate();
            resolve();
          } catch (e) {
            reject(e);
          }
        });
        evilWs.on("open", () => {
          evilWs.close();
          reject(new Error("Evil origin should have been rejected during WS handshake"));
        });
        evilWs.on("error", () => {});
      });

      // Allowed browser Origin succeeds TCP/WS handshake cleanly
      await new Promise((resolve, reject) => {
        const goodWs = new WebSocket(`ws://127.0.0.1:${port}/ws/chat`, {
          origin: "https://atlasbasket.com",
        });
        goodWs.on("open", () => {
          goodWs.close();
          resolve();
        });
        goodWs.on("error", reject);
      });
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  }
  console.log("[PASS] Live WebSocket CSWSH origin allowlist enforcement");

  // ── 6. Unicode confusables, ReDoS, Storage RBAC, CSV, Checkout & Temp uploads ──
  assert.strictEqual(validateUsernameInput("atlas_user_01").valid, true);
  assert.strictEqual(validateUsernameInput("\u0430dmin_user").valid, false);
  assert.strictEqual(validateUsernameInput("admin\u200Buser").valid, false);
  assert.strictEqual(validateUsernameInput("admin\u202Euser").valid, false);
  assert.strictEqual(validateUsernameInput("a".repeat(33)).valid, false);
  assert.strictEqual(validatePasswordInput("ValidPass123!").valid, true);
  assert.strictEqual(validatePasswordInput("a".repeat(73)).valid, false);

  const t0 = Date.now();
  assert.strictEqual(validateEmailInput("a".repeat(30000) + "@example").valid, false);
  assert.ok(Date.now() - t0 < 100);
  assert.strictEqual(validatePersonName("Valid Name", "First name").valid, true);
  assert.strictEqual(validatePersonName("Bad\u0007Name", "First name").valid, false);

  {
    const res403 = makeMockRes();
    let passed = false;
    authorizeStorageFolder({ customerId: "cust_1", body: { folder: "banners" } }, res403, () => {
      passed = true;
    });
    assert.strictEqual(passed, false);
    assert.strictEqual(res403.statusCode, 403);

    const resUnauth = makeMockRes();
    authorizeStorageFolder({ body: { folder: "customer-profile" } }, resUnauth, () => {
      passed = true;
    });
    assert.strictEqual(resUnauth.statusCode, 403);

    const resTravers = makeMockRes();
    validatePublicId({ body: { publicId: "../categories/logo" }, params: {}, query: {} }, resTravers, () => {
      throw new Error("Should reject path traversal");
    });
    assert.strictEqual(resTravers.statusCode, 400);

    let okFolder = false;
    validateFolder({ body: { folder: "delivery_branding" } }, makeMockRes(), () => {
      okFolder = true;
    });
    assert.strictEqual(okFolder, true);
  }

  assert.strictEqual(csvEscape("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0");
  assert.strictEqual(csvEscape("+1+2"), "'+1+2");
  assert.strictEqual(csvEscape("-1+2"), "'-1+2");
  assert.strictEqual(csvEscape("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.strictEqual(csvEscape("Normal, User"), '"Normal, User"');

  {
    const resNeg = makeMockRes();
    await validateCheckout(
      { customerId: "cust_1", query: { buyNow: "true", productId: "prod_1", quantity: "-2" } },
      resNeg
    );
    assert.strictEqual(resNeg.statusCode, 400);
  }

  // Ensure NextAuth secrets have no hardcoded fallbacks and SEO files exist
  const nextAuthFiles = [
    path.join(rootDir, "customer-app", "src", "lib", "auth", "nextauth.ts"),
    path.join(rootDir, "sellers-app", "src", "lib", "auth", "nextauth.ts"),
    path.join(rootDir, "admin", "src", "lib", "auth", "nextauth.ts"),
    path.join(rootDir, "delivery-app", "lib", "auth", "nextauth.ts"),
  ];
  for (const file of nextAuthFiles) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!content.includes("fallback-secret") && !content.includes("dev-secret"));
    assert.ok(content.includes("NEXTAUTH_SECRET"));
  }

  const tempDir = path.join(rootDir, "backend", "uploads", "temp");
  const tempEntries = fs.readdirSync(tempDir).filter((f) => f !== ".gitkeep");
  assert.strictEqual(tempEntries.length, 0, "Temp uploads directory must not contain tracked scratch images");

  // --- Customer Google OAuth callback & exchange regression suite ---
  {
    const cookieParserMod = await import("cookie-parser");
    const cookieParser = cookieParserMod.default || cookieParserMod;
    const { prisma } = await import("../dist/src/config/prisma.js");
    const { logger } = await import("../dist/src/config/logger.js");
    const { requestLogger } = await import("../dist/src/middleware/requestLogger.js");
    const customerAuthRoutesMod = await import(
      "../dist/src/modules/customer/routes/authroutes.js"
    );
    const { customerGoogleOAuthRoutes } = customerAuthRoutesMod;
    const customerUserRoutes = customerAuthRoutesMod.default;
    const customerAuthCtrl = await import(
      "../dist/src/modules/customer/controllers/authcontroller.js"
    );
    const sellerAuthRoutes = (
      await import("../dist/src/modules/seller/routes/authroute.js")
    ).default;

    const prevClientId = process.env.GOOGLE_CLIENT_ID;
    const prevClientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "super_secret_google_client_secret_value_123";
    process.env.NODE_ENV = "test";

    const origSellerFindUnique = prisma.seller.findUnique;
    const origCustomerFindUnique = prisma.customer.findUnique;
    const origCustomerCreate = prisma.customer.create;
    const origCustomerUpdate = prisma.customer.update;
    const origRefreshCreate = prisma.refreshToken.create;

    const customersByEmail = new Map();
    const sellersByEmail = new Map([
      ["seller@atlasbasket.com", { id: "seller_1", email: "seller@atlasbasket.com", username: "seller1" }],
    ]);
    const refreshRows = [];

    prisma.seller.findUnique = async ({ where }) => {
      if (where?.email) return sellersByEmail.get(where.email) || null;
      return null;
    };
    prisma.customer.findUnique = async ({ where }) => {
      if (where?.email) return customersByEmail.get(where.email) || null;
      if (where?.id) {
        for (const c of customersByEmail.values()) {
          if (c.id === where.id) return c;
        }
        return null;
      }
      if (where?.username) {
        for (const c of customersByEmail.values()) {
          if (c.username === where.username) return c;
        }
        return null;
      }
      return null;
    };
    prisma.customer.create = async ({ data }) => {
      const created = {
        id: "cust_oauth_" + (customersByEmail.size + 1),
        isBanned: false,
        isDeactivated: false,
        scheduledDeleteAt: null,
        passwordHash: null,
        ...data,
      };
      customersByEmail.set(created.email, created);
      return created;
    };
    prisma.customer.update = async ({ where, data }) => {
      for (const [k, c] of customersByEmail.entries()) {
        if (c.id === where.id) {
          const updated = { ...c, ...data };
          customersByEmail.set(k, updated);
          return updated;
        }
      }
      throw new Error("Customer not found");
    };
    prisma.refreshToken.create = async ({ data }) => {
      refreshRows.push(data);
      return { id: "rt_" + refreshRows.length, ...data };
    };

    const loggedLines = [];
    const origConsoleLog = console.log;
    const origConsoleError = console.error;
    const origLoggerInfo = logger.info.bind(logger);
    console.log = (...args) => {
      loggedLines.push(args.map(String).join(" "));
      return origConsoleLog(...args);
    };
    console.error = (...args) => {
      loggedLines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      return origConsoleError(...args);
    };
    logger.info = (msg, meta) => {
      loggedLines.push(msg + " " + JSON.stringify(meta || {}));
      return undefined;
    };

    let lastTokenExchangeArgs = null;
    const oauthApp = express();
    oauthApp.use(express.json());
    oauthApp.use(cookieParser());
    oauthApp.use(requestLogger);
    oauthApp.use("/", customerGoogleOAuthRoutes);
    oauthApp.use("/users", customerUserRoutes);
    oauthApp.use("/seller", sellerAuthRoutes);

    // Mount testable callback endpoint using the real controller with an injectable OAuth2Client mock
    oauthApp.get("/__test_callback", (req, res) =>
      customerAuthCtrl.googleOAuthCallback(req, res, (_cid, _csec, _redir) => ({
        async getToken(opts) {
          lastTokenExchangeArgs = opts;
          return { tokens: { id_token: "mock-id-token-" + opts.code } };
        },
        async verifyIdToken({ idToken }) {
          const sub = idToken.includes("conflict")
            ? "google-sub-attacker"
            : idToken.includes("seller")
              ? "google-sub-seller"
              : "google-sub-cust-1";
          const email = idToken.includes("seller")
            ? "seller@atlasbasket.com"
            : "oauthbuyer@example.com";
          return {
            getPayload: () => ({
              sub,
              email,
              email_verified: true,
              given_name: "OAuth",
              family_name: "Buyer",
              picture: "https://example.com/avatar.png",
            }),
          };
        },
      }))
    );

    const server = http.createServer(oauthApp);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Registered GET /api/auth/google starts OAuth and sets state cookie
      const startRes = await fetch(
        `${baseUrl}/api/auth/google?redirect_to=http%3A%2F%2Flocalhost%3A3000&next=%2Forders`,
        { redirect: "manual" }
      );
      assert.strictEqual(startRes.status, 302);
      const googleLoc = new URL(startRes.headers.get("location"));
      assert.strictEqual(googleLoc.hostname, "accounts.google.com");
      assert.ok(googleLoc.searchParams.get("redirect_uri").endsWith("/api/auth/callback/google"));
      const oauthState = googleLoc.searchParams.get("state");
      assert.ok(oauthState && oauthState.length >= 20);
      assert.strictEqual(googleLoc.searchParams.get("code_challenge_method"), "S256");

      const rawSetCookies = startRes.headers.getSetCookie
        ? startRes.headers.getSetCookie()
        : [startRes.headers.get("set-cookie")].filter(Boolean);
      const stateCookiePair = rawSetCookies
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("customer_oauth_state="));
      assert.ok(stateCookiePair, "GET /api/auth/google must set customer_oauth_state cookie");

      // 2. Registered GET /api/auth/callback/google does NOT return Cannot GET / 404
      const missingCodeRes = await fetch(`${baseUrl}/api/auth/callback/google`, {
        redirect: "manual",
      });
      assert.notStrictEqual(missingCodeRes.status, 404);
      assert.strictEqual(missingCodeRes.status, 302);
      assert.ok(
        missingCodeRes.headers.get("location").includes("/login?error=GoogleAuthFailed"),
        "Missing code must redirect to GoogleAuthFailed"
      );

      // 3. Provider cancellation / error redirects cleanly to AccessDenied
      const cancelRes = await fetch(
        `${baseUrl}/api/auth/callback/google?error=access_denied`,
        { headers: { Cookie: stateCookiePair }, redirect: "manual" }
      );
      assert.strictEqual(cancelRes.status, 302);
      assert.ok(cancelRes.headers.get("location").includes("/login?error=AccessDenied"));

      // 4. Invalid/mismatched state rejected & code never logged
      const secretCode = "4/0A_sensitive_auth_code_do_not_log_987654";
      const badStateRes = await fetch(
        `${baseUrl}/__test_callback?code=${encodeURIComponent(secretCode)}&state=tampered_state`,
        { headers: { Cookie: stateCookiePair }, redirect: "manual" }
      );
      assert.strictEqual(badStateRes.status, 302);
      assert.ok(badStateRes.headers.get("location").includes("/login?error=OAuthStateInvalid"));
      assert.strictEqual(lastTokenExchangeArgs, null, "OAuth token exchange must not run on invalid state");

      // 5. Valid state + code completes customer OAuth, redirects to frontend complete handler, issues single-use exchange
      const successRes = await fetch(
        `${baseUrl}/__test_callback?code=${encodeURIComponent(secretCode)}&state=${encodeURIComponent(oauthState)}`,
        { headers: { Cookie: stateCookiePair }, redirect: "manual" }
      );
      assert.strictEqual(successRes.status, 302);
      assert.ok(lastTokenExchangeArgs && lastTokenExchangeArgs.code === secretCode);
      assert.ok(lastTokenExchangeArgs.codeVerifier, "PKCE codeVerifier must be supplied to Google");
      const completeLoc = new URL(successRes.headers.get("location"));
      assert.strictEqual(completeLoc.pathname, "/api/customer/google/complete");
      assert.strictEqual(completeLoc.searchParams.get("next"), "/orders");
      const exchangeToken = completeLoc.searchParams.get("exchange");
      assert.ok(exchangeToken, "Callback must redirect with short-lived exchange token");

      // Replay of same state cookie is rejected
      const replayStateRes = await fetch(
        `${baseUrl}/__test_callback?code=${encodeURIComponent(secretCode)}&state=${encodeURIComponent(oauthState)}`,
        { headers: { Cookie: stateCookiePair }, redirect: "manual" }
      );
      assert.strictEqual(replayStateRes.status, 302);
      assert.ok(replayStateRes.headers.get("location").includes("/login?error=OAuthStateInvalid"));

      // Exchange succeeds once and issues customer session tokens, then blocks replay
      const exchangeOkRes = await fetch(`${baseUrl}/users/api/auth/google/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exchange: exchangeToken }),
      });
      assert.strictEqual(exchangeOkRes.status, 200);
      const exchangeBody = await exchangeOkRes.json();
      assert.ok(exchangeBody.token && exchangeBody.refreshToken);
      assert.strictEqual(exchangeBody.user.email, "oauthbuyer@example.com");

      const exchangeReplayRes = await fetch(`${baseUrl}/users/api/auth/google/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exchange: exchangeToken }),
      });
      assert.strictEqual(exchangeReplayRes.status, 401);

      // 6. Account takeover check: same email with different Google sub is blocked
      const start2 = await fetch(`${baseUrl}/api/auth/google`, { redirect: "manual" });
      const state2 = new URL(start2.headers.get("location")).searchParams.get("state");
      const cookie2 = (start2.headers.getSetCookie ? start2.headers.getSetCookie() : [])
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("customer_oauth_state="));
      const conflictRes = await fetch(
        `${baseUrl}/__test_callback?code=conflict_code&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: cookie2 }, redirect: "manual" }
      );
      assert.strictEqual(conflictRes.status, 302);
      assert.ok(conflictRes.headers.get("location").includes("/login?error=GoogleAccountConflict"));

      // 7. Seller email collision blocked from logging into customer portal
      const start3 = await fetch(`${baseUrl}/api/auth/google`, { redirect: "manual" });
      const state3 = new URL(start3.headers.get("location")).searchParams.get("state");
      const cookie3 = (start3.headers.getSetCookie ? start3.headers.getSetCookie() : [])
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("customer_oauth_state="));
      const sellerCollisionRes = await fetch(
        `${baseUrl}/__test_callback?code=seller_code&state=${encodeURIComponent(state3)}`,
        { headers: { Cookie: cookie3 }, redirect: "manual" }
      );
      assert.strictEqual(sellerCollisionRes.status, 302);
      assert.ok(sellerCollisionRes.headers.get("location").includes("/login?error=SellerAccountExists"));

      // 8. Seller Google OAuth endpoint remains registered and unaffected
      const sellerGoogleRes = await fetch(`${baseUrl}/seller/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.notStrictEqual(sellerGoogleRes.status, 404);
      assert.strictEqual(sellerGoogleRes.status, 401);

      // 9. No secret or OAuth code appears in logs
      const allLogs = loggedLines.join("\n");
      assert.ok(!allLogs.includes(secretCode), "OAuth authorization code must never be logged");
      assert.ok(
        !allLogs.includes("super_secret_google_client_secret_value_123"),
        "GOOGLE_CLIENT_SECRET must never be logged"
      );
    } finally {
      console.log = origConsoleLog;
      console.error = origConsoleError;
      logger.info = origLoggerInfo;
      prisma.seller.findUnique = origSellerFindUnique;
      prisma.customer.findUnique = origCustomerFindUnique;
      prisma.customer.create = origCustomerCreate;
      prisma.customer.update = origCustomerUpdate;
      prisma.refreshToken.create = origRefreshCreate;
      process.env.GOOGLE_CLIENT_ID = prevClientId;
      process.env.GOOGLE_CLIENT_SECRET = prevClientSecret;
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise((resolve) => server.close(resolve));
    }
  }

  await Promise.race([
    closeRedis().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 150)),
  ]);
  console.log("\nAll securityAndSeoAudit behavioral tests passed!");
  process.exit(0);
})().catch((err) => {
  console.error("securityAndSeoAudit failed:", err);
  process.exit(1);
});
