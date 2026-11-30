const db = require("../config/db");
const { beginPessimisticTransaction } = require("../utils/transactions");
const rules = require("../utils/scheduleRules");

const ACTIVE_SQL = "'Accepted','Preparing','Ready for Pickup'";

function asDate(value) { return rules.formatDate(value); }
function exceptionMap(rows) { return new Map(rows.map(row => [asDate(row.exception_date), row])); }
function weeklyMap(rows) { return new Map(rows.map(row => [Number(row.day_of_week), row])); }

async function getWeeklySchedules(connection = db, forUpdate = false) {
    const [rows] = await connection.query(`SELECT day_of_week,is_open,opening_time,closing_time,slot_duration,max_orders_per_slot
        FROM weekly_schedules ORDER BY day_of_week${forUpdate ? " FOR UPDATE" : ""}`);
    return rows;
}

async function getScheduleExceptions(startDate, endDate, connection = db, forUpdate = false) {
    const [rows] = await connection.query(`SELECT exception_id,DATE_FORMAT(exception_date,'%Y-%m-%d') AS exception_date,
        is_open,opening_time,closing_time,slot_duration_minutes AS slot_duration,max_orders_per_slot,reason
        FROM schedule_exceptions WHERE exception_date BETWEEN ? AND ? ORDER BY exception_date${forUpdate ? " FOR UPDATE" : ""}`,
    [startDate, endDate]);
    return rows;
}

async function getEffectiveSchedule(connection, pickupDate, forUpdate = true) {
    const [year, month, day] = String(pickupDate).slice(0, 10).split("-").map(Number);
    if (!year || !month || !day) return null;
    const dayOfWeek = rules.databaseDayOfWeek(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    const lock = forUpdate ? " FOR UPDATE" : "";
    const [weeklyRows] = await connection.query(`SELECT day_of_week,is_open,opening_time,closing_time,slot_duration,max_orders_per_slot
        FROM weekly_schedules WHERE day_of_week=?${lock}`, [dayOfWeek]);
    const [exceptionRows] = await connection.query(`SELECT exception_id,DATE_FORMAT(exception_date,'%Y-%m-%d') AS exception_date,is_open,opening_time,closing_time,
        slot_duration_minutes AS slot_duration,max_orders_per_slot,reason FROM schedule_exceptions WHERE exception_date=?${lock}`, [rules.formatDate(pickupDate)]);
    return { weekly: weeklyRows[0] || null, exception: exceptionRows[0] || null,
        effective: rules.mergeSchedule(weeklyRows[0] || null, exceptionRows[0] || null) };
}

async function getManilaNow(connection = db) {
    const [rows] = await connection.query("SELECT DATE_FORMAT(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00'), '%Y-%m-%d %H:%i:%s') AS now_manila");
    return rows[0].now_manila;
}

async function getActiveReservations(connection, startDate, endDate = startDate, lock = false) {
    const [rows] = await connection.query(`SELECT order_id,DATE_FORMAT(pickup_date,'%Y-%m-%d') AS pickup_date,
        TIME_FORMAT(pickup_start_time,'%H:%i:%s') AS pickup_start_time,TIME_FORMAT(pickup_end_time,'%H:%i:%s') AS pickup_end_time,status
        FROM orders WHERE pickup_date BETWEEN ? AND ? AND slot_reserved=1 AND status IN (${ACTIVE_SQL})
        ORDER BY pickup_date,pickup_start_time,order_id${lock ? " FOR UPDATE" : ""}`, [startDate, endDate]);
    return rows;
}

function makeConflictError(conflicts) {
    const error = new Error("This schedule change conflicts with accepted pickup reservations. Adjust the hours or capacity and try again.");
    error.statusCode = 409;
    error.code = "SCHEDULE_RESERVATION_CONFLICT";
    error.conflicts = conflicts;
    return error;
}

function checkReservations(reservations, weekMap, exceptions) {
    const conflicts = new Map();
    const counts = new Map();
    for (const order of reservations) {
        const key = `${order.pickup_date}|${order.pickup_start_time}`;
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const order of reservations) {
        const date = asDate(order.pickup_date);
        const weekly = weekMap.get(rules.databaseDayOfWeek(date));
        const effective = rules.mergeSchedule(weekly, exceptions.get(date));
        const key = `${date}|${order.pickup_start_time}`;
        let reason = "";
        let capacity = 0;
        if (!effective || !Number(effective.is_open)) reason = "The proposed schedule closes this pickup date.";
        else {
            try {
                const { opening, closing, duration, capacity: cap } = rules.validateSchedule(effective, date);
                capacity = cap;
                const start = rules.timeToMinutes(order.pickup_start_time);
                const expectedEnd = start + duration;
                if (start < opening || expectedEnd > closing || (start - opening) % duration !== 0 || rules.minutesToTime(expectedEnd) !== order.pickup_end_time) {
                    reason = "The proposed schedule removes or changes this reserved pickup time.";
                } else if (counts.get(key) > cap) reason = "The proposed capacity is below the number of reserved orders.";
            } catch (error) { reason = error.message; }
        }
        if (reason && !conflicts.has(key)) conflicts.set(key, { date, pickupTime: order.pickup_start_time, reserved: counts.get(key), capacity, reason });
    }
    if (conflicts.size) throw makeConflictError([...conflicts.values()]);
}

function normalizeWeeklySchedules(input) {
    if (!Array.isArray(input) || input.length !== 7) throw rules.invalid("Provide settings for all seven days.");
    const seen = new Set();
    const days = input.map(day => {
        const dayOfWeek = Number(day?.dayOfWeek);
        if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7 || seen.has(dayOfWeek)) throw rules.invalid("Each day of the week must appear exactly once.");
        seen.add(dayOfWeek);
        if (typeof day.isOpen !== "boolean") throw rules.invalid("Each day must be marked open or closed.");
        const schedule = {
            day_of_week: dayOfWeek,
            is_open: day.isOpen ? 1 : 0,
            opening_time: rules.normalizeTime(day.openingTime, "Opening time"),
            closing_time: rules.normalizeTime(day.closingTime, "Closing time"),
            slot_duration: Number(day.slotDuration),
            max_orders_per_slot: Number(day.maxOrdersPerSlot)
        };
        rules.validateSchedule(schedule, `day ${dayOfWeek}`);
        return schedule;
    });
    return days.sort((a, b) => a.day_of_week - b.day_of_week);
}

