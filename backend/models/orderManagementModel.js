const db = require("../config/db");
const { beginPessimisticTransaction } = require("../utils/transactions");
const scheduleModel = require("./scheduleModel");
const scheduleRules = require("../utils/scheduleRules");

const ORDER_STATUSES = ["Pending", "Accepted", "Preparing", "Ready for Pickup", "Done", "Declined", "Cancelled", "Expired"];
const TERMINAL_STATUSES = new Set(["Done", "Declined", "Cancelled", "Expired"]);
const TRANSITIONS = {
    Pending: ["Accepted", "Declined"],
    Accepted: ["Preparing", "Cancelled"],
    Preparing: ["Ready for Pickup", "Cancelled"],
    "Ready for Pickup": ["Done", "Cancelled"],
    Done: [], Declined: [], Cancelled: [], Expired: []
};

async function expireOrderOnConnection(connection, orderId, username = null) {
    const [rows] = await connection.query(`SELECT order_id, status, paid_at, coupon_id, slot_reserved, payment_deadline,
        payment_deadline <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00') AS deadline_passed
        FROM orders WHERE order_id = ? FOR UPDATE`, [orderId]);
    if (!rows.length) return { expired: false, reason: "missing" };
    const order = rows[0];
    if (order.status !== "Accepted" || order.paid_at || !order.payment_deadline || !Number(order.deadline_passed)) {
        return { expired: false, reason: "not_due" };
    }
    const [updated] = await connection.query(`UPDATE orders SET status='Expired', slot_reserved=0, updated_at=CURRENT_TIMESTAMP
        WHERE order_id=? AND status='Accepted' AND paid_at IS NULL
          AND payment_deadline <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00')`, [orderId]);
    if (updated.affectedRows !== 1) return { expired: false, reason: "changed" };
    await connection.query("INSERT INTO order_status_history (order_id, old_status, new_status, changed_by) VALUES (?, 'Accepted', 'Expired', NULL)", [orderId]);
    await releaseCouponReservation(connection, orderId);
    return { expired: true };
}

function orderError(message, statusCode = 400, code = "INVALID_ORDER_ACTION") {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
}

function normalizeFilters(query) {
    const search = typeof query.search === "string" ? query.search.trim() : "";
    if (search.length > 100) throw orderError("Search text must be 100 characters or fewer.");

    const status = query.status ? String(query.status).trim() : "";
    if (status && !ORDER_STATUSES.includes(status)) throw orderError("Select a valid order status.");

    const pickupDate = query.pickupDate ? String(query.pickupDate).trim() : "";
    if (pickupDate && !isValidDate(pickupDate)) throw orderError("Pickup date must be a valid YYYY-MM-DD date.");

    const sort = query.sort === undefined ? "newest" : String(query.sort);
    if (!new Set(["newest", "oldest"]).has(sort)) throw orderError("Sort must be newest or oldest.");

    const page = query.page === undefined ? 1 : Number(query.page);
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw orderError("Page must be a positive integer.");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw orderError("Limit must be between 1 and 50.");
    return { search, status, pickupDate, sort, page, limit };
}

function isValidDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function buildWhere(filters) {
    const clauses = [];
    const params = [];
    if (filters.search) {
        clauses.push("(o.order_number LIKE ? OR o.customer_name LIKE ? OR o.contact_number LIKE ?)");
        const term = `%${filters.search}%`;
        params.push(term, term, term);
    }
    if (filters.status) {
        clauses.push("LOWER(TRIM(o.status)) = LOWER(?)");
        params.push(filters.status);
    }
    if (filters.pickupDate) {
        clauses.push("o.pickup_date = ?");
        params.push(filters.pickupDate);
    }
    return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

async function listOrders(query) {
    const filters = normalizeFilters(query);
    const where = buildWhere(filters);
    const [countRows] = await db.query(`SELECT COUNT(*) AS total FROM orders o ${where.sql}`, where.params);
    const direction = filters.sort === "oldest" ? "ASC" : "DESC";
    const offset = (filters.page - 1) * filters.limit;
    const [rows] = await db.query(`
        SELECT o.order_id, o.order_number, o.customer_name, o.contact_number,
            DATE_FORMAT(CONVERT_TZ(o.created_at, @@session.time_zone, '+08:00'), '%Y-%m-%d %H:%i:%s') AS created_at_manila,
            DATE_FORMAT(o.pickup_date, '%Y-%m-%d') AS pickup_date,
            TIME_FORMAT(o.pickup_start_time, '%H:%i:%s') AS pickup_start_time,
            o.total_amount, o.status, o.paid_at
        FROM orders o
        ${where.sql}
        ORDER BY o.created_at ${direction}, o.order_id ${direction}
        LIMIT ? OFFSET ?
    `, [...where.params, filters.limit, offset]);

    const total = Number(countRows[0].total);
    return {
        data: rows.map(row => ({
            id: String(row.order_id),
            orderNumber: row.order_number,
            customerName: row.customer_name,
            contactNumber: row.contact_number,
            createdAt: row.created_at_manila,
            pickupDate: row.pickup_date,
            pickupTime: row.pickup_start_time,
            totalAmount: Number(row.total_amount),
            status: row.status,
            paymentStatus: row.paid_at ? "Paid" : "Unpaid"
        })),
        pagination: { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) }
    };
}

async function getOrderDetails(id) {
    const [orderRows] = await db.query(`
        SELECT o.order_id, o.order_number, o.customer_name, o.contact_number, o.customer_notes,
            DATE_FORMAT(CONVERT_TZ(o.created_at, @@session.time_zone, '+08:00'), '%Y-%m-%d %H:%i:%s') AS created_at_manila,
            DATE_FORMAT(o.pickup_date, '%Y-%m-%d') AS pickup_date,
            TIME_FORMAT(o.pickup_start_time, '%H:%i:%s') AS pickup_start_time,
            TIME_FORMAT(o.pickup_end_time, '%H:%i:%s') AS pickup_end_time,
            o.subtotal, o.discount_amount, o.total_amount, o.status,
            DATE_FORMAT(o.paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at_manila,
            DATE_FORMAT(o.payment_deadline, '%Y-%m-%d %H:%i:%s') AS payment_deadline_manila,
            GREATEST(TIMESTAMPDIFF(SECOND, CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00'), o.payment_deadline), 0) AS payment_remaining_seconds,
            o.paid_at, o.slot_reserved, c.code AS coupon_code
        FROM orders o
        LEFT JOIN coupons c ON c.coupon_id = o.coupon_id
        WHERE o.order_id = ?
        LIMIT 1
    `, [id]);
    if (!orderRows.length) return null;
    const order = orderRows[0];

    const [itemRows, historyRows] = await Promise.all([
        db.query(`
            SELECT oi.order_item_id, oi.item_name, oi.selected_size, oi.sugar_level,
                oi.quantity, oi.unit_price, oi.notes, oi.temperature,
                oia.order_item_addon_id, oia.addon_name, oia.addon_price
            FROM order_items oi
            LEFT JOIN order_item_addons oia ON oia.order_item_id = oi.order_item_id
            WHERE oi.order_id = ?
            ORDER BY oi.order_item_id, oia.order_item_addon_id
        `, [id]),
        db.query(`
            SELECT h.old_status, h.new_status,
                DATE_FORMAT(CONVERT_TZ(h.changed_at, @@session.time_zone, '+08:00'), '%Y-%m-%d %H:%i:%s') AS changed_at_manila,
                CASE WHEN h.changed_by IS NULL AND h.new_status = 'Expired' THEN 'System' ELSE a.username END AS changed_by
            FROM order_status_history h
            LEFT JOIN admins a ON a.admin_id = h.changed_by
            WHERE h.order_id = ?
            ORDER BY h.changed_at, h.history_id
        `, [id])
    ]);

    const itemsById = new Map();
    for (const row of itemRows[0]) {
        let item = itemsById.get(row.order_item_id);
        if (!item) {
            item = {
                id: String(row.order_item_id), name: row.item_name, quantity: Number(row.quantity),
                temperature: row.temperature, size: row.selected_size, sugar: row.sugar_level,
                notes: row.notes, unitPrice: Number(row.unit_price), addons: []
            };
            itemsById.set(row.order_item_id, item);
        }
        if (row.order_item_addon_id !== null) item.addons.push({ name: row.addon_name, price: Number(row.addon_price) });
    }
    const items = [...itemsById.values()].map(item => ({
        ...item,
        lineTotal: Number(((item.unitPrice + item.addons.reduce((sum, addon) => sum + addon.price, 0)) * item.quantity).toFixed(2))
    }));

    return {
        id: String(order.order_id), orderNumber: order.order_number,
        customer: { name: order.customer_name, contactNumber: order.contact_number },
        customerNotes: order.customer_notes,
        createdAt: order.created_at_manila,
        pickup: { date: order.pickup_date, startTime: order.pickup_start_time, endTime: order.pickup_end_time },
        status: order.status,
        payment: {
            status: order.paid_at ? "Paid" : "Unpaid",
            paidAt: order.paid_at_manila,
            deadline: order.payment_deadline_manila,
            remainingSeconds: order.payment_remaining_seconds === null ? null : Number(order.payment_remaining_seconds)
        },
        slotReserved: Boolean(order.slot_reserved),
        pricing: {
            subtotal: Number(order.subtotal), couponCode: order.coupon_code,
            discountAmount: Number(order.discount_amount || 0), totalAmount: Number(order.total_amount)
        },
        items,
        history: historyRows[0].map(row => ({
            oldStatus: row.old_status, newStatus: row.new_status,
            changedAt: row.changed_at_manila, changedBy: row.changed_by || "System / legacy record"
        }))
    };
}

