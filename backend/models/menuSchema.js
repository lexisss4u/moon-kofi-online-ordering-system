let cachedState = null;
let checkedAt = 0;
const CACHE_MS = 30_000;

async function menuManagementSchemaReady(connection) {
    if (cachedState !== null && Date.now() - checkedAt < CACHE_MS) return cachedState;
    const [rows] = await connection.query(`SELECT
        (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='menu_items' AND column_name='addons_configured') AS has_addon_flag,
        (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='categories' AND column_name='sort_order') AS has_sort_order,
        (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='category_size_temperatures') AS has_size_rules`);
    cachedState = Number(rows[0].has_addon_flag) > 0 && Number(rows[0].has_sort_order) > 0 && Number(rows[0].has_size_rules) > 0;
    checkedAt = Date.now();
    return cachedState;
}

async function requireMenuManagementSchema(connection) {
    if (await menuManagementSchemaReady(connection)) return;
    const error = new Error("Apply the Phase 5 menu management database migration before using admin menu tools.");
    error.statusCode = 503;
    error.code = "MENU_MIGRATION_REQUIRED";
    throw error;
}

module.exports = { menuManagementSchemaReady, requireMenuManagementSchema };
