const pool = require("../config/db");
const { menuManagementSchemaReady } = require("./menuSchema");

async function getLegacyMenu() {
    const [products] = await pool.query(`SELECT m.item_id AS itemId,m.item_name AS itemName,m.description,m.image_url AS imageUrl,m.badge,
        m.is_sold_out AS isSoldOut,m.is_available AS isAvailable,c.category_id AS categoryId,c.category_name AS categoryName
        FROM menu_items m INNER JOIN categories c ON c.category_id=m.category_id
        WHERE m.is_available=TRUE AND c.is_active=TRUE ORDER BY c.category_id,m.item_name`);
    const [sizes] = await pool.query(`SELECT item_id AS itemId,size_name AS sizeName,price FROM item_sizes
        ORDER BY CASE size_name WHEN 'Crescent' THEN 1 WHEN 'Half Moon' THEN 2 WHEN 'Full Moon' THEN 3 ELSE 4 END`);
    const [temperatures] = await pool.query("SELECT category_id AS categoryId,temperature FROM category_temperatures");
    const [addons] = await pool.query("SELECT addon_id AS addonId,addon_name AS addonName,addon_type AS addonType,additional_price AS price,is_available AS isAvailable FROM addons WHERE is_available=TRUE ORDER BY addon_name");
    const [sugarOptions] = await pool.query("SELECT sugar_id AS sugarId,option_name AS optionName FROM sugar_options WHERE is_available=TRUE ORDER BY sugar_id");
    const sizesByItem = {}, tempsByCategory = {};
    for (const size of sizes) (sizesByItem[size.itemId] ||= []).push({ name: size.sizeName, price: size.price });
    for (const row of temperatures) (tempsByCategory[row.categoryId] ||= []).push(row.temperature);
    const menu = products.map(item => {
        const itemSizes = sizesByItem[item.itemId] || [];
        const temps = tempsByCategory[item.categoryId] || [];
        const allowedSizeTemperatures = itemSizes.flatMap(size => {
            if (temps.includes("iced") && (!["hot", "iced"].every(value => temps.includes(value)) || ["Half Moon", "Full Moon"].includes(size.name))) return [{ size: size.name, temperature: "iced" }];
            if (temps.includes("hot") && ["Crescent", "Half Moon"].includes(size.name)) return [{ size: size.name, temperature: "hot" }];
            return [];
        });
        return { ...item, sizes: itemSizes, allowedTemperatures: temps, allowedSizeTemperatures, allowedAddonIds: addons.map(addon => addon.addonId) };
    });
    return { menu, addons, sugarOptions };
}

async function getAllMenuItems() {
    if (!(await menuManagementSchemaReady(pool))) return getLegacyMenu();
    // Retrieve products and their categories.
    const [products] = await pool.query(`
        SELECT
            m.item_id AS itemId,
            m.item_name AS itemName,
            m.description,
            m.image_url AS imageUrl,
            m.badge,
            m.is_sold_out AS isSoldOut,
            m.is_available AS isAvailable,
            c.category_id AS categoryId,
            c.category_name AS categoryName
        FROM menu_items m
        INNER JOIN categories c
            ON c.category_id = m.category_id
        WHERE m.is_available = TRUE
          AND c.is_active = TRUE
        ORDER BY c.sort_order, m.item_name
    `);

    // Retrieve each product's exact size prices.
    const [sizes] = await pool.query(`
        SELECT
            item_id AS itemId,
            size_name AS sizeName,
            price
        FROM item_sizes
        ORDER BY
            CASE size_name
                WHEN 'Crescent' THEN 1
                WHEN 'Half Moon' THEN 2
                WHEN 'Full Moon' THEN 3
                ELSE 4
            END
    `);

    // Retrieve category temperature rules and size/temperature pairings.
    const [temperatures] = await pool.query(`
        SELECT
            category_id AS categoryId,
            temperature
        FROM category_temperatures
    `);

    const [sizeTemperatureRules] = await pool.query(`
        SELECT category_id AS categoryId, size_name AS sizeName, temperature
        FROM category_size_temperatures
        ORDER BY size_name, temperature
    `);

    // Retrieve available add-ons.
    const [addons] = await pool.query(`
        SELECT
            addon_id AS addonId,
            addon_name AS addonName,
            addon_type AS addonType,
            additional_price AS price,
            is_available AS isAvailable
        FROM addons
        WHERE is_available = TRUE
        ORDER BY addon_name
    `);

    const [itemAddons] = await pool.query(`SELECT item_id AS itemId, addon_id AS addonId FROM item_addons ORDER BY item_id, addon_id`);
    const [addonConfiguration] = await pool.query(`SELECT item_id AS itemId, addons_configured AS configured FROM menu_items WHERE is_available=1`);

    // Group sizes by product ID.
    const sizesByItem = {};

    for (const size of sizes) {
        if (!sizesByItem[size.itemId]) {
            sizesByItem[size.itemId] = [];
        }

        sizesByItem[size.itemId].push({
            name: size.sizeName,
            price: size.price
        });
    }

    // Group temperatures by category ID.
    const temperaturesByCategory = {};
    const sizeTemperatureByCategory = {};

    for (const temp of temperatures) {
        if (!temperaturesByCategory[temp.categoryId]) {
            temperaturesByCategory[temp.categoryId] = [];
        }

        temperaturesByCategory[temp.categoryId].push(
            temp.temperature
        );
    }
    for (const rule of sizeTemperatureRules) {
        if (!sizeTemperatureByCategory[rule.categoryId]) sizeTemperatureByCategory[rule.categoryId] = [];
        sizeTemperatureByCategory[rule.categoryId].push({ size: rule.sizeName, temperature: rule.temperature });
    }

    const addonIdsByItem = {};
    for (const assignment of itemAddons) (addonIdsByItem[assignment.itemId] ||= []).push(assignment.addonId);
    const configuredByItem = Object.fromEntries(addonConfiguration.map(row => [row.itemId, Boolean(row.configured)]));
    const allAddonIds = addons.map(addon => addon.addonId);

    const [sugarOptions] = await pool.query(`
        SELECT
            sugar_id AS sugarId,
            option_name AS optionName
        FROM sugar_options
        WHERE is_available = TRUE
        ORDER BY sugar_id
    `);

    // Combine the database records.
    const menu = products.map((item) => ({
        ...item,
        sizes: sizesByItem[item.itemId] || [],
        allowedSizeTemperatures: sizeTemperatureByCategory[item.categoryId] || [],
        allowedAddonIds: configuredByItem[item.itemId] ? (addonIdsByItem[item.itemId] || []) : allAddonIds,
        allowedTemperatures:
            temperaturesByCategory[item.categoryId] || []
    }));

    return {
        menu,
        addons,
        sugarOptions
    };
}

module.exports = {
    getAllMenuItems
};
