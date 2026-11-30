const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter, securityHeaders, trustedOrigin, apiErrorHandler } = require("../middleware/requestSecurity");
const authModel = require("../models/adminAuthModel");
const orderManagementModel = require("../models/orderManagementModel");
const adminAuthController = require("../controllers/adminAuthController");
const app = require("../server");
const couponSchema = require("../models/couponSchema");

function responseStub() {
    return {
        headers: {}, statusCode: 200, body: null,
        setHeader(name, value) { this.headers[name] = value; },
        status(value) { this.statusCode = value; return this; },
        json(value) { this.body = value; return this; },
        getHeader(name) { return this.headers[name]; }
    };
}

test("request security adds baseline headers and avoids caching admin responses", () => {
    const req = { path: "/api/admin/orders", method: "GET" };
    const res = responseStub();
    let continued = false;
    securityHeaders(req, res, () => { continued = true; });
    assert.equal(continued, true);
    assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
    assert.equal(res.headers["X-Frame-Options"], "DENY");
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.ok(res.headers["X-Request-Id"]);
});

test("admin origin guard rejects a foreign browser origin", () => {
    const req = { get: name => name === "Origin" ? "https://attacker.invalid" : undefined };
    const res = responseStub();
    let continued = false;
    trustedOrigin(req, res, () => { continued = true; });
    assert.equal(continued, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, "ORIGIN_NOT_ALLOWED");
});

test("public request rate limiter returns 429 after its configured limit", () => {
    const limit = createRateLimiter({ windowMs: 60_000, max: 1, message: "Slow down." });
    const req = { ip: "test-rate-limit-ip" };
    const first = responseStub();
    let firstContinued = false;
    limit(req, first, () => { firstContinued = true; });
    assert.equal(firstContinued, true);
    const second = responseStub();
    limit(req, second, () => { throw new Error("The second request should be limited."); });
    assert.equal(second.statusCode, 429);
    assert.equal(second.body.code, "RATE_LIMITED");
    assert.ok(Number(second.headers["Retry-After"]) > 0);
});

test("login throttling is keyed by both network address and owner account", () => {
    const username = `rate-test-${Date.now()}`;
    for (let index = 0; index < 5; index += 1) authModel.recordFailedLogin(`ip-${index}`, username);
    assert.ok(authModel.loginRetryAfter("different-ip", username) > 0);
    authModel.clearFailedLogins("ip-0", username);
});

test("API error handler returns safe JSON without diagnostic details", () => {
    const res = responseStub();
    apiErrorHandler(Object.assign(new Error("SQL password and query details"), { code: "ER_ACCESS_DENIED_ERROR" }), {}, res, () => {});
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { success: false, message: "The server could not complete the request." });
});

