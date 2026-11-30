import { API_URL as API_BASE_URL } from "./apiUrl";
const API_URL = `${API_BASE_URL}/admin/menu`;

async function request(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            ...options,
            credentials: "include",
            headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers
        });
    } catch {
        throw new Error("Cannot reach the Moon Kofi server. Check that the backend is running.");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        const error = new Error(result.message || "Menu request failed.");
        error.status = response.status;
        error.code = result.code;
        throw error;
    }
    return result.data;
}

const json = (method, value) => ({ method, body: JSON.stringify(value) });
export const fetchManagedProducts = filters => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined));
    return request(`/products?${params}`);
};
export const fetchManagedProduct = id => request(`/products/${encodeURIComponent(id)}`);
export const createManagedProduct = value => request("/products", json("POST", value));
export const updateManagedProduct = (id, value) => request(`/products/${encodeURIComponent(id)}`, json("PUT", value));
export const setProductAvailability = (id, soldOut) => request(`/products/${encodeURIComponent(id)}/availability`, json("PATCH", { soldOut }));
export const archiveManagedProduct = id => request(`/products/${encodeURIComponent(id)}/archive`, json("PATCH", {}));
export const uploadProductImage = value => request("/images", json("POST", value));
export const fetchManagedCategories = () => request("/categories");
export const createManagedCategory = value => request("/categories", json("POST", value));
export const updateManagedCategory = (id, value) => request(`/categories/${encodeURIComponent(id)}`, json("PUT", value));
export const fetchManagedSugarOptions = () => request("/sugar-options");
export const saveSugarOption = (value, id) => request(id ? `/sugar-options/${id}` : "/sugar-options", json(id ? "PUT" : "POST", value));
export const fetchManagedAddons = () => request("/addons");
export const saveManagedAddon = (value, id) => request(id ? `/addons/${id}` : "/addons", json(id ? "PUT" : "POST", value));
