const coupons = require("../models/adminCouponModel");

function sendError(res, error, fallback) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    if (["ER_DUP_ENTRY", "1062"].includes(String(error.code))) return res.status(409).json({ success: false, code: "DUPLICATE_COUPON_CODE", message: "A coupon with this code already exists." });
    console.error(`${fallback}:`, error.code || "request failed");
    return res.status(500).json({ success: false, message: fallback });
}

function endpoint(action, fallback, status = 200) {
    return async (req, res) => {
        try { return res.status(status).json({ success: true, data: await action(req) }); }
        catch (error) { return sendError(res, error, fallback); }
    };
}

const listCoupons = endpoint(req => coupons.listCoupons(req.query), "Unable to retrieve coupons.");
const getCoupon = endpoint(async req => {
    const coupon = await coupons.getCoupon(req.params.id);
    if (!coupon) throw coupons.couponError("Coupon not found.", 404, "COUPON_NOT_FOUND");
    const now = await coupons.getManilaNow();
    const mapped = { id: Number(coupon.coupon_id), code: coupon.code, discountType: coupon.discount_type,
        discountValue: Number(coupon.discount_value), minOrder: Number(coupon.min_order), maxDiscount: coupon.max_discount == null ? null : Number(coupon.max_discount),
        maxUses: coupon.max_uses == null ? null : Number(coupon.max_uses), usedCount: Number(coupon.used_count || 0),
        isActive: Boolean(coupon.is_active), startDate: coupon.start_date, endDate: coupon.end_date };
    mapped.status = coupons.statusOf(mapped, now);
    return mapped;
}, "Unable to retrieve coupon.");
const createCoupon = endpoint(async req => ({ id: await coupons.saveCoupon(req.body) }), "Unable to create coupon.", 201);
const updateCoupon = endpoint(async req => ({ id: await coupons.saveCoupon(req.body, req.params.id) }), "Unable to update coupon.");
const setStatus = endpoint(req => coupons.setCouponStatus(req.params.id, req.body?.isActive), "Unable to update coupon status.");
const listRedemptions = endpoint(req => coupons.listRedemptions(req.params.id, req.query), "Unable to retrieve redemption history.");

module.exports = { listCoupons, getCoupon, createCoupon, updateCoupon, setStatus, listRedemptions };
