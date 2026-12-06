
const orderModel = require("../models/orderModel");
const scheduleRules = require("../utils/scheduleRules");

async function createOrder(req, res) {
    try {
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ success: false, message: "Provide a valid order request." });
        }
        const {
            customerName,
            contactNumber,
            customerNotes,
            pickupDate,
            pickupStartTime,
            couponCode,
            items
        } = req.body;

        // Validate customer name
        if (
            !customerName ||
            typeof customerName !== "string" ||
            customerName.trim().length < 2 ||
            customerName.trim().length > 150
        ) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid customer name."
            });
        }

        // Validate Philippine mobile number
        const phonePattern = /^(09\d{9}|\+639\d{9})$/;

        if (
            !contactNumber ||
            typeof contactNumber !== "string" ||
            !phonePattern.test(contactNumber.trim())
        ) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid Philippine mobile number."
            });
        }

        // Validate pickup date
        if (
            !scheduleRules.isValidDate(pickupDate)
        ) {
            return res.status(400).json({
                success: false,
                message: "Please select a valid pickup date."
            });
        }

        // Validate pickup time
        if (
            !pickupStartTime ||
            !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(pickupStartTime)
        ) {
            return res.status(400).json({
                success: false,
                message: "Please select a valid pickup time."
            });
        }

        // Validate cart items
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Your cart is empty."
            });
        }

        if (items.length > 50) {
            return res.status(400).json({
                success: false,
                message: "Your order contains too many items."
            });
        }

        if (typeof customerNotes !== "undefined" && typeof customerNotes !== "string") {
            return res.status(400).json({ success: false, message: "Order instructions must be text." });
        }
        if (typeof couponCode !== "undefined" && couponCode !== null &&
            (typeof couponCode !== "string" || couponCode.trim().length > 40)) {
            return res.status(400).json({ success: false, message: "Please enter a valid coupon code." });
        }
        for (const item of items) {
            if (!item || typeof item !== "object" || Array.isArray(item) ||
                !Number.isSafeInteger(Number(item.itemId)) || Number(item.itemId) < 1 ||
                typeof item.size !== "string" || item.size.length > 50 ||
                !new Set(["hot", "iced"]).has(item.temperature) ||
                typeof item.sugar !== "string" || item.sugar.length > 100 ||
                (item.notes != null && typeof item.notes !== "string") ||
                (item.addons != null && (!Array.isArray(item.addons) || item.addons.length > 50 || item.addons.some(addon => {
                    const addonId = typeof addon === "number" ? addon :
                        addon && typeof addon === "object" && !Array.isArray(addon) ? addon.addonId : NaN;
                    return !Number.isSafeInteger(Number(addonId)) || Number(addonId) < 1;
                })))) {
                return res.status(400).json({ success: false, message: "One or more order items are invalid." });
            }
        }

        // Prepare validated order information
        const orderData = {
            customerName: customerName.trim(),
            contactNumber: contactNumber.trim(),
            customerNotes:
                typeof customerNotes === "string"
                    ? customerNotes.trim()
                    : "",
            pickupDate,
            pickupStartTime,
            couponCode:
                typeof couponCode === "string"
                    ? couponCode.trim()
                    : null,
            items
        };

        // Create the order using the database model
        const result = await orderModel.createOrder(orderData);

        return res.status(201).json({
            success: true,
            message: "Your order has been placed successfully.",
            data: result
        });

    } catch (error) {
        console.error("Create order failed:", error.code || "request or database error");

        // Handle expected order validation and availability errors
        const clientErrors = [
            "not available",
            "sold out",
            "invalid",
            "not found",
            "no longer available",
            "capacity",
            "quantity",
            "pickup slot",
            "temperature",
            "sugar",
            "add-on",
            "addon",
            "schedule",
            "closed",
            "passed"
        ];

        const errorMessage = error.message || "";

        const isClientError = !error.code && clientErrors.some(term =>
            errorMessage.toLowerCase().includes(term)
        );

        return res.status(isClientError ? 400 : 500).json({
            success: false,
            message: isClientError
                ? errorMessage
                : "Something went wrong while placing your order. Please try again."
        });
    }
}

module.exports = {
    createOrder
};
