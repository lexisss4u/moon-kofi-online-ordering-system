const authModel = require("../models/adminAuthModel");
const { getSessionToken, COOKIE_NAME } = require("../middleware/requireAdmin");

function cookieOptions(maxAge, token = "") {
    const sameSite = process.env.ADMIN_COOKIE_SAME_SITE || "Strict";
    return [
        `${COOKIE_NAME}=${token}`,
        "HttpOnly",
        `SameSite=${sameSite}`,
        "Path=/api/admin",
        `Max-Age=${maxAge}`,
        ...(process.env.NODE_ENV === "production" || sameSite === "None" ? ["Secure"] : [])
    ].join("; ");
}

async function login(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const { username, password } = req.body || {};
    if (typeof username !== "string" || username.trim().length < 1 || username.trim().length > 50 ||
        typeof password !== "string" || password.length < 1 || password.length > 256) {
        return res.status(400).json({ success: false, message: "Enter a valid username and password." });
    }

    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const normalizedUsername = username.trim();
    const retryAfter = authModel.loginRetryAfter(ip, normalizedUsername);
    if (retryAfter) {
        res.setHeader("Retry-After", String(retryAfter));
        return res.status(429).json({ success: false, message: "Too many sign-in attempts. Please wait before trying again." });
    }

    try {
        const result = await authModel.authenticate(normalizedUsername, password);
        if (!result.configured) {
            return res.status(503).json({ success: false, message: "Admin sign-in is not configured on this server." });
        }
        if (!result.valid) {
            authModel.recordFailedLogin(ip, normalizedUsername);
            return res.status(401).json({ success: false, message: "Invalid username or password." });
        }

        authModel.clearFailedLogins(ip, normalizedUsername);
        await authModel.revokeSession(getSessionToken(req));
        const ttl = authModel.getSessionTtlSeconds();
        const session = await authModel.createSession(normalizedUsername);
        res.setHeader("Set-Cookie", cookieOptions(ttl, session.token));
        return res.json({ success: true, data: { admin: { username: normalizedUsername, role: "owner" } } });
    } catch (error) {
        console.error("Admin authentication failed.", error.code || "authentication error");
        return res.status(500).json({ success: false, message: "Unable to sign in right now." });
    }
}

function currentAdmin(req, res) {
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data: { admin: req.admin, expiresAt: new Date(req.adminSessionExpiresAt).toISOString() } });
}

async function logout(req, res) {
    await authModel.revokeSession(getSessionToken(req));
    res.setHeader("Set-Cookie", cookieOptions(0));
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, message: "You have been signed out." });
}

module.exports = { login, currentAdmin, logout, cookieOptions };
