const drawings = {
    sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M14 9h3M14 13h3" /></>,
    dashboard: <><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="5" rx="1" /><rect x="13" y="10" width="8" height="11" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /></>,
    orders: <><path d="M7 3.5h10l3 3V21H4V3.5h3Z" /><path d="M16.5 3.5v4h4M8 12h8M8 16h8" /></>,
    menu: <><path d="M4 8h13v8a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z" /><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17M7 4c0-1 1-1 1-2M12 4c0-1 1-1 1-2" /></>,
    box: <><path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" /><path d="M3 7.5V17l9 4 9-4V7.5M12 12v9M7.5 5.25l9 4.5" /></>,
    schedule: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2M8 2v2M16 2v2" /></>,
    coupon: <><path d="M20.5 13 13 20.5 3.5 11V3.5H11l9.5 9.5Z" /><circle cx="7.5" cy="7.5" r="1" /></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.5-3" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    cart: <><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 1.9-1.4L22 9H6" /><circle cx="10" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
    bag: <><path d="M5 8h14l1 13H4L5 8Z" /><path d="M9 8a3 3 0 0 1 6 0" /></>,
    check: <><path d="m5 12 4 4L19 6" /></>,
    arrowDown: <><path d="M12 4v15M6 13l6 6 6-6" /></>,
    chevronDown: <><path d="m6 9 6 6 6-6" /></>,
    moon: <><path d="M20.5 14.2A8.3 8.3 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" /><path d="m16.5 3 .6 1.8L19 5.5l-1.9.7-.6 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" /></>,
    cup: <><path d="M4 7h13v9a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V7ZM17 10h1.5a2.5 2.5 0 0 1 0 5H17M7 3c0 1 1 1 1 2M12 3c0 1 1 1 1 2" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
    arrowLeft: <><path d="M19 12H5M12 19l-7-7 7-7" /></>,
    arrowRight: <><path d="M5 12h14M12 5l7 7-7 7" /></>,
    trash: <><path d="M4 7h16M10 11v6M14 11v6M5 7l1 14h12l1-14M9 7V4h6v3" /></>,
    edit: <><path d="m4 16.5-.8 4.3 4.3-.8L19 8.5 15.5 5 4 16.5Z" /><path d="m13.5 7 3.5 3.5" /></>,
};

export default function Icon({ name, size = 18, title, className = "" }) {
    const drawing = drawings[name];
    if (!drawing) return null;
    return (
        <svg
            className={`ui-icon ${className}`.trim()}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden={title ? undefined : "true"}
            role={title ? "img" : undefined}
        >
            {title && <title>{title}</title>}
            {drawing}
        </svg>
    );
}
