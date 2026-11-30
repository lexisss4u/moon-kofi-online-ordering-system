const express = require("express");
const { requireAdmin } = require("../middleware/requireAdmin");
const controller = require("../controllers/adminMenuController");

const router = express.Router();
router.use(requireAdmin);
router.get("/products", controller.listProducts);
router.post("/products", controller.createProduct);
router.get("/products/:id", controller.getProduct);
router.put("/products/:id", controller.updateProduct);
router.patch("/products/:id/availability", controller.setAvailability);
router.patch("/products/:id/archive", controller.archiveProduct);
router.post("/images", controller.uploadProductImage);
router.get("/categories", controller.listCategories);
router.post("/categories", controller.createCategory);
router.put("/categories/:id", controller.updateCategory);
router.get("/sugar-options", controller.listSugarOptions);
router.post("/sugar-options", controller.createSugarOption);
router.put("/sugar-options/:id", controller.updateSugarOption);
router.get("/addons", controller.listAddons);
router.post("/addons", controller.createAddon);
router.put("/addons/:id", controller.updateAddon);

module.exports = router;