async function lockFutureScheduleRows(connection, today) {
    const exceptions = await getScheduleExceptions(today, "9999-12-31", connection, true);
    await connection.query("SELECT slot_id FROM pickup_slots WHERE pickup_date>=? ORDER BY pickup_date,start_time FOR UPDATE", [today]);
    const reservations = await getActiveReservations(connection, today, "9999-12-31", true);
    return { exceptions, reservations };
}

async function saveWeeklySchedules(input, providedConnection = null) {
    const proposed = normalizeWeeklySchedules(input);
    const ownsConnection = !providedConnection;
    const connection = providedConnection || await db.getConnection();
    try {
        if (ownsConnection) await beginPessimisticTransaction(connection);
        const current = await getWeeklySchedules(connection, true);
        if (current.length !== 7 || new Set(current.map(row => Number(row.day_of_week))).size !== 7 || current.some(row => Number(row.day_of_week) < 1 || Number(row.day_of_week) > 7)) {
            throw new Error("Weekly schedule must contain one record for every day.");
        }
        const today = (await getManilaNow(connection)).slice(0, 10);
        const { exceptions, reservations } = await lockFutureScheduleRows(connection, today);
        checkReservations(reservations, weeklyMap(proposed), exceptionMap(exceptions));
        for (const day of proposed) {
            await connection.query(`UPDATE weekly_schedules SET is_open=?,opening_time=?,closing_time=?,slot_duration=?,max_orders_per_slot=? WHERE day_of_week=?`,
                [day.is_open, day.opening_time, day.closing_time, day.slot_duration, day.max_orders_per_slot, day.day_of_week]);
        }
        if (ownsConnection) await connection.commit();
        return proposed;
    } catch (error) { if (ownsConnection) await connection.rollback(); throw error; }
    finally { if (ownsConnection) connection.release(); }
}

