import MenuPage from "./pages/MenuPage";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import "./App.css";

const AdminLoginPage = lazy(() => import("./pages/AdminLoginPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const AdminOrdersPage = lazy(() => import("./pages/AdminOrdersPage"));
const AdminMenuPage = lazy(() => import("./pages/AdminMenuPage"));
const AdminSchedulePage = lazy(() => import("./pages/AdminSchedulePage"));
const AdminCouponsPage = lazy(() => import("./pages/AdminCouponsPage"));
const adminLoading = <main className="customer-state" role="status">Loading Moon Kofi workspace…</main>;

const ignoreAdminIdentity = () => {};

function App() {
    const [path, setPath] = useState(window.location.pathname);

    const navigate = useCallback((nextPath, replace = false) => {
        if (replace) window.history.replaceState({}, "", nextPath);
        else window.history.pushState({}, "", nextPath);
        setPath(nextPath);
    }, []);
    const goToAdminLogin = useCallback(() => navigate("/admin/login", true), [navigate]);

    useEffect(() => {
        const onPopState = () => setPath(window.location.pathname);
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, []);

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

export default App;
