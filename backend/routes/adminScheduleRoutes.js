const express = require("express");
const { requireAdmin } = require("../middleware/requireAdmin");
const controller = require("../controllers/scheduleController");

const router = express.Router();
router.use(requireAdmin);
router.get("/", controller.getAdminSchedule);
router.put("/weekly", controller.updateWeekly);
router.get("/exceptions", controller.getExceptions);
router.post("/exceptions", controller.createException);
router.put("/exceptions/:id", controller.updateException);
router.delete("/exceptions/:id", controller.deleteException);
router.get("/preview", controller.previewSchedule);

module.exports = router;
