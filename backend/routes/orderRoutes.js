
const express = require("express");
const router = express.Router();

const orderController = require("../controllers/orderController");

// Create a new customer order
router.post("/", orderController.createOrder);

module.exports = router;
