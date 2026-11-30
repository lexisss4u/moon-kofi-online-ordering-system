const express = require("express");
const { requireAdmin } = require("../middleware/requireAdmin");
const controller = require("../controllers/adminCouponController");

const router = express.Router();
router.use(requireAdmin);
router.get("/", controller.listCoupons);
router.post("/", controller.createCoupon);
router.get("/:id/redemptions", controller.listRedemptions);
router.get("/:id", controller.getCoupon);
router.put("/:id", controller.updateCoupon);
router.patch("/:id/status", controller.setStatus);

module.exports = router;
