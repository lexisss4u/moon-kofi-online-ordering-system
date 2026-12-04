const configuredApiUrl = import.meta.env.VITE_API_URL;
const defaultApiUrl = import.meta.env.DEV
  ? "http://localhost:5000/api"
  : "https://moon-kofi-online-ordering-system-qx.vercel.app/api";

// This value is public and may be embedded in the browser build. Never put secrets here.
export const API_URL = String(configuredApiUrl || defaultApiUrl).replace(/\/+$/, "");
