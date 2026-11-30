
import { API_URL } from "./apiUrl";

// Retrieve available pickup schedules from the backend
export async function fetchAvailableSchedules(startDate, days = 7) {
    const params = new URLSearchParams({
        startDate,
        days: String(days)
    });

    let response;
    try { response = await fetch(`${API_URL}/schedules/available?${params.toString()}`); }
    catch { throw new Error("We can’t connect to pickup scheduling right now. Check your connection and try again."); }

    if (!response.ok) {
        throw new Error("Failed to retrieve pickup schedules.");
    }

    const result = await response.json().catch(() => ({}));

    if (!result.success) {
        throw new Error(
            result.message || "Unable to load pickup schedules."
        );
    }

    return result.data;
}
