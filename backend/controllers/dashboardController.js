const dashboardModel = require("../models/dashboardModel");

async function getDashboard(req, res) {
    try {
        const data = await dashboardModel.getDashboard();
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("Dashboard query failed:", error.code || "database error");
        return res.status(500).json({
            success: false,
            message: "Unable to load dashboard information right now."
        });
    }
}

module.exports = { getDashboard };
