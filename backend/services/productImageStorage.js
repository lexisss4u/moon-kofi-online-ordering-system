const crypto = require("node:crypto");

function config() {
    const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret } = process.env;
    if (!cloud || !key || !secret) {
        const error = new Error("Product image storage is not configured.");
        error.statusCode = 503;
        error.code = "IMAGE_STORAGE_UNAVAILABLE";
        throw error;
    }
    return { cloud, key, secret };
}

function signature(params, secret) {
    const text = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join("&");
    return crypto.createHash("sha1").update(text + secret).digest("hex");
}

async function uploadProductImage({ data, contentType }) {
    if (typeof data !== "string" || !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(data)) {
        const error = new Error("Choose a PNG, JPEG, WebP, or GIF image."); error.statusCode = 400; error.code = "INVALID_IMAGE"; throw error;
    }
    const [, declaredType, encoded] = data.match(/^data:image\/(png|jpeg|webp|gif);base64,(.+)$/i) || [];
    if (!encoded || encoded.length > 7_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
        const error = new Error("Image must be 5 MB or smaller."); error.statusCode = 400; error.code = "INVALID_IMAGE_SIZE"; throw error;
    }
    const buffer = Buffer.from(encoded, "base64");
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
        const error = new Error("Image must be 5 MB or smaller."); error.statusCode = 400; error.code = "INVALID_IMAGE_SIZE"; throw error;
    }
    const matches = {
        png: buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
        jpeg: buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
        gif: buffer.subarray(0, 3).toString() === "GIF",
        webp: buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP"
    };
    const normalized = declaredType.toLowerCase();
    if (!matches[normalized] || (contentType && contentType !== `image/${normalized}` && !(normalized === "jpeg" && contentType === "image/jpg"))) {
        const error = new Error("The image file does not match its declared type."); error.statusCode = 400; error.code = "INVALID_IMAGE"; throw error;
    }
    const { cloud, key, secret } = config();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `moon-kofi/products/${crypto.randomUUID()}`;
    const params = { public_id: publicId, timestamp };
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: `image/${normalized}` }), `upload.${normalized}`);
    form.append("api_key", key);
    form.append("timestamp", String(timestamp));
    form.append("public_id", publicId);
    form.append("signature", signature(params, secret));
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/upload`, { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
    const payload = await response.json().catch(() => ({}));
    let returnedUrl;
    try { returnedUrl = new URL(payload.secure_url); } catch { returnedUrl = null; }
    if (!response.ok || !returnedUrl || returnedUrl.protocol !== "https:" || returnedUrl.hostname !== "res.cloudinary.com" || payload.public_id !== publicId) {
        const error = new Error("Image upload failed. Try another image."); error.statusCode = 502; error.code = "IMAGE_UPLOAD_FAILED"; throw error;
    }
    return { imageUrl: payload.secure_url, publicId: payload.public_id };
}

function getManagedPublicId(imageUrl) {
    if (!imageUrl) return null;
    try {
        const { cloud } = config();
        const url = new URL(imageUrl);
        if (url.hostname !== "res.cloudinary.com") return null;
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts[0] !== cloud || parts[1] !== "image" || parts[2] !== "upload") return null;
        const asset = parts.slice(3).filter(part => !/^v\d+$/.test(part));
        if (!asset.length) return null;
        asset[asset.length - 1] = asset[asset.length - 1].replace(/\.[a-z0-9]+$/i, "");
        const publicId = decodeURIComponent(asset.join("/"));
        return publicId.startsWith("moon-kofi/products/") ? publicId : null;
    } catch { return null; }
}

async function deleteManagedImage(imageUrl) {
    const publicId = getManagedPublicId(imageUrl);
    if (!publicId) return false;
    const { cloud, key, secret } = config();
    const timestamp = Math.floor(Date.now() / 1000);
    const params = { public_id: publicId, timestamp };
    const form = new FormData();
    form.append("public_id", publicId);
    form.append("api_key", key);
    form.append("timestamp", String(timestamp));
    form.append("signature", signature(params, secret));
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/destroy`, { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
    return response.ok;
}

module.exports = { uploadProductImage, deleteManagedImage };
