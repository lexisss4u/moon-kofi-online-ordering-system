import { API_URL as API_BASE_URL } from "./apiUrl";
const API_URL = `${API_BASE_URL}/admin/coupons`;

async function request(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, { ...options, credentials: "include",
            headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers });
    } catch { throw new Error("Cannot reach the Moon Kofi server. Check that the backend is running."); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        const error = new Error(result.message || "Coupon request failed.");
        error.status = response.status; error.code = result.code; throw error;
    }
    return result.data;
}
const json = (method, value) => ({ method, body: JSON.stringify(value) });
const query = filters => new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined)).toString();
export const fetchCoupons = filters => request(`/?${query(filters)}`);
export const fetchCoupon = id => request(`/${encodeURIComponent(id)}`);
export const createCoupon = value => request("/", json("POST", value));
export const updateCoupon = (id, value) => request(`/${encodeURIComponent(id)}`, json("PUT", value));
export const setCouponStatus = (id, isActive) => request(`/${encodeURIComponent(id)}/status`, json("PATCH", { isActive }));
export const fetchCouponRedemptions = (id, filters) => request(`/${encodeURIComponent(id)}/redemptions?${query(filters)}`);
