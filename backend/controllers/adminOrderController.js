const orderModel = require("../models/orderManagementModel");

function validId(value) {
    return typeof value === "string" && /^\d{1,20}$/.test(value) && !/^0+$/.test(value);
}

function respondError(res, error, fallback) {
    if (error.statusCode) {
        return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    }
    if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "1213", "1205"].includes(String(error.code))) {
        return res.status(409).json({ success: false, code: "CONCURRENT_MODIFICATION", message: "Another order update is in progress. Refresh and try again." });
    }
    console.error(`${fallback}:`, error.code || "database error");
    return res.status(500).json({ success: false, message: fallback });
}

async function listOrders(req, res) {
    try {
        const result = await orderModel.listOrders(req.query);
        res.setHeader("Cache-Control", "no-store");
        return res.json({ success: true, data: result });
    } catch (error) {
        return respondError(res, error, "Unable to retrieve orders right now.");
    }
}

async function getOrder(req, res) {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid order ID." });
    try {
        const result = await orderModel.getOrderDetails(req.params.id);
        if (!result) return res.status(404).json({ success: false, message: "Order not found." });
        res.setHeader("Cache-Control", "no-store");
        return res.json({ success: true, data: result });
    } catch (error) {
        return respondError(res, error, "Unable to retrieve order details right now.");
    }
}

async function updateStatus(req, res) {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid order ID." });
    const { status } = req.body || {};
    if (typeof status !== "string" || !orderModel.ORDER_STATUSES.includes(status)) {
        return res.status(400).json({ success: false, message: "Select a valid order status." });
    }
    try {
        const result = await orderModel.updateOrderStatus(req.params.id, status, req.admin.username);
        return res.json({ success: true, data: result });
    } catch (error) {
        return respondError(res, error, "Unable to update this order right now.");
    }
}

async function confirmPayment(req, res) {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid order ID." });
    try {
        const result = await orderModel.confirmPayment(req.params.id, req.admin.username);
        return res.json({ success: true, data: result });
    } catch (error) {
        return respondError(res, error, "Unable to confirm payment right now.");
    }
}

module.exports = { listOrders, getOrder, updateStatus, confirmPayment };
