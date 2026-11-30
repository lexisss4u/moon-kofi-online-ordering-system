const menu = require("../models/menuManagementModel");
const images = require("../services/productImageStorage");
const db = require("../config/db");
const { requireMenuManagementSchema } = require("../models/menuSchema");

function sendError(res, error, fallback) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    if (["ER_DUP_ENTRY", "1062"].includes(String(error.code))) return res.status(409).json({ success: false, code: "DUPLICATE_MENU_VALUE", message: "That name or menu value is already in use." });
    console.error(`${fallback}:`, error.code || "request failed");
    return res.status(500).json({ success: false, message: fallback });
}

function endpoint(action, fallback, status = 200) {
    return async (req, res) => {
        try {
            await requireMenuManagementSchema(db);
            return res.status(status).json({ success: true, data: await action(req) });
        }
        catch (error) { return sendError(res, error, fallback); }
    };
}

const listProducts = endpoint(req => menu.listProducts(req.query), "Unable to retrieve products.");
const getProduct = endpoint(async req => {
    const data = await menu.getProduct(req.params.id);
    if (!data) { const error = new Error("Product not found."); error.statusCode = 404; error.code = "PRODUCT_NOT_FOUND"; throw error; }
    return data;
}, "Unable to retrieve product.");
const createProduct = endpoint(async req => {
    const result = await menu.saveProduct(req.body);
    return { product: await menu.getProduct(result.id) };
}, "Unable to create product.", 201);
const updateProduct = endpoint(async req => {
    const result = await menu.saveProduct(req.body, req.params.id);
    if (result.replacedImageUrl) {
        try { await images.deleteManagedImage(result.replacedImageUrl); }
        catch (error) { console.error("Old product image cleanup failed:", error.code || "storage error"); }
    }
    return { product: await menu.getProduct(result.id) };
}, "Unable to update product.");
const setAvailability = endpoint(async req => {
    await menu.setAvailability(req.params.id, req.body?.soldOut);
    return { id: Number(req.params.id), soldOut: req.body.soldOut };
}, "Unable to update product availability.");
const archiveProduct = endpoint(async req => {
    await menu.archiveProduct(req.params.id);
    return { id: Number(req.params.id), archived: true };
}, "Unable to archive product.");

const listCategories = endpoint(() => menu.listCategories(), "Unable to retrieve categories.");
const createCategory = endpoint(req => menu.saveCategory(req.body), "Unable to create category.", 201);
const updateCategory = endpoint(req => menu.saveCategory(req.body, req.params.id), "Unable to update category.");
const listSugarOptions = endpoint(() => menu.listSugarOptions(), "Unable to retrieve sugar options.");
const createSugarOption = endpoint(req => menu.saveSugarOption(req.body), "Unable to create sugar option.", 201);
const updateSugarOption = endpoint(req => menu.saveSugarOption(req.body, req.params.id), "Unable to update sugar option.");
const listAddons = endpoint(() => menu.listAddons(), "Unable to retrieve add-ons.");
const createAddon = endpoint(req => menu.saveAddon(req.body), "Unable to create add-on.", 201);
const updateAddon = endpoint(req => menu.saveAddon(req.body, req.params.id), "Unable to update add-on.");
const uploadProductImage = endpoint(req => images.uploadProductImage(req.body || {}), "Unable to upload product image.", 201);

module.exports = { listProducts, getProduct, createProduct, updateProduct, setAvailability, archiveProduct,
    listCategories, createCategory, updateCategory, listSugarOptions, createSugarOption, updateSugarOption,
    listAddons, createAddon, updateAddon, uploadProductImage };
