const crypto = require("node:crypto");
const { getFrontendOrigin } = require("../config/frontendOrigin");

function securityHeaders(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("X-Request-Id", crypto.randomUUID());
    if (req.path.startsWith("/api/admin")) res.setHeader("Cache-Control", "no-store");
    if (process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
}

function trustedOrigin(req, res, next) {
    const origin = req.get("Origin");
    const allowedOrigin = getFrontendOrigin();
    if (!origin || origin !== allowedOrigin) {
        return res.status(403).json({ success: false, code: "ORIGIN_NOT_ALLOWED", message: "This request origin is not allowed." });
    }
    next();
}

function createRateLimiter({ windowMs, max, message, code = "RATE_LIMITED" }) {
    const buckets = new Map();
    let lastPrunedAt = 0;

    return function rateLimit(req, res, next) {
        const now = Date.now();
        if (now - lastPrunedAt > windowMs) {
            for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
            lastPrunedAt = now;
        }
        const key = String(req.ip || req.socket.remoteAddress || "unknown");
        let bucket = buckets.get(key);
        if (!bucket || bucket.resetAt <= now) {
            bucket = { count: 0, resetAt: now + windowMs };
            buckets.set(key, bucket);
        }
        bucket.count += 1;
        if (buckets.size > 10000) {
            for (const [candidate, value] of buckets) if (value.resetAt <= now) buckets.delete(candidate);
            if (buckets.size > 10000) buckets.delete(buckets.keys().next().value);
        }
        res.setHeader("RateLimit-Limit", String(max));
        res.setHeader("RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
        if (bucket.count > max) {
            const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
            res.setHeader("Retry-After", String(retryAfter));
            return res.status(429).json({ success: false, code, message });
        }
        next();
    };
}

function apiErrorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status :
        Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    const malformed = status === 400 && (error.type === "entity.parse.failed" || error.type === "entity.too.large");
    if (status === 500) console.error("Unhandled API error:", { requestId: res.getHeader("X-Request-Id"), code: error.code || "INTERNAL_ERROR" });
    return res.status(status).json({ success: false, message: malformed ? "The request body is invalid or too large." : status < 500 ? "The request could not be processed." : "The server could not complete the request." });
}

module.exports = { securityHeaders, trustedOrigin, createRateLimiter, apiErrorHandler };
