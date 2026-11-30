const { test } = require("node:test");
const assert = require("node:assert/strict");
require("../config/loadEnv")();

const integrationRequested = process.env.MOON_KOFI_ENABLE_DB_INTEGRATION === "1";
const testDatabase = process.env.QA_DB_NAME || "";
const testOrderNumber = process.env.MOON_KOFI_TEST_ORDER_NUMBER || "";
const testOrigin = new URL(process.env.FRONTEND_ORIGIN || "http://localhost:5173").origin;
const qaDatabaseConfigured = process.env.APP_ENV === "staging" &&
    process.env.QA_DATABASE_ENABLED === "true" &&
    ["QA_DB_HOST", "QA_DB_PORT", "QA_DB_USER", "QA_DB_PASSWORD", "QA_DB_NAME"].every(name => Boolean(process.env[name])) &&
    process.env.QA_DB_SSL === "true" &&
    /^moon_kofi_(staging|stage|qa|test)(?:[_-][a-z0-9_-]+)?$/i.test(testDatabase);
const syntheticFixtureConfigured = process.env.MOON_KOFI_TEST_DATASET === "synthetic" &&
    /^QA-[A-Z0-9_-]{1,26}$/i.test(testOrderNumber);
if (integrationRequested && (!qaDatabaseConfigured || !syntheticFixtureConfigured)) {
    throw new Error("Database-backed QA refused: explicitly configure staging QA_DB_* values and a synthetic QA- fixture.");
}
const databaseIntegrationEnabled = integrationRequested;
const authModel = require("../models/adminAuthModel");
const dashboardModel = require("../models/dashboardModel");
const orderManagementModel = require("../models/orderManagementModel");
const { beginPessimisticTransaction } = require("../utils/transactions");
const db = require("../config/db");

test.after(async () => { await db.end(); });

