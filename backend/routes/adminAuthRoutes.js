const express = require("express");
const controller = require("../controllers/adminAuthController");
const { requireAdmin } = require("../middleware/requireAdmin");
const { trustedOrigin } = require("../middleware/requestSecurity");

const router = express.Router();
router.post("/login", trustedOrigin, controller.login);
router.post("/logout", trustedOrigin, controller.logout);
router.get("/me", requireAdmin, controller.currentAdmin);

module.exports = router;
