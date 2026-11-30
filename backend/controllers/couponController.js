
const couponModel = require("../models/couponModel");

// POST /api/coupons/validate
async function validateCoupon(req, res) {
    try {
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ success: false, message: "Provide a valid coupon request." });
        }
        const { code, subtotal } = req.body;

        // Basic input validation
        if (!code || typeof code !== "string" || !code.trim() || code.trim().length > 40) {
            return res.status(400).json({
                success: false,
                message: "Please enter a coupon code."
            });
        }

        if (
            !((typeof subtotal === "number" && Number.isFinite(subtotal)) ||
                (typeof subtotal === "string" && /^\d+(\.\d{1,2})?$/.test(subtotal.trim()))) ||
            Number(subtotal) <= 0 || Number(subtotal) > 99999999.99
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid order subtotal."
            });
        }

        const result = await couponModel.validateCoupon(
            code.trim(),
            Number(subtotal)
        );

        return res.status(200).json({
            success: true,
            message: "Coupon applied successfully!",
            data: result
        });

    } catch (error) {
        if (!error.statusCode) console.error("Coupon validation failed:", error.code || "database error");
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode === 400 ? error.message : "Unable to validate coupon right now."
        });
    }
}

module.exports = {
    validateCoupon
};
