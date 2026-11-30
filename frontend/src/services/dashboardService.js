import { API_URL as API_BASE_URL } from "./apiUrl";
const API_URL = `${API_BASE_URL}/admin/dashboard`;

export async function fetchDashboard() {
    let response;
    try {
        response = await fetch(API_URL, { credentials: "include", cache: "no-store" });
    } catch {
        throw new Error("Cannot reach the Moon Kofi server. Check that the backend is running.");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        const error = new Error(result.message || "Unable to load dashboard information.");
        error.status = response.status;
        throw error;
    }
    return result.data;
}
