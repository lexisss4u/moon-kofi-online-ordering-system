const db = require("../config/db");
const scheduleModel = require("../models/scheduleModel");
const { beginPessimisticTransaction } = require("../utils/transactions");
const rules = require("../utils/scheduleRules");

function addDays(date, days) {
    const [year, month, day] = date.split("-").map(Number);
    const value = new Date(Date.UTC(year, month - 1, day + days, 12));
    return rules.formatDate(value);
}

function sendError(res, error, fallback) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.conflicts ? { conflicts: error.conflicts } : {}) });
    if (["ER_DUP_ENTRY", "1062"].includes(String(error.code))) return res.status(409).json({ success: false, code: "DUPLICATE_EXCEPTION", message: "An exception already exists for this date." });
    if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "1213", "1205"].includes(String(error.code))) return res.status(409).json({ success: false, code: "CONCURRENT_SCHEDULE_UPDATE", message: "Another schedule or reservation update is in progress. Refresh and try again." });
    console.error(`${fallback}:`, error.code || "request failed");
    return res.status(500).json({ success: false, message: fallback });
}

async function generatePickupSlots(startDate, days) {
    const endDate = addDays(startDate, days - 1);
    const connection = await db.getConnection();
    try {
        await beginPessimisticTransaction(connection);
        // Use the same schedule → exception → slot → order lock order as acceptance and admin edits.
        const weekly = await scheduleModel.getWeeklySchedules(connection, true);
        const exceptions = await scheduleModel.getScheduleExceptions(startDate, endDate, connection, true);
        const weekMap = scheduleModel.weeklyMap(weekly);
        const exceptionByDate = scheduleModel.exceptionMap(exceptions);
        const slots = [];
        for (let offset = 0; offset < days; offset += 1) {
            const date = addDays(startDate, offset);
            const weeklyDay = weekMap.get(rules.databaseDayOfWeek(date));
            const effective = rules.mergeSchedule(weeklyDay, exceptionByDate.get(date));
            slots.push(...rules.slotsForDate(date, effective));
        }
        await scheduleModel.savePickupSlots(slots, startDate, endDate, connection);
        await connection.commit();
        return { generated: slots.length, startDate, endDate };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }
}

async function getAvailableSchedules(req, res) {
    try {
        const startDate = req.query.startDate;
        const days = Number(req.query.days || 7);
        if (!rules.isValidDate(startDate)) return res.status(400).json({ success: false, message: "Please provide a valid startDate (YYYY-MM-DD)." });
        if (!Number.isInteger(days) || days < 1 || days > 14) return res.status(400).json({ success: false, message: "Days must be between 1 and 14." });
        const generated = await generatePickupSlots(startDate, days);
        const manilaNow = await scheduleModel.getManilaNow();
        const availableSlots = await scheduleModel.getAvailablePickupSlots(startDate, generated.endDate, manilaNow.slice(0, 10), manilaNow.slice(11, 19));
        return res.status(200).json({ success: true, message: "Available pickup schedules retrieved successfully.",
            dateRange: { startDate, endDate: generated.endDate }, count: availableSlots.length, data: availableSlots });
    } catch (error) { return sendError(res, error, "Unable to retrieve pickup schedules."); }
}

async function getAdminSchedule(req, res) {
    try {
        const weekly = (await scheduleModel.getWeeklySchedules()).map(row => ({
            dayOfWeek: Number(row.day_of_week), isOpen: Boolean(row.is_open), openingTime: String(row.opening_time).slice(0, 5),
            closingTime: String(row.closing_time).slice(0, 5), slotDuration: Number(row.slot_duration), maxOrdersPerSlot: Number(row.max_orders_per_slot)
        }));
        const exceptions = await scheduleModel.getExceptions("1000-01-01", "9999-12-31");
        return res.json({ success: true, data: { weekly, exceptions } });
    } catch (error) { return sendError(res, error, "Unable to retrieve schedule settings."); }
}

async function updateWeekly(req, res) {
    try {
        const weekly = (await scheduleModel.saveWeeklySchedules(req.body?.days)).map(row => ({
            dayOfWeek: Number(row.day_of_week), isOpen: Boolean(row.is_open), openingTime: row.opening_time.slice(0, 5),
            closingTime: row.closing_time.slice(0, 5), slotDuration: Number(row.slot_duration), maxOrdersPerSlot: Number(row.max_orders_per_slot)
        }));
        return res.json({ success: true, data: { weekly } });
    } catch (error) { return sendError(res, error, "Unable to save weekly schedule."); }
}

async function getExceptions(req, res) {
    try {
        const today = (await scheduleModel.getManilaNow()).slice(0, 10);
        const startDate = req.query.startDate || today;
        const endDate = req.query.endDate || addDays(today, 365);
        if (!rules.isValidDate(startDate) || !rules.isValidDate(endDate) || startDate > endDate) return res.status(400).json({ success: false, code: "INVALID_DATE_RANGE", message: "Provide a valid date range." });
        const exceptions = await scheduleModel.getExceptions(startDate, endDate);
        return res.json({ success: true, data: exceptions });
    } catch (error) { return sendError(res, error, "Unable to retrieve schedule exceptions."); }
}

async function createException(req, res) {
    try { return res.status(201).json({ success: true, data: await scheduleModel.saveException(req.body) }); }
    catch (error) { return sendError(res, error, "Unable to create schedule exception."); }
}

async function updateException(req, res) {
    try { return res.json({ success: true, data: await scheduleModel.saveException(req.body, req.params.id) }); }
    catch (error) { return sendError(res, error, "Unable to update schedule exception."); }
}

async function deleteException(req, res) {
    try { return res.json({ success: true, data: await scheduleModel.deleteException(req.params.id) }); }
    catch (error) { return sendError(res, error, "Unable to remove schedule exception."); }
}

async function previewSchedule(req, res) {
    const date = req.query.date;
    if (!rules.isValidDate(date)) return res.status(400).json({ success: false, code: "INVALID_DATE", message: "Provide a valid date (YYYY-MM-DD)." });
    try { return res.json({ success: true, data: await scheduleModel.getPreview(date) }); }
    catch (error) { return sendError(res, error, "Unable to preview this schedule."); }
}

module.exports = { getAvailableSchedules, getAdminSchedule, updateWeekly, getExceptions, createException, updateException, deleteException, previewSchedule, generatePickupSlots };