async function ensureAdminActor(connection, username) {
    const [existing] = await connection.query("SELECT admin_id FROM admins WHERE username = ? LIMIT 1", [username]);
    if (existing.length) return existing[0].admin_id;
    // This row exists only to satisfy order_status_history.changed_by. Authentication
    // reads the owner secret from environment configuration, never from this table.
    // Keep the legacy column populated with an intentionally unusable marker rather
    // than copying the real owner password verifier into operational storage.
    await connection.query("INSERT IGNORE INTO admins (username, password_hash) VALUES (?, 'DISABLED')", [username]);
    const [created] = await connection.query("SELECT admin_id FROM admins WHERE username = ? LIMIT 1", [username]);
    if (!created.length) throw orderError("Unable to associate this action with the owner account.", 500, "ADMIN_ACTOR_UNAVAILABLE");
    return created[0].admin_id;
}

function getPaymentDeadlineMinutes() {
    const value = Number(process.env.ORDER_PAYMENT_DEADLINE_MINUTES || 30);
    return Number.isInteger(value) && value >= 1 && value <= 1440 ? value : 30;
}

async function reservePickupSlot(connection, order) {
    if (Number(order.slot_reserved)) {
        throw orderError("This pending order already has a pickup reservation.", 409, "RESERVATION_STATE_INVALID");
    }
    const startTime = String(order.pickup_start_time).slice(0, 8);
    const { effective: schedule } = await scheduleModel.getEffectiveSchedule(connection, order.pickup_date, true);
    if (!schedule || !Number(schedule.is_open)) {
        throw orderError("The store is closed for this pickup date.", 409, "SCHEDULE_CLOSED");
    }
    let configured;
    try { configured = scheduleRules.validateSchedule(schedule, order.pickup_date); }
    catch { throw orderError("The configured pickup schedule is invalid.", 409, "INVALID_SCHEDULE"); }
    const [slotRows] = await connection.query(`
        SELECT slot_id, end_time, max_orders, is_available
        FROM pickup_slots
        WHERE pickup_date = ? AND start_time = ?
        FOR UPDATE
    `, [order.pickup_date, startTime]);
    if (!slotRows.length || !Number(slotRows[0].is_available)) {
        throw orderError("This pickup slot is no longer available. Refresh the order schedule.", 409, "PICKUP_SLOT_UNAVAILABLE");
    }
    const slot = slotRows[0];
    const { opening, closing, duration, capacity: configuredCapacity } = configured;
    const start = scheduleRules.timeToMinutes(startTime);
    const expectedEnd = start + duration;
    const orderEndTime = String(order.pickup_end_time).slice(0, 8);
    const slotEndTime = String(slot.end_time).slice(0, 8);
    if (start < opening || expectedEnd > closing || (start - opening) % duration !== 0 ||
        scheduleRules.minutesToTime(expectedEnd) !== orderEndTime || orderEndTime !== slotEndTime) {
        throw orderError("This pickup slot no longer matches the current operating schedule.", 409, "SCHEDULE_CHANGED");
    }

    const nowManila = await scheduleModel.getManilaNow(connection);
    const pickupDate = String(order.pickup_date).slice(0, 10);
    const nowDate = nowManila.slice(0, 10);
    const nowTime = nowManila.slice(11, 19);
    if (pickupDate < nowDate || (pickupDate === nowDate && startTime <= nowTime)) {
        throw orderError("This pickup time has already passed.", 409, "PICKUP_SLOT_PASSED");
    }

    // This locking read sees the latest committed reservations after the slot
    // row lock is acquired; pending orders are deliberately excluded.
    const [reservationRows] = await connection.query(`
        SELECT order_id
        FROM orders
        WHERE pickup_date = ? AND pickup_start_time = ? AND slot_reserved = 1
          AND status IN ('Accepted', 'Preparing', 'Ready for Pickup')
        FOR UPDATE
    `, [order.pickup_date, startTime]);
    const capacity = Math.min(Number(slot.max_orders), configuredCapacity);
    if (reservationRows.length >= capacity) {
        throw orderError("This pickup time is full. Choose another slot or try again later.", 409, "PICKUP_CAPACITY_FULL");
    }
    return { nowManila, paymentDeadlineMinutes: getPaymentDeadlineMinutes() };
}