function normalizeException(input) {
    if (!input || typeof input !== "object") throw rules.invalid("Provide date exception settings.");
    const date = String(input.date || "").trim();
    if (!rules.isValidDate(date)) throw rules.invalid("Exception date must be a valid YYYY-MM-DD date.");
    const isOpen = input.isOpen === null || input.isOpen === undefined ? null : input.isOpen;
    if (isOpen !== null && typeof isOpen !== "boolean") throw rules.invalid("Date exception must be open, closed, or inherit the weekly setting.");
    let openingTime = input.openingTime == null || input.openingTime === "" ? null : rules.normalizeTime(input.openingTime, "Opening time");
    let closingTime = input.closingTime == null || input.closingTime === "" ? null : rules.normalizeTime(input.closingTime, "Closing time");
    let slotDuration = input.slotDuration == null || input.slotDuration === "" ? null : Number(input.slotDuration);
    let maxOrders = input.maxOrdersPerSlot == null || input.maxOrdersPerSlot === "" ? null : Number(input.maxOrdersPerSlot);
    if (slotDuration !== null && (!Number.isInteger(slotDuration) || slotDuration < 1 || slotDuration > 1440)) throw rules.invalid("Slot duration must be a positive whole number of minutes.", "INVALID_SLOT_DURATION");
    if (maxOrders !== null && (!Number.isInteger(maxOrders) || maxOrders < 1 || maxOrders > 1000)) throw rules.invalid("Maximum orders must be a positive whole number no greater than 1,000.", "INVALID_SLOT_CAPACITY");
    if (isOpen === false) { openingTime = null; closingTime = null; slotDuration = null; maxOrders = null; }
    if (input.reason != null && typeof input.reason !== "string") throw rules.invalid("Reason must be text.");
    const reason = input.reason == null ? null : input.reason.trim();
    if (reason && reason.length > 255) throw rules.invalid("Reason must be 255 characters or fewer.");
    return { date, is_open: isOpen === null ? null : isOpen ? 1 : 0, opening_time: openingTime, closing_time: closingTime,
        slot_duration: slotDuration, max_orders_per_slot: maxOrders, reason: reason || null };
}

async function assertDateReservationsCompatible(connection, date, weekly, existingException, proposedException) {
    const [slotRows] = await connection.query("SELECT slot_id FROM pickup_slots WHERE pickup_date=? ORDER BY start_time FOR UPDATE", [date]);
    const reservations = await getActiveReservations(connection, date, date, true);
    const [year, month, day] = date.split("-").map(Number);
    const dayOfWeek = rules.databaseDayOfWeek(date);
    const exceptionMapByDate = new Map([[date, proposedException]]);
    checkReservations(reservations, new Map([[dayOfWeek, weekly]]), exceptionMapByDate);
}

async function saveException(input, id = null, providedConnection = null) {
    const proposed = normalizeException(input);
    const ownsConnection = !providedConnection;
    const connection = providedConnection || await db.getConnection();
    try {
        if (ownsConnection) await beginPessimisticTransaction(connection);
        if (id !== null && (!/^\d{1,10}$/.test(String(id)) || Number(id) < 1)) throw rules.invalid("Invalid exception ID.");
        let existingId = null;
        if (id !== null) {
            // Read the target date first, then acquire locks in the same week → exception → slot order as acceptance.
            const [target] = await connection.query("SELECT exception_id,DATE_FORMAT(exception_date,'%Y-%m-%d') AS exception_date FROM schedule_exceptions WHERE exception_id=?", [id]);
            if (!target.length) throw Object.assign(new Error("Schedule exception not found."), { statusCode: 404, code: "EXCEPTION_NOT_FOUND" });
            if (target[0].exception_date !== proposed.date) throw rules.invalid("An exception date cannot be changed. Delete it and add a new date instead.", "EXCEPTION_DATE_IMMUTABLE");
            existingId = target[0].exception_id;
        }
        const { weekly, exception: existingException } = await getEffectiveSchedule(connection, proposed.date, true);
        if (!weekly) throw new Error("Weekly settings for this date are missing.");
        if (existingId !== null && (!existingException || Number(existingException.exception_id) !== Number(existingId))) {
            throw Object.assign(new Error("Schedule exception not found."), { statusCode: 404, code: "EXCEPTION_NOT_FOUND" });
        }
        if (existingId === null && existingException) throw Object.assign(new Error("An exception already exists for this date."), { statusCode: 409, code: "DUPLICATE_EXCEPTION" });
        const effective = rules.mergeSchedule(weekly, proposed);
        if (Number(effective.is_open)) rules.validateSchedule(effective, proposed.date);
        await assertDateReservationsCompatible(connection, proposed.date, weekly, existingException, proposed);
        let exceptionId = existingId;
        if (existingId === null) {
            const [result] = await connection.query(`INSERT INTO schedule_exceptions(exception_date,is_open,opening_time,closing_time,slot_duration_minutes,max_orders_per_slot,reason)
                VALUES(?,?,?,?,?,?,?)`, [proposed.date, proposed.is_open, proposed.opening_time, proposed.closing_time, proposed.slot_duration, proposed.max_orders_per_slot, proposed.reason]);
            exceptionId = result.insertId;
        } else {
            await connection.query(`UPDATE schedule_exceptions SET is_open=?,opening_time=?,closing_time=?,slot_duration_minutes=?,max_orders_per_slot=?,reason=? WHERE exception_id=?`,
                [proposed.is_open, proposed.opening_time, proposed.closing_time, proposed.slot_duration, proposed.max_orders_per_slot, proposed.reason, existingId]);
        }
        if (ownsConnection) await connection.commit();
        return { id: Number(exceptionId), date: proposed.date };
    } catch (error) { if (ownsConnection) await connection.rollback(); throw error; }
    finally { if (ownsConnection) connection.release(); }
}

