import { useCallback, useEffect, useState } from "react";
import { getCurrentAdmin, logoutAdmin } from "../services/adminAuthService";
import { createCoupon, fetchCouponRedemptions, fetchCoupons, setCouponStatus, updateCoupon } from "../services/adminCouponService";
import Icon from "../components/Icon";
import { AdminSidebarBackdrop, AdminSidebarToggle } from "../components/AdminSidebar";
import { useAdminSidebar } from "../components/adminSidebarState";

const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const blank = () => ({ code: "", discountType: "percentage", discountValue: "", minOrder: "0", maxDiscount: "", maxUses: "", startDate: "", endDate: "", isActive: true });
const inputDate = value => value ? String(value).replace(" ", "T").slice(0, 16) : "";
const readableStatus = value => ({ active: "Active", inactive: "Inactive", scheduled: "Scheduled", expired: "Expired", exhausted: "Exhausted" }[value] || value);

function AdminCouponsPage({ onLogout, onUnauthenticated }) {
    const { isMobile, isOpen, shellClassName } = useAdminSidebar();
    const [admin, setAdmin] = useState(null);
    const [coupons, setCoupons] = useState({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("all");
    const [sort, setSort] = useState("newest");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [editor, setEditor] = useState(null);
    const [historyCoupon, setHistoryCoupon] = useState(null);
    const [historyStatus, setHistoryStatus] = useState("all");
    const [history, setHistory] = useState(null);
    const [historyLoading, setHistoryLoading] = useState(false);

    const loadCoupons = useCallback(async (page = 1) => {
        setLoading(true); setError("");
        try { setCoupons(await fetchCoupons({ search, status, sort, page, limit: 20 })); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setLoading(false); }
    }, [search, status, sort, onUnauthenticated]);

    useEffect(() => {
        let active = true;
        getCurrentAdmin().then(result => { if (active) { setAdmin(result.admin); loadCoupons(); } })
            .catch(requestError => { if (active) { if (requestError.status === 401) onUnauthenticated(); else { setError(requestError.message); setLoading(false); } } });
        return () => { active = false; };
    }, [loadCoupons, onUnauthenticated]);

    async function signOut() { try { await logoutAdmin(); } finally { onLogout(); } }
    function startEdit(coupon = null) {
        setError("");
        setEditor(coupon ? { id: coupon.id, form: { code: coupon.code, discountType: coupon.discountType, discountValue: String(coupon.discountValue), minOrder: String(coupon.minOrder), maxDiscount: coupon.maxDiscount == null ? "" : String(coupon.maxDiscount), maxUses: coupon.maxUses == null ? "" : String(coupon.maxUses), startDate: inputDate(coupon.startDate), endDate: inputDate(coupon.endDate), isActive: coupon.isActive } } : { id: null, form: blank() });
    }
    function updateForm(field, value) { setEditor(current => ({ ...current, form: { ...current.form, [field]: value } })); }

    async function save(event) {
        event.preventDefault(); setSaving(true); setError("");
        const form = editor.form;
        const value = { ...form, discountValue: Number(form.discountValue), minOrder: Number(form.minOrder), maxDiscount: form.discountType === "percentage" && form.maxDiscount !== "" ? Number(form.maxDiscount) : null, maxUses: form.maxUses === "" ? null : Number(form.maxUses), startDate: form.startDate || null, endDate: form.endDate || null };
        try {
            if (editor.id) await updateCoupon(editor.id, value); else await createCoupon(value);
            setEditor(null); setNotice("Coupon saved."); await loadCoupons(coupons.pagination.page);
        } catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setSaving(false); }
    }

    async function toggleCoupon(coupon) {
        const next = !coupon.isActive;
        if (!next && !window.confirm(`Deactivate ${coupon.code}? Existing orders and redemption history will remain unchanged.`)) return;
        setError("");
        try { await setCouponStatus(coupon.id, next); setNotice(`${coupon.code} is now ${next ? "active" : "inactive"}.`); await loadCoupons(coupons.pagination.page); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
    }

    const loadHistory = useCallback(async (page = 1) => {
        if (!historyCoupon) return;
        setHistoryLoading(true);
        try { setHistory(await fetchCouponRedemptions(historyCoupon.id, { status: historyStatus, page, limit: 20 })); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setHistoryLoading(false); }
    }, [historyCoupon, historyStatus, onUnauthenticated]);
    useEffect(() => { if (historyCoupon) loadHistory(); }, [historyCoupon, historyStatus, loadHistory]);

    return <main className={shellClassName}>
        <AdminSidebarToggle />
        <aside id="admin-sidebar" className="dashboard-sidebar" role={isMobile && isOpen ? "dialog" : undefined} aria-modal={isMobile && isOpen ? "true" : undefined}><div className="dashboard-logo"><img src="/Logo.png" alt="Moon Kofi" /></div><p className="dashboard-nav-label">WORKSPACE</p>
            <nav className="dashboard-nav" aria-label="Admin navigation">
                <a className="dashboard-nav-item" href="/admin"><Icon name="dashboard" />Dashboard</a><a className="dashboard-nav-item" href="/admin/orders"><Icon name="orders" />Orders</a>
                <a className="dashboard-nav-item" href="/admin/menu"><Icon name="box" />Menu Management</a><a className="dashboard-nav-item" href="/admin/schedules"><Icon name="schedule" />Schedule Management</a>
                <a className="dashboard-nav-item active" href="/admin/coupons" aria-current="page"><Icon name="coupon" />Coupons</a>
            </nav><div className="dashboard-sidebar-bottom"><div className="dashboard-user"><span className="dashboard-avatar">{admin?.username?.slice(0, 1).toUpperCase() || "M"}</span><span><strong>{admin?.username || "Owner"}</strong><small>Store owner</small></span></div><button className="dashboard-logout" onClick={signOut}><Icon name="logout" /> Sign out</button></div>
        </aside>
        <AdminSidebarBackdrop />
        <section className="dashboard-main menu-admin-main">
            <header className="dashboard-header"><div><p className="dashboard-eyebrow">MOON KOFI · OWNER PORTAL</p><h1>Coupon Management</h1><p className="dashboard-welcome">Create offers and review coupon reservations and redemptions.</p></div><button className="dashboard-refresh" onClick={() => loadCoupons(coupons.pagination.page)} disabled={loading}><Icon name="refresh" /> Refresh</button></header>
            {error && <div className="dashboard-error" role="alert"><span>{error}</span><button onClick={() => setError("")}>Dismiss</button></div>}
            {notice && <div className="menu-admin-notice" role="status">{notice}<button onClick={() => setNotice("")}>Dismiss</button></div>}
            <form className="menu-admin-filters coupon-filters" onSubmit={event => { event.preventDefault(); loadCoupons(1); }}>
                <label>Search code<input value={search} onChange={event => setSearch(event.target.value)} placeholder="e.g. MOON10" maxLength={100} /></label>
                <label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="scheduled">Scheduled</option><option value="expired">Expired</option><option value="exhausted">Exhausted</option></select></label>
                <label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="code">Code</option><option value="expiration">Expiration</option><option value="usage">Usage</option></select></label><button className="orders-apply">Apply</button>
            </form>
            <div className="menu-admin-section-head"><div><p className="dashboard-eyebrow">PROMOTIONS</p><h2>{coupons.pagination.total} coupons</h2></div><button className="orders-apply" onClick={() => startEdit()}><Icon name="plus" /> Add coupon</button></div>
            <div className="coupon-table-wrap"><table className="coupon-table"><thead><tr><th>Code</th><th>Discount</th><th>Minimum</th><th>Max discount</th><th>Usage</th><th>Expiration</th><th>Status</th><th>Actions</th></tr></thead><tbody>
                {loading ? <tr><td colSpan="8" className="coupon-empty">Loading coupons…</td></tr> : coupons.data.length ? coupons.data.map(coupon => <tr key={coupon.id}>
                    <td data-label="Code"><strong>{coupon.code}</strong></td><td data-label="Discount">{coupon.discountType === "percentage" ? `${coupon.discountValue}%` : `${money.format(coupon.discountValue)} off`}</td><td data-label="Minimum">{money.format(coupon.minOrder)}</td><td data-label="Max discount">{coupon.maxDiscount == null ? "—" : money.format(coupon.maxDiscount)}</td>
                    <td data-label="Usage">{coupon.usedCount}{coupon.maxUses == null ? " / ∞" : ` / ${coupon.maxUses}`}<small className="coupon-usage-detail">{coupon.reservedCount} reserved · {coupon.redeemedCount} redeemed · {coupon.releasedCount} released</small></td>
                    <td data-label="Expiration">{coupon.endDate ? new Date(`${String(coupon.endDate).replace(" ", "T")}+08:00`).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" }) : "No expiry"}</td><td data-label="Status"><span className={`coupon-status coupon-status-${coupon.status}`}>{readableStatus(coupon.status)}</span></td>
                    <td data-label="Actions"><div className="coupon-actions"><button onClick={() => startEdit(coupon)}><Icon name="edit" /> Edit</button><button onClick={() => { setHistoryCoupon(coupon); setHistoryStatus("all"); }}><Icon name="clock" /> History</button><button onClick={() => toggleCoupon(coupon)}>{coupon.isActive ? "Deactivate" : "Activate"}</button></div></td>
                </tr>) : <tr><td colSpan="8" className="coupon-empty">No coupons match these filters.</td></tr>}
            </tbody></table></div>
            <div className="orders-pagination"><span>Page {coupons.pagination.page} of {Math.max(coupons.pagination.totalPages, 1)}</span><div><button disabled={loading || coupons.pagination.page <= 1} onClick={() => loadCoupons(coupons.pagination.page - 1)}>Previous</button><button disabled={loading || coupons.pagination.page >= coupons.pagination.totalPages} onClick={() => loadCoupons(coupons.pagination.page + 1)}>Next</button></div></div>
        </section>
        {editor && <div className="menu-editor-backdrop coupon-backdrop"><section className="menu-editor coupon-editor" role="dialog" aria-modal="true" aria-labelledby="coupon-editor-title"><header><div><p className="dashboard-eyebrow">PROMOTION</p><h2 id="coupon-editor-title">{editor.id ? "Edit coupon" : "Create coupon"}</h2></div><button onClick={() => setEditor(null)} aria-label="Close"><Icon name="close" /></button></header>
            <form onSubmit={save}>
                <label>Coupon code<input required maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,39}" value={editor.form.code} onChange={event => updateForm("code", event.target.value.toUpperCase())} placeholder="MOON10" /></label>
                <div className="coupon-form-grid"><label>Discount type<select value={editor.form.discountType} onChange={event => updateForm("discountType", event.target.value)}><option value="percentage">Percentage</option><option value="fixed">Fixed amount</option></select></label>
                    <label>Discount value<input required type="number" min="0.01" max={editor.form.discountType === "percentage" ? "100" : undefined} step="0.01" value={editor.form.discountValue} onChange={event => updateForm("discountValue", event.target.value)} /></label></div>
                <div className="coupon-form-grid"><label>Minimum subtotal (₱)<input required type="number" min="0" step="0.01" value={editor.form.minOrder} onChange={event => updateForm("minOrder", event.target.value)} /></label>
                    {editor.form.discountType === "percentage" && <label>Maximum discount (₱)<input type="number" min="0.01" step="0.01" value={editor.form.maxDiscount} onChange={event => updateForm("maxDiscount", event.target.value)} placeholder="No cap" /></label>}</div>
                <label>Maximum total uses<input type="number" min="1" step="1" value={editor.form.maxUses} onChange={event => updateForm("maxUses", event.target.value)} placeholder="Unlimited" /></label>
                <p className="coupon-time-note">Start and expiration times use Asia/Manila. Leave blank for no date limit.</p>
                <div className="coupon-form-grid"><label>Starts at<input type="datetime-local" value={editor.form.startDate} onChange={event => updateForm("startDate", event.target.value)} /></label><label>Expires at<input type="datetime-local" value={editor.form.endDate} onChange={event => updateForm("endDate", event.target.value)} /></label></div>
                <label className="coupon-active-toggle"><input type="checkbox" checked={editor.form.isActive} onChange={event => updateForm("isActive", event.target.checked)} /> Active</label>
                <div className="menu-editor-actions"><button type="button" onClick={() => setEditor(null)}>Cancel</button><button className="orders-apply" disabled={saving}>{saving ? "Saving…" : "Save coupon"}</button></div>
            </form></section></div>}
        {historyCoupon && <div className="menu-editor-backdrop coupon-backdrop"><section className="menu-editor coupon-history" role="dialog" aria-modal="true" aria-labelledby="coupon-history-title"><header><div><p className="dashboard-eyebrow">REDEMPTION RECORDS</p><h2 id="coupon-history-title">{historyCoupon.code} history</h2></div><button onClick={() => { setHistoryCoupon(null); setHistory(null); }} aria-label="Close"><Icon name="close" /></button></header>
            <label className="coupon-history-filter">Status<select value={historyStatus} onChange={event => setHistoryStatus(event.target.value)}><option value="all">All</option><option value="RESERVED">Reserved</option><option value="REDEEMED">Redeemed</option><option value="RELEASED">Released</option></select></label>
            <div className="coupon-table-wrap"><table className="coupon-table"><thead><tr><th>Order</th><th>Customer</th><th>Discount</th><th>Status</th><th>Last updated</th></tr></thead><tbody>{historyLoading ? <tr><td colSpan="5" className="coupon-empty">Loading history…</td></tr> : history?.data?.length ? history.data.map(row => <tr key={row.id}><td data-label="Order">{row.orderNumber || "—"}</td><td data-label="Customer">{row.customerName || "—"}</td><td data-label="Discount">{row.discountAmount == null ? "—" : money.format(row.discountAmount)}</td><td data-label="Status">{row.status}</td><td data-label="Last updated">{row.eventAt ? new Date(`${row.eventAt.replace(" ", "T")}+08:00`).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "—"}</td></tr>) : <tr><td colSpan="5" className="coupon-empty">No redemption records for this filter.</td></tr>}</tbody></table></div>
            {history?.pagination && <div className="orders-pagination"><span>Page {history.pagination.page} of {Math.max(history.pagination.totalPages, 1)}</span><div><button disabled={historyLoading || history.pagination.page <= 1} onClick={() => loadHistory(history.pagination.page - 1)}>Previous</button><button disabled={historyLoading || history.pagination.page >= history.pagination.totalPages} onClick={() => loadHistory(history.pagination.page + 1)}>Next</button></div></div>}
        </section></div>}
    </main>;
}

export default AdminCouponsPage;
