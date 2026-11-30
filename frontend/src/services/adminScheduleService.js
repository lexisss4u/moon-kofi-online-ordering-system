import { API_URL as API_BASE_URL } from "./apiUrl";
const API_URL = `${API_BASE_URL}/admin/schedules`;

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
        const error = new Error(result.message || "Schedule request failed.");
        error.status = response.status;
        error.code = result.code;
        error.conflicts = result.conflicts || [];
        throw error;
    }
    return result.data;
}

const json = (method, body) => ({ method, body: JSON.stringify(body) });
export const fetchScheduleSettings = () => request("/");
export const saveWeeklySchedule = days => request("/weekly", json("PUT", { days }));
export const fetchScheduleExceptions = (startDate, endDate) => {
    const query = new URLSearchParams({ startDate, endDate });
    return request(`/exceptions?${query}`);
};
export const createScheduleException = value => request("/exceptions", json("POST", value));
export const updateScheduleException = (id, value) => request(`/exceptions/${encodeURIComponent(id)}`, json("PUT", value));
export const deleteScheduleException = id => request(`/exceptions/${encodeURIComponent(id)}`, { method: "DELETE" });
export const fetchSchedulePreview = date => request(`/preview?${new URLSearchParams({ date })}`);
