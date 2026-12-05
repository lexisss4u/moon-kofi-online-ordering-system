import Icon from "./Icon";
import { useAdminSidebar } from "./adminSidebarState";

export function AdminSidebarToggle() {
    const { isOpen, toggleSidebar } = useAdminSidebar();
    return <button type="button" className="dashboard-menu-trigger" aria-label="Toggle sidebar" aria-controls="admin-sidebar" aria-expanded={isOpen} onClick={toggleSidebar}><Icon name="sidebar" size={24} /></button>;
}

export function AdminSidebarBackdrop() {
    const { closeSidebar } = useAdminSidebar();
    return <button type="button" className="dashboard-nav-backdrop" aria-label="Close navigation" onClick={closeSidebar} />;
}
