const DEFAULT_VERCEL_FRONTEND_ORIGIN = "https://moon-kofi-online-ordering-system-qq.vercel.app";

function getFrontendOrigin() {
    const configuredOrigin = process.env.FRONTEND_ORIGIN;
    const defaultOrigin = process.env.VERCEL ? DEFAULT_VERCEL_FRONTEND_ORIGIN : "http://localhost:5173";
    const value = configuredOrigin || defaultOrigin;

    try {
        return new URL(value).origin;
    } catch {
        throw new Error("FRONTEND_ORIGIN must be a valid absolute origin URL.");
    }
}

module.exports = { getFrontendOrigin };
