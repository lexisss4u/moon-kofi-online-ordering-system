import { API_URL as API_BASE_URL } from "./apiUrl";
const API_URL = `${API_BASE_URL}/admin/auth`;

async function request(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            ...options,
            credentials: "include",
            headers: { "Content-Type": "application/json", ...options.headers }
        });
    } catch {
        throw new Error("Cannot reach the Moon Kofi server. Please try again.");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        const error = new Error(result.message || "Admin request failed.");
        error.status = response.status;
        throw error;
    }
    return result.data;
}

export const loginAdmin = (username, password) => request("/login", {
    method: "POST", body: JSON.stringify({ username, password })
});
export const getCurrentAdmin = () => request("/me");
export const logoutAdmin = () => request("/logout", { method: "POST", body: "{}" });
