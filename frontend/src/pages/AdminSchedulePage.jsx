import { useCallback, useEffect, useState } from "react";
import { getCurrentAdmin, logoutAdmin } from "../services/adminAuthService";
import { createScheduleException, deleteScheduleException, fetchSchedulePreview, fetchScheduleSettings, saveWeeklySchedule, updateScheduleException } from "../services/adminScheduleService";
import Icon from "../components/Icon";
import { AdminSidebarBackdrop, AdminSidebarToggle } from "../components/AdminSidebar";
import { useAdminSidebar } from "../components/adminSidebarState";

const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const todayManila = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const timeLabel = value => value ? new Date(`1970-01-01T${value}Z`).toLocaleTimeString("en-PH", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }) : "Inherits weekly hours";

function AdminSchedulePage({ onLogout, onUnauthenticated }) {
    const { isMobile, isOpen, shellClassName } = useAdminSidebar();
    const [admin, setAdmin] = useState(null);
    const [weekly, setWeekly] = useState([]);
    const [exceptions, setExceptions] = useState([]);
    const [previewDate, setPreviewDate] = useState(todayManila());
    const [preview, setPreview] = useState(null);
    const [exceptionForm, setExceptionForm] = useState(null);
    const [loading, setLoading] = useState(true);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    const loadSettings = useCallback(async () => {
        try {
            const data = await fetchScheduleSettings();
            setWeekly(data.weekly);
            setExceptions(data.exceptions);
        } catch (requestError) {
            if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message);
        } finally { setLoading(false); }
    }, [onUnauthenticated]);

    useEffect(() => {
        let active = true;
        getCurrentAdmin().then(async result => {
            if (!active) return;
            setAdmin(result.admin);
            await loadSettings();
        }).catch(requestError => {
            if (!active) return;
            if (requestError.status === 401) onUnauthenticated(); else { setError(requestError.message); setLoading(false); }
        });
        return () => { active = false; };
    }, [loadSettings, onUnauthenticated]);

    const loadPreview = useCallback(async date => {
        setPreviewLoading(true);
        try { setPreview(await fetchSchedulePreview(date)); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(requestError.message); }
        finally { setPreviewLoading(false); }
    }, [onUnauthenticated]);

    useEffect(() => { if (admin && previewDate) loadPreview(previewDate); }, [admin, previewDate, loadPreview]);

    async function signOut() { try { await logoutAdmin(); } finally { onLogout(); } }

    function changeDay(dayOfWeek, key, value) {
        setWeekly(rows => rows.map(row => row.dayOfWeek === dayOfWeek ? { ...row, [key]: value } : row));
    }

    function errorText(requestError) {
        const conflicts = requestError.conflicts || [];
        if (!conflicts.length) return requestError.message;
        return `${requestError.message} ${conflicts.slice(0, 8).map(row => `${row.date} ${row.pickupTime.slice(0,5)} (${row.reserved} reserved, capacity ${row.capacity})`).join("; ")}${conflicts.length > 8 ? `; and ${conflicts.length - 8} more` : ""}`;
    }

    async function submitWeekly(event) {
        event.preventDefault();
        if (!window.confirm("Save these weekly hours? Existing accepted pickups will be checked, and conflicting changes will be blocked.")) return;
        setSaving(true); setError(""); setNotice("");
        try {
            const result = await saveWeeklySchedule(weekly);
            setWeekly(result.weekly); setNotice("Weekly operating schedule saved.");
            await loadSettings(); await loadPreview(previewDate);
        } catch (requestError) {
            if (requestError.status === 401) onUnauthenticated(); else setError(errorText(requestError));
        } finally { setSaving(false); }
    }

    function createExceptionForm() {
        setExceptionForm({ id: null, date: "", mode: "closed", openingTime: "", closingTime: "", slotDuration: "", maxOrdersPerSlot: "", reason: "" });
        setError("");
    }

    function editException(row) {
        setExceptionForm({ id: row.id, date: row.date, mode: row.isOpen === null ? "inherit" : row.isOpen ? "open" : "closed",
            openingTime: row.openingTime?.slice(0,5) || "", closingTime: row.closingTime?.slice(0,5) || "",
            slotDuration: row.slotDuration ?? "", maxOrdersPerSlot: row.maxOrdersPerSlot ?? "", reason: row.reason || "" });
        setError("");
    }

    async function submitException(event) {
        event.preventDefault();
        if (!window.confirm("Save this date override? Existing accepted pickups on that date will be checked, and conflicts will be blocked.")) return;
        setSaving(true); setError(""); setNotice("");
        const payload = { date: exceptionForm.date, isOpen: exceptionForm.mode === "inherit" ? null : exceptionForm.mode === "open",
            openingTime: exceptionForm.openingTime || null, closingTime: exceptionForm.closingTime || null,
            slotDuration: exceptionForm.slotDuration === "" ? null : Number(exceptionForm.slotDuration),
            maxOrdersPerSlot: exceptionForm.maxOrdersPerSlot === "" ? null : Number(exceptionForm.maxOrdersPerSlot), reason: exceptionForm.reason };
        try {
            if (exceptionForm.id) await updateScheduleException(exceptionForm.id, payload); else await createScheduleException(payload);
            setExceptionForm(null); setNotice("Date override saved."); await loadSettings(); if (previewDate === payload.date) await loadPreview(previewDate);
        } catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(errorText(requestError)); }
        finally { setSaving(false); }
    }

    async function removeException(row) {
        if (!window.confirm(`Remove the override for ${row.date} and restore its weekly hours? Existing accepted pickups will be checked.`)) return;
        setError(""); setNotice("");
        try { await deleteScheduleException(row.id); setNotice(`Override for ${row.date} removed.`); await loadSettings(); if (previewDate === row.date) await loadPreview(previewDate); }
        catch (requestError) { if (requestError.status === 401) onUnauthenticated(); else setError(errorText(requestError)); }
    }

    return <main className={shellClassName}>
        <AdminSidebarToggle />
        <aside id="admin-sidebar" className="dashboard-sidebar" role={isMobile && isOpen ? "dialog" : undefined} aria-modal={isMobile && isOpen ? "true" : undefined}>
            <div className="dashboard-logo"><img src="/Logo.png" alt="Moon Kofi" /></div><p className="dashboard-nav-label">WORKSPACE</p>
            <nav className="dashboard-nav" aria-label="Admin navigation">
                <a className="dashboard-nav-item" href="/admin"><Icon name="dashboard" />Dashboard</a>
                <a className="dashboard-nav-item" href="/admin/orders"><Icon name="orders" />Orders</a>
                <a className="dashboard-nav-item" href="/admin/menu"><Icon name="box" />Menu Management</a>
                <a className="dashboard-nav-item active" href="/admin/schedules" aria-current="page"><Icon name="schedule" />Schedule Management</a>
                <a className="dashboard-nav-item" href="/admin/coupons"><Icon name="coupon" />Coupons</a>
            </nav>
            <div className="dashboard-sidebar-bottom"><div className="dashboard-user"><span className="dashboard-avatar">{admin?.username?.slice(0,1).toUpperCase() || "M"}</span><span><strong>{admin?.username || "Owner"}</strong><small>Store owner</small></span></div><button className="dashboard-logout" onClick={signOut}><Icon name="logout" /> Sign out</button></div>
        </aside>
        <AdminSidebarBackdrop />
        <section className="dashboard-main schedule-admin-main">
            <header className="dashboard-header"><div><p className="dashboard-eyebrow">MOON KOFI · OWNER PORTAL</p><h1>Schedule Management</h1><p className="dashboard-welcome">Set weekly hours, special dates, and pickup capacity.</p></div><button className="dashboard-refresh" onClick={loadSettings} disabled={loading}><Icon name="refresh" /> Refresh</button></header>
            {error && <div className="dashboard-error" role="alert"><span>{error}</span><button onClick={() => setError("")}>Dismiss</button></div>}
            {notice && <div className="schedule-notice" role="status">{notice}<button onClick={() => setNotice("")}>Dismiss</button></div>}

            <form className="schedule-settings-card" onSubmit={submitWeekly}>
                <div className="schedule-section-heading"><div><p className="dashboard-eyebrow">REPEATS EVERY WEEK</p><h2>Weekly operating hours</h2></div><button className="orders-apply" disabled={saving || loading}>{saving ? "Saving…" : "Save weekly hours"}</button></div>
                <div className="schedule-weekly-list">
                    {loading ? <p className="schedule-empty">Loading weekly schedule…</p> : weekly.map(day => <div className={`schedule-weekly-row ${day.isOpen ? "" : "closed"}`} key={day.dayOfWeek}>
                        <strong>{dayNames[day.dayOfWeek - 1]}</strong>
                        <label className="schedule-open-toggle"><input type="checkbox" checked={day.isOpen} onChange={event => changeDay(day.dayOfWeek,"isOpen",event.target.checked)} />Open</label>
                        <label>Opens<input type="time" value={day.openingTime} disabled={saving} onChange={event => changeDay(day.dayOfWeek,"openingTime",event.target.value)} /></label>
                        <label>Closes<input type="time" value={day.closingTime} disabled={saving} onChange={event => changeDay(day.dayOfWeek,"closingTime",event.target.value)} /></label>
                        <label>Slot length (minutes)<input type="number" min="1" max="1440" step="1" value={day.slotDuration} disabled={saving} onChange={event => changeDay(day.dayOfWeek,"slotDuration",event.target.value === "" ? "" : Number(event.target.value))} /></label>
                        <label>Max orders<input type="number" min="1" max="1000" step="1" value={day.maxOrdersPerSlot} disabled={saving} onChange={event => changeDay(day.dayOfWeek,"maxOrdersPerSlot",event.target.value === "" ? "" : Number(event.target.value))} /></label>
                    </div>)}
                </div>
                <p className="schedule-help">Changes are blocked if they would remove or alter an accepted pickup time or reduce its capacity below reserved orders.</p>
            </form>

            <section className="schedule-settings-card">
                <div className="schedule-section-heading"><div><p className="dashboard-eyebrow">SPECIAL DATES</p><h2>Date overrides</h2></div><button className="orders-apply" onClick={createExceptionForm}><Icon name="plus" /> Add date override</button></div>
                <p className="schedule-help">Blank time, duration, or capacity fields inherit that day’s weekly setting. A closed date overrides the weekly hours.</p>
                <div className="schedule-exceptions-list">
                    {exceptions.length ? exceptions.map(row => <article className="schedule-exception-row" key={row.id}>
                        <div><strong>{new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${row.date}T12:00:00Z`))}</strong>
                            <small>{row.isOpen === false ? "Closed" : row.openingTime || row.closingTime ? `${row.openingTime ? timeLabel(row.openingTime) : "Weekly opening"} – ${row.closingTime ? timeLabel(row.closingTime) : "Weekly closing"}` : "Uses weekly hours"}{row.slotDuration ? ` · ${row.slotDuration} min` : " · weekly duration"}{row.maxOrdersPerSlot ? ` · ${row.maxOrdersPerSlot} orders` : " · weekly capacity"}</small>{row.reason && <small>{row.reason}</small>}
                        </div><div><button onClick={() => editException(row)}><Icon name="edit" /> Edit</button><button className="schedule-danger" onClick={() => removeException(row)}><Icon name="trash" /> Remove</button></div>
                    </article>) : <p className="schedule-empty">No upcoming date overrides.</p>}
                </div>
            </section>

            <section className="schedule-settings-card schedule-preview-card">
                <div className="schedule-section-heading"><div><p className="dashboard-eyebrow">READ-ONLY PREVIEW</p><h2>Pickup slots and capacity</h2></div><label className="schedule-preview-date">Pickup date<input type="date" value={previewDate} onChange={event => setPreviewDate(event.target.value)} /></label></div>
                {previewLoading ? <p className="schedule-empty">Loading preview…</p> : preview && <>{!preview.isOpen && <p className="schedule-closed-banner">Store is closed on this date.</p>}
                    <div className="dashboard-table-wrap"><table className="schedule-preview-table"><thead><tr><th>Pickup time</th><th>Reserved</th><th>Capacity</th><th>Remaining</th><th>Status</th></tr></thead><tbody>{preview.rows.length ? preview.rows.map(row => <tr key={row.pickupTime}><td>{timeLabel(row.pickupTime)}{row.endTime && ` – ${timeLabel(row.endTime)}`}</td><td>{row.reserved}</td><td>{row.capacity}</td><td>{row.remaining}</td><td><span className={`schedule-status ${row.status.toLowerCase().replaceAll(" ","-")}`}>{row.status}</span></td></tr>) : <tr><td className="schedule-empty" colSpan={5}>No pickup slots are scheduled for this date.</td></tr>}</tbody></table></div>
                </>}
                <p className="schedule-help">Previewing does not generate slots or create reservations. Active reservations include Accepted, Preparing, and Ready for Pickup orders with their reservation flag set.</p>
            </section>
        </section>

        {exceptionForm && <div className="schedule-editor-backdrop"><section className="schedule-editor" role="dialog" aria-modal="true" aria-labelledby="exception-title">
            <header><div><p className="dashboard-eyebrow">SPECIAL DATE</p><h2 id="exception-title">{exceptionForm.id ? "Edit override" : "Add override"}</h2></div><button onClick={() => setExceptionForm(null)} aria-label="Close"><Icon name="close" /></button></header>
            <form onSubmit={submitException}>
                <label>Date<input type="date" required min={todayManila()} value={exceptionForm.date} disabled={Boolean(exceptionForm.id)} onChange={event => setExceptionForm({ ...exceptionForm, date: event.target.value })} /></label>
                <label>Store hours<select value={exceptionForm.mode} onChange={event => setExceptionForm({ ...exceptionForm, mode: event.target.value })}><option value="closed">Closed</option><option value="open">Open</option><option value="inherit">Follow weekly open/closed setting</option></select></label>
                <div className="schedule-exception-fields">
                    <label>Opens<input type="time" value={exceptionForm.openingTime} disabled={exceptionForm.mode === "closed"} onChange={event => setExceptionForm({ ...exceptionForm, openingTime: event.target.value })} /></label>
                    <label>Closes<input type="time" value={exceptionForm.closingTime} disabled={exceptionForm.mode === "closed"} onChange={event => setExceptionForm({ ...exceptionForm, closingTime: event.target.value })} /></label>
                    <label>Slot length (blank inherits)<input type="number" min="1" max="1440" value={exceptionForm.slotDuration} disabled={exceptionForm.mode === "closed"} onChange={event => setExceptionForm({ ...exceptionForm, slotDuration: event.target.value })} /></label>
                    <label>Max orders (blank inherits)<input type="number" min="1" max="1000" value={exceptionForm.maxOrdersPerSlot} disabled={exceptionForm.mode === "closed"} onChange={event => setExceptionForm({ ...exceptionForm, maxOrdersPerSlot: event.target.value })} /></label>
                </div>
                <label>Reason (optional)<input maxLength={255} value={exceptionForm.reason} onChange={event => setExceptionForm({ ...exceptionForm, reason: event.target.value })} /></label>
                <p className="schedule-help">Leave the time fields blank to inherit weekly hours. If you enter only one time, the other time continues to inherit.</p>
                <div className="schedule-editor-actions"><button type="button" onClick={() => setExceptionForm(null)}>Cancel</button><button className="orders-apply" disabled={saving}>{saving ? "Saving…" : "Save override"}</button></div>
            </form>
        </section></div>}
    </main>;
}

export default AdminSchedulePage;
