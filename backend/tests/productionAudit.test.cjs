const assert = require("assert");
const crypto = require("crypto");

// Mocking function to test file upload whitelists
function isValidFile(filename, contentType) {
    const ext = filename.split('.').pop()?.toLowerCase();
    const allowedExtensions = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'stl', 'step', 'stp', 'obj', 'txt', 'csv', 'zip', 'tar', 'gz'];
    if (!ext || !allowedExtensions.includes(ext)) {
        return false;
    }
    if (contentType) {
        const allowedMimes = [
            'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf',
            'application/sla', 'application/octet-stream', 'text/plain', 'text/csv',
            'application/zip', 'application/x-tar', 'application/gzip', 'model/stl',
            'model/step', 'model/obj'
        ];
        if (!allowedMimes.includes(contentType.toLowerCase())) {
            return false;
        }
    }
    return true;
}

// Mocking delivery tracking ownership authorization check logic
function checkDeliveryTrackingAuth(req, delivery) {
    const isAuthorized =
      req.adminId ||
      (req.customerId && delivery.customerId === req.customerId) ||
      (req.sellerId && delivery.sellerId === req.sellerId) ||
      (req.deliveryPartnerId && delivery.deliveryPartnerId === req.deliveryPartnerId);
    return !!isAuthorized;
}

// Porter Webhook Signature Mock Verification helper
function verifyWebhookSignature(bodyString, signature, secret) {
    if (!signature || !secret) return false;
    const computedSig = crypto.createHmac("sha256", secret).update(bodyString).digest("hex");
    return computedSig === signature;
}