test("new order-history actor rows never copy the configured password verifier", async () => {
    const originalHash = process.env.ADMIN_PASSWORD_HASH;
    process.env.ADMIN_PASSWORD_HASH = "test-only-secret-verifier";
    let lookupCount = 0;
    const queries = [];
    const connection = { async query(sql, params) {
        queries.push({ sql, params });
        if (sql.startsWith("SELECT admin_id")) {
            lookupCount += 1;
            return [lookupCount === 1 ? [] : [{ admin_id: 42 }]];
        }
        return [{ affectedRows: 1 }];
    } };
    try {
        assert.equal(await orderManagementModel.ensureAdminActor(connection, "test-owner"), 42);
        const insert = queries.find(query => query.sql.startsWith("INSERT IGNORE"));
        assert.deepEqual(insert.params, ["test-owner"]);
        assert.equal(insert.sql.includes("test-only-secret-verifier"), false);
        assert.match(insert.sql, /'DISABLED'/);
    } finally {
        if (originalHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
        else process.env.ADMIN_PASSWORD_HASH = originalHash;
    }
});

test("production configuration rejects missing settings and accepts secure placeholders", async () => {
    const names = ["NODE_ENV", "APP_ENV", "QA_DATABASE_ENABLED", "QA_DB_HOST", "QA_DB_PORT", "QA_DB_USER", "QA_DB_PASSWORD", "QA_DB_NAME", "QA_DB_SSL",
        "TIDB_HOST", "TIDB_PORT", "TIDB_USER", "TIDB_PASSWORD", "TIDB_DATABASE", "TIDB_ENABLE_SSL",
        "ADMIN_USERNAME", "ADMIN_PASSWORD_HASH", "ADMIN_SESSION_TTL_SECONDS", "ADMIN_COOKIE_SAME_SITE", "FRONTEND_ORIGIN",
        "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "TRUST_PROXY_HOPS", "PORT"];
    const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
    try {
        process.env.NODE_ENV = "production";
        process.env.APP_ENV = "production";
        for (const name of names.filter(name => name !== "NODE_ENV")) delete process.env[name];
        assert.throws(() => app.validateProductionConfig(), /Missing required production configuration/);
        Object.assign(process.env, {
            TIDB_HOST: "tidb.example.invalid", TIDB_PORT: "4000", TIDB_USER: "owner", TIDB_PASSWORD: "placeholder",
            TIDB_DATABASE: "moon_kofi", TIDB_ENABLE_SSL: "true", ADMIN_USERNAME: "test-owner",
            ADMIN_PASSWORD_HASH: await authModel.hashPassword("test-only-password"), ADMIN_SESSION_TTL_SECONDS: "7200",
            ADMIN_COOKIE_SAME_SITE: "Strict", FRONTEND_ORIGIN: "https://shop.example.invalid", CLOUDINARY_CLOUD_NAME: "test-cloud",
            CLOUDINARY_API_KEY: "test-key", CLOUDINARY_API_SECRET: "test-secret", TRUST_PROXY_HOPS: "1", PORT: "5000"
        });
        assert.doesNotThrow(() => app.validateProductionConfig());
    } finally {
        for (const name of names) {
            if (saved[name] === undefined) delete process.env[name];
            else process.env[name] = saved[name];
        }
    }
});

test("production-mode staging validates QA database settings without TIDB fallback", async () => {
    const names = ["NODE_ENV", "APP_ENV", "QA_DATABASE_ENABLED", "QA_DB_HOST", "QA_DB_PORT", "QA_DB_USER", "QA_DB_PASSWORD", "QA_DB_NAME", "QA_DB_SSL",
        "TIDB_HOST", "TIDB_PORT", "TIDB_USER", "TIDB_PASSWORD", "TIDB_DATABASE", "TIDB_ENABLE_SSL", "ADMIN_USERNAME", "ADMIN_PASSWORD_HASH",
        "FRONTEND_ORIGIN", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"];
    const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
    try {
        Object.assign(process.env, {
            NODE_ENV: "production", APP_ENV: "staging", QA_DATABASE_ENABLED: "true", QA_DB_HOST: "stage.example.invalid",
            QA_DB_PORT: "4000", QA_DB_USER: "qa-user", QA_DB_PASSWORD: "placeholder", QA_DB_NAME: "moon_kofi_staging",
            QA_DB_SSL: "true", ADMIN_USERNAME: "qa-owner", ADMIN_PASSWORD_HASH: await authModel.hashPassword("qa-only-password"),
            FRONTEND_ORIGIN: "https://staging.example.invalid", CLOUDINARY_CLOUD_NAME: "qa-cloud",
            CLOUDINARY_API_KEY: "qa-key", CLOUDINARY_API_SECRET: "qa-secret"
        });
        for (const name of ["TIDB_HOST", "TIDB_PORT", "TIDB_USER", "TIDB_PASSWORD", "TIDB_DATABASE", "TIDB_ENABLE_SSL"]) delete process.env[name];
        assert.doesNotThrow(() => app.validateProductionConfig());
    } finally {
        for (const name of names) {
            if (saved[name] === undefined) delete process.env[name];
            else process.env[name] = saved[name];
        }
    }
});

test("admin cookies remain HttpOnly and production cookies are Secure", () => {
    const oldNodeEnv = process.env.NODE_ENV;
    const oldSameSite = process.env.ADMIN_COOKIE_SAME_SITE;
    try {
        process.env.NODE_ENV = "production";
        process.env.ADMIN_COOKIE_SAME_SITE = "None";
        const cookie = adminAuthController.cookieOptions(60, "opaque-session");
        assert.match(cookie, /HttpOnly/);
        assert.match(cookie, /SameSite=None/);
        assert.match(cookie, /Secure/);
        assert.match(cookie, /Path=\/api\/admin/);
        assert.doesNotMatch(cookie, /Domain=/);
    } finally {
        if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
        if (oldSameSite === undefined) delete process.env.ADMIN_COOKIE_SAME_SITE; else process.env.ADMIN_COOKIE_SAME_SITE = oldSameSite;
    }
});

test("coupon reads can use the legacy schema while coupon writes require the cap migration", async () => {
    const fakeConnection = { async query() { return [[{ present: 0 }]]; } };
    assert.equal(await couponSchema.hasDiscountCapColumn(fakeConnection), false);
    await assert.rejects(couponSchema.requireDiscountCapColumn(fakeConnection), error =>
        error.statusCode === 503 && error.code === "COUPON_MIGRATION_REQUIRED");
});
