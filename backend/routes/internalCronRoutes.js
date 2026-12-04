const crypto = require("node:crypto");
const express = require("express");
const { createOrderExpirationWorker } = require("../services/orderExpirationWorker");

const router = express.Router();
const expirationWorker = createOrderExpirationWorker();

function hasValidCronSecret(req) {
    const secret = process.env.CRON_SECRET;
    const authorization = req.get("Authorization") || "";
    if (!secret || !authorization.startsWith("Bearer ")) return false;

    const provided = Buffer.from(authorization.slice("Bearer ".length));
    const expected = Buffer.from(secret);
    return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

router.get("/expire-orders", async (req, res) => {
    if (!hasValidCronSecret(req)) {
        return res.status(401).json({ success: false, message: "Unauthorized." });
    }

    try {
        await expirationWorker.sweep();
        return res.json({ success: true });
    } catch (error) {
        console.error("Scheduled order expiration failed:", error.code || "database error");
        return res.status(503).json({ success: false, message: "Order expiration is temporarily unavailable." });
    }
});

module.exports = router;
