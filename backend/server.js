
const express = require("express");
const cors = require("cors");
require("./config/loadEnv")();
const { securityHeaders, createRateLimiter, apiErrorHandler } = require("./middleware/requestSecurity");
const authModel = require("./models/adminAuthModel");
const { createDatabaseConfig } = require("./config/databaseConfig");
const { getFrontendOrigin } = require("./config/frontendOrigin");

const app = express();
const pool = require("./config/db");

// Middleware
const frontendOrigin = getFrontendOrigin();
app.use(securityHeaders);
app.use(cors({
    origin(origin, callback) {
        if (!origin || origin === frontendOrigin) return callback(null, true);
        return callback(Object.assign(new Error("Origin is not allowed."), { code: "CORS_ORIGIN_DENIED", statusCode: 403 }));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type"]
}));
const proxyHops = process.env.TRUST_PROXY_HOPS;
if (proxyHops !== undefined && /^\d+$/.test(proxyHops) && Number(proxyHops) <= 8) app.set("trust proxy", Number(proxyHops));

app.use("/api/coupons/validate", createRateLimiter({ windowMs: 60_000, max: 30, message: "Too many coupon checks. Please wait and try again." }));
app.use("/api/orders", createRateLimiter({ windowMs: 60_000, max: 10, message: "Too many order attempts. Please wait and try again." }));
app.use("/api/schedules/available", createRateLimiter({ windowMs: 60_000, max: 30, message: "Too many schedule checks. Please wait and try again." }));
app.use("/api/menu", createRateLimiter({ windowMs: 60_000, max: 120, message: "Too many menu requests. Please wait and try again." }));
app.use("/api/admin/menu/images", createRateLimiter({ windowMs: 60 * 60_000, max: 10, message: "Too many image uploads. Please wait before uploading again." }));

app.use("/api/admin/menu/images", express.json({ limit: "8mb" }));
app.use(express.json({ limit: "32kb", strict: true }));
app.use(express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 50 }));

// Routes
const menuRoutes = require("./routes/menuRoutes");
const scheduleRoutes = require("./routes/scheduleRoutes");
const orderRoutes = require("./routes/orderRoutes");
const couponRoutes = require("./routes/couponRoutes");
const adminAuthRoutes = require("./routes/adminAuthRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const adminOrderRoutes = require("./routes/adminOrderRoutes");
const adminMenuRoutes = require("./routes/adminMenuRoutes");
const adminScheduleRoutes = require("./routes/adminScheduleRoutes");
const adminCouponRoutes = require("./routes/adminCouponRoutes");
const internalCronRoutes = require("./routes/internalCronRoutes");

app.use("/api/menu", menuRoutes);
app.use("/api/schedules", scheduleRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/admin/dashboard", dashboardRoutes);
app.use("/api/admin/orders", adminOrderRoutes);
app.use("/api/admin/menu", adminMenuRoutes);
app.use("/api/admin/schedules", adminScheduleRoutes);
app.use("/api/admin/coupons", adminCouponRoutes);
app.use("/api/internal", internalCronRoutes);

// Basic server health check
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Moon Kofi API is running!"
    });
});

// Database connection test
app.get("/api/health/db", async (req, res) => {
    try {
        await pool.query("SELECT 1");
        return res.json({ success: true, status: "database_connected" });

    } catch (error) {
        console.error("Database health check failed:", error.code || "connection error");
        return res.status(503).json({ success: false, status: "database_unavailable", message: "Database is temporarily unavailable." });
    }
});

app.use(apiErrorHandler);

// Start server
const PORT = process.env.PORT || 5000;

if (require.main === module) {
    const { createOrderExpirationWorker } = require("./services/orderExpirationWorker");
    startServer(createOrderExpirationWorker);
}

