import { API_URL as API_BASE_URL } from "./apiUrl";
const API_URL = `${API_BASE_URL}/admin/orders`;

async function request(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            ...options,
            credentials: "include",
            headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers
        });
    } catch {
        throw new Error("Cannot reach the Moon Kofi server. Check that the backend is running.");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        const error = new Error(result.message || "Order request failed.");
        error.status = response.status;
        throw error;
    }
    return result.data;
}

export function fetchOrders(filters) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value !== "" && value !== undefined) query.set(key, String(value));
    return request(`?${query.toString()}`);
}

export const fetchOrderDetails = id => request(`/${encodeURIComponent(id)}`);
export const updateOrderStatus = (id, status) => request(`/${encodeURIComponent(id)}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
export const confirmOrderPayment = id => request(`/${encodeURIComponent(id)}/payment`, { method: "PATCH", body: "{}" });
