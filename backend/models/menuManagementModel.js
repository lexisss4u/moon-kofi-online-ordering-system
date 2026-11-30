const db = require("../config/db");
const { beginPessimisticTransaction } = require("../utils/transactions");

function menuError(message, statusCode = 400, code = "INVALID_MENU_INPUT") {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
}

function validId(value) {
    return /^\d{1,10}$/.test(String(value)) && Number(value) > 0;
}

function validPrice(value, label = "Price") {
    if (!(typeof value === "number" || (typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())))) throw menuError(`${label} must be a valid non-negative amount.`);
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > 99999999.99 || Math.abs(number * 100 - Math.round(number * 100)) > 1e-8) {
        throw menuError(`${label} must be a non-negative amount with no more than two decimal places.`);
    }
    return number.toFixed(2);
}

function validateName(value, label, max = 100) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw menuError(`${label} is required and must be ${max} characters or fewer.`);
    return value.trim();
}

function validateBool(value, label) {
    if (typeof value !== "boolean") throw menuError(`${label} must be true or false.`);
    return value ? 1 : 0;
}

function validateList(value, label) {
    if (!Array.isArray(value)) throw menuError(`${label} must be a list.`);
    return value;
}

function validateSizes(input) {
    const sizes = validateList(input, "Sizes").map(size => ({
        name: validateName(size?.name, "Size name", 50),
        price: validPrice(size?.price, "Size price")
    }));
    if (!sizes.length) throw menuError("Add at least one size and price.");
    if (sizes.length > 20) throw menuError("A product can have at most 20 sizes.");
    if (new Set(sizes.map(size => size.name.toLowerCase())).size !== sizes.length) throw menuError("Each size can only be added once.");
    return sizes;
}

function validateAddonIds(value) {
    const ids = validateList(value, "Add-ons").map(Number);
    if (ids.length > 50) throw menuError("A product can have at most 50 add-ons.");
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) throw menuError("Select valid, unique add-ons.");
    return ids;
}

function validateRules(value) {
    const rules = validateList(value, "Size and temperature rules").map(rule => {
        const sizeName = validateName(rule?.size, "Size name", 50);
        const temperature = String(rule?.temperature || "").trim().toLowerCase();
        if (!new Set(["hot", "iced"]).has(temperature)) throw menuError("Temperature must be hot or iced.");
        return { sizeName, temperature };
    });
    if (rules.length > 100) throw menuError("A category can have at most 100 size and temperature rules.");
    const keys = rules.map(rule => `${rule.sizeName.toLowerCase()}|${rule.temperature}`);
    if (new Set(keys).size !== keys.length) throw menuError("Each size and temperature pair can only be added once.");
    return rules;
}

async function readProductExtras(connection, ids) {
    if (!ids.length) return { sizes: {}, addons: {}, rules: {} };
    const [sizes] = await connection.query(`SELECT item_id,size_name,price FROM item_sizes WHERE item_id IN (?) ORDER BY size_id`, [ids]);
    const [addons] = await connection.query(`SELECT item_id,addon_id FROM item_addons WHERE item_id IN (?) ORDER BY addon_id`, [ids]);
    const [rules] = await connection.query(`SELECT m.item_id,r.size_name,r.temperature FROM menu_items m JOIN category_size_temperatures r ON r.category_id=m.category_id WHERE m.item_id IN (?) ORDER BY r.size_name,r.temperature`, [ids]);
    const sizeMap = {}, addonMap = {}, ruleMap = {};
    for (const row of sizes) (sizeMap[row.item_id] ||= []).push({ name: row.size_name, price: Number(row.price) });
    for (const row of addons) (addonMap[row.item_id] ||= []).push(Number(row.addon_id));
    for (const row of rules) (ruleMap[row.item_id] ||= []).push({ size: row.size_name, temperature: row.temperature });
    return { sizes: sizeMap, addons: addonMap, rules: ruleMap };
}