async function releaseCouponReservation(connection, orderId) {
    const [reserved] = await connection.query(`
        SELECT redemption_id, coupon_id
        FROM coupon_redemptions
        WHERE order_id = ? AND redemption_status = 'RESERVED'
        FOR UPDATE
    `, [orderId]);
    for (const redemption of reserved) {
        const [released] = await connection.query(`
            UPDATE coupon_redemptions
            SET redemption_status = 'RELEASED', updated_at = CURRENT_TIMESTAMP
            WHERE redemption_id = ? AND redemption_status = 'RESERVED'
        `, [redemption.redemption_id]);
        if (released.affectedRows === 1) {
            await connection.query(`
                UPDATE coupons
                SET used_count = GREATEST(COALESCE(used_count, 0) - 1, 0)
                WHERE coupon_id = ?
            `, [redemption.coupon_id]);
        }
    }
}

async function transitionOnConnection(connection, id, nextStatus, username) {
    const [rows] = await connection.query(`
        SELECT order_id, status, paid_at, coupon_id, slot_reserved,
            DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
            TIME_FORMAT(pickup_start_time, '%H:%i:%s') AS pickup_start_time,
            TIME_FORMAT(pickup_end_time, '%H:%i:%s') AS pickup_end_time
        FROM orders WHERE order_id = ? FOR UPDATE
    `, [id]);
    if (!rows.length) throw orderError("Order not found.", 404, "ORDER_NOT_FOUND");
    const order = rows[0];
    const currentStatus = String(order.status).trim();

    if (!TRANSITIONS[currentStatus]?.includes(nextStatus)) {
        throw orderError(`Cannot change an order from ${currentStatus} to ${nextStatus}.`, 409, "INVALID_STATUS_TRANSITION");
    }
    if (nextStatus === "Preparing" && !order.paid_at) {
        throw orderError("Confirm payment before moving this order to Preparing.", 409, "PAYMENT_REQUIRED");
    }

    const adminId = await ensureAdminActor(connection, username);
    if (nextStatus === "Accepted") {
        const reservation = await reservePickupSlot(connection, order);
        const [accepted] = await connection.query(`
            UPDATE orders
            SET status = 'Accepted', slot_reserved = 1,
                accepted_at = ?,
                payment_deadline = TIMESTAMPADD(MINUTE, ?, ?),
                updated_at = CURRENT_TIMESTAMP
            WHERE order_id = ? AND status = 'Pending' AND slot_reserved = 0
        `, [reservation.nowManila, reservation.paymentDeadlineMinutes, reservation.nowManila, id]);
        if (accepted.affectedRows !== 1) throw orderError("The order changed while it was being accepted.", 409, "ORDER_CHANGED");
        await connection.query("INSERT INTO order_status_history (order_id, old_status, new_status, changed_by) VALUES (?, ?, 'Accepted', ?)", [id, currentStatus, adminId]);
        const [deadlineRows] = await connection.query("SELECT DATE_FORMAT(payment_deadline, '%Y-%m-%d %H:%i:%s') AS deadline FROM orders WHERE order_id = ?", [id]);
        return { id: String(id), previousStatus: currentStatus, status: "Accepted", slotReserved: true, paymentDeadline: deadlineRows[0].deadline };
    }

    const [updated] = await connection.query("UPDATE orders SET status = ?, slot_reserved = CASE WHEN ? THEN 0 ELSE slot_reserved END, updated_at = CURRENT_TIMESTAMP WHERE order_id = ? AND status = ?", [nextStatus, TERMINAL_STATUSES.has(nextStatus), id, currentStatus]);
    if (updated.affectedRows !== 1) throw orderError("The order changed while you were updating it. Refresh and try again.", 409, "ORDER_CHANGED");

    await connection.query("INSERT INTO order_status_history (order_id, old_status, new_status, changed_by) VALUES (?, ?, ?, ?)", [id, currentStatus, nextStatus, adminId]);

    if (nextStatus === "Done" && order.coupon_id) {
        await connection.query("UPDATE coupon_redemptions SET redemption_status = 'REDEEMED', updated_at = CURRENT_TIMESTAMP WHERE order_id = ? AND redemption_status = 'RESERVED'", [id]);
    } else if (["Declined", "Cancelled", "Expired"].includes(nextStatus)) {
        await releaseCouponReservation(connection, id);
    }

    return { id: String(id), previousStatus: currentStatus, status: nextStatus };
}

