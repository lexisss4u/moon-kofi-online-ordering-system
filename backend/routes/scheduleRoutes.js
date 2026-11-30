
const express = require("express");
const router = express.Router();

const scheduleController = require("../controllers/scheduleController");

// Get available pickup schedules
// Example: GET /api/schedules/available?startDate=2026-11-09&days=7
router.get(
  "/available",
  scheduleController.getAvailableSchedules
);

module.exports = router;
