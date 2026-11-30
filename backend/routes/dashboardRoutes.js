const express = require("express");
const controller = require("../controllers/dashboardController");
const { requireAdmin } = require("../middleware/requireAdmin");

const router = express.Router();
router.get("/", requireAdmin, controller.getDashboard);

module.exports = router;