async function listProducts(filters = {}) {
    const search = typeof filters.search === "string" ? filters.search.trim() : "";
    if (search.length > 100) throw menuError("Search text must be 100 characters or fewer.");
    const categoryId = filters.categoryId ? Number(filters.categoryId) : null;
    if (categoryId !== null && (!Number.isSafeInteger(categoryId) || categoryId < 1)) throw menuError("Select a valid category.");
    const availability = filters.availability || "all";
    if (!new Set(["all", "available", "sold_out", "archived"]).has(availability)) throw menuError("Select a valid availability filter.");
    const rawPage = filters.page === undefined ? 1 : Number(filters.page);
    const rawLimit = filters.limit === undefined ? 20 : Number(filters.limit);
    if (!Number.isSafeInteger(rawPage) || rawPage < 1) throw menuError("Page must be a positive integer.");
    if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) throw menuError("Limit must be between 1 and 50.");
    const page = rawPage;
    const limit = rawLimit;
    const sort = filters.sort || "name";
    const orderBy = { name: "m.item_name ASC", newest: "m.item_id DESC", oldest: "m.item_id ASC", category: "c.sort_order ASC,m.item_name ASC" }[sort];
    if (!orderBy) throw menuError("Select a valid product sort order.");
    const clauses = ["1=1"], params = [];
    if (search) { clauses.push("(m.item_name LIKE ? OR m.description LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
    if (categoryId) { clauses.push("m.category_id=?"); params.push(categoryId); }
    if (availability === "available") clauses.push("m.is_available=1 AND m.is_sold_out=0");
    else if (availability === "sold_out") clauses.push("m.is_available=1 AND m.is_sold_out=1");
    else if (availability === "archived") clauses.push("m.is_available=0");
    const where = clauses.join(" AND ");
    const [count] = await db.query(`SELECT COUNT(*) total FROM menu_items m WHERE ${where}`, params);
    const [rows] = await db.query(`SELECT m.item_id,m.item_name,m.description,m.image_url,m.badge,m.is_sold_out,m.is_available,m.addons_configured,m.category_id,c.category_name
        FROM menu_items m LEFT JOIN categories c ON c.category_id=m.category_id WHERE ${where}
        ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    const extras = await readProductExtras(db, rows.map(row => row.item_id));
    return {
        data: rows.map(row => ({ id: Number(row.item_id), name: row.item_name, description: row.description || "", imageUrl: row.image_url,
            badge: row.badge || "", soldOut: Boolean(row.is_sold_out), available: Boolean(row.is_available), categoryId: Number(row.category_id), categoryName: row.category_name,
            sizes: extras.sizes[row.item_id] || [], addonIds: extras.addons[row.item_id] || [], addonsConfigured: Boolean(row.addons_configured), allowedSizeTemperatures: extras.rules[row.item_id] || [] })),
        pagination: { page, limit, total: Number(count[0].total), totalPages: Math.ceil(Number(count[0].total) / limit) }
    };
}

async function getProduct(id) {
    if (!validId(id)) throw menuError("Invalid product ID.");
    const [rows] = await db.query(`SELECT m.item_id,m.item_name,m.description,m.image_url,m.badge,m.is_sold_out,m.is_available,m.addons_configured,m.category_id,c.category_name
        FROM menu_items m LEFT JOIN categories c ON c.category_id=m.category_id WHERE m.item_id=?`, [id]);
    if (!rows.length) return null;
    const extras = await readProductExtras(db, [rows[0].item_id]);
    const row = rows[0];
    return { id: Number(row.item_id), name: row.item_name, description: row.description || "", imageUrl: row.image_url,
        badge: row.badge || "", soldOut: Boolean(row.is_sold_out), available: Boolean(row.is_available), categoryId: Number(row.category_id), categoryName: row.category_name,
        sizes: extras.sizes[row.item_id] || [], addonIds: extras.addons[row.item_id] || [], addonsConfigured: Boolean(row.addons_configured), allowedSizeTemperatures: extras.rules[row.item_id] || [] };
}

async function saveProduct(input = {}, id = null) {
    const name = validateName(input?.name, "Product name", 150);
    if (input.description != null && typeof input.description !== "string") throw menuError("Description must be text.");
    const description = input.description == null ? null : input.description.trim();
    if (description && description.length > 5000) throw menuError("Description must be 5,000 characters or fewer.");
    const categoryId = Number(input.categoryId);
    if (!Number.isSafeInteger(categoryId) || categoryId < 1) throw menuError("Select a valid category.");
    const sizes = validateSizes(input.sizes);
    const addonIds = validateAddonIds(input.addonIds || []);
    const badge = input.badge || null;
    if (badge && !new Set(["best_seller", "must_try"]).has(badge)) throw menuError("Select a valid product badge.");
    const available = input.available === undefined ? true : Boolean(validateBool(input.available, "Availability"));
    const soldOut = input.soldOut === undefined ? false : Boolean(validateBool(input.soldOut, "Sold out"));
    const imageUrl = input.imageUrl || null;
    if (imageUrl && (typeof imageUrl !== "string" || imageUrl.length > 500 || !/^https:\/\//i.test(imageUrl))) throw menuError("Product image must be an HTTPS URL.");
    if (id !== null && !validId(id)) throw menuError("Invalid product ID.");
    const connection = await db.getConnection();
    let oldImageUrl = null;
    try {
        await beginPessimisticTransaction(connection);
        const [category] = await connection.query("SELECT category_id FROM categories WHERE category_id=?", [categoryId]);
        if (!category.length) throw menuError("The selected category does not exist.", 404, "CATEGORY_NOT_FOUND");
        const [categoryRules] = await connection.query("SELECT size_name FROM category_size_temperatures WHERE category_id=?", [categoryId]);
        const allowedSizes = new Set(categoryRules.map(rule => rule.size_name.toLowerCase()));
        if (!categoryRules.length || sizes.some(size => !allowedSizes.has(size.name.toLowerCase()))) throw menuError("Every product size must have an allowed temperature in the selected category.");
        if (addonIds.length) {
            const [addons] = await connection.query("SELECT addon_id FROM addons WHERE addon_id IN (?)", [addonIds]);
            if (addons.length !== addonIds.length) throw menuError("One or more selected add-ons no longer exist.");
        }
        let itemId = id;
        if (id === null) {
            const minPrice = Math.min(...sizes.map(size => Number(size.price)));
            const [result] = await connection.query(`INSERT INTO menu_items(category_id,item_name,description,base_price,image_url,badge,is_sold_out,is_available,addons_configured)
                VALUES(?,?,?,?,?,?,?,?,1)`, [categoryId, name, description, minPrice, imageUrl, badge, soldOut ? 1 : 0, available ? 1 : 0]);
            itemId = result.insertId;
        } else {
            const [existing] = await connection.query("SELECT image_url FROM menu_items WHERE item_id=? FOR UPDATE", [id]);
            if (!existing.length) throw menuError("Product not found.", 404, "PRODUCT_NOT_FOUND");
            oldImageUrl = existing[0].image_url;
            const minPrice = Math.min(...sizes.map(size => Number(size.price)));
            await connection.query(`UPDATE menu_items SET category_id=?,item_name=?,description=?,base_price=?,image_url=?,badge=?,is_sold_out=?,is_available=?,addons_configured=1,updated_at=CURRENT_TIMESTAMP WHERE item_id=?`,
                [categoryId, name, description, minPrice, imageUrl, badge, soldOut ? 1 : 0, available ? 1 : 0, id]);
            await connection.query("DELETE FROM item_sizes WHERE item_id=?", [id]);
            await connection.query("DELETE FROM item_addons WHERE item_id=?", [id]);
        }
        await connection.query("INSERT INTO item_sizes(item_id,size_name,price) VALUES ?", [sizes.map(size => [itemId, size.name, size.price])]);
        if (addonIds.length) await connection.query("INSERT INTO item_addons(item_id,addon_id) VALUES ?", [addonIds.map(addonId => [itemId, addonId])]);
        await connection.commit();
        return { id: Number(itemId), replacedImageUrl: oldImageUrl && oldImageUrl !== imageUrl ? oldImageUrl : null };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally { connection.release(); }
}

async function setAvailability(id, soldOut) {
    if (!validId(id)) throw menuError("Invalid product ID.");
    const [result] = await db.query("UPDATE menu_items SET is_sold_out=?,updated_at=CURRENT_TIMESTAMP WHERE item_id=? AND is_available=1", [validateBool(soldOut, "Sold out"), id]);
    if (!result.affectedRows) throw menuError("Active product not found.", 404, "PRODUCT_NOT_FOUND");
}

async function archiveProduct(id) {
    if (!validId(id)) throw menuError("Invalid product ID.");
    const [result] = await db.query("UPDATE menu_items SET is_available=0,updated_at=CURRENT_TIMESTAMP WHERE item_id=? AND is_available=1", [id]);
    if (!result.affectedRows) throw menuError("Active product not found.", 404, "PRODUCT_NOT_FOUND");
}

async function listCategories() {
    const [rows] = await db.query("SELECT category_id,category_name,description,is_active,sort_order FROM categories ORDER BY sort_order,category_name");
    const [temps] = await db.query("SELECT category_id,temperature FROM category_temperatures ORDER BY temperature");
    const [rules] = await db.query("SELECT category_id,size_name,temperature FROM category_size_temperatures ORDER BY size_name,temperature");
    return rows.map(row => ({ id: Number(row.category_id), name: row.category_name, description: row.description || "", active: Boolean(row.is_active), sortOrder: Number(row.sort_order),
        temperatures: temps.filter(item => item.category_id === row.category_id).map(item => item.temperature),
        sizeTemperatureRules: rules.filter(item => item.category_id === row.category_id).map(item => ({ size: item.size_name, temperature: item.temperature })) }));
}

async function saveCategory(input = {}, id = null) {
    if (input.description != null && typeof input.description !== "string") throw menuError("Description must be text.");
    const name = validateName(input?.name, "Category name", 100);
    const description = input.description == null ? null : String(input.description).trim();
    if (description && description.length > 2000) throw menuError("Description must be 2,000 characters or fewer.");
    const active = input.active === undefined ? true : Boolean(validateBool(input.active, "Category availability"));
    const sortOrder = Number(input.sortOrder ?? 0);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) throw menuError("Category order must be a non-negative whole number.");
    const rules = validateRules(input.sizeTemperatureRules || []);
    const sizes = new Set(rules.map(rule => rule.sizeName));
    const temps = [...new Set(rules.map(rule => rule.temperature))];
    if (active && rules.length === 0) throw menuError("An active category must allow at least one size and temperature pair.");
    const connection = await db.getConnection();
    try {
        await beginPessimisticTransaction(connection);
        let categoryId = id;
        if (id === null) {
            const [result] = await connection.query("INSERT INTO categories(category_name,description,is_active,sort_order) VALUES(?,?,?,?)", [name, description, active ? 1 : 0, sortOrder]);
            categoryId = result.insertId;
        } else {
            if (!validId(id)) throw menuError("Invalid category ID.");
            const [result] = await connection.query("UPDATE categories SET category_name=?,description=?,is_active=?,sort_order=? WHERE category_id=?", [name, description, active ? 1 : 0, sortOrder, id]);
            if (!result.affectedRows) throw menuError("Category not found.", 404, "CATEGORY_NOT_FOUND");
            await connection.query("DELETE FROM category_temperatures WHERE category_id=?", [id]);
            await connection.query("DELETE FROM category_size_temperatures WHERE category_id=?", [id]);
        }
        if (temps.length) await connection.query("INSERT INTO category_temperatures(category_id,temperature) VALUES ?", [temps.map(temperature => [categoryId, temperature])]);
        if (rules.length) await connection.query("INSERT INTO category_size_temperatures(category_id,size_name,temperature) VALUES ?", [rules.map(rule => [categoryId, rule.sizeName, rule.temperature])]);
        await connection.commit();
        return { id: Number(categoryId), sizeCount: sizes.size };
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
}

async function listSugarOptions() {
    const [rows] = await db.query("SELECT sugar_id,option_name,is_available FROM sugar_options ORDER BY sugar_id");
    return rows.map(row => ({ id: Number(row.sugar_id), name: row.option_name, available: Boolean(row.is_available) }));
}

async function saveSugarOption(input = {}, id = null) {
    const name = validateName(input?.name, "Sugar option", 50);
    const available = input.available === undefined ? true : Boolean(validateBool(input.available, "Sugar availability"));
    if (id === null) {
        const [result] = await db.query("INSERT INTO sugar_options(option_name,is_available) VALUES(?,?)", [name, available ? 1 : 0]);
        return { id: Number(result.insertId) };
    }
    if (!validId(id)) throw menuError("Invalid sugar option ID.");
    const [result] = await db.query("UPDATE sugar_options SET option_name=?,is_available=? WHERE sugar_id=?", [name, available ? 1 : 0, id]);
    if (!result.affectedRows) throw menuError("Sugar option not found.", 404, "SUGAR_OPTION_NOT_FOUND");
    return { id: Number(id) };
}

async function listAddons() {
    const [rows] = await db.query("SELECT addon_id,addon_name,addon_type,additional_price,is_available FROM addons ORDER BY addon_name");
    return rows.map(row => ({ id: Number(row.addon_id), name: row.addon_name, type: row.addon_type, price: Number(row.additional_price), available: Boolean(row.is_available) }));
}

async function saveAddon(input = {}, id = null) {
    const name = validateName(input?.name, "Add-on name", 100);
    const type = validateName(input?.type || "extra", "Add-on type", 30);
    const price = validPrice(input.price, "Add-on price");
    const available = input.available === undefined ? true : Boolean(validateBool(input.available, "Add-on availability"));
    if (id === null) {
        const [result] = await db.query("INSERT INTO addons(addon_name,addon_type,additional_price,is_available) VALUES(?,?,?,?)", [name, type, price, available ? 1 : 0]);
        return { id: Number(result.insertId) };
    }
    if (!validId(id)) throw menuError("Invalid add-on ID.");
    const [result] = await db.query("UPDATE addons SET addon_name=?,addon_type=?,additional_price=?,is_available=? WHERE addon_id=?", [name, type, price, available ? 1 : 0, id]);
    if (!result.affectedRows) throw menuError("Add-on not found.", 404, "ADDON_NOT_FOUND");
    return { id: Number(id) };
}

module.exports = { menuError, validPrice, validateSizes, validateRules, listProducts, getProduct, saveProduct, setAvailability, archiveProduct, listCategories, saveCategory, listSugarOptions, saveSugarOption, listAddons, saveAddon };
