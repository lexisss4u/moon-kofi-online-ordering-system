const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validPrice, validateSizes, validateRules } = require("../models/menuManagementModel");

test("menu prices, sizes, and category customization rules are validated", () => {
    assert.equal(validPrice("109.50"), "109.50");
    for (const invalid of [-1, "-1", "NaN", "1.005", true, ""]) {
        assert.throws(() => validPrice(invalid), error => error.statusCode === 400);
    }
    assert.throws(() => validateSizes([{ name: "Full Moon", price: 100 }, { name: "full moon", price: 120 }]), /only be added once/i);
    assert.throws(() => validateRules([{ size: "Full Moon", temperature: "warm" }]), /hot or iced/i);
    assert.deepEqual(validateRules([{ size: "Full Moon", temperature: "ICED" }]), [{ sizeName: "Full Moon", temperature: "iced" }]);
});
