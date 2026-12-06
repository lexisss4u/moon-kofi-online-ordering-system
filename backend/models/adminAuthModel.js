const crypto = require("node:crypto");
const { promisify } = require("node:util");
const db = require("../config/db");

const scrypt = promisify(crypto.scrypt);
const failedLogins = new Map();
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_TTL_SECONDS = 7200;
const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const FAILED_LOGIN_LIMIT = 5;

function loginKeys(ip, username) {
    const safeIp = String(ip || "unknown").slice(0, 128);
    const safeUsername = String(username || "").trim().toLowerCase().slice(0, 100);
    return [`ip:${safeIp}`, ...(safeUsername ? [`account:${safeUsername}`] : [])];
}

async function hashPassword(password, salt = crypto.randomBytes(16)) {
    const derived = await scrypt(password, salt, 64, SCRYPT_OPTIONS);
    return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}

async function verifyPassword(password, encodedHash) {
    const parts = String(encodedHash || "").split("$");
    if (!isSupportedPasswordHash(encodedHash)) return false;
    const expected = Buffer.from(parts[5], "hex");
    const actual = await scrypt(password, Buffer.from(parts[4], "hex"), expected.length, SCRYPT_OPTIONS);
    return crypto.timingSafeEqual(actual, expected);
}

function isSupportedPasswordHash(encodedHash) {
    const parts = String(encodedHash || "").split("$");
    return parts.length === 6 && parts[0] === "scrypt" && parts[1] === "16384" && parts[2] === "8" && parts[3] === "1" &&
        /^[a-f\d]{32}$/i.test(parts[4]) && /^[a-f\d]{128}$/i.test(parts[5]);
}

async function authenticate(username, password) {
    const configuredUsername = process.env.ADMIN_USERNAME;
    const configuredHash = process.env.ADMIN_PASSWORD_HASH;
    if (!configuredUsername || !configuredHash) return { configured: false };

    const passwordMatches = await verifyPassword(password, configuredHash);
    const supplied = Buffer.from(username);
    const configured = Buffer.from(configuredUsername);
    const usernameMatches = supplied.length === configured.length && crypto.timingSafeEqual(supplied, configured);
    return { configured: true, valid: passwordMatches && usernameMatches };
}

async function createSession(username) {
    const token = crypto.randomBytes(32).toString("base64url");
    const ttl = Number(process.env.ADMIN_SESSION_TTL_SECONDS || SESSION_TTL_SECONDS);
    const expiresAt = Date.now() + (Number.isInteger(ttl) && ttl > 0 && ttl <= 86400 ? ttl : SESSION_TTL_SECONDS) * 1000;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    await db.query("DELETE FROM admin_sessions WHERE expires_at <= ?", [Date.now()]);
    await db.query("INSERT INTO admin_sessions (session_hash, username, expires_at) VALUES (?, ?, ?)", [tokenHash, username, expiresAt]);
    return { token, expiresAt };
}

async function findSession(token) {
    if (!token) return null;
    const key = crypto.createHash("sha256").update(token).digest("hex");
    const [rows] = await db.query("SELECT username, expires_at FROM admin_sessions WHERE session_hash = ? LIMIT 1", [key]);
    const session = rows[0];
    if (!session) return null;
    const expiresAt = Number(session.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        await db.query("DELETE FROM admin_sessions WHERE session_hash = ?", [key]);
        return null;
    }
    return { username: session.username, expiresAt };
}

async function revokeSession(token) {
    if (token) await db.query("DELETE FROM admin_sessions WHERE session_hash = ?", [crypto.createHash("sha256").update(token).digest("hex")]);
}

function getSessionTtlSeconds() {
    const ttl = Number(process.env.ADMIN_SESSION_TTL_SECONDS || SESSION_TTL_SECONDS);
    return Number.isInteger(ttl) && ttl > 0 && ttl <= 86400 ? ttl : SESSION_TTL_SECONDS;
}

function loginRetryAfter(ip, username) {
    const now = Date.now();
    let retryAfter = 0;
    for (const key of loginKeys(ip, username)) {
        const entry = failedLogins.get(key);
        if (!entry) continue;
        if (entry.resetAt <= now) { failedLogins.delete(key); continue; }
        if (entry.count >= FAILED_LOGIN_LIMIT) retryAfter = Math.max(retryAfter, Math.ceil((entry.resetAt - now) / 1000));
    }
    return retryAfter;
}

function recordFailedLogin(ip, username) {
    const now = Date.now();
    for (const [key, entry] of failedLogins) if (entry.resetAt <= now) failedLogins.delete(key);
    for (const key of loginKeys(ip, username)) {
        const entry = failedLogins.get(key);
        if (!entry || entry.resetAt <= now) failedLogins.set(key, { count: 1, resetAt: now + FAILED_LOGIN_WINDOW_MS });
        else entry.count += 1;
    }
    while (failedLogins.size > 10000) failedLogins.delete(failedLogins.keys().next().value);
}

function clearFailedLogins(ip, username) { for (const key of loginKeys(ip, username)) failedLogins.delete(key); }

module.exports = { hashPassword, verifyPassword, isSupportedPasswordHash, authenticate, createSession, findSession, revokeSession, getSessionTtlSeconds, loginRetryAfter, recordFailedLogin, clearFailedLogins };
