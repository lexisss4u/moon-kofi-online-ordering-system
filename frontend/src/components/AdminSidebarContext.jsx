import { useCallback, useEffect, useRef, useState } from "react";
import { AdminSidebarContext } from "./adminSidebarState";

const desktopPreferenceKey = "moon-kofi-admin-sidebar-expanded-v1";
const mobileQuery = "(max-width: 1024px)";

function readDesktopPreference() {
    try {
        return window.localStorage.getItem(desktopPreferenceKey) !== "false";
    } catch {
        return true;
    }
}

export function AdminSidebarProvider({ children }) {
    const [isMobile, setIsMobile] = useState(() => window.matchMedia(mobileQuery).matches);
    const [desktopExpanded, setDesktopExpanded] = useState(readDesktopPreference);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const wasDrawerOpen = useRef(false);
    const isOpen = isMobile ? drawerOpen : desktopExpanded;

    const toggleSidebar = useCallback(() => {
        if (isMobile) {
            setDrawerOpen(open => !open);
            return;
        }

        setDesktopExpanded(expanded => {
            const next = !expanded;
            try {
                window.localStorage.setItem(desktopPreferenceKey, String(next));
            } catch {
                return next;
            }
            return next;
        });
    }, [isMobile]);

    const closeSidebar = useCallback(() => {
        if (isMobile) setDrawerOpen(false);
    }, [isMobile]);

    useEffect(() => {
        const media = window.matchMedia(mobileQuery);
        const onChange = event => {
            setIsMobile(event.matches);
            setDrawerOpen(false);
        };
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    useEffect(() => {
        if (!isMobile || !drawerOpen) {
            if (wasDrawerOpen.current && isMobile) {
                document.querySelector(".dashboard-menu-trigger")?.focus();
            }
            wasDrawerOpen.current = false;
            return undefined;
        }

        wasDrawerOpen.current = true;
        document.querySelector("#admin-sidebar .dashboard-nav-item")?.focus();

        const body = document.body;
        const scrollY = window.scrollY;
        const savedStyles = {
            position: body.style.position,
            top: body.style.top,
            left: body.style.left,
            right: body.style.right,
            width: body.style.width,
            overflow: body.style.overflow,
            paddingRight: body.style.paddingRight
        };
        const main = document.querySelector("#root .admin-dashboard-shell .dashboard-main");
        const hadInert = main?.hasAttribute("inert") ?? false;
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

        body.style.position = "fixed";
        body.style.top = `-${scrollY}px`;
        body.style.left = "0";
        body.style.right = "0";
        body.style.width = "100%";
        body.style.overflow = "hidden";
        if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
        if (main) main.inert = true;

        const onKeyDown = event => {
            if (event.key !== "Escape" || document.querySelector('[role="dialog"][aria-modal="true"]:not(#admin-sidebar)')) return;
            event.preventDefault();
            closeSidebar();
        };
        const onNavigation = event => {
            if (event.target instanceof Element && event.target.closest("#admin-sidebar a, #admin-sidebar button")) closeSidebar();
        };
        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("click", onNavigation);

        return () => {
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("click", onNavigation);
            if (main && !hadInert) main.inert = false;
            body.style.position = savedStyles.position;
            body.style.top = savedStyles.top;
            body.style.left = savedStyles.left;
            body.style.right = savedStyles.right;
            body.style.width = savedStyles.width;
            body.style.overflow = savedStyles.overflow;
            body.style.paddingRight = savedStyles.paddingRight;
            window.scrollTo(0, scrollY);
        };
    }, [isMobile, drawerOpen, closeSidebar]);

    const shellClassName = `admin-dashboard-shell${isMobile ? (drawerOpen ? " dashboard-nav-open" : "") : (!desktopExpanded ? " dashboard-sidebar-collapsed" : "")}`;
    const value = { isMobile, isOpen, toggleSidebar, closeSidebar, shellClassName };
    return <AdminSidebarContext.Provider value={value}>{children}</AdminSidebarContext.Provider>;
}
