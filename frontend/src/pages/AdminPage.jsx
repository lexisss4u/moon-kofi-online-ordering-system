import { useCallback, useEffect, useState } from "react";
import { getCurrentAdmin, logoutAdmin } from "../services/adminAuthService";
import { fetchDashboard } from "../services/dashboardService";
import Icon from "../components/Icon";
import { AdminSidebarBackdrop, AdminSidebarToggle } from "../components/AdminSidebar";
import { useAdminSidebar } from "../components/adminSidebarState";

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const dateFormat = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", weekday: "long", month: "long", day: "numeric", year: "numeric" });
const shortDateFormat = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const timeFormat = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });

function parseManilaDate(date, time = "00:00:00") {
    return new Date(`${date}T${time}+08:00`);
}

function formatPickup(date, time) {
    return `${dateFormat.format(parseManilaDate(date))} · ${timeFormat.format(parseManilaDate(date, time))}`;
}

function StatusBadge({ status }) {
    return <span className={`dashboard-status status-${String(status).toLowerCase().replaceAll(" ", "-")}`}>{status}</span>;
}

function EmptyRow({ columns, children = "No orders to show." }) {
    return <tr><td className="dashboard-empty" colSpan={columns}><Icon name="menu" size={18} /><span>{children}</span></td></tr>;
}

