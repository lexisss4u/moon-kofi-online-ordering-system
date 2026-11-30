import { API_URL } from "./apiUrl";

export async function fetchMenu() {
    let response;
    try { response = await fetch(`${API_URL}/menu`); }
    catch { throw new Error("We can’t connect to the menu right now. Check your connection and try again."); }

    if (!response.ok) {
        throw new Error("Failed to retrieve Moon Kofi menu.");
    }

    const result = await response.json().catch(() => ({}));

    if (!result.success) {
        throw new Error("Unable to load menu.");
    }

    return {
        menu: result.data,
        addons: result.addons,
        sugarOptions: result.sugarOptions
    };
}
