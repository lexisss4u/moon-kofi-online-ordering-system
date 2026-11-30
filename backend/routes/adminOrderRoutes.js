const express = require("express");
const controller = require("../controllers/adminOrderController");
const { requireAdmin } = require("../middleware/requireAdmin");

const router = express.Router();
router.use(requireAdmin);
router.get("/", controller.listOrders);
router.get("/:id", controller.getOrder);
router.patch("/:id/status", controller.updateStatus);
router.patch("/:id/payment", controller.confirmPayment);

module.exports = router;
