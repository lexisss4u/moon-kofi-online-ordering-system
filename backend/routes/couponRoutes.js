
const express = require("express");
const router = express.Router();

const couponController = require("../controllers/couponController");

// Validate a coupon code.
router.post("/validate", couponController.validateCoupon);

module.exports = router;
