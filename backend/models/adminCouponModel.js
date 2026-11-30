const db = require("../config/db");
const { beginPessimisticTransaction } = require("../utils/transactions");
const couponSchema = require("./couponSchema");

function couponError(message, statusCode = 400, code = "INVALID_COUPON_INPUT") {
    return Object.assign(new Error(message), { statusCode, code });
}

function validId(value) { return /^\d{1,10}$/.test(String(value)) && Number(value) > 0; }

function money(value, label, { allowZero = false, nullable = false } = {}) {
    if (nullable && (value === null || value === undefined || value === "")) return null;
    if (!(typeof value === "number" || (typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())))) throw couponError(`${label} must be a valid amount with up to two decimal places.`);
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount > 99999999.99 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-8 || (allowZero ? amount < 0 : amount <= 0)) throw couponError(`${label} must be ${allowZero ? "a non-negative" : "greater than zero"} amount with no more than two decimal places.`);
    return amount.toFixed(2);
}

function datetime(value, label) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) throw couponError(`${label} must be a valid Manila date and time.`);
    const normalized = value.length === 16 ? `${value}:00` : value;
    const [date, time] = normalized.split("T");
    const [year, month, day] = date.split("-").map(Number);
    const [hour, minute, second] = time.split(":").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) throw couponError(`${label} must be a valid Manila date and time.`);
    return `${date} ${time}`;
}

function normalizeCouponInput(input = {}) {
    const code = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) throw couponError("Coupon code must be 2–40 characters using letters, numbers, hyphens, or underscores.");
    const discountType = input.discountType;
    if (!new Set(["percentage", "fixed"]).has(discountType)) throw couponError("Choose percentage or fixed discount type.");
    const discountValue = money(input.discountValue, "Discount value");
    if (discountType === "percentage" && Number(discountValue) > 100) throw couponError("Percentage discount cannot exceed 100%.");
    const minOrder = money(input.minOrder ?? 0, "Minimum order", { allowZero: true });
    const maxDiscount = discountType === "percentage" ? money(input.maxDiscount, "Maximum discount", { nullable: true }) : null;
    const maxUses = input.maxUses === null || input.maxUses === undefined || input.maxUses === "" ? null : Number(input.maxUses);
    if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 2147483647)) throw couponError("Maximum uses must be a positive whole number, or left blank for unlimited.");
    if (typeof input.isActive !== "boolean") throw couponError("Coupon status must be active or inactive.");
    const startDate = datetime(input.startDate, "Start date");
    const endDate = datetime(input.endDate, "Expiration date");
    if (startDate && endDate && endDate <= startDate) throw couponError("Expiration date must be later than the start date.");
    return { code, discountType, discountValue, minOrder, maxDiscount, maxUses, isActive: input.isActive ? 1 : 0, startDate, endDate };
}

function statusOf(coupon, now) {
    if (coupon.endDate && coupon.endDate < now) return "expired";
    if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) return "exhausted";
    if (coupon.startDate && coupon.startDate > now) return "scheduled";
    if (!coupon.isActive) return "inactive";
    return "active";
}

async function getManilaNow(connection = db) {
    const [rows] = await connection.query("SELECT DATE_FORMAT(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00'), '%Y-%m-%d %H:%i:%s') AS now_manila");
    return rows[0].now_manila;
}

function mapCoupon(row, now) {
    const coupon = { id: Number(row.coupon_id), code: row.code, discountType: row.discount_type, discountValue: Number(row.discount_value),
        minOrder: Number(row.min_order), maxDiscount: row.max_discount == null ? null : Number(row.max_discount), maxUses: row.max_uses == null ? null : Number(row.max_uses),
        usedCount: Number(row.used_count || 0), reservedCount: Number(row.reserved_count || 0), redeemedCount: Number(row.redeemed_count || 0),
        releasedCount: Number(row.released_count || 0), remainingUses: row.max_uses == null ? null : Math.max(Number(row.max_uses) - Number(row.used_count || 0), 0),
        isActive: Boolean(row.is_active), startDate: row.start_date, endDate: row.end_date };
    coupon.status = statusOf(coupon, now);
    return coupon;
}

