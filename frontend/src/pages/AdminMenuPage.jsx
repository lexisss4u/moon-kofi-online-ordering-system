import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentAdmin, logoutAdmin } from "../services/adminAuthService";
import Icon from "../components/Icon";
import { AdminSidebarBackdrop, AdminSidebarToggle } from "../components/AdminSidebar";
import { useAdminSidebar } from "../components/adminSidebarState";
import {
    archiveManagedProduct, createManagedCategory, createManagedProduct, fetchManagedAddons,
    fetchManagedCategories, fetchManagedProducts, fetchManagedSugarOptions, saveManagedAddon,
    saveSugarOption, setProductAvailability, updateManagedCategory, updateManagedProduct, uploadProductImage
} from "../services/adminMenuService";

const tabs = ["Products", "Categories", "Sugar options", "Add-ons"];
const blankProduct = { name: "", description: "", categoryId: "", sizes: [{ name: "", price: "" }], addonIds: [], badge: "", soldOut: false, available: true, imageUrl: "" };
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

function AdminMenuPage({ onLogout, onUnauthenticated }) {
    const { isMobile, isOpen, shellClassName } = useAdminSidebar();
    const [admin, setAdmin] = useState(null);
    const [tab, setTab] = useState("Products");
    const [products, setProducts] = useState({ data: [], pagination: { page: 1, totalPages: 1, total: 0 } });
    const [categories, setCategories] = useState([]);
    const [addons, setAddons] = useState([]);
    const [sugars, setSugars] = useState([]);
    const [search, setSearch] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("");
    const [availability, setAvailability] = useState("all");
    const [sort, setSort] = useState("name");
    const [productForm, setProductForm] = useState(null);
    const [productId, setProductId] = useState(null);
    const [imageFile, setImageFile] = useState(null);
    const [resourceEdit, setResourceEdit] = useState(null);
    const [saving, setSaving] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const productRequestId = useRef(0);

    const loadProducts = useCallback(async (page = 1, filters = {}) => {
        const requestId = ++productRequestId.current;
        setLoading(true);
        setError("");
        try {
            const result = await fetchManagedProducts({ search, categoryId: categoryFilter, availability, sort, page, ...filters });
            if (requestId === productRequestId.current) setProducts(result);
        } catch (requestError) {
            if (requestId !== productRequestId.current) return;
            if (requestError.status === 401) onUnauthenticated();
            else setError(requestError.message);
        } finally {
            if (requestId === productRequestId.current) setLoading(false);
        }
    }, [search, categoryFilter, availability, sort, onUnauthenticated]);

    const loadResources = useCallback(async () => {
        try {
            const [categoryRows, addonRows, sugarRows] = await Promise.all([fetchManagedCategories(), fetchManagedAddons(), fetchManagedSugarOptions()]);
            setCategories(categoryRows); setAddons(addonRows); setSugars(sugarRows);
        } catch (requestError) {
            if (requestError.status === 401) onUnauthenticated();
            else setError(requestError.message);
        }
    }, [onUnauthenticated]);

    const initialLoaders = useRef({ loadProducts, loadResources });
    useEffect(() => {
        initialLoaders.current = { loadProducts, loadResources };
    }, [loadProducts, loadResources]);

    useEffect(() => {
        let active = true;
        getCurrentAdmin().then(result => {
            if (!active) return;
            setAdmin(result.admin);
            initialLoaders.current.loadResources();
            initialLoaders.current.loadProducts(1);
        }).catch(authError => {
            if (active && authError.status === 401) onUnauthenticated();
            else if (active) { setError(authError.message); setLoading(false); }
        });
        return () => { active = false; };
    // Session validation and initial loading happen once; use the latest loader
    // callbacks without revalidating the session whenever a filter changes.
    }, [onUnauthenticated]);

    async function signOut() { try { await logoutAdmin(); } finally { onLogout(); } }

    function editProduct(product = null) {
        setProductId(product?.id || null);
        setProductForm(product ? { ...product, addonIds: product.addonsConfigured ? product.addonIds : addons.filter(addon => addon.available).map(addon => addon.id), sizes: product.sizes.map(size => ({ ...size, price: String(size.price) })), categoryId: String(product.categoryId) } : { ...blankProduct, categoryId: String(categories.find(row => row.active)?.id || "") });
        setImageFile(null); setError(""); setNotice("");
    }

    function updateProductForm(key, value) { setProductForm(current => ({ ...current, [key]: value })); }
    function updateSize(index, key, value) {
        setProductForm(current => ({ ...current, sizes: current.sizes.map((size, i) => i === index ? { ...size, [key]: value } : size) }));
    }
    function toggleAddon(id) {
        setProductForm(current => ({ ...current, addonIds: current.addonIds.includes(id) ? current.addonIds.filter(value => value !== id) : [...current.addonIds, id] }));
    }

    async function submitProduct(event) {
        event.preventDefault(); if (!productForm || saving) return;
        setSaving(true); setError(""); setNotice("");
        try {
            let imageUrl = productForm.imageUrl || "";
            if (imageFile) {
                const data = await new Promise((resolve, reject) => {
                    const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error("Could not read the selected image.")); reader.readAsDataURL(imageFile);
                });
                imageUrl = (await uploadProductImage({ data, contentType: imageFile.type })).imageUrl;
            }
            const payload = { ...productForm, categoryId: Number(productForm.categoryId), addonIds: productForm.addonIds.map(Number), imageUrl };
            const result = productId ? await updateManagedProduct(productId, payload) : await createManagedProduct(payload);
            setProductForm(null); setImageFile(null); setNotice(`Product “${result.product.name}” saved.`);
            await loadProducts(products.pagination.page); await loadResources();
        } catch (requestError) {
            if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message);
        } finally { setSaving(false); }
    }

    async function toggleSoldOut(product) {
        setError("");
        try { await setProductAvailability(product.id, !product.soldOut); await loadProducts(products.pagination.page); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
    }

    async function archiveProduct(product) {
        if (!window.confirm(`Archive “${product.name}”? Existing order records will be kept.`)) return;
        try { await archiveManagedProduct(product.id); setNotice(`${product.name} was archived.`); await loadProducts(products.pagination.page); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
    }

    async function saveCategoryForm(event) {
        event.preventDefault(); setSaving(true); setError("");
        try {
            const rules = resourceEdit.rulesText.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
                const [size, temperature] = line.split("|").map(value => value.trim());
                return { size, temperature };
            });
            const payload = { name: resourceEdit.name, description: resourceEdit.description, active: resourceEdit.active, sortOrder: Number(resourceEdit.sortOrder), sizeTemperatureRules: rules };
            if (resourceEdit.id) await updateManagedCategory(resourceEdit.id, payload); else await createManagedCategory(payload);
            setResourceEdit(null); setNotice("Category saved."); await loadResources(); await loadProducts();
        } catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setSaving(false); }
    }

    async function saveSugar(event) {
        event.preventDefault(); setSaving(true); setError("");
        try { await saveSugarOption({ name: resourceEdit.name, available: resourceEdit.available }, resourceEdit.id); setResourceEdit(null); await loadResources(); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setSaving(false); }
    }

    async function saveAddon(event) {
        event.preventDefault(); setSaving(true); setError("");
        try { await saveManagedAddon({ name: resourceEdit.name, type: resourceEdit.type, price: resourceEdit.price, available: resourceEdit.available }, resourceEdit.id); setResourceEdit(null); await loadResources(); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setSaving(false); }
    }

    return (
        <main className={shellClassName}>
            <AdminSidebarToggle />
            <aside id="admin-sidebar" className="dashboard-sidebar" role={isMobile && isOpen ? "dialog" : undefined} aria-modal={isMobile && isOpen ? "true" : undefined}>
                <div className="dashboard-logo"><img src="/Logo.png" alt="Moon Kofi" /></div><p className="dashboard-nav-label">WORKSPACE</p>
                <nav className="dashboard-nav" aria-label="Admin navigation">
                    <a className="dashboard-nav-item" href="/admin"><Icon name="dashboard" />Dashboard</a>
                    <a className="dashboard-nav-item" href="/admin/orders"><Icon name="orders" />Orders</a>
                    <a className="dashboard-nav-item active" href="/admin/menu" aria-current="page"><Icon name="box" />Menu Management</a>
                    <a className="dashboard-nav-item" href="/admin/schedules"><Icon name="schedule" />Schedule Management</a><a className="dashboard-nav-item" href="/admin/coupons"><Icon name="coupon" />Coupons</a>
                </nav>
                <div className="dashboard-sidebar-bottom"><div className="dashboard-user"><span className="dashboard-avatar">{admin?.username?.slice(0, 1).toUpperCase() || "M"}</span><span><strong>{admin?.username || "Owner"}</strong><small>Store owner</small></span></div><button className="dashboard-logout" onClick={signOut}><Icon name="logout" /> Sign out</button></div>
            </aside>
            <AdminSidebarBackdrop />
            <section className="dashboard-main menu-admin-main">
                <header className="dashboard-header"><div><p className="dashboard-eyebrow">MOON KOFI · OWNER PORTAL</p><h1>Menu Management</h1><p className="dashboard-welcome">Manage products and the options customers can order.</p></div><button className="dashboard-refresh" onClick={() => { loadProducts(); loadResources(); }} disabled={loading}><Icon name="refresh" /> Refresh</button></header>
                {error && <div className="dashboard-error" role="alert"><span>{error}</span><button onClick={() => setError("")}>Dismiss</button></div>}
                {notice && <div className="menu-admin-notice" role="status">{notice}<button onClick={() => setNotice("")}>Dismiss</button></div>}
                <nav className="menu-admin-tabs" aria-label="Menu management sections">{tabs.map(value => <button key={value} className={tab === value ? "active" : ""} onClick={() => { setTab(value); setProductForm(null); setResourceEdit(null); }}>{value}</button>)}</nav>

                {tab === "Products" && <>
                    <form className="menu-admin-filters" onSubmit={event => { event.preventDefault(); loadProducts(1); }}>
                        <label>Search<input value={search} onChange={event => { const value = event.target.value; setSearch(value); loadProducts(1, { search: value.trim() }); }} placeholder="Product name" maxLength={100} /></label>
                        <label>Category<select value={categoryFilter} onChange={event => { const value = event.target.value; setCategoryFilter(value); loadProducts(1, { categoryId: value }); }}><option value="">All categories</option>{categories.map(row => <option value={row.id} key={row.id}>{row.name}{row.active ? "" : " (inactive)"}</option>)}</select></label>
                        <label>Availability<select value={availability} onChange={event => { const value = event.target.value; setAvailability(value); loadProducts(1, { availability: value }); }}><option value="all">All</option><option value="available">Available</option><option value="sold_out">Sold out</option><option value="archived">Archived</option></select></label>
                        <label>Sort<select value={sort} onChange={event => { const value = event.target.value; setSort(value); loadProducts(1, { sort: value }); }}><option value="name">Name</option><option value="category">Category</option><option value="newest">Newest</option><option value="oldest">Oldest</option></select></label>
                        <button className="orders-apply">Apply</button>
                    </form>
                    <div className="menu-admin-section-head"><div><p className="dashboard-eyebrow">PRODUCT CATALOGUE</p><h2>{products.pagination.total} products</h2></div><button className="orders-apply" onClick={() => editProduct()}><Icon name="plus" /> Add product</button></div>
                    <div className="menu-admin-product-list">
                        {loading ? <p className="menu-admin-empty">Loading products…</p> : products.data.length ? products.data.map(product => <article className="menu-admin-product" key={product.id}>
                            {product.imageUrl ? <img src={product.imageUrl} alt="" /> : <div className="menu-admin-image-empty"><Icon name="cup" /></div>}
                            <div className="menu-admin-product-info"><div className="menu-admin-product-heading"><h3>{product.name}</h3>{product.badge && <span className="menu-admin-tag">{product.badge === "best_seller" ? "Best Seller" : "Must Try"}</span>}</div><p>{product.categoryName} · {product.sizes.map(size => `${size.name} ${money.format(size.price)}`).join(" · ")}</p>{product.description && <small>{product.description}</small>}<small>{product.available ? product.soldOut ? "Sold out" : "Available" : "Archived"}</small></div>
                            <div className="menu-admin-product-actions"><button onClick={() => editProduct(product)}><Icon name="edit" /> Edit</button>{product.available && <button onClick={() => toggleSoldOut(product)}>{product.soldOut ? "Mark available" : "Mark sold out"}</button>}{product.available && <button className="danger" onClick={() => archiveProduct(product)}><Icon name="box" /> Archive</button>}</div>
                        </article>) : <p className="menu-admin-empty">No products found.</p>}
                    </div>
                    <div className="orders-pagination"><span>Page {products.pagination.page} of {Math.max(products.pagination.totalPages, 1)}</span><div><button disabled={loading || products.pagination.page <= 1} onClick={() => loadProducts(products.pagination.page - 1)}>Previous</button><button disabled={loading || products.pagination.page >= products.pagination.totalPages} onClick={() => loadProducts(products.pagination.page + 1)}>Next</button></div></div>
                </>}

                {tab === "Categories" && <ResourceSection title="Categories" addLabel="Add category" onAdd={() => setResourceEdit({ name: "", description: "", active: true, sortOrder: categories.length + 1, rulesText: "" })}>
                    {categories.map(category => <article className="menu-resource-row" key={category.id}><div><strong>{category.name}</strong><small>{category.active ? "Active" : "Inactive"} · order {category.sortOrder} · {category.sizeTemperatureRules.length} size-temperature rules</small></div><button onClick={() => setResourceEdit({ ...category, rulesText: category.sizeTemperatureRules.map(rule => `${rule.size} | ${rule.temperature}`).join("\n") })}><Icon name="edit" /> Edit</button></article>)}
                </ResourceSection>}
                {tab === "Sugar options" && <ResourceSection title="Sugar options" addLabel="Add option" onAdd={() => setResourceEdit({ name: "", available: true })}>
                    {sugars.map(row => <article className="menu-resource-row" key={row.id}><div><strong>{row.name}</strong><small>{row.available ? "Available to customers" : "Hidden from customers"}</small></div><button onClick={() => setResourceEdit(row)}><Icon name="edit" /> Edit</button></article>)}
                </ResourceSection>}
                {tab === "Add-ons" && <ResourceSection title="Add-ons" addLabel="Add add-on" onAdd={() => setResourceEdit({ name: "", type: "extra", price: "0.00", available: true })}>
                    {addons.map(row => <article className="menu-resource-row" key={row.id}><div><strong>{row.name}</strong><small>{money.format(row.price)} · {row.type} · {row.available ? "Available" : "Inactive"}</small></div><button onClick={() => setResourceEdit({ ...row, price: String(row.price) })}><Icon name="edit" /> Edit</button></article>)}
                </ResourceSection>}
            </section>

            {productForm && <div className="menu-editor-backdrop"><section className="menu-editor" role="dialog" aria-modal="true" aria-labelledby="menu-editor-title">
                <header><div><p className="dashboard-eyebrow">PRODUCT</p><h2 id="menu-editor-title">{productId ? "Edit product" : "Add product"}</h2></div><button onClick={() => setProductForm(null)} aria-label="Close"><Icon name="close" /></button></header>
                <form onSubmit={submitProduct}>
                    <label>Product name<input required maxLength={150} value={productForm.name} onChange={e => updateProductForm("name", e.target.value)} /></label>
                    <label>Description<textarea maxLength={5000} value={productForm.description} onChange={e => updateProductForm("description", e.target.value)} /></label>
                    <label>Category<select required value={productForm.categoryId} onChange={e => updateProductForm("categoryId", e.target.value)}><option value="">Select category</option>{categories.filter(row => row.active || String(row.id) === productForm.categoryId).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
                    <fieldset><legend>Size prices</legend>{productForm.sizes.map((size, index) => <div className="menu-size-input" key={index}><input aria-label="Size name" placeholder="Size (e.g. Half Moon)" required maxLength={50} value={size.name} onChange={e => updateSize(index, "name", e.target.value)} /><input aria-label="Price" type="number" min="0" step="0.01" required value={size.price} onChange={e => updateSize(index, "price", e.target.value)} />{productForm.sizes.length > 1 && <button type="button" onClick={() => updateProductForm("sizes", productForm.sizes.filter((_, i) => i !== index))}><Icon name="trash" /> Remove</button>}</div>)}<button type="button" className="menu-add-row" onClick={() => updateProductForm("sizes", [...productForm.sizes, { name: "", price: "" }])}><Icon name="plus" /> Add size</button></fieldset>
                    <p className="menu-admin-help">Available temperatures and their size pairings are set in the category settings.</p>
                    <fieldset><legend>Product add-ons</legend>{addons.map(addon => <label className="menu-check" key={addon.id}><input type="checkbox" checked={productForm.addonIds.includes(addon.id)} onChange={() => toggleAddon(addon.id)} />{addon.name} · {money.format(addon.price)}{!addon.available && " (inactive)"}</label>)}</fieldset>
                    <label>Badge<select value={productForm.badge} onChange={e => updateProductForm("badge", e.target.value)}><option value="">No badge</option><option value="best_seller">Best Seller</option><option value="must_try">Must Try</option></select></label>
                    <label>Product image (PNG, JPEG, WebP, GIF; max 5 MB)<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => setImageFile(e.target.files?.[0] || null)} /></label>
                    {(imageFile || productForm.imageUrl) && <div className="menu-image-preview">{imageFile ? <span>{imageFile.name}</span> : <img src={productForm.imageUrl} alt="Current product" />}{productForm.imageUrl && <button type="button" onClick={() => { updateProductForm("imageUrl", ""); setImageFile(null); }}>Remove image</button>}</div>}
                    <label className="menu-check"><input type="checkbox" checked={productForm.soldOut} onChange={e => updateProductForm("soldOut", e.target.checked)} />Sold out</label>
                    <label className="menu-check"><input type="checkbox" checked={productForm.available} onChange={e => updateProductForm("available", e.target.checked)} />Active on customer menu</label>
                    <div className="menu-editor-actions"><button type="button" onClick={() => setProductForm(null)}>Cancel</button><button className="orders-apply" disabled={saving}>{saving ? "Saving…" : "Save product"}</button></div>
                </form>
            </section></div>}

            {resourceEdit && <div className="menu-editor-backdrop"><section className="menu-editor resource-editor" role="dialog" aria-modal="true"><header><div><p className="dashboard-eyebrow">MENU SETTINGS</p><h2>Edit {tab.toLowerCase()}</h2></div><button onClick={() => setResourceEdit(null)} aria-label="Close"><Icon name="close" /></button></header>
                {tab === "Categories" && <form onSubmit={saveCategoryForm}><label>Name<input required maxLength={100} value={resourceEdit.name} onChange={e => setResourceEdit({ ...resourceEdit, name: e.target.value })} /></label><label>Description<textarea maxLength={2000} value={resourceEdit.description} onChange={e => setResourceEdit({ ...resourceEdit, description: e.target.value })} /></label><label>Display order<input type="number" min="0" value={resourceEdit.sortOrder} onChange={e => setResourceEdit({ ...resourceEdit, sortOrder: e.target.value })} /></label><label>Allowed size and temperature pairs <small>One per line: Size | hot or Size | iced</small><textarea required value={resourceEdit.rulesText} onChange={e => setResourceEdit({ ...resourceEdit, rulesText: e.target.value })} placeholder={"Crescent | hot\nHalf Moon | hot\nHalf Moon | iced\nFull Moon | iced"} /></label><label className="menu-check"><input type="checkbox" checked={resourceEdit.active} onChange={e => setResourceEdit({ ...resourceEdit, active: e.target.checked })} />Active category</label><FormActions saving={saving} onCancel={() => setResourceEdit(null)} /></form>}
                {tab === "Sugar options" && <form onSubmit={saveSugar}><label>Label<input required maxLength={50} value={resourceEdit.name} onChange={e => setResourceEdit({ ...resourceEdit, name: e.target.value })} /></label><label className="menu-check"><input type="checkbox" checked={resourceEdit.available} onChange={e => setResourceEdit({ ...resourceEdit, available: e.target.checked })} />Available to customers</label><FormActions saving={saving} onCancel={() => setResourceEdit(null)} /></form>}
                {tab === "Add-ons" && <form onSubmit={saveAddon}><label>Name<input required maxLength={100} value={resourceEdit.name} onChange={e => setResourceEdit({ ...resourceEdit, name: e.target.value })} /></label><label>Type<input required maxLength={30} value={resourceEdit.type} onChange={e => setResourceEdit({ ...resourceEdit, type: e.target.value })} /></label><label>Price<input required type="number" min="0" step="0.01" value={resourceEdit.price} onChange={e => setResourceEdit({ ...resourceEdit, price: e.target.value })} /></label><label className="menu-check"><input type="checkbox" checked={resourceEdit.available} onChange={e => setResourceEdit({ ...resourceEdit, available: e.target.checked })} />Available to customers</label><FormActions saving={saving} onCancel={() => setResourceEdit(null)} /></form>}
            </section></div>}
        </main>
    );
}

function FormActions({ saving, onCancel }) { return <div className="menu-editor-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="orders-apply" disabled={saving}>{saving ? "Saving…" : "Save"}</button></div>; }
function ResourceSection({ title, addLabel, onAdd, children }) { return <section className="menu-resource-section"><div className="menu-admin-section-head"><div><p className="dashboard-eyebrow">MENU SETTINGS</p><h2>{title}</h2></div><button className="orders-apply" onClick={onAdd}><Icon name="plus" /> {addLabel}</button></div><div className="menu-resource-list">{children}</div></section>; }

export default AdminMenuPage;