function validateProductionConfig() {
    if (process.env.NODE_ENV !== "production") return;
    const staging = process.env.APP_ENV === "staging";
    const databaseVariables = staging
        ? ["QA_DATABASE_ENABLED", "QA_DB_HOST", "QA_DB_PORT", "QA_DB_USER", "QA_DB_PASSWORD", "QA_DB_NAME", "QA_DB_SSL"]
        : ["TIDB_HOST", "TIDB_PORT", "TIDB_USER", "TIDB_PASSWORD", "TIDB_DATABASE", "TIDB_ENABLE_SSL"];
    const required = [...databaseVariables, "ADMIN_USERNAME", "ADMIN_PASSWORD_HASH", "FRONTEND_ORIGIN", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"];
    const missing = required.filter(key => !process.env[key]);
    if (missing.length) throw new Error(`Missing required production configuration: ${missing.join(", ")}`);
    if (staging) createDatabaseConfig();
    if (process.env.ADMIN_USERNAME.length > 50) throw new Error("ADMIN_USERNAME must be 50 characters or fewer to fit the owner identity schema.");
    if (!authModel.isSupportedPasswordHash(process.env.ADMIN_PASSWORD_HASH)) throw new Error("ADMIN_PASSWORD_HASH is not a supported scrypt hash; generate it with the provided password hash script.");
    if (!staging && process.env.TIDB_ENABLE_SSL !== "true") throw new Error("TIDB_ENABLE_SSL must be true in production.");
    const cookieSameSite = process.env.ADMIN_COOKIE_SAME_SITE || "Strict";
    if (!new Set(["Strict", "Lax", "None"]).has(cookieSameSite)) throw new Error("ADMIN_COOKIE_SAME_SITE must be Strict, Lax, or None.");
    let origin;
    try { origin = new URL(process.env.FRONTEND_ORIGIN); } catch { throw new Error("FRONTEND_ORIGIN must be a valid HTTPS origin in production."); }
    if (origin.protocol !== "https:" || origin.origin !== process.env.FRONTEND_ORIGIN.replace(/\/$/, "")) throw new Error("FRONTEND_ORIGIN must be a valid HTTPS origin in production.");
    if (!staging && (!Number.isInteger(Number(process.env.TIDB_PORT)) || Number(process.env.TIDB_PORT) < 1 || Number(process.env.TIDB_PORT) > 65535)) throw new Error("TIDB_PORT must be a valid TCP port.");
    if (process.env.TRUST_PROXY_HOPS !== undefined && (!/^\d+$/.test(process.env.TRUST_PROXY_HOPS) || Number(process.env.TRUST_PROXY_HOPS) > 8)) throw new Error("TRUST_PROXY_HOPS must be an integer from 0 to 8.");
    if (process.env.PORT !== undefined && (!/^\d+$/.test(process.env.PORT) || Number(process.env.PORT) < 1 || Number(process.env.PORT) > 65535)) throw new Error("PORT must be a valid TCP port.");
    const ttl = Number(process.env.ADMIN_SESSION_TTL_SECONDS || 7200);
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 86400) throw new Error("ADMIN_SESSION_TTL_SECONDS must be an integer from 1 to 86400.");
}

async function startServer(createWorker = require("./services/orderExpirationWorker").createOrderExpirationWorker) {
    try {
        validateProductionConfig();
        if (process.env.NODE_ENV === "production") await pool.query("SELECT 1");
        const worker = createWorker();
        const server = app.listen(PORT, () => {
            console.log("MOON KOFI BACKEND");
            console.log(`Server running on port ${PORT}`);
            worker.start();
        });
        let shuttingDown = false;
        const shutdown = async () => {
            if (shuttingDown) return;
            shuttingDown = true;
            await worker.stop();
            server.close(async () => {
                try { await pool.end(); } finally { process.exit(0); }
            });
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
        return server;
    } catch (error) {
        console.error("Backend startup failed:", error.code || error.message);
        process.exitCode = 1;
        return null;
    }
}

app.validateProductionConfig = validateProductionConfig;
app.startServer = startServer;
module.exports = app;