test("owner auth and order lifecycle integration against synthetic test data", {
    skip: databaseIntegrationEnabled ? false : "Requires an isolated test/staging TiDB containing only synthetic records and a QA- order fixture."
}, async () => {
    process.env.ADMIN_USERNAME = "test-owner";
    process.env.ADMIN_PASSWORD_HASH = await authModel.hashPassword("correct-horse-battery");
    process.env.ADMIN_SESSION_TTL_SECONDS = "60";

    const app = require("../server");
    const server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        const health = await fetch(`${baseUrl}/api/health`);
        assert.equal(health.status, 200);

        const loginPage = await fetch(`${baseUrl}/api/admin/auth/me`);
        assert.equal(loginPage.status, 401);
        const lockedDashboard = await fetch(`${baseUrl}/api/admin/dashboard`);
        assert.equal(lockedDashboard.status, 401);

        const wrongLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json", Origin: testOrigin },
            body: JSON.stringify({ username: "test-owner", password: "wrong-password" })
        });
        assert.equal(wrongLogin.status, 401);
        assert.match((await wrongLogin.json()).message, /Invalid username or password/);

        const validLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json", Origin: testOrigin },
            body: JSON.stringify({ username: "test-owner", password: "correct-horse-battery" })
        });
        assert.equal(validLogin.status, 200);
        const body = await validLogin.json();
        assert.deepEqual(body.data.admin, { username: "test-owner", role: "owner" });
        assert.equal(JSON.stringify(body).includes("token"), false);
        const setCookie = validLogin.headers.getSetCookie()[0];
        assert.match(setCookie, /HttpOnly/);
        assert.match(setCookie, /SameSite=Strict/);
        let cookie = setCookie.split(";")[0];

        const me = await fetch(`${baseUrl}/api/admin/auth/me`, { headers: { Cookie: cookie } });
        assert.equal(me.status, 200);
        assert.equal((await me.json()).data.admin.role, "owner");

        const rotatedLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json", Origin: testOrigin, Cookie: cookie },
            body: JSON.stringify({ username: "test-owner", password: "correct-horse-battery" })
        });
        assert.equal(rotatedLogin.status, 200);
        cookie = rotatedLogin.headers.getSetCookie()[0].split(";")[0];
        const revokedOldSession = await fetch(`${baseUrl}/api/admin/auth/me`, { headers: { Cookie: setCookie.split(";")[0] } });
        assert.equal(revokedOldSession.status, 401);

        const scheduleSettings = await fetch(`${baseUrl}/api/admin/schedules`, { headers: { Cookie: cookie } });
        assert.equal(scheduleSettings.status, 200);
        const scheduleData = (await scheduleSettings.json()).data;
        assert.equal(scheduleData.weekly.length, 7);
        assert.ok(Array.isArray(scheduleData.exceptions));
        const schedulePreview = await fetch(`${baseUrl}/api/admin/schedules/preview?date=${dashboardModel.getManilaDateTime().date}`, { headers: { Cookie: cookie } });
        assert.equal(schedulePreview.status, 200);
        assert.ok(Array.isArray((await schedulePreview.json()).data.rows));

        const dashboardResponse = await fetch(`${baseUrl}/api/admin/dashboard`, { headers: { Cookie: cookie } });
        assert.equal(dashboardResponse.status, 200);
        const dashboard = (await dashboardResponse.json()).data;
        const [actualStatuses] = await db.query("SELECT LOWER(TRIM(status)) AS status_key, COUNT(*) AS order_count FROM orders GROUP BY LOWER(TRIM(status))");
        const expectedCounts = new Map(actualStatuses.map(row => [row.status_key, Number(row.order_count)]));
        assert.equal(dashboard.orderStats.total, [...expectedCounts.values()].reduce((sum, count) => sum + count, 0));
        for (const status of dashboard.orderStats.byStatus) assert.equal(status.count, expectedCounts.get(status.status.toLowerCase()) || 0);

        const manila = dashboardModel.getManilaDateTime();
        const [actualSales] = await db.query(`
            SELECT
                COALESCE(SUM(CASE WHEN paid_at IS NOT NULL AND LOWER(TRIM(status)) NOT IN ('declined','cancelled','canceled','expired')
                    AND paid_at >= CONVERT_TZ(?, '+08:00', @@session.time_zone) AND paid_at < CONVERT_TZ(?, '+08:00', @@session.time_zone)
                    THEN total_amount ELSE 0 END), 0) AS today_sales,
                COALESCE(SUM(CASE WHEN paid_at IS NOT NULL AND LOWER(TRIM(status)) NOT IN ('declined','cancelled','canceled','expired')
                    AND paid_at >= CONVERT_TZ(?, '+08:00', @@session.time_zone) AND paid_at < CONVERT_TZ(?, '+08:00', @@session.time_zone)
                    THEN total_amount ELSE 0 END), 0) AS month_sales,
                SUM(CASE WHEN LOWER(TRIM(status)) = 'done' THEN 1 ELSE 0 END) AS completed_orders,
                AVG(CASE WHEN LOWER(TRIM(status)) = 'done' AND paid_at IS NOT NULL THEN total_amount ELSE NULL END) AS average_value
            FROM orders`, [manila.todayStart, manila.tomorrowStart, manila.monthStart, manila.nextMonthStart]);
        assert.equal(dashboard.sales.today, Number(actualSales[0].today_sales));
        assert.equal(dashboard.sales.month, Number(actualSales[0].month_sales));
        assert.equal(dashboard.sales.completedOrders, Number(actualSales[0].completed_orders || 0));
        assert.equal(dashboard.sales.averageCompletedOrderValue, Number(actualSales[0].average_value || 0));
        const [todayOrderCount] = await db.query("SELECT COUNT(*) AS count FROM orders WHERE pickup_date = ?", [manila.date]);
        const [upcomingCount] = await db.query("SELECT COUNT(*) AS count FROM orders WHERE LOWER(TRIM(status)) IN ('accepted','preparing','ready for pickup') AND (pickup_date > ? OR (pickup_date = ? AND pickup_start_time >= ?))", [manila.date, manila.date, manila.time]);
        const [recentCount] = await db.query("SELECT COUNT(*) AS count FROM orders");
        assert.equal(dashboard.todayOrders.length, Math.min(Number(todayOrderCount[0].count), 100));
        assert.equal(dashboard.upcomingPickups.length, Math.min(Number(upcomingCount[0].count), 12));
        assert.equal(dashboard.recentOrders.length, Math.min(Number(recentCount[0].count), 10));

        const lockedOrders = await fetch(`${baseUrl}/api/admin/orders`);
        assert.equal(lockedOrders.status, 401);
        for (const path of ["/api/admin/orders/1", "/api/admin/orders/1/status", "/api/admin/orders/1/payment",
            "/api/admin/menu/products", "/api/admin/menu/categories", "/api/admin/menu/sugar-options", "/api/admin/menu/addons",
            "/api/admin/schedules", "/api/admin/schedules/exceptions", "/api/admin/schedules/preview?date=2026-12-01", "/api/admin/coupons"]) {
            const response = await fetch(`${baseUrl}${path}`, {
                method: path.endsWith("/status") || path.endsWith("/payment") ? "PATCH" : "GET",
                headers: { "Content-Type": "application/json" }, body: path.endsWith("/status") || path.endsWith("/payment") ? "{}" : undefined
            });
            assert.equal(response.status, 401);
        }
        for (const [path, method] of [["/api/admin/menu/products", "POST"], ["/api/admin/menu/images", "POST"],
            ["/api/admin/menu/products/1/archive", "PATCH"], ["/api/admin/menu/products/1/availability", "PATCH"],
            ["/api/admin/menu/products/1", "PUT"], ["/api/admin/menu/categories", "POST"], ["/api/admin/menu/categories/1", "PUT"],
            ["/api/admin/menu/sugar-options", "POST"], ["/api/admin/menu/sugar-options/1", "PUT"],
            ["/api/admin/menu/addons", "POST"], ["/api/admin/menu/addons/1", "PUT"]]) {
            const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: "{}" });
            assert.equal(response.status, 401);
        }
        for (const [path, method] of [["/api/admin/schedules/weekly", "PUT"], ["/api/admin/schedules/exceptions", "POST"],
            ["/api/admin/schedules/exceptions/1", "PUT"], ["/api/admin/schedules/exceptions/1", "DELETE"]]) {
            const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: method === "DELETE" ? undefined : "{}" });
            assert.equal(response.status, 401);
        }
        for (const [path, method] of [["/api/admin/coupons", "POST"], ["/api/admin/coupons/1", "PUT"], ["/api/admin/coupons/1/status", "PATCH"], ["/api/admin/coupons/1/redemptions", "GET"]]) {
            const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
            assert.equal(response.status, 401);
        }
        const ordersResponse = await fetch(`${baseUrl}/api/admin/orders?search=${encodeURIComponent(testOrderNumber)}&limit=5`, { headers: { Cookie: cookie } });
        assert.equal(ordersResponse.status, 200);
        const ordersPage = (await ordersResponse.json()).data;
        assert.equal(ordersPage.data.length, 1, "The test database must contain exactly one matching synthetic order fixture.");
        assert.equal(ordersPage.pagination.page, 1);
        assert.equal(ordersPage.pagination.limit, 5);
        assert.ok(ordersPage.pagination.total >= 1);
        const chosenOrder = ordersPage.data[0];
        assert.equal(chosenOrder.orderNumber, testOrderNumber);

        const searched = await fetch(`${baseUrl}/api/admin/orders?search=${encodeURIComponent(chosenOrder.orderNumber)}`, { headers: { Cookie: cookie } });
        assert.equal(searched.status, 200);
        assert.equal((await searched.json()).data.data[0].orderNumber, chosenOrder.orderNumber);
        for (const term of [chosenOrder.customerName, chosenOrder.contactNumber]) {
            const response = await fetch(`${baseUrl}/api/admin/orders?search=${encodeURIComponent(term)}`, { headers: { Cookie: cookie } });
            assert.equal(response.status, 200);
            assert.ok((await response.json()).data.data.some(order => order.id === chosenOrder.id));
        }
        const byStatus = await fetch(`${baseUrl}/api/admin/orders?status=Pending`, { headers: { Cookie: cookie } });
        assert.equal(byStatus.status, 200);
        assert.equal((await byStatus.json()).data.pagination.total, expectedCounts.get("pending"));
        const byPickupDate = await fetch(`${baseUrl}/api/admin/orders?pickupDate=${chosenOrder.pickupDate}`, { headers: { Cookie: cookie } });
        assert.equal(byPickupDate.status, 200);
        assert.ok((await byPickupDate.json()).data.pagination.total >= 1);
        const invalidFilter = await fetch(`${baseUrl}/api/admin/orders?pickupDate=2026-02-30`, { headers: { Cookie: cookie } });
        assert.equal(invalidFilter.status, 400);

        const detailResponse = await fetch(`${baseUrl}/api/admin/orders/${chosenOrder.id}`, { headers: { Cookie: cookie } });
        assert.equal(detailResponse.status, 200);
        const detail = (await detailResponse.json()).data;
        assert.equal(detail.orderNumber, chosenOrder.orderNumber);
        const [snapshotRows] = await db.query("SELECT order_item_id,item_name,quantity,unit_price FROM order_items WHERE order_id = ? ORDER BY order_item_id", [chosenOrder.id]);
        assert.equal(detail.items.length, snapshotRows.length);
        for (let index = 0; index < snapshotRows.length; index += 1) {
            assert.equal(detail.items[index].name, snapshotRows[index].item_name);
            assert.equal(detail.items[index].quantity, Number(snapshotRows[index].quantity));
            assert.equal(detail.items[index].unitPrice, Number(snapshotRows[index].unit_price));
        }
        const [addonSnapshotCount] = await db.query("SELECT COUNT(*) AS count FROM order_item_addons oia INNER JOIN order_items oi ON oi.order_item_id=oia.order_item_id WHERE oi.order_id=?", [chosenOrder.id]);
        assert.equal(detail.items.reduce((sum, item) => sum + item.addons.length, 0), Number(addonSnapshotCount[0].count));

        // Do not accept or otherwise modify a real customer order in this test.
        assert.equal(orderManagementModel.ORDER_STATUSES.includes("Accepted"), true);
        const blockedPayment = await fetch(`${baseUrl}/api/admin/orders/${chosenOrder.id}/payment`, {
            method: "PATCH", headers: { Cookie: cookie, "Content-Type": "application/json", Origin: testOrigin }, body: "{}"
        });
        assert.equal(blockedPayment.status, 409);

        const transaction = await db.getConnection();
        try {
            await beginPessimisticTransaction(transaction);
            const decline = await orderManagementModel.transitionOnConnection(transaction, chosenOrder.id, "Declined", "test-owner");
            assert.equal(decline.status, "Declined");
            const [history] = await transaction.query("SELECT h.old_status,h.new_status,a.username FROM order_status_history h INNER JOIN admins a ON a.admin_id=h.changed_by WHERE h.order_id=? ORDER BY h.history_id DESC LIMIT 1", [chosenOrder.id]);
            assert.equal(history[0].old_status, "Pending");
            assert.equal(history[0].new_status, "Declined");
            assert.equal(history[0].username, "test-owner");
            await assert.rejects(
                orderManagementModel.transitionOnConnection(transaction, chosenOrder.id, "Pending", "test-owner"),
                error => error.code === "INVALID_STATUS_TRANSITION"
            );
        } finally {
            await transaction.rollback();
            transaction.release();
        }

        const paymentTransaction = await db.getConnection();
        try {
            await beginPessimisticTransaction(paymentTransaction);
            await paymentTransaction.query("UPDATE orders SET status='Accepted', paid_at=NULL, payment_deadline=TIMESTAMPADD(MINUTE, 30, CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00')) WHERE order_id=?", [chosenOrder.id]);
            await paymentTransaction.query("UPDATE orders SET slot_reserved=1 WHERE order_id=?", [chosenOrder.id]);
            await assert.rejects(
                orderManagementModel.transitionOnConnection(paymentTransaction, chosenOrder.id, "Preparing", "test-owner"),
                error => error.code === "PAYMENT_REQUIRED"
            );
            const payment = await orderManagementModel.confirmPaymentOnConnection(paymentTransaction, chosenOrder.id);
            assert.equal(payment.paymentStatus, "Paid");
            assert.ok(payment.paidAt);
            await orderManagementModel.transitionOnConnection(paymentTransaction, chosenOrder.id, "Preparing", "test-owner");
            await orderManagementModel.transitionOnConnection(paymentTransaction, chosenOrder.id, "Ready for Pickup", "test-owner");
            await orderManagementModel.transitionOnConnection(paymentTransaction, chosenOrder.id, "Done", "test-owner");
            const [finished] = await paymentTransaction.query("SELECT status,paid_at,slot_reserved FROM orders WHERE order_id=?", [chosenOrder.id]);
            assert.equal(finished[0].status, "Done");
            assert.ok(finished[0].paid_at);
            assert.equal(Number(finished[0].slot_reserved || 0), 0);
            await assert.rejects(
                orderManagementModel.transitionOnConnection(paymentTransaction, chosenOrder.id, "Preparing", "test-owner"),
                error => error.code === "INVALID_STATUS_TRANSITION"
            );
        } finally {
            await paymentTransaction.rollback();
            paymentTransaction.release();
        }

        const [reservedOrderRows] = await db.query("SELECT o.order_id,cr.coupon_id FROM orders o INNER JOIN coupon_redemptions cr ON cr.order_id=o.order_id AND cr.redemption_status='RESERVED' WHERE o.order_id=? AND o.status='Pending' ORDER BY o.order_id LIMIT 1", [chosenOrder.id]);
        if (reservedOrderRows.length) {
            const couponTransaction = await db.getConnection();
            try {
                await beginPessimisticTransaction(couponTransaction);
                const couponOrder = reservedOrderRows[0];
                const [beforeCount] = await couponTransaction.query("SELECT used_count FROM coupons WHERE coupon_id=? FOR UPDATE", [couponOrder.coupon_id]);
                await orderManagementModel.transitionOnConnection(couponTransaction, couponOrder.order_id, "Declined", "test-owner");
                const [released] = await couponTransaction.query("SELECT redemption_status FROM coupon_redemptions WHERE order_id=? AND coupon_id=?", [couponOrder.order_id, couponOrder.coupon_id]);
                const [afterCount] = await couponTransaction.query("SELECT used_count FROM coupons WHERE coupon_id=?", [couponOrder.coupon_id]);
                assert.equal(released[0].redemption_status, "RELEASED");
                assert.equal(Number(afterCount[0].used_count), Math.max(0, Number(beforeCount[0].used_count) - 1));
            } finally {
                await couponTransaction.rollback();
                couponTransaction.release();
            }
        }

        const invalidCookie = await fetch(`${baseUrl}/api/admin/auth/me`, { headers: { Cookie: "moon_kofi_admin_session=invalid" } });
        assert.equal(invalidCookie.status, 401);

        process.env.ADMIN_SESSION_TTL_SECONDS = "1";
        const shortLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json", Origin: testOrigin },
            body: JSON.stringify({ username: "test-owner", password: "correct-horse-battery" })
        });
        const shortCookie = shortLogin.headers.getSetCookie()[0].split(";")[0];
        await new Promise(resolve => setTimeout(resolve, 1100));
        const expired = await fetch(`${baseUrl}/api/admin/auth/me`, { headers: { Cookie: shortCookie } });
        assert.equal(expired.status, 401);

        process.env.ADMIN_SESSION_TTL_SECONDS = "7200";
        const secondLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json", Origin: testOrigin },
            body: JSON.stringify({ username: "test-owner", password: "correct-horse-battery" })
        });
        const secondCookie = secondLogin.headers.getSetCookie()[0].split(";")[0];
        const logout = await fetch(`${baseUrl}/api/admin/auth/logout`, { method: "POST", headers: { Cookie: secondCookie, Origin: testOrigin } });
        assert.equal(logout.status, 200);
        assert.match(logout.headers.getSetCookie()[0], /Max-Age=0/);
        const afterLogout = await fetch(`${baseUrl}/api/admin/auth/me`, { headers: { Cookie: secondCookie } });
        assert.equal(afterLogout.status, 401);

        // These customer APIs remain outside the admin guard (validation runs before any DB access).
        const customerOrder = await fetch(`${baseUrl}/api/orders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        assert.equal(customerOrder.status, 400);
        const customerCoupon = await fetch(`${baseUrl}/api/coupons/validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        assert.equal(customerCoupon.status, 400);
        const customerSchedule = await fetch(`${baseUrl}/api/schedules/available`);
        assert.equal(customerSchedule.status, 400);
        const publicMenu = await fetch(`${baseUrl}/api/menu`);
        assert.equal(publicMenu.status, 200);
        const publicMenuData = await publicMenu.json();
        assert.equal(publicMenuData.success, true);
        assert.ok(Array.isArray(publicMenuData.data));
    } finally {
        server.close();
        delete process.env.ADMIN_USERNAME;
        delete process.env.ADMIN_PASSWORD_HASH;
        delete process.env.ADMIN_SESSION_TTL_SECONDS;
    }
});