function AdminPage({ onAuthenticated, onLogout, onUnauthenticated }) {
    const { isMobile, isOpen, shellClassName } = useAdminSidebar();
    const [admin, setAdmin] = useState(null);
    const [dashboard, setDashboard] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [loggingOut, setLoggingOut] = useState(false);

    const loadDashboard = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            setDashboard(await fetchDashboard());
        } catch (loadError) {
            if (loadError.status === 401) onUnauthenticated();
            else setError(loadError.message);
        } finally {
            setLoading(false);
        }
    }, [onUnauthenticated]);

    useEffect(() => {
        let active = true;
        getCurrentAdmin().then(result => {
            if (!active) return;
            setAdmin(result.admin);
            onAuthenticated(result.admin);
            loadDashboard();
        }).catch(authError => {
            if (!active) return;
            if (authError.status === 401) onUnauthenticated();
            else { setError(authError.message); setLoading(false); }
        });
        return () => { active = false; };
    }, [loadDashboard, onAuthenticated, onUnauthenticated]);

    async function handleLogout() {
        setLoggingOut(true);
        try { await logoutAdmin(); }
        finally { onLogout(); }
    }

    const dateLabel = dashboard?.businessDate
        ? `Today · ${shortDateFormat.format(parseManilaDate(dashboard.businessDate))}`
        : "Loading business date…";
    const statCounts = Object.fromEntries((dashboard?.orderStats?.byStatus || []).map(item => [item.status, item.count]));
    const statCards = [
        ["Total orders", dashboard?.orderStats?.total, "all statuses", "#5d4934"],
        ["Pending", statCounts.Pending, "awaiting review", "#a8752f"],
        ["Accepted", statCounts.Accepted, "confirmed", "#50715d"],
        ["Preparing", statCounts.Preparing, "in progress", "#7964a2"],
        ["Ready for pickup", statCounts["Ready for Pickup"], "awaiting pickup", "#3c7890"],
        ["Completed", statCounts.Done, "done orders", "#58805c"]
    ];

    return (
            <main className={shellClassName}>
                <AdminSidebarToggle />
                <aside id="admin-sidebar" className="dashboard-sidebar" role={isMobile && isOpen ? "dialog" : undefined} aria-modal={isMobile && isOpen ? "true" : undefined}>
                <div className="dashboard-logo"><img src="/Logo.png" alt="Moon Kofi" /></div>
                <p className="dashboard-nav-label">WORKSPACE</p>
                <nav className="dashboard-nav" aria-label="Admin navigation">
                    <span className="dashboard-nav-item active" aria-current="page"><Icon name="dashboard" />Dashboard</span>
                    <a className="dashboard-nav-item" href="/admin/orders"><Icon name="orders" />Orders</a>
                    <a className="dashboard-nav-item" href="/admin/menu"><Icon name="box" />Menu Management</a>
                    <a className="dashboard-nav-item" href="/admin/schedules"><Icon name="schedule" />Schedule Management</a>
                    <a className="dashboard-nav-item" href="/admin/coupons"><Icon name="coupon" />Coupons</a>
                </nav>
                <div className="dashboard-sidebar-bottom">
                    <div className="dashboard-user"><span className="dashboard-avatar">{admin?.username?.slice(0, 1).toUpperCase() || "M"}</span><span><strong>{admin?.username || "Owner"}</strong><small>Store owner</small></span></div>
                    <button className="dashboard-logout" onClick={handleLogout} disabled={loggingOut}>{loggingOut ? "Signing out…" : <><Icon name="logout" /> Sign out</>}</button>
                </div>
            </aside>
            <AdminSidebarBackdrop />

            <section className="dashboard-main dashboard-home">
                    <header className="dashboard-header">
                    <div><p className="dashboard-eyebrow">MOON KOFI · OWNER PORTAL</p><h1>Dashboard</h1><p className="dashboard-welcome">Welcome back, {admin?.username || "Owner"}. Here’s your store overview.</p></div>
                    <div className="dashboard-header-actions"><span className="dashboard-date">{dateLabel}</span><button className="dashboard-refresh" onClick={loadDashboard} disabled={loading}>{loading ? "Refreshing…" : <><Icon name="refresh" /> Refresh</>}</button></div>
                </header>

                {error && <div className="dashboard-error" role="alert"><span>{error}</span><button onClick={loadDashboard}>Try again</button></div>}

                <section className="dashboard-stats" aria-label="Order statistics">
                    {statCards.map(([label, value, helper, tone]) => <article className={`dashboard-stat-card${label === "Pending" ? " is-priority" : ""}${!loading && Number(value || 0) === 0 ? " is-zero" : ""}`} key={label} style={{ "--stat-tone": tone }}><div className="dashboard-stat-top"><span>{label}</span><i /></div><strong>{loading ? "—" : Number(value || 0).toLocaleString("en-PH")}</strong><small>{helper}</small></article>)}
                </section>

                <section className="dashboard-sales-section">
                    <div className="dashboard-section-title"><div><p className="dashboard-eyebrow">PAID ORDERS ONLY</p><h2>Sales overview</h2></div><span className="dashboard-payment-note">Revenue counts orders with a recorded payment.</span></div>
                    <div className="dashboard-sales-grid">
                        <article className="dashboard-sales-card featured"><span>Today’s sales</span><strong>{loading ? "—" : currency.format(dashboard?.sales?.today || 0)}</strong><small>Payments recorded today · Manila time</small></article>
                        <article className="dashboard-sales-card"><span>This month</span><strong>{loading ? "—" : currency.format(dashboard?.sales?.month || 0)}</strong><small>Payments recorded this month</small></article>
                        <article className="dashboard-sales-card"><span>Completed orders</span><strong>{loading ? "—" : Number(dashboard?.sales?.completedOrders || 0).toLocaleString("en-PH")}</strong><small>Orders marked Done</small></article>
                        <article className="dashboard-sales-card"><span>Average paid order value</span><strong>{loading ? "—" : currency.format(dashboard?.sales?.averageCompletedOrderValue || 0)}</strong><small>Completed orders with payment recorded</small></article>
                    </div>
                </section>

                <section className={`dashboard-table-section dashboard-home-today${loading || !dashboard?.todayOrders?.length ? " is-empty" : ""}`}>
                    <div className="dashboard-section-title"><div><p className="dashboard-eyebrow">{dateLabel}</p><h2>Today’s orders</h2></div></div>
                    <div className="dashboard-table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Contact</th><th>Pickup</th><th>Status</th><th className="align-right">Total</th></tr></thead><tbody>
                        {loading ? <EmptyRow columns={6}>Loading today’s orders…</EmptyRow> : dashboard?.todayOrders?.length ? dashboard.todayOrders.map(order => <tr key={order.orderNumber}><td className="order-number">{order.orderNumber}</td><td>{order.customerName}</td><td>{order.contactNumber}</td><td>{timeFormat.format(parseManilaDate(order.pickupDate, order.pickupTime))}</td><td><StatusBadge status={order.status} /></td><td className="align-right">{currency.format(order.totalAmount)}</td></tr>) : <EmptyRow columns={6}>There are no pickups scheduled for today.</EmptyRow>}
                    </tbody></table></div>
                </section>

                <div className="dashboard-lower-grid">
                    <section className="dashboard-table-section compact-section dashboard-home-upcoming">
                        <div className="dashboard-section-title"><div><p className="dashboard-eyebrow">CONFIRMED ORDERS</p><h2>Upcoming pickups</h2></div></div>
                        <div className="dashboard-table-wrap"><table><thead><tr><th>Order / customer</th><th>Pickup schedule</th><th>Status</th></tr></thead><tbody>
                            {loading ? <EmptyRow columns={3}>Loading pickups…</EmptyRow> : dashboard?.upcomingPickups?.length ? dashboard.upcomingPickups.map(order => <tr key={order.orderNumber}><td><strong className="order-number">{order.orderNumber}</strong><small className="table-secondary">{order.customerName}</small></td><td>{formatPickup(order.pickupDate, order.pickupTime)}</td><td><StatusBadge status={order.status} /></td></tr>) : <EmptyRow columns={3}>No upcoming accepted pickups.</EmptyRow>}
                        </tbody></table></div>
                    </section>
                    <section className="dashboard-table-section compact-section dashboard-home-recent">
                        <div className="dashboard-section-title"><div><p className="dashboard-eyebrow">LATEST ACTIVITY</p><h2>Recent orders</h2></div><a className="dashboard-view-all" href="/admin/orders">View all orders</a></div>
                        <div className="dashboard-table-wrap dashboard-home-recent-table"><table><thead><tr><th>Order / customer</th><th>Placed</th><th className="align-right">Total</th><th>Status</th></tr></thead><tbody>
                            {loading ? <EmptyRow columns={4}>Loading recent orders…</EmptyRow> : dashboard?.recentOrders?.length ? dashboard.recentOrders.map(order => <tr className="dashboard-recent-row" key={order.orderNumber}><td data-label="Order / customer"><strong className="order-number">{order.orderNumber}</strong><small className="table-secondary">{order.customerName}</small></td><td data-label="Placed">{order.orderedAt ? dateTimeFormat.format(parseManilaDate(order.orderedAt.slice(0, 10), order.orderedAt.slice(11))) : "—"}</td><td className="align-right" data-label="Total">{currency.format(order.totalAmount)}</td><td data-label="Status"><StatusBadge status={order.status} /></td></tr>) : <EmptyRow columns={4}>No orders have been placed yet.</EmptyRow>}
                        </tbody></table></div>
                    </section>
                </div>
                <footer className="dashboard-footer">Moon Kofi · Business dates and pickup times shown in Asia/Manila.</footer>
            </section>
        </main>
    );
}

export default AdminPage;