async function deleteException(id, providedConnection = null) {
    if (!/^\d{1,10}$/.test(String(id)) || Number(id) < 1) throw rules.invalid("Invalid exception ID.");
    const ownsConnection = !providedConnection;
    const connection = providedConnection || await db.getConnection();
    try {
        if (ownsConnection) await beginPessimisticTransaction(connection);
        const [target] = await connection.query("SELECT DATE_FORMAT(exception_date,'%Y-%m-%d') AS exception_date FROM schedule_exceptions WHERE exception_id=?", [id]);
        if (!target.length) throw Object.assign(new Error("Schedule exception not found."), { statusCode: 404, code: "EXCEPTION_NOT_FOUND" });
        const date = target[0].exception_date;
        const { weekly, exception } = await getEffectiveSchedule(connection, date, true);
        if (!exception || Number(exception.exception_id) !== Number(id)) throw Object.assign(new Error("Schedule exception not found."), { statusCode: 404, code: "EXCEPTION_NOT_FOUND" });
        await assertDateReservationsCompatible(connection, date, weekly, exception, null);
        await connection.query("DELETE FROM schedule_exceptions WHERE exception_id=?", [id]);
        if (ownsConnection) await connection.commit();
        return { id: Number(id), date };
    } catch (error) { if (ownsConnection) await connection.rollback(); throw error; }
    finally { if (ownsConnection) connection.release(); }
}

async function getExceptions(startDate, endDate) {
    const [rows] = await db.query(`SELECT exception_id,DATE_FORMAT(exception_date,'%Y-%m-%d') AS exception_date,is_open,opening_time,closing_time,
        slot_duration_minutes,max_orders_per_slot,reason FROM schedule_exceptions WHERE exception_date BETWEEN ? AND ? ORDER BY exception_date`, [startDate, endDate]);
    return rows.map(row => ({ id: Number(row.exception_id), date: row.exception_date, isOpen: row.is_open === null ? null : Boolean(row.is_open),
        openingTime: row.opening_time, closingTime: row.closing_time, slotDuration: row.slot_duration_minutes,
        maxOrdersPerSlot: row.max_orders_per_slot, reason: row.reason || "" }));
}

async function savePickupSlots(slots, startDate, endDate, connection = null) {
    const ownsConnection = !connection;
    if (ownsConnection) connection = await db.getConnection();
    try {
        if (ownsConnection) await beginPessimisticTransaction(connection);
        const [existing] = await connection.query(`SELECT slot_id,DATE_FORMAT(pickup_date,'%Y-%m-%d') AS pickup_date,
            TIME_FORMAT(start_time,'%H:%i:%s') AS start_time,TIME_FORMAT(end_time,'%H:%i:%s') AS end_time,max_orders
            FROM pickup_slots WHERE pickup_date BETWEEN ? AND ? ORDER BY pickup_date,start_time FOR UPDATE`, [startDate, endDate]);
        const reserved = await getActiveReservations(connection, startDate, endDate, true);
        const reservationCounts = new Map();
        for (const row of reserved) {
            const key = `${row.pickup_date}|${row.pickup_start_time}`;
            reservationCounts.set(key, (reservationCounts.get(key) || 0) + 1);
        }
        const oldByKey = new Map(existing.map(row => [`${row.pickup_date}|${row.start_time}`, row]));
        const generatedByKey = new Map(slots.map(row => [`${row.pickup_date}|${row.start_time}`, row]));
        const preservedKeys = new Set();
        for (const old of existing) {
            const key = `${old.pickup_date}|${old.start_time}`;
            const count = reservationCounts.get(key) || 0;
            const proposed = generatedByKey.get(key);
            if (count > 0 && (!proposed || proposed.end_time !== old.end_time || Number(proposed.max_orders) < count)) {
                preservedKeys.add(key);
                // Keep the historical slot row for accepted orders, while removing it from
                // customer booking and pending-order acceptance under the new schedule.
                await connection.query("UPDATE pickup_slots SET is_available=0 WHERE slot_id=?", [old.slot_id]);
            } else {
                await connection.query("UPDATE pickup_slots SET is_available=0 WHERE slot_id=?", [old.slot_id]);
            }
        }
        const upsertSlots = slots.filter(slot => !preservedKeys.has(`${slot.pickup_date}|${slot.start_time}`));
        if (upsertSlots.length) {
            const values = upsertSlots.map(slot => [slot.pickup_date, slot.start_time, slot.end_time, slot.max_orders, 1]);
            await connection.query(`INSERT INTO pickup_slots(pickup_date,start_time,end_time,max_orders,is_available) VALUES ?
                ON DUPLICATE KEY UPDATE end_time=VALUES(end_time),max_orders=VALUES(max_orders),is_available=1`, [values]);
        }
        if (ownsConnection) await connection.commit();
    } catch (error) {
        if (ownsConnection) await connection.rollback();
        throw error;
    } finally { if (ownsConnection) connection.release(); }
}

