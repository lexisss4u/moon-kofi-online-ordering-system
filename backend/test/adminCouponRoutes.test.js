const { test } = require("node:test");
const assert = require("node:assert/strict");

test("coupon admin endpoints are protected while customer coupon validation remains public", async () => {
    const app = require("../server");
    const server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
        for (const [path, method] of [["/api/admin/coupons", "GET"], ["/api/admin/coupons", "POST"], ["/api/admin/coupons/1", "GET"],
            ["/api/admin/coupons/1", "PUT"], ["/api/admin/coupons/1/status", "PATCH"], ["/api/admin/coupons/1/redemptions", "GET"]]) {
            const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
            assert.equal(response.status, 401, `${method} ${path} should require an owner session`);
        }
        const customerValidation = await fetch(`${baseUrl}/api/coupons/validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        assert.equal(customerValidation.status, 400);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});
