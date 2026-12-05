import { useCallback, useEffect, useState } from "react";
import { getCurrentAdmin, logoutAdmin } from "../services/adminAuthService";
import { confirmOrderPayment, fetchOrderDetails, fetchOrders, updateOrderStatus } from "../services/adminOrderService";
import Icon from "../components/Icon";
import { AdminSidebarBackdrop, AdminSidebarToggle } from "../components/AdminSidebar";
import { useAdminSidebar } from "../components/adminSidebarState";

const statuses = ["Pending", "Accepted", "Preparing", "Ready for Pickup", "Done", "Declined", "Cancelled", "Expired"];
const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const dateTime = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const shortDate = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric", year: "numeric" });
const clock = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
const manilaDate = (date, time = "00:00:00") => new Date(`${date}T${time}+08:00`);
const formatPickup = (date, time) => date ? `${shortDate.format(manilaDate(date))} · ${clock.format(manilaDate(date, time))}` : "—";

function StatusBadge({ status }) {
    return <span className={`dashboard-status status-${String(status).toLowerCase().replaceAll(" ", "-")}`}>{status}</span>;
}

function AdminOrdersPage({ onLogout, onUnauthenticated }) {
    const { isMobile, isOpen, shellClassName } = useAdminSidebar();
    const [admin, setAdmin] = useState(null);
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [pickupDate, setPickupDate] = useState("");
    const [sort, setSort] = useState("newest");
    const [page, setPage] = useState(1);
    const [result, setResult] = useState({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [detail, setDetail] = useState(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState("");

    const loadOrders = useCallback(async (pageToLoad, filters) => {
        setLoading(true);
        setError("");
        try {
            setResult(await fetchOrders({ ...filters, page: pageToLoad, limit: 20 }));
        } catch (loadError) {
            if (loadError.status === 401) onUnauthenticated();
            else setError(loadError.message);
        } finally { setLoading(false); }
    }, [onUnauthenticated]);

    useEffect(() => {
        let active = true;
        getCurrentAdmin().then(current => {
            if (!active) return;
            setAdmin(current.admin);
            loadOrders(1, { search: "", status: "", pickupDate: "", sort: "newest" });
        }).catch(authError => {
            if (!active) return;
            if (authError.status === 401) onUnauthenticated();
            else { setError(authError.message); setLoading(false); }
        });
        return () => { active = false; };
    }, [loadOrders, onUnauthenticated]);

    async function openDetails(id) {
        setDetail(null);
        setDetailError("");
        setDetailLoading(true);
        try { setDetail(await fetchOrderDetails(id)); }
        catch (loadError) {
            if (loadError.status === 401) onUnauthenticated();
            else setDetailError(loadError.message);
        } finally { setDetailLoading(false); }
    }

    async function submitStatus(nextStatus) {
        if (!detail || busy) return;
        const confirmation = nextStatus === "Declined"
            ? `Decline order ${detail.orderNumber}?`
            : nextStatus === "Cancelled"
                ? `Cancel order ${detail.orderNumber}?`
                : nextStatus === "Done"
                    ? `Mark ${detail.orderNumber} as Done?`
                    : `Move ${detail.orderNumber} to ${nextStatus}?`;
        if (!window.confirm(confirmation)) return;
        setBusy(true);
        setDetailError("");
        try {
            await updateOrderStatus(detail.id, nextStatus);
            await openDetails(detail.id);
            await loadOrders(page, { search, status, pickupDate, sort });
        } catch (actionError) {
            if (actionError.status === 401) onUnauthenticated();
            else setDetailError(actionError.message);
        } finally { setBusy(false); }
    }

    async function submitPaymentConfirmation() {
        if (!detail || busy || !window.confirm(`Confirm that payment for ${detail.orderNumber} has been received?`)) return;
        setBusy(true);
        setDetailError("");
        try {
            await confirmOrderPayment(detail.id);
            await openDetails(detail.id);
            await loadOrders(page, { search, status, pickupDate, sort });
        } catch (actionError) {
            if (actionError.status === 401) onUnauthenticated();
            else setDetailError(actionError.message);
        } finally { setBusy(false); }
    }

    async function signOut() {
        try { await logoutAdmin(); }
        finally { onLogout(); }
    }

    const pagination = result.pagination || { page: 1, total: 0, totalPages: 0 };
    const statusActions = detail ? ({
        Pending: ["Accepted", "Declined"],
        Accepted: [...(detail.payment.status === "Paid" ? ["Preparing"] : []), "Cancelled"],
        Preparing: ["Ready for Pickup", "Cancelled"],
        "Ready for Pickup": ["Done", "Cancelled"],
        Done: [], Declined: [], Cancelled: [], Expired: []
    }[detail.status] || []) : [];

    return (
        <main className={shellClassName}>
            <AdminSidebarToggle />
            <aside id="admin-sidebar" className="dashboard-sidebar" role={isMobile && isOpen ? "dialog" : undefined} aria-modal={isMobile && isOpen ? "true" : undefined}>
                <div className="dashboard-logo"><img src="/Logo.png" alt="Moon Kofi" /></div>
                <p className="dashboard-nav-label">WORKSPACE</p>
                <nav className="dashboard-nav" aria-label="Admin navigation">
                    <a className="dashboard-nav-item" href="/admin"><Icon name="dashboard" />Dashboard</a>
                    <span className="dashboard-nav-item active" aria-current="page"><Icon name="orders" />Orders</span>
                    <a className="dashboard-nav-item" href="/admin/menu"><Icon name="box" />Menu Management</a>
                    <a className="dashboard-nav-item" href="/admin/schedules"><Icon name="schedule" />Schedule Management</a>
                    <a className="dashboard-nav-item" href="/admin/coupons"><Icon name="coupon" />Coupons</a>
                </nav>
                <div className="dashboard-sidebar-bottom"><div className="dashboard-user"><span className="dashboard-avatar">{admin?.username?.slice(0, 1).toUpperCase() || "M"}</span><span><strong>{admin?.username || "Owner"}</strong><small>Store owner</small></span></div><button className="dashboard-logout" onClick={signOut}><Icon name="logout" /> Sign out</button></div>
            </aside>
            <AdminSidebarBackdrop />

            <section className="dashboard-main orders-main">
                <header className="dashboard-header"><div><p className="dashboard-eyebrow">MOON KOFI · OWNER PORTAL</p><h1>Orders</h1><p className="dashboard-welcome">Search, review, and update customer orders.</p></div><button className="dashboard-refresh" onClick={() => loadOrders(page, { search, status, pickupDate, sort })} disabled={loading}>{loading ? "Refreshing…" : <><Icon name="refresh" /> Refresh</>}</button></header>

                <form className="orders-filters" onSubmit={event => { event.preventDefault(); setPage(1); loadOrders(1, { search, status, pickupDate, sort }); }}>
                    <label className="orders-search"><span>Search orders</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Order number, customer, or phone" maxLength={100} /></label>
                    <label><span>Status</span><select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{statuses.map(value => <option key={value}>{value}</option>)}</select></label>
                    <label><span>Pickup date</span><input type="date" value={pickupDate} onChange={event => setPickupDate(event.target.value)} /></label>
                    <label><span>Sort</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
                    <button type="submit" className="orders-apply">Search</button>
                </form>
                {error && <div className="dashboard-error" role="alert"><span>{error}</span><button onClick={() => loadOrders(page, { search, status, pickupDate, sort })}>Try again</button></div>}

                <section className="dashboard-table-section orders-list-section">
                    <div className="dashboard-section-title"><div><p className="dashboard-eyebrow">ORDER REGISTER</p><h2>{pagination.total.toLocaleString("en-PH")} orders</h2></div><span className="dashboard-future-label">Page {pagination.page || page} of {pagination.totalPages || 1}</span></div>
                    <div className="dashboard-table-wrap orders-table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Order date</th><th>Pickup schedule</th><th>Payment</th><th>Status</th><th className="align-right">Total</th><th>Details</th></tr></thead><tbody>
                        {loading ? <tr><td className="dashboard-empty" colSpan={8}>Loading orders…</td></tr> : result.data.length ? result.data.map(order => <tr key={order.id}><td className="order-number" data-label="Order">{order.orderNumber}</td><td data-label="Customer"><strong>{order.customerName}</strong><small className="table-secondary">{order.contactNumber}</small></td><td data-label="Order date">{order.createdAt ? dateTime.format(new Date(`${order.createdAt.replace(" ", "T")}+08:00`)) : "—"}</td><td data-label="Pickup schedule">{shortDate.format(manilaDate(order.pickupDate))}<small className="table-secondary">{clock.format(manilaDate(order.pickupDate, order.pickupTime))}</small></td><td data-label="Payment"><span className={`payment-pill ${order.paymentStatus === "Paid" ? "paid" : "unpaid"}`}>{order.paymentStatus}</span></td><td data-label="Status"><StatusBadge status={order.status} /></td><td className="align-right" data-label="Total">{currency.format(order.totalAmount)}</td><td data-label="Details"><button className="orders-view-button" onClick={() => openDetails(order.id)}>View</button></td></tr>) : <tr><td className="dashboard-empty" colSpan={8}>No orders match these filters.</td></tr>}
                    </tbody></table></div>
                    <div className="orders-pagination"><span>Showing {result.data.length ? (pagination.page - 1) * pagination.limit + 1 : 0}–{(pagination.page - 1) * pagination.limit + result.data.length} of {pagination.total}</span><div><button disabled={loading || pagination.page <= 1} onClick={() => { const next = page - 1; setPage(next); loadOrders(next, { search, status, pickupDate, sort }); }}>Previous</button><button disabled={loading || pagination.page >= pagination.totalPages} onClick={() => { const next = page + 1; setPage(next); loadOrders(next, { search, status, pickupDate, sort }); }}>Next</button></div></div>
                </section>
            </section>

            {(detailLoading || detail || detailError) && <div className="order-detail-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) { setDetail(null); setDetailError(""); } }}>
                <section className="order-detail-panel" role="dialog" aria-modal="true" aria-label="Order details">
                    <header className="order-detail-header"><div><p className="dashboard-eyebrow">ORDER DETAILS</p><h2>{detail?.orderNumber || (detailLoading ? "Loading order…" : "Order")}</h2></div><button aria-label="Close order details" onClick={() => { setDetail(null); setDetailError(""); }}><Icon name="close" /></button></header>
                    {detailLoading ? <p className="order-detail-loading">Loading order details…</p> : detailError && !detail ? <p className="orders-detail-error">{detailError}</p> : detail && <>
                        <div className="order-detail-summary"><StatusBadge status={detail.status} /><span className={`payment-pill ${detail.payment.status === "Paid" ? "paid" : "unpaid"}`}>{detail.payment.status}</span></div>
                        {detailError && <p className="orders-detail-error" role="alert">{detailError}</p>}
                        <div className="order-detail-grid">
                            <div><small>Customer</small><strong>{detail.customer.name}</strong></div>
                            <div><small>Contact</small><strong>{detail.customer.contactNumber}</strong></div>
                            <div><small>Ordered</small><strong>{detail.createdAt ? dateTime.format(new Date(`${detail.createdAt.replace(" ", "T")}+08:00`)) : "—"}</strong></div>
                            <div><small>Pickup</small><strong>{formatPickup(detail.pickup.date, detail.pickup.startTime)}</strong></div>
                            <div><small>Pickup reservation</small><strong>{detail.slotReserved ? "Reserved" : "Not reserved"}</strong></div>
                            {detail.payment.deadline && detail.status === "Accepted" && detail.payment.status !== "Paid" && (
                                <div><small>Payment deadline</small><strong>{dateTime.format(new Date(`${detail.payment.deadline.replace(" ", "T")}+08:00`))}</strong><small className="table-secondary">{formatRemaining(detail.payment.remainingSeconds)} remaining at refresh</small></div>
                            )}
                        </div>
                        {detail.customerNotes && <div className="order-customer-notes"><small>Customer instructions</small><p>{detail.customerNotes}</p></div>}
                        <h3 className="order-detail-section-title">Items</h3>
                        <div className="order-detail-items">{detail.items.map(item => <article className="order-detail-item" key={item.id}><div className="order-detail-item-heading"><strong>{item.quantity} × {item.name}</strong><b>{currency.format(item.lineTotal)}</b></div><p>{[item.temperature, item.size, `${item.sugar || "Regular"} sugar`].filter(Boolean).join(" · ")}</p>{item.addons.length > 0 && <small>Add-ons: {item.addons.map(addon => `${addon.name} (${currency.format(addon.price)})`).join(", ")}</small>}{item.notes && <small className="detail-special-note">Instructions: {item.notes}</small>}<small>Unit price: {currency.format(item.unitPrice)}{item.addons.length ? " + add-ons" : ""}</small></article>)}</div>
                        <div className="order-pricing"><div><span>Subtotal</span><strong>{currency.format(detail.pricing.subtotal)}</strong></div>{detail.pricing.couponCode && <div><span>Coupon · {detail.pricing.couponCode}</span><strong>Applied</strong></div>}<div><span>Discount</span><strong>−{currency.format(detail.pricing.discountAmount)}</strong></div><div className="order-final-total"><span>Total</span><strong>{currency.format(detail.pricing.totalAmount)}</strong></div><div><span>Payment confirmed</span><strong>{detail.payment.paidAt ? dateTime.format(new Date(`${String(detail.payment.paidAt).replace(" ", "T")}+08:00`)) : "Not recorded"}</strong></div></div>
                        <h3 className="order-detail-section-title">Status history</h3>
                        {detail.history.length ? <ol className="order-history">{detail.history.map((entry, index) => <li key={`${entry.changedAt}-${index}`}><span className="order-history-dot" /><div><strong>{entry.oldStatus || "Order created"} <Icon name="arrowRight" /> {entry.newStatus}</strong><small>{entry.changedBy} · {entry.changedAt ? dateTime.format(new Date(`${entry.changedAt.replace(" ", "T")}+08:00`)) : "Time unavailable"}</small></div></li>)}</ol> : <p className="order-history-empty">No status changes have been recorded.</p>}
                        <div className="order-action-area">
                            {detail.status === "Pending" && <div className="capacity-notice">Accepting reserves this pickup time if it still has capacity and starts the payment window.</div>}
                            {detail.status === "Accepted" && detail.payment.status !== "Paid" && <button className="order-action-button payment-confirm-button" disabled={busy} onClick={submitPaymentConfirmation}>{busy ? "Confirming…" : "Confirm payment received"}</button>}
                            {statusActions.map(action => <button key={action} className={`order-action-button ${["Declined", "Cancelled"].includes(action) ? "danger" : ""}`} disabled={busy} onClick={() => submitStatus(action)}>{busy ? "Saving…" : action === "Accepted" ? "Accept & reserve pickup" : action === "Done" ? "Mark Done" : action === "Ready for Pickup" ? "Mark Ready for Pickup" : action === "Declined" ? "Decline order" : action === "Cancelled" ? "Cancel order" : action}</button>)}
                        </div>
                    </>}
                </section>
            </div>}
        </main>
    );
}

export default AdminOrdersPage;

function formatRemaining(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    return `${Math.floor(total / 60)}m ${total % 60}s`;
}
