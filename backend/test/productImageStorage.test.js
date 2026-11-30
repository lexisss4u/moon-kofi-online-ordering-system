const { test } = require("node:test");
const assert = require("node:assert/strict");
const { uploadProductImage } = require("../services/productImageStorage");

test("product image validation rejects SVG and mismatched image signatures", async () => {
    await assert.rejects(
        uploadProductImage({ data: "data:image/svg+xml;base64,PHN2Zz4=", contentType: "image/svg+xml" }),
        error => error.statusCode === 400 && error.code === "INVALID_IMAGE"
    );
    await assert.rejects(
        uploadProductImage({ data: "data:image/png;base64,SGVsbG8=", contentType: "image/png" }),
        error => error.statusCode === 400 && error.code === "INVALID_IMAGE"
    );
});