async function getAvailablePickupSlots(startDate, endDate, today, currentTime) {
    const [rows] = await db.query(`SELECT ps.slot_id,DATE_FORMAT(ps.pickup_date,'%Y-%m-%d') AS pickup_date,ps.start_time,ps.end_time,ps.max_orders,
        COUNT(o.order_id) AS reserved_orders,GREATEST(ps.max_orders-COUNT(o.order_id),0) AS remaining_capacity
        FROM pickup_slots ps LEFT JOIN orders o ON o.pickup_date=ps.pickup_date AND o.pickup_start_time=ps.start_time
            AND o.slot_reserved=1 AND o.status IN (${ACTIVE_SQL})
        WHERE ps.pickup_date BETWEEN ? AND ? AND ps.is_available=1
          AND (ps.pickup_date>? OR (ps.pickup_date=? AND ps.start_time>?))
        GROUP BY ps.slot_id,ps.pickup_date,ps.start_time,ps.end_time,ps.max_orders
        HAVING COUNT(o.order_id)<ps.max_orders ORDER BY ps.pickup_date,ps.start_time`, [startDate, endDate, today, today, currentTime]);
    return rows;
}

async function getPreview(date) {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const current = await getEffectiveSchedule(connection, date, false);
        const reservations = await getActiveReservations(connection, date, date, false);
        const now = await getManilaNow(connection);
        const [oldRows] = await connection.query("SELECT TIME_FORMAT(start_time,'%H:%i:%s') AS start_time,TIME_FORMAT(end_time,'%H:%i:%s') AS end_time,max_orders,is_available FROM pickup_slots WHERE pickup_date=?", [date]);
        await connection.commit();
        const generated = rules.slotsForDate(date, current?.effective);
        const oldByStart = new Map(oldRows.map(row => [row.start_time, row]));
        const counts = new Map();
        for (const order of reservations) counts.set(order.pickup_start_time, (counts.get(order.pickup_start_time) || 0) + 1);
        const rows = generated.map(slot => {
            const reserved = counts.get(slot.start_time) || 0;
            const endTimeMismatch = reservations.some(order => order.pickup_start_time === slot.start_time && order.pickup_end_time !== slot.end_time);
            const past = date < now.slice(0, 10) || (date === now.slice(0, 10) && slot.start_time <= now.slice(11, 19));
            return { pickupTime: slot.start_time, endTime: slot.end_time, reserved, capacity: slot.max_orders,
                remaining: Math.max(slot.max_orders - reserved, 0), status: endTimeMismatch || reserved > slot.max_orders ? "Schedule conflict" : past ? "Past" : reserved >= slot.max_orders ? "Full" : "Available" };
        });
        const generatedStarts = new Set(generated.map(slot => slot.start_time));
        for (const [start, reserved] of counts) {
            if (generatedStarts.has(start)) continue;
            const old = oldByStart.get(start);
            rows.push({ pickupTime: start, endTime: old?.end_time || null, reserved,
                capacity: old ? Number(old.max_orders) : 0, remaining: Math.max((old ? Number(old.max_orders) : 0) - reserved, 0),
                status: "Schedule conflict" });
        }
        return { date, isOpen: Boolean(Number(current?.effective?.is_open)), rows: rows.sort((a, b) => a.pickupTime.localeCompare(b.pickupTime)) };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }
}

module.exports = { getWeeklySchedules, getScheduleExceptions, getEffectiveSchedule, getManilaNow,
    getActiveReservations, saveWeeklySchedules, saveException, deleteException, getExceptions, savePickupSlots,
    getAvailablePickupSlots, getPreview, checkReservations, makeConflictError, weeklyMap, exceptionMap };