async function updateOrderStatus(id, nextStatus, username) {
    const connection = await db.getConnection();
    try {
        await beginPessimisticTransaction(connection);
        const result = await transitionOnConnection(connection, id, nextStatus, username);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function confirmPaymentOnConnection(connection, id) {
    const [rows] = await connection.query(`SELECT status, paid_at, payment_deadline,
        payment_deadline <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00') AS deadline_passed
        FROM orders WHERE order_id = ? FOR UPDATE`, [id]);
    if (!rows.length) throw orderError("Order not found.", 404, "ORDER_NOT_FOUND");
    if (rows[0].status !== "Accepted") throw orderError("Payment can be confirmed only for an Accepted order.", 409, "INVALID_PAYMENT_STATE");
    if (rows[0].paid_at) throw orderError("Payment has already been confirmed.", 409, "PAYMENT_ALREADY_CONFIRMED");
    if (!rows[0].payment_deadline) throw orderError("This order has no configured payment deadline.", 409, "PAYMENT_DEADLINE_UNAVAILABLE");
    if (Number(rows[0].deadline_passed)) {
        await expireOrderOnConnection(connection, id);
        return { id: String(id), expired: true };
    }
    const [updated] = await connection.query("UPDATE orders SET paid_at = CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00'), updated_at = CURRENT_TIMESTAMP WHERE order_id = ? AND paid_at IS NULL AND status = 'Accepted'", [id]);
    if (updated.affectedRows !== 1) throw orderError("The order changed while confirming payment. Refresh and try again.", 409, "ORDER_CHANGED");
    const [paid] = await connection.query("SELECT DATE_FORMAT(paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at FROM orders WHERE order_id = ?", [id]);
    return { id: String(id), paymentStatus: "Paid", paidAt: paid[0].paid_at };
}

async function confirmPayment(id, username) {
    const connection = await db.getConnection();
    try {
        await beginPessimisticTransaction(connection);
        if (!username) throw orderError("Admin session is required.", 401, "AUTH_REQUIRED");
        const result = await confirmPaymentOnConnection(connection, id);
        await connection.commit();
        if (result.expired) throw orderError("The payment deadline passed; this order has expired.", 409, "PAYMENT_DEADLINE_EXPIRED");
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = { ORDER_STATUSES, normalizeFilters, listOrders, getOrderDetails, updateOrderStatus, confirmPayment, confirmPaymentOnConnection, transitionOnConnection, expireOrderOnConnection, ensureAdminActor, orderError };
