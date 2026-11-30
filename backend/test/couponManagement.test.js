const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeCouponInput, statusOf } = require("../models/adminCouponModel");
const { calculateCoupon } = require("../models/couponModel");

test("coupon inputs normalize codes and validate discounts and Manila date ranges", () => {
    const coupon = normalizeCouponInput({ code: " moon-10 ", discountType: "percentage", discountValue: 10, minOrder: "100.00", maxDiscount: 25,
        maxUses: 20, startDate: "2026-12-01T09:00", endDate: "2026-12-31T23:00", isActive: true });
    assert.equal(coupon.code, "MOON-10");
    assert.equal(coupon.maxDiscount, "25.00");
    assert.equal(coupon.startDate, "2026-12-01 09:00:00");
    assert.throws(() => normalizeCouponInput({ code: "X", discountType: "percentage", discountValue: 101, isActive: true }), /2–40 characters/);
    assert.throws(() => normalizeCouponInput({ code: "X1", discountType: "percentage", discountValue: 101, isActive: true }), /cannot exceed 100/);
    assert.throws(() => normalizeCouponInput({ code: "X1", discountType: "fixed", discountValue: 5, startDate: "2026-12-02T10:00", endDate: "2026-12-02T10:00", isActive: true }), /later than the start date/);
    assert.throws(() => normalizeCouponInput({ code: "BAD CODE", discountType: "fixed", discountValue: 5, isActive: true }), /2–40 characters/);
});

test("coupon status respects expiry, usage limits, scheduled, inactive, and active states", () => {
    const base = { startDate: null, endDate: null, maxUses: 10, usedCount: 2, isActive: true };
    const now = "2026-12-15 12:00:00";
    assert.equal(statusOf({ ...base, endDate: "2026-12-15 11:59:00" }, now), "expired");
    assert.equal(statusOf({ ...base, usedCount: 10 }, now), "exhausted");
    assert.equal(statusOf({ ...base, startDate: "2026-12-20 00:00:00" }, now), "scheduled");
    assert.equal(statusOf({ ...base, isActive: false }, now), "inactive");
    assert.equal(statusOf(base, now), "active");
});

test("coupon discount calculation applies percentage caps and never makes totals negative", () => {
    const percentage = calculateCoupon({ coupon_id: 2, code: "CAP25", discount_type: "percentage", discount_value: 50,
        max_discount: 25, min_order: 0, max_uses: null, used_count: 0, is_active: 1, has_started: 1, has_not_expired: 1 }, 100);
    assert.equal(percentage.discountAmount, 25);
    assert.equal(percentage.total, 75);
    const fixed = calculateCoupon({ coupon_id: 3, code: "FIXED", discount_type: "fixed", discount_value: 500,
        max_discount: null, min_order: 0, max_uses: null, used_count: 0, is_active: 1, has_started: 1, has_not_expired: 1 }, 100);
    assert.equal(fixed.discountAmount, 100);
    assert.equal(fixed.total, 0);
    assert.throws(() => calculateCoupon({ is_active: 0 }, 100), /inactive/);
});