// Running checks
try {
    // 1. Check file upload whitelisting logic
    assert.strictEqual(isValidFile("model.stl", "model/stl"), true);
    assert.strictEqual(isValidFile("script.sh", "application/x-sh"), false);
    assert.strictEqual(isValidFile("malicious.exe", "application/octet-stream"), false);
    console.log("File upload validation tests passed.");

    // 2. Check track delivery ownership check logic (IDOR protection)
    const mockDelivery = { id: "d1", customerId: "cust123", sellerId: "sell456", deliveryPartnerId: "driver789" };
    
    assert.strictEqual(checkDeliveryTrackingAuth({ customerId: "cust123" }, mockDelivery), true);
    assert.strictEqual(checkDeliveryTrackingAuth({ customerId: "other_cust" }, mockDelivery), false);
    assert.strictEqual(checkDeliveryTrackingAuth({ sellerId: "sell456" }, mockDelivery), true);
    assert.strictEqual(checkDeliveryTrackingAuth({ sellerId: "other_seller" }, mockDelivery), false);
    assert.strictEqual(checkDeliveryTrackingAuth({ adminId: "admin0" }, mockDelivery), true);
    assert.strictEqual(checkDeliveryTrackingAuth({ deliveryPartnerId: "driver789" }, mockDelivery), true);
    console.log("IDOR tracking authorization tests passed.");

    // 3. Webhook HMAC verification checks
    const secret = "test_webhook_secret_key";
    const payload = JSON.stringify({ order_id: "ord_123", status: "delivered" });
    const signature = crypto.createHmac("sha256", secret).update(payload).digest("hex");
    
    assert.strictEqual(verifyWebhookSignature(payload, signature, secret), true);
    assert.strictEqual(verifyWebhookSignature(payload, "invalid_signature", secret), false);
    console.log("Webhook signature validation tests passed.");

    // 4. Compiled CSRF Origin/Referer & Delivery Auth JWT checks
    (async () => {
        const { extractOriginFromHeader, getAllowedOrigins } = await import("../dist/src/config/corsOrigins.js");
        const { csrfOriginCheck } = await import("../dist/src/middleware/csrfOriginCheck.js");
        const { deliveryPartnerAuth } = await import("../dist/src/middleware/deliveryPartnerAuth.js");
        const jwt = require("jsonwebtoken");

        assert.strictEqual(extractOriginFromHeader("https://atlasbasket.com/checkout/payment"), "https://atlasbasket.com");
        assert.strictEqual(getAllowedOrigins().has("http://localhost:8004"), true);

        let nextCalled = false;
        csrfOriginCheck(
            { method: "POST", cookies: { customer_session: "tok" }, headers: { referer: "https://atlasbasket.com/orders/123" } },
            { status: () => ({ json: () => {} }) },
            () => { nextCalled = true; }
        );
        assert.strictEqual(nextCalled, true, "Allowed Referer with path must pass CSRF check");

        let rejectedStatus = 0;
        csrfOriginCheck(
            { method: "POST", cookies: { customer_session: "tok" }, headers: { origin: "https://evil.example.com" } },
            { status: (s) => { rejectedStatus = s; return { json: () => {} }; } },
            () => { throw new Error("Should not call next for disallowed origin"); }
        );
        assert.strictEqual(rejectedStatus, 403, "Disallowed Origin must return 403");

        process.env.JWT_SECRET_KEY = process.env.JWT_SECRET_KEY || "test_jwt_secret_for_audit_only_32chars";
        const forgedToken = jwt.sign({ id: "rider-123" }, "wrong-secret");
        let authStatus = 0;
        await deliveryPartnerAuth(
            { cookies: {}, headers: { authorization: `Bearer ${forgedToken}` } },
            { status: (s) => { authStatus = s; return { json: () => {} }; } },
            () => { throw new Error("Forged JWT must never pass deliveryPartnerAuth"); }
        );
        assert.strictEqual(authStatus, 401, "Tampered delivery JWT must return 401");

        // 5. PorterService unequal-length signature & Redis URL redaction & Readiness health checks
        process.env.PORTER_WEBHOOK_SECRET = "porter_audit_secret_key";
        const { PorterService } = await import("../dist/src/modules/delivery/services/porter.service.js");
        assert.strictEqual(PorterService.verifyWebhookSignature('{"ok":true}', "short"), false, "Unequal-length webhook signature must return false without throwing");
        const validPorterSig = crypto.createHmac("sha256", "porter_audit_secret_key").update('{"ok":true}').digest("hex");
        assert.strictEqual(PorterService.verifyWebhookSignature('{"ok":true}', validPorterSig), true);

        const { redactRedisUrl } = await import("../dist/src/config/redis.js");
        assert.strictEqual(redactRedisUrl("redis://:supersecretpass@127.0.0.1:6379").includes("supersecretpass"), false);
        assert.strictEqual(redactRedisUrl("redis://user:supersecretpass@127.0.0.1:6379").includes("supersecretpass"), false);

        const { checkReadiness } = await import("../dist/src/config/healthCheck.js");
        const okReadiness = await checkReadiness("test-api", async () => [{ "?column?": 1 }]);
        assert.strictEqual(okReadiness.healthy, true);
        assert.strictEqual(okReadiness.checks.database, "ok");
        const failReadiness = await checkReadiness("test-api", async () => { throw new Error("DB down"); });
        assert.strictEqual(failReadiness.healthy, false);
        assert.strictEqual(failReadiness.status, "UNHEALTHY");
        assert.strictEqual(failReadiness.checks.database, "error");

        // 6. Rate limiter must not accept forged 'secret' tokens when JWT secret is unset
        const prevJwtKey = process.env.JWT_SECRET_KEY;
        const prevJwt = process.env.JWT_SECRET;
        delete process.env.JWT_SECRET_KEY;
        delete process.env.JWT_SECRET;
        const { resolveAdminIdentity } = await import("../dist/src/middleware/rateLimiter.js");
        const secretForged = jwt.sign({ id: "spoofed-admin" }, "secret");
        assert.strictEqual(
            resolveAdminIdentity({ ip: "203.0.113.10", headers: {}, cookies: { admin_session: secretForged } }),
            "ip:203.0.113.10",
            "Forged token signed with 'secret' must never resolve admin identity"
        );
        if (prevJwtKey !== undefined) process.env.JWT_SECRET_KEY = prevJwtKey;
        if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;

        // 7. Prisma CLI arg parsing handles flags before subcommands and dev-tunnel rejects prod config
        const { isOfflinePrismaCommand } = require("../scripts/prisma-args.cjs");
        assert.strictEqual(isOfflinePrismaCommand(["--schema=prisma/", "generate"]), true);
        assert.strictEqual(isOfflinePrismaCommand(["--schema", "prisma/", "validate"]), true);
        assert.strictEqual(isOfflinePrismaCommand(["migrate", "--help"]), true);
        assert.strictEqual(isOfflinePrismaCommand(["--schema=prisma/", "migrate", "dev"]), false);
        assert.strictEqual(isOfflinePrismaCommand(["--schema", "prisma/", "migrate", "deploy"]), false);

        const { assertDevDatabaseConfig } = require("../scripts/dev-tunnel.cjs");
        assert.throws(() => assertDevDatabaseConfig({
            NODE_ENV: "production",
            DATABASE_URL: "postgresql://dev:pw@localhost:5433/atlasbasket_dev",
            DIRECT_URL: "postgresql://dev:pw@localhost:5433/atlasbasket_dev",
        }), /production/);
        assert.throws(() => assertDevDatabaseConfig({
            NODE_ENV: "development",
            DATABASE_URL: "postgresql://atlasbasket_app:pw@atlasbasket-postgres:5432/atlasbasket",
            DIRECT_URL: "postgresql://atlasbasket_app:pw@atlasbasket-postgres:5432/atlasbasket",
        }), /Blocked/);
        assert.throws(() => assertDevDatabaseConfig({
            NODE_ENV: "development",
            DATABASE_URL: "postgresql://dev:pw@localhost:5433/atlasbasket_dev",
            DIRECT_URL: "postgresql://dev:pw@localhost:5433/atlasbasket_dev",
            REDIS_URL: "redis://redis:6379",
        }), /REDIS_URL/);
        assertDevDatabaseConfig({
            NODE_ENV: "development",
            DATABASE_URL: "postgresql://dev:pw@localhost:5433/atlasbasket_dev?schema=public",
            DIRECT_URL: "postgresql://dev:pw@localhost:5433/atlasbasket_dev?schema=public",
            REDIS_URL: "redis://localhost:6379",
        });

        console.log("CSRF Referer, delivery JWT, webhook timingSafeEqual, Redis redaction, readiness & DB-safety tests passed.");
        console.log("All production pre-deployment audit tests passed successfully.");
    })().catch((err) => {
        console.error("Audit test failures:", err);
        process.exit(1);
    });
} catch (err) {
    console.error("Audit test failures:", err);
    process.exit(1);
}
