const pool = require("../config/db");
const couponSchema = require("./couponSchema");

function couponValidationError(message, code = "INVALID_COUPON") {
    return Object.assign(new Error(message), { statusCode: 400, code });
}

async function getCouponByCode(code, connection = pool) {
    const hasDiscountCap = await couponSchema.hasDiscountCapColumn(connection);
    const [rows] = await connection.query(`SELECT coupon_id,code,discount_type,discount_value,min_order,${hasDiscountCap ? "max_discount" : "NULL AS max_discount"},start_date,end_date,max_uses,used_count,is_active,
        (start_date IS NULL OR start_date<=CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','+08:00')) AS has_started,
        (end_date IS NULL OR end_date>=CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','+08:00')) AS has_not_expired
        FROM coupons WHERE UPPER(code)=UPPER(?) LIMIT 1`, [code.trim()]);
    return rows[0] || null;
}

function calculateCoupon(coupon, subtotal) {
    if (!coupon) throw couponValidationError("Invalid coupon code.");
    if (!Number(coupon.is_active)) throw couponValidationError("This coupon is currently inactive.");
    if (!Number(coupon.has_started)) throw couponValidationError("This coupon is not yet available.");
    if (!Number(coupon.has_not_expired)) throw couponValidationError("This coupon has expired.");
    if (coupon.max_uses !== null && Number(coupon.used_count) >= Number(coupon.max_uses)) throw couponValidationError("This coupon has reached its usage limit.");
    const orderSubtotal = Number(subtotal);
    if (!Number.isFinite(orderSubtotal) || orderSubtotal <= 0) throw couponValidationError("Invalid order subtotal.");
    if (orderSubtotal < Number(coupon.min_order)) throw couponValidationError(`Minimum order of ₱${Number(coupon.min_order).toFixed(2)} required.`);
    let discountAmount;
    if (coupon.discount_type === "percentage") {
        discountAmount = orderSubtotal * (Number(coupon.discount_value) / 100);
        if (coupon.max_discount !== null && coupon.max_discount !== undefined) discountAmount = Math.min(discountAmount, Number(coupon.max_discount));
    } else if (coupon.discount_type === "fixed") discountAmount = Number(coupon.discount_value);
    else throw couponValidationError("Unsupported coupon discount type.");
    discountAmount = Number(Math.min(discountAmount, orderSubtotal).toFixed(2));
    return { couponId: coupon.coupon_id, code: coupon.code, discountType: coupon.discount_type, discountValue: Number(coupon.discount_value),
        subtotal: orderSubtotal, discountAmount, total: Number((orderSubtotal - discountAmount).toFixed(2)) };
}

async function validateCoupon(code, subtotal) {
    return calculateCoupon(await getCouponByCode(code), subtotal);
}

module.exports = { getCouponByCode, calculateCoupon, validateCoupon };
