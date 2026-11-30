
import { API_URL } from "./apiUrl";

export async function validateCoupon(code, subtotal) {
    let response;
    try { response = await fetch(`${API_URL}/coupons/validate`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, subtotal })
    }); } catch { throw new Error("We couldn’t check this coupon because the server is unavailable. Please try again."); }

    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.success) {
        throw new Error(
            result.message || "Unable to validate coupon."
        );
    }

    return result.data;
}