async function listCoupons(filters = {}) {
    const search = typeof filters.search === "string" ? filters.search.trim() : "";
    if (search.length > 100) throw couponError("Search text must be 100 characters or fewer.");
    const statusFilter = filters.status || "all";
    if (!new Set(["all", "active", "inactive", "scheduled", "expired", "exhausted"]).has(statusFilter)) throw couponError("Choose a valid coupon status filter.");
    const sort = filters.sort || "newest";
    const orderBy = { code: "c.code ASC", newest: "c.coupon_id DESC", oldest: "c.coupon_id ASC", expiration: "c.end_date IS NULL,c.end_date ASC,c.code ASC", usage: "c.used_count DESC,c.code ASC" }[sort];
    if (!orderBy) throw couponError("Choose a valid coupon sort order.");
    const page = filters.page === undefined ? 1 : Number(filters.page), limit = filters.limit === undefined ? 20 : Number(filters.limit);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw couponError("Use a valid page and a page size between 1 and 50.");
    const hasDiscountCap = await couponSchema.hasDiscountCapColumn(db);
    const discountCapColumn = hasDiscountCap ? "c.max_discount" : "NULL AS max_discount";
    const now = await getManilaNow();
    const clauses = ["1=1"], params = [];
    if (search) { clauses.push("c.code LIKE ?"); params.push(`%${search.toUpperCase()}%`); }
    if (statusFilter !== "all") {
        const statusExpr = "CASE WHEN c.end_date IS NOT NULL AND c.end_date < ? THEN 'expired' WHEN c.max_uses IS NOT NULL AND COALESCE(c.used_count,0)>=c.max_uses THEN 'exhausted' WHEN c.start_date IS NOT NULL AND c.start_date > ? THEN 'scheduled' WHEN c.is_active=0 THEN 'inactive' ELSE 'active' END";
        clauses.push(`${statusExpr}=?`); params.push(now, now, statusFilter);
    }
    const where = clauses.join(" AND ");
    const [countRows] = await db.query(`SELECT COUNT(*) AS total FROM coupons c WHERE ${where}`, params);
    const [rows] = await db.query(`SELECT c.coupon_id,c.code,c.discount_type,c.discount_value,c.min_order,${discountCapColumn},DATE_FORMAT(c.start_date,'%Y-%m-%d %H:%i:%s') start_date,DATE_FORMAT(c.end_date,'%Y-%m-%d %H:%i:%s') end_date,c.max_uses,c.used_count,c.is_active,
        COALESCE(r.reserved_count,0) reserved_count,COALESCE(r.redeemed_count,0) redeemed_count,COALESCE(r.released_count,0) released_count
        FROM coupons c LEFT JOIN (SELECT coupon_id,SUM(redemption_status='RESERVED') reserved_count,SUM(redemption_status='REDEEMED') redeemed_count,SUM(redemption_status='RELEASED') released_count FROM coupon_redemptions GROUP BY coupon_id) r ON r.coupon_id=c.coupon_id
        WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    return { data: rows.map(row => mapCoupon(row, now)), pagination: { page, limit, total: Number(countRows[0].total), totalPages: Math.ceil(Number(countRows[0].total) / limit) } };
}

async function getCoupon(id, connection = db, lock = false) {
    if (!validId(id)) throw couponError("Invalid coupon ID.");
    const hasDiscountCap = await couponSchema.hasDiscountCapColumn(connection);
    const discountCapColumn = hasDiscountCap ? "max_discount" : "NULL AS max_discount";
    const [rows] = await connection.query(`SELECT coupon_id,code,discount_type,discount_value,min_order,${discountCapColumn},DATE_FORMAT(start_date,'%Y-%m-%d %H:%i:%s') start_date,DATE_FORMAT(end_date,'%Y-%m-%d %H:%i:%s') end_date,max_uses,used_count,is_active FROM coupons WHERE coupon_id=?${lock ? " FOR UPDATE" : ""}`, [id]);
    return rows[0] || null;
}

async function saveCoupon(input, id = null) {
    const value = normalizeCouponInput(input);
    await couponSchema.requireDiscountCapColumn(db);
    const connection = await db.getConnection();
    try {
        await beginPessimisticTransaction(connection);
        let current = null;
        if (id !== null) {
            current = await getCoupon(id, connection, true);
            if (!current) throw couponError("Coupon not found.", 404, "COUPON_NOT_FOUND");
        }
        const [duplicates] = await connection.query("SELECT coupon_id FROM coupons WHERE UPPER(code)=? AND coupon_id<>? LIMIT 1 FOR UPDATE", [value.code, id || 0]);
        if (duplicates.length) throw couponError("A coupon with this code already exists.", 409, "DUPLICATE_COUPON_CODE");
        let couponId = id;
        if (current) {
            await connection.query(`UPDATE coupons SET code=?,discount_type=?,discount_value=?,min_order=?,max_discount=?,start_date=?,end_date=?,max_uses=?,is_active=? WHERE coupon_id=?`,
                [value.code, value.discountType, value.discountValue, value.minOrder, value.maxDiscount, value.startDate, value.endDate, value.maxUses, value.isActive, id]);
        } else {
            const [result] = await connection.query(`INSERT INTO coupons(code,discount_type,discount_value,min_order,max_discount,start_date,end_date,max_uses,used_count,is_active) VALUES(?,?,?,?,?,?,?,?,0,?)`,
                [value.code, value.discountType, value.discountValue, value.minOrder, value.maxDiscount, value.startDate, value.endDate, value.maxUses, value.isActive]);
            couponId = result.insertId;
        }
        await connection.commit();
        return couponId;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
}

async function setCouponStatus(id, isActive) {
    if (!validId(id)) throw couponError("Invalid coupon ID.");
    if (typeof isActive !== "boolean") throw couponError("Status must be active or inactive.");
    const connection = await db.getConnection();
    try {
        await beginPessimisticTransaction(connection);
        const row = await getCoupon(id, connection, true);
        if (!row) throw couponError("Coupon not found.", 404, "COUPON_NOT_FOUND");
        if (isActive) {
            const state = statusOf({ startDate: row.start_date, endDate: row.end_date, maxUses: row.max_uses == null ? null : Number(row.max_uses),
                usedCount: Number(row.used_count || 0), isActive: true }, await getManilaNow(connection));
            if (state === "expired" || state === "exhausted") throw couponError(`This coupon cannot be activated while it is ${state}. Edit its settings first.`, 409, "COUPON_NOT_ACTIVATABLE");
        }
        await connection.query("UPDATE coupons SET is_active=? WHERE coupon_id=?", [isActive ? 1 : 0, id]);
        await connection.commit();
        return { id: Number(id), isActive };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
}

async function listRedemptions(id, filters = {}) {
    if (!validId(id)) throw couponError("Invalid coupon ID.");
    const coupon = await getCoupon(id);
    if (!coupon) throw couponError("Coupon not found.", 404, "COUPON_NOT_FOUND");
    const status = filters.status || "all";
    if (!new Set(["all", "RESERVED", "REDEEMED", "RELEASED"]).has(status)) throw couponError("Choose a valid redemption status.");
    const page = filters.page === undefined ? 1 : Number(filters.page), limit = filters.limit === undefined ? 20 : Number(filters.limit);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw couponError("Use a valid page and a page size between 1 and 50.");
    const statusSql = status === "all" ? "" : " AND cr.redemption_status=?";
    const params = status === "all" ? [id] : [id, status];
    const [count] = await db.query(`SELECT COUNT(*) AS total FROM coupon_redemptions cr WHERE cr.coupon_id=?${statusSql}`, params);
    const [rows] = await db.query(`SELECT cr.redemption_id,cr.redemption_status,DATE_FORMAT(cr.updated_at,'%Y-%m-%d %H:%i:%s') AS event_at,o.order_number,o.customer_name,o.discount_amount
        FROM coupon_redemptions cr LEFT JOIN orders o ON o.order_id=cr.order_id WHERE cr.coupon_id=?${statusSql} ORDER BY cr.redemption_id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    return { couponCode: coupon.code, data: rows.map(row => ({ id: Number(row.redemption_id), status: row.redemption_status, eventAt: row.event_at,
        orderNumber: row.order_number, customerName: row.customer_name, discountAmount: row.discount_amount == null ? null : Number(row.discount_amount) })),
        pagination: { page, limit, total: Number(count[0].total), totalPages: Math.ceil(Number(count[0].total) / limit) } };
}

module.exports = { normalizeCouponInput, statusOf, listCoupons, getCoupon, getManilaNow, saveCoupon, setCouponStatus, listRedemptions, couponError };
