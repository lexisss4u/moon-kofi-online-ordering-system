function dateParts(date) {
    if (date instanceof Date) return [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
    const parts = String(date).slice(0, 10).split("-").map(Number);
    return parts.length === 3 ? parts : [NaN, NaN, NaN];
}

function formatDate(date) {
    const [year, month, day] = dateParts(date);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isValidDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day, 12));
    return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function databaseDayOfWeek(date) {
    const [year, month, day] = dateParts(date);
    const jsDay = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
    return jsDay === 0 ? 7 : jsDay;
}

function timeToMinutes(value) {
    const match = String(value || "").match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return NaN;
    const hours = Number(match[1]), minutes = Number(match[2]), seconds = Number(match[3] || 0);
    if (hours > 23 || minutes > 59 || seconds !== 0) return NaN;
    return hours * 60 + minutes;
}

function normalizeTime(value, label) {
    const minutes = timeToMinutes(value);
    if (!Number.isInteger(minutes)) {
        const error = new Error(`${label} must be a valid 24-hour time.`);
        error.statusCode = 400; error.code = "INVALID_SCHEDULE_TIME";
        throw error;
    }
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
}

function minutesToTime(value) {
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}:00`;
}

function validateSchedule(schedule, context = "schedule") {
    const opening = timeToMinutes(schedule.opening_time);
    const closing = timeToMinutes(schedule.closing_time);
    const duration = Number(schedule.slot_duration);
    const capacity = Number(schedule.max_orders_per_slot);
    if (!Number.isInteger(opening) || !Number.isInteger(closing) || closing <= opening) {
        const error = new Error(`Opening and closing times for ${context} must be valid, with closing later than opening.`);
        error.statusCode = 400; error.code = "INVALID_SCHEDULE_HOURS"; throw error;
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > 1440 || (closing - opening) % duration !== 0) {
        const error = new Error(`Slot duration for ${context} must be a positive whole number of minutes that divides the operating window.`);
        error.statusCode = 400; error.code = "INVALID_SLOT_DURATION"; throw error;
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000) {
        const error = new Error(`Maximum orders for ${context} must be a positive whole number no greater than 1,000.`);
        error.statusCode = 400; error.code = "INVALID_SLOT_CAPACITY"; throw error;
    }
    return { opening, closing, duration, capacity };
}

function mergeSchedule(weekly, exception) {
    if (!exception) return weekly;
    return {
        ...weekly,
        ...exception,
        is_open: exception.is_open ?? weekly?.is_open,
        opening_time: exception.opening_time ?? weekly?.opening_time,
        closing_time: exception.closing_time ?? weekly?.closing_time,
        slot_duration: exception.slot_duration ?? weekly?.slot_duration,
        max_orders_per_slot: exception.max_orders_per_slot ?? weekly?.max_orders_per_slot
    };
}

function slotsForDate(date, schedule) {
    if (!schedule || !Number(schedule.is_open)) return [];
    const { opening, closing, duration, capacity } = validateSchedule(schedule, formatDate(date));
    const slots = [];
    for (let start = opening; start + duration <= closing; start += duration) {
        slots.push({ pickup_date: formatDate(date), start_time: minutesToTime(start), end_time: minutesToTime(start + duration), max_orders: capacity });
    }
    return slots;
}

function invalid(message, code = "INVALID_SCHEDULE_INPUT") {
    const error = new Error(message); error.statusCode = 400; error.code = code; return error;
}

module.exports = { dateParts, formatDate, isValidDate, databaseDayOfWeek, timeToMinutes, normalizeTime, minutesToTime, validateSchedule, mergeSchedule, slotsForDate, invalid };
