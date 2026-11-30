
import { API_URL } from "./apiUrl";

export async function createOrder(orderData) {
    let response;
    try {
        response = await fetch(`${API_URL}/orders`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(orderData)
        });
    } catch {
        const error = new Error("We couldn’t confirm whether your order was received. Please check with Moon Kofi on Messenger before trying again.");
        error.ambiguous = true;
        throw error;
    }

    let result;
    try { result = await response.json(); }
    catch {
        const error = new Error("We received no readable confirmation. Please check with Moon Kofi on Messenger before trying again.");
        error.ambiguous = response.ok || response.status >= 500;
        throw error;
    }

    if (!response.ok || !result.success) {
        const error = new Error(
            result.message || "Unable to place your order."
        );
        error.status = response.status;
        error.code = result.code;
        error.ambiguous = response.status >= 500;
        throw error;
    }

    return result.data;
}
