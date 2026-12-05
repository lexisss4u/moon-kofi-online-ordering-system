import MenuPage from "./pages/MenuPage";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { AdminSidebarProvider } from "./components/AdminSidebarContext";
import { useAdminSidebar } from "./components/adminSidebarState";
import "./App.css";

const AdminLoginPage = lazy(() => import("./pages/AdminLoginPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const AdminOrdersPage = lazy(() => import("./pages/AdminOrdersPage"));
const AdminMenuPage = lazy(() => import("./pages/AdminMenuPage"));
const AdminSchedulePage = lazy(() => import("./pages/AdminSchedulePage"));
const AdminCouponsPage = lazy(() => import("./pages/AdminCouponsPage"));
const adminLoading = <main className="customer-state" role="status">Loading Moon Kofi workspace…</main>;

const ignoreAdminIdentity = () => {};

function AppRoutes() {
    const [path, setPath] = useState(window.location.pathname);
    const { closeSidebar } = useAdminSidebar();

    const navigate = useCallback((nextPath, replace = false) => {
        closeSidebar();
        if (replace) window.history.replaceState({}, "", nextPath);
        else window.history.pushState({}, "", nextPath);
        setPath(nextPath);
    }, [closeSidebar]);
    const goToAdminLogin = useCallback(() => navigate("/admin/login", true), [navigate]);

    useEffect(() => {
        const onPopState = () => {
            closeSidebar();
            setPath(window.location.pathname);
        };
        const onAdminNavigation = event => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const link = event.target instanceof Element ? event.target.closest("a.dashboard-nav-item") : null;
            if (!link || (link.target && link.target !== "_self")) return;
            const nextPath = new URL(link.href, window.location.href).pathname;
            if (!nextPath.startsWith("/admin")) return;
            event.preventDefault();
            navigate(nextPath);
        };

        window.addEventListener("popstate", onPopState);
        document.addEventListener("click", onAdminNavigation);
        return () => {
            window.removeEventListener("popstate", onPopState);
            document.removeEventListener("click", onAdminNavigation);
        };
    }, [navigate, closeSidebar]);

    if (path === "/admin/login") {
        return <Suspense fallback={adminLoading}><AdminLoginPage onLogin={() => navigate("/admin", true)} /></Suspense>;
    }
    if (path === "/admin") {
        return <Suspense fallback={adminLoading}><AdminPage
            onAuthenticated={ignoreAdminIdentity}
            onLogout={goToAdminLogin}
            onUnauthenticated={goToAdminLogin}
        /></Suspense>;
    }
    if (path === "/admin/orders") {
        return <Suspense fallback={adminLoading}><AdminOrdersPage onLogout={goToAdminLogin} onUnauthenticated={goToAdminLogin} /></Suspense>;
    }
    if (path === "/admin/menu") {
        return <Suspense fallback={adminLoading}><AdminMenuPage onLogout={goToAdminLogin} onUnauthenticated={goToAdminLogin} /></Suspense>;
    }
    if (path === "/admin/schedules") {
        return <Suspense fallback={adminLoading}><AdminSchedulePage onLogout={goToAdminLogin} onUnauthenticated={goToAdminLogin} /></Suspense>;
    }
    if (path === "/admin/coupons") {
        return <Suspense fallback={adminLoading}><AdminCouponsPage onLogout={goToAdminLogin} onUnauthenticated={goToAdminLogin} /></Suspense>;
    }
    if (path.startsWith("/admin/")) return <Suspense fallback={adminLoading}><AdminLoginPage onLogin={() => navigate("/admin", true)} /></Suspense>;
    return <MenuPage />;
}

function App() {
    return <AdminSidebarProvider><AppRoutes /></AdminSidebarProvider>;
}

export default App;
