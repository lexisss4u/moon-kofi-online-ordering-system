const { findSession } = require("../models/adminAuthModel");
const { getFrontendOrigin } = require("../config/frontendOrigin");

const COOKIE_NAME = "moon_kofi_admin_session";

function getSessionToken(req) {
    const cookies = String(req.headers.cookie || "").split(";");
    const entry = cookies.map(value => value.trim()).find(value => value.startsWith(`${COOKIE_NAME}=`));
    return entry ? entry.slice(COOKIE_NAME.length + 1) : null;
}

async function requireAdmin(req, res, next) {
    const token = getSessionToken(req);
    let session;
    try {
        session = await findSession(token);
    } catch (error) {
        return next(error);
    }
    if (!session) {
        return res.status(401).json({ success: false, message: "Your admin session is missing or expired. Please sign in again." });
    }
    if (!new Set(["GET", "HEAD", "OPTIONS"]).has(req.method)) {
        const origin = req.get("Origin");
        const allowedOrigin = getFrontendOrigin();
        if (!origin || origin !== allowedOrigin) {
            return res.status(403).json({ success: false, code: "ORIGIN_NOT_ALLOWED", message: "This request origin is not allowed." });
        }
    }
    req.admin = { username: session.username, role: "owner" };
    req.adminSessionToken = token;
    req.adminSessionExpiresAt = session.expiresAt;
    next();
}

module.exports = { requireAdmin, getSessionToken, COOKIE_NAME };
