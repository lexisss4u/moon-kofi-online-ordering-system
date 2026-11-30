let cachedHasDiscountCap = null;
let checkedAt = 0;
const CACHE_MS = 30_000;

async function hasDiscountCapColumn(connection) {
    if (cachedHasDiscountCap !== null && Date.now() - checkedAt < CACHE_MS) return cachedHasDiscountCap;
    const [rows] = await connection.query(`SELECT COUNT(*) AS present FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name='coupons' AND column_name='max_discount'`);
    cachedHasDiscountCap = Number(rows[0]?.present) > 0;
    checkedAt = Date.now();
    return cachedHasDiscountCap;
}

async function requireDiscountCapColumn(connection) {
    if (await hasDiscountCapColumn(connection)) return;
    const error = new Error("Apply the Phase 7 coupon discount cap migration before saving coupon changes.");
    error.statusCode = 503;
    error.code = "COUPON_MIGRATION_REQUIRED";
    throw error;
}

module.exports = { hasDiscountCapColumn, requireDiscountCapColumn };
