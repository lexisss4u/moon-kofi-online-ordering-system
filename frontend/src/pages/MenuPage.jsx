
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchMenu } from "../services/menuService";
import { fetchAvailableSchedules } from "../services/scheduleService";
import { createOrder } from "../services/orderService";
import { validateCoupon } from "../services/couponService";

function getManilaDateString(date = new Date()) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(date);
}

function formatPickupDate(date) {
    const [year, month, day] = String(date).slice(0, 10).split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric", weekday: "short", year: "numeric" });
}

function readStoredCart() {
    try {
        const saved = JSON.parse(localStorage.getItem("moon-kofi-cart-v1") || "[]");
        return Array.isArray(saved) ? saved.filter(item => item && Number.isSafeInteger(Number(item.itemId)) && Number(item.itemId) > 0 && Number.isSafeInteger(Number(item.quantity)) && Number(item.quantity) > 0 && Number(item.quantity) <= 20).slice(0, 50) : [];
    } catch { return []; }
}

function readUncertainOrderFlag() {
    try { return localStorage.getItem("moon-kofi-order-outcome-unknown") === "true"; }
    catch { return false; }
}

function reconcileCart(savedCart, menu, addons, sugarOptions) {
    const addonById = new Map(addons.map(addon => [Number(addon.addonId), addon]));
    const sugars = new Set(sugarOptions.map(option => option.optionName));
    return savedCart.map(saved => {
        const product = menu.find(item => Number(item.itemId) === Number(saved.itemId));
        const storedAddonIds = Array.isArray(saved.addonIds) ? saved.addonIds : [];
        const restoredAddons = Array.isArray(saved.addons) ? saved.addons.map(addon => ({ addonId: Number(addon?.addonId) || 0,
            addonName: typeof addon?.addonName === "string" ? addon.addonName.slice(0, 100) : "Unavailable add-on", price: Math.max(0, Number(addon?.price) || 0) })) : storedAddonIds.map(id => {
            const addon = addonById.get(Number(id));
            return addon ? { addonId: Number(addon.addonId), addonName: addon.addonName, price: Number(addon.price) } : { addonId: Number(id), addonName: "Unavailable add-on", price: 0 };
        });
        const base = { cartItemId: typeof saved.cartItemId === "string" ? saved.cartItemId.slice(0, 100) : `restored-${saved.itemId}-${Math.random()}`,
            itemId: Number(saved.itemId), itemName: typeof saved.itemName === "string" ? saved.itemName.slice(0, 150) : "Menu item",
            categoryName: typeof saved.categoryName === "string" ? saved.categoryName.slice(0, 100) : "",
            temperature: typeof saved.temperature === "string" ? saved.temperature.slice(0, 20) : "",
            size: typeof saved.size === "string" ? saved.size.slice(0, 50) : "",
            sugar: typeof saved.sugar === "string" ? saved.sugar.slice(0, 50) : "",
            quantity: Math.min(20, Math.max(1, Math.trunc(Number(saved.quantity) || 1))),
            unitPrice: Number.isFinite(Number(saved.unitPrice)) ? Number(saved.unitPrice) : 0,
            total: Number.isFinite(Number(saved.total)) ? Number(saved.total) : 0,
            notes: "", addons: restoredAddons, unavailable: false, unavailableReason: "" };
        if (!product || product.isSoldOut) return { ...base, itemName: product?.itemName || saved.itemName || "Unavailable menu item", unavailable: true, unavailableReason: product ? "This drink is sold out." : "This drink is no longer on the menu." };
        const validCombination = product.allowedSizeTemperatures?.some(rule => rule.size === saved.size && rule.temperature === saved.temperature);
        if (!validCombination || !sugars.has(saved.sugar)) return { ...base, itemName: product.itemName, unavailable: true, unavailableReason: "This drink’s size, temperature, or sugar choice is no longer available." };
        const size = product.sizes.find(option => option.name === saved.size);
        if (!size) return { ...base, itemName: product.itemName, unavailable: true, unavailableReason: "This drink size is no longer available." };
        const allowedIds = new Set((product.allowedAddonIds || addons.map(addon => addon.addonId)).map(Number));
        const chosen = (saved.addonIds || []).map(Number);
        if (chosen.some(id => !allowedIds.has(id) || !addonById.has(id))) return { ...base, itemName: product.itemName, unavailable: true, unavailableReason: "An add-on in this cart item is no longer available. Edit or remove it." };
        const currentAddons = chosen.map(id => addonById.get(id));
        const unitPrice = Number(size.price), total = Number(((unitPrice + currentAddons.reduce((sum, addon) => sum + Number(addon.price), 0)) * Number(saved.quantity)).toFixed(2));
        return { ...base, itemName: product.itemName, categoryName: product.categoryName, unitPrice, total,
            addons: currentAddons.map(addon => ({ addonId: Number(addon.addonId), addonName: addon.addonName, price: Number(addon.price) })),
            unavailable: false, unavailableReason: "" };
    });
}

function MenuPage() {
    const [menu, setMenu] = useState([]);
    const [addons, setAddons] = useState([]);
    const [sugarOptions, setSugarOptions] = useState([]);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [menuReload, setMenuReload] = useState(0);

    const [selectedProduct, setSelectedProduct] = useState(null);
    const [editingCartItemId, setEditingCartItemId] = useState(null);
    const [customizationError, setCustomizationError] = useState("");
    const customizationRef = useRef(null);
    const customizationTriggerRef = useRef(null);
    const [temperature, setTemperature] = useState("");
    const [size, setSize] = useState("");
    const [sugar, setSugar] = useState("");
    const [selectedAddons, setSelectedAddons] = useState([]);
    const [quantity, setQuantity] = useState(1);
    const [notes, setNotes] = useState("");

    const [cart, setCart] = useState([]);
    const [cartHydrated, setCartHydrated] = useState(false);
    const [activeCategory, setActiveCategory] = useState("All");

    // Checkout and pickup schedule states
    const [showCheckout, setShowCheckout] = useState(false);
    const [availableSchedules, setAvailableSchedules] = useState([]);
    const [selectedPickupDate, setSelectedPickupDate] = useState("");
    const [selectedPickupSlot, setSelectedPickupSlot] = useState(null);
    const scheduleRequestId = useRef(0);
    const [dateRefreshing, setDateRefreshing] = useState(false);

    const [scheduleLoading, setScheduleLoading] = useState(false);
    const [scheduleError, setScheduleError] = useState("");
    const [dateRefreshError, setDateRefreshError] = useState("");

    // Customer information
    const [customerName, setCustomerName] = useState("");
    const [contactNumber, setContactNumber] = useState("");
    const [customerNotes, setCustomerNotes] = useState("");
    const [customerError, setCustomerError] = useState("");
    const [cartError, setCartError] = useState("");

    // Coupon states
    const [couponCode, setCouponCode] = useState("");
    const [appliedCoupon, setAppliedCoupon] = useState(null);
    const [couponLoading, setCouponLoading] = useState(false);
    const [couponError, setCouponError] = useState("");

    // Order states
    const [orderSubmitting, setOrderSubmitting] = useState(false);
    const submissionLock = useRef(false);
    const [orderError, setOrderError] = useState("");
    const [submissionUncertain, setSubmissionUncertain] = useState(readUncertainOrderFlag);
    const [retryVerified, setRetryVerified] = useState(false);
    const [orderConfirmation, setOrderConfirmation] = useState(null);
    const [orderNumberCopied, setOrderNumberCopied] = useState(false);

    // Load current catalog data and reconcile locally saved, nonsensitive cart choices.
    useEffect(() => {
        let active = true;
        async function loadMenu() {
            try {
                const result = await fetchMenu();

                if (!active) return;
                const freshMenu = result.menu || [];
                const freshAddons = result.addons || [];
                const freshSugarOptions = result.sugarOptions || [];
                setMenu(freshMenu);
                setAddons(freshAddons);
                setSugarOptions(freshSugarOptions);
                setCart(reconcileCart(readStoredCart(), freshMenu, freshAddons, freshSugarOptions));
                setCartHydrated(true);
            } catch (err) {
                if (active) setError(err.message);
            } finally {
                if (active) setLoading(false);
            }
        }

        loadMenu();
        return () => { active = false; };
    }, [menuReload]);

    useEffect(() => {
        if (!cartHydrated) return;
        try {
            const safeCart = cart.map(item => ({ cartItemId: item.cartItemId, itemId: item.itemId, itemName: item.itemName, categoryName: item.categoryName,
                temperature: item.temperature, size: item.size, sugar: item.sugar, quantity: item.quantity,
                addonIds: item.addons.map(addon => addon.addonId), unitPrice: item.unitPrice, total: item.total,
                unavailable: Boolean(item.unavailable), unavailableReason: item.unavailableReason || "" }));
            localStorage.setItem("moon-kofi-cart-v1", JSON.stringify(safeCart));
        } catch { /* Local storage is optional; checkout still validates everything on the server. */ }
    }, [cart, cartHydrated]);

    useEffect(() => {
        if (!selectedProduct) return undefined;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const handleKeyDown = event => {
            if (event.key === "Escape") closeCustomization();
            if (event.key !== "Tab" || !customizationRef.current) return;
            const controls = [...customizationRef.current.querySelectorAll("button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)")];
            if (!controls.length) return;
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener("keydown", handleKeyDown);
        customizationRef.current?.querySelector("button")?.focus();
        return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", handleKeyDown); };
    }, [selectedProduct]);

    // Menu categories
    const categories = useMemo(
        () => ["All", ...new Set(menu.map(item => item.categoryName))],
        [menu]
    );

    const filteredMenu = menu.filter(
        item =>
            activeCategory === "All" ||
            item.categoryName === activeCategory
    );

    // Product size/temperature rules come from the database-backed public menu.
    const availableSizes = useMemo(() => {
        if (!selectedProduct) return [];
        const allowedNames = (selectedProduct.allowedSizeTemperatures || [])
            .filter(rule => rule.temperature === temperature).map(rule => rule.size);
        return selectedProduct.sizes.filter(item => allowedNames.includes(item.name));
    }, [selectedProduct, temperature]);

    const availableAddons = useMemo(() => {
        if (!selectedProduct?.allowedAddonIds) return addons;
        return addons.filter(item => selectedProduct.allowedAddonIds.includes(item.addonId));
    }, [selectedProduct, addons]);

    // Product pricing
    const basePrice = Number(
        selectedProduct?.sizes.find(item => item.name === size)?.price || 0
    );

    const addonTotal = availableAddons
        .filter(item => selectedAddons.includes(item.addonId))
        .reduce((total, item) => total + Number(item.price), 0);

    const itemTotal = Number(((basePrice + addonTotal) * quantity).toFixed(2));

    // Cart subtotal
    const cartTotal = Number(cart.reduce(
        (total, item) => total + Number(item.total),
        0
    ).toFixed(2));
    const cartQuantityCount = cart.reduce((total, item) => total + Number(item.quantity || 0), 0);

    // Estimated checkout total
    const estimatedTotal = appliedCoupon
        ? Number(appliedCoupon.total)
        : cartTotal;

    // Open product customization
    function openCustomization(product, cartItem = null) {
        if (product.isSoldOut || product.isAvailable === false) return;
        customizationTriggerRef.current = document.activeElement;
        const firstTemperature = cartItem?.temperature || product.allowedTemperatures[0] || "";
        setSelectedProduct(product);
        setTemperature(firstTemperature);
        setSize(cartItem?.size || "");
        setSugar(cartItem?.sugar || sugarOptions[0]?.optionName || "");
        setSelectedAddons(cartItem?.addons.map(addon => Number(addon.addonId)) || []);
        setQuantity(cartItem?.quantity || 1);
        setNotes(cartItem?.notes || "");
        setEditingCartItemId(cartItem?.cartItemId || null);
        setCustomizationError("");
    }

    function closeCustomization() {
        setSelectedProduct(null);
        setEditingCartItemId(null);
        setCustomizationError("");
        window.requestAnimationFrame(() => customizationTriggerRef.current?.focus?.());
    }

    function changeTemperature(value) {
        setTemperature(value);
        setSize("");
    }

    function toggleAddon(addonId) {
        setSelectedAddons(previous =>
            previous.includes(addonId)
                ? previous.filter(id => id !== addonId)
                : [...previous, addonId]
        );
    }

    // Add customized product to cart
    function addToCart() {
        const validSize = availableSizes.find(option => option.name === size);
        if (!selectedProduct || !validSize || !temperature || !sugar || !sugarOptions.some(option => option.optionName === sugar)) {
            setCustomizationError("Choose an available temperature, size, and sugar option before adding this drink.");
            return;
        }

        const chosenAddons = availableAddons
            .filter(item => selectedAddons.includes(item.addonId))
            .map(item => ({
                addonId: item.addonId,
                addonName: item.addonName,
            price: Number(item.price)
            }));

        if (selectedAddons.some(id => !availableAddons.some(addon => Number(addon.addonId) === Number(id)))) {
            setCustomizationError("One of the selected add-ons is no longer available. Update your selection.");
            return;
        }

        const newItem = {
            cartItemId: `${Date.now()}-${Math.random()}`,
            itemId: selectedProduct.itemId,
            itemName: selectedProduct.itemName,
            categoryName: selectedProduct.categoryName,
            temperature,
            size,
            sugar,
            quantity,
            notes,
            unitPrice: Number(validSize.price),
            addons: chosenAddons,
            total: itemTotal,
            unavailable: false,
            unavailableReason: ""
        };

        setCart(previous => editingCartItemId
            ? previous.map(item => item.cartItemId === editingCartItemId ? { ...newItem, cartItemId: editingCartItemId } : item)
            : [...previous, newItem]);
        setCartError("");

        // Reset coupon whenever the cart changes
        setAppliedCoupon(null);
        setCouponCode("");
        setCouponError("");

        closeCustomization();
    }

    function updateCartQuantity(cartItemId, nextQuantity) {
        if (!Number.isInteger(nextQuantity) || nextQuantity < 1 || nextQuantity > 20) return;
        setCart(previous => previous.map(item => item.cartItemId === cartItemId
            ? { ...item, quantity: nextQuantity, total: Number(((Number(item.unitPrice) + item.addons.reduce((sum, addon) => sum + Number(addon.price), 0)) * nextQuantity).toFixed(2)) }
            : item));
        setAppliedCoupon(null); setCouponCode(""); setCouponError("");
    }

    // Remove product from cart
    function removeFromCart(cartItemId) {
        setCart(previous =>
            previous.filter(item => item.cartItemId !== cartItemId)
        );
        setCartError("");

        // Reset coupon whenever the cart changes
        setAppliedCoupon(null);
        setCouponCode("");
        setCouponError("");
    }

    function editCartItem(item) {
        const product = menu.find(entry => Number(entry.itemId) === Number(item.itemId));
        if (!product || product.isSoldOut) return;
        openCustomization(product, item);
    }

    // Apply coupon
    async function handleApplyCoupon() {
        if (!couponCode.trim()) {
            setCouponError("Please enter a coupon code.");
            return;
        }

        if (cartTotal <= 0) {
            setCouponError("Your cart is empty.");
            return;
        }

        setCouponLoading(true);
        setCouponError("");

        try {
            const result = await validateCoupon(
                couponCode.trim(),
                cartTotal
            );

            setAppliedCoupon(result);
            setCouponCode(result.code);
        } catch (error) {
            setAppliedCoupon(null);
            setCouponError(error.message);
        } finally {
            setCouponLoading(false);
        }
    }

    // Remove applied coupon
    function handleRemoveCoupon() {
        setAppliedCoupon(null);
        setCouponCode("");
        setCouponError("");
    }

    // Load available pickup schedules
    async function openCheckout() {
        if (cart.length === 0) {
            setCartError("Add a drink to your cart before checking out.");
            return;
        }
        if (cart.some(item => item.unavailable)) {
            setCartError("Update or remove the unavailable cart item(s) before checkout.");
            return;
        }
        setCartError("");

        setScheduleLoading(true);
        setScheduleError("");
        setAvailableSchedules([]);
        setSelectedPickupDate("");
        setSelectedPickupSlot(null);

        try {
            const today = getManilaDateString();

            const schedules = await fetchAvailableSchedules(today, 7);

            const formattedSchedules = schedules.map(slot => ({ ...slot, pickupDate: String(slot.pickup_date).slice(0, 10) }));

            setAvailableSchedules(formattedSchedules);

            const firstAvailableDate =
                formattedSchedules[0]?.pickupDate || "";

            setSelectedPickupDate(firstAvailableDate);
            setShowCheckout(true);
        } catch (error) {
            setScheduleError(error.message);
            setShowCheckout(true);
        } finally {
            setScheduleLoading(false);
        }
    }

    async function refreshPickupDate(date) {
        setSelectedPickupDate(date);
        setSelectedPickupSlot(null);
        setScheduleError("");
        setDateRefreshError("");
        setDateRefreshing(true);
        const requestId = ++scheduleRequestId.current;
        try {
            const rows = await fetchAvailableSchedules(date, 1);
            if (requestId !== scheduleRequestId.current) return;
            const fresh = rows.map(slot => ({ ...slot, pickupDate: String(slot.pickup_date).slice(0, 10) }));
            setAvailableSchedules(previous => [...previous.filter(slot => slot.pickupDate !== date), ...fresh].sort((a, b) => `${a.pickupDate}${a.start_time}`.localeCompare(`${b.pickupDate}${b.start_time}`)));
        } catch (requestError) {
            if (requestId === scheduleRequestId.current) {
                setAvailableSchedules(previous => previous.filter(slot => slot.pickupDate !== date));
                setDateRefreshError(requestError.message);
            }
        } finally { if (requestId === scheduleRequestId.current) setDateRefreshing(false); }
    }

    // Validate customer information
    function validateCustomerInformation() {
        const name = customerName.trim();
        const phone = contactNumber.trim();

        if (!selectedPickupSlot) {
            setCustomerError("Please select a pickup date and time.");
            return false;
        }

        if (!name) {
            setCustomerError("Please enter your full name.");
            return false;
        }

        if (name.length < 2) {
            setCustomerError(
                "Your name must contain at least 2 characters."
            );
            return false;
        }

        const phonePattern = /^(09\d{9}|\+639\d{9})$/;

        if (!phonePattern.test(phone)) {
            setCustomerError(
                "Please enter a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)."
            );
            return false;
        }

        setCustomerError("");
        return true;
    }

    // Submit order
    async function handleCustomerContinue() {
        if (!validateCustomerInformation()) {
            return;
        }

        if (orderSubmitting || submissionLock.current || (submissionUncertain && !retryVerified)) {
            return;
        }

        submissionLock.current = true;
        setOrderSubmitting(true);
        setOrderError("");

        try {
            const orderData = {
                customerName: customerName.trim(),
                contactNumber: contactNumber.trim(),
                customerNotes: customerNotes.trim(),

                pickupDate: selectedPickupDate,
                pickupStartTime: selectedPickupSlot.start_time,

                couponCode: appliedCoupon?.code || null,

                items: cart.map(item => ({
                    itemId: item.itemId,
                    size: item.size,
                    temperature: item.temperature,
                    sugar: item.sugar,
                    quantity: item.quantity,
                    notes: item.notes,
                    addons: item.addons.map(addon => addon.addonId)
                }))
            };

            const result = await createOrder(orderData);

            // Save the actual amounts returned by the backend.
            setOrderConfirmation({
                ...result,

                subtotal: Number(result.subtotal || 0),
                discountAmount: Number(result.discountAmount || 0),
                totalAmount: Number(
                    result.totalAmount ?? result.subtotal ?? 0
                ),

                couponCode: result.couponCode || null,

                pickupDate: selectedPickupDate,
                pickupStartTime: selectedPickupSlot.start_time,

                customerName: customerName.trim(),
                contactNumber: contactNumber.trim(),

                items: cart.map(item => ({
                    itemId: item.itemId,
                    itemName: item.itemName,
                    size: item.size,
                    temperature: item.temperature,
                    sugar: item.sugar,
                    quantity: item.quantity,
                    notes: item.notes,
                    unitPrice: item.unitPrice,

                    addons: item.addons.map(addon => ({
                        addonId: addon.addonId,
                        addonName: addon.addonName,
                        price: addon.price
                    })),

                    total: item.total
                }))
            });

            // Clear cart only after successful order creation
            setCart([]);
            setAppliedCoupon(null);
            setCouponCode("");
            setCouponError("");
            setShowCheckout(false);
            setCustomerError("");
            setSubmissionUncertain(false);
            setRetryVerified(false);
            try { localStorage.removeItem("moon-kofi-order-outcome-unknown"); } catch { /* Recovery warning is still shown for this page session. */ }
            setOrderNumberCopied(false);

        } catch (error) {
            setOrderError(error.message);
            if (/(menu item|product|sold out|temperature|sugar|add-on|addon|size)/i.test(error.message)) {
                setCartError("The menu changed while you were checking out. We refreshed your cart against the current menu; edit or remove any flagged drink before trying again.");
                setShowCheckout(false);
                setLoading(true);
                setMenuReload(value => value + 1);
            }
            if (/(pickup slot|pickup time|full|no longer available|schedule)/i.test(error.message)) {
                setSelectedPickupSlot(null);
                if (selectedPickupDate) refreshPickupDate(selectedPickupDate);
            }
            if (error.ambiguous) {
                setSubmissionUncertain(true);
                setRetryVerified(false);
                try { localStorage.setItem("moon-kofi-order-outcome-unknown", "true"); } catch { /* Keep the warning in component state if storage is unavailable. */ }
            } else if (submissionUncertain && retryVerified) {
                setSubmissionUncertain(false);
                setRetryVerified(false);
                try { localStorage.removeItem("moon-kofi-order-outcome-unknown"); } catch { /* No sensitive data is stored here. */ }
            }
        } finally {
            submissionLock.current = false;
            setOrderSubmitting(false);
        }
    }

    async function copyOrderNumber() {
        if (!orderConfirmation?.orderNumber) return;
        try {
            await navigator.clipboard.writeText(orderConfirmation.orderNumber);
            setOrderNumberCopied(true);
            window.setTimeout(() => setOrderNumberCopied(false), 1800);
        } catch { setOrderError("Select and copy the order number manually."); }
    }

    function formatPickupTime(value) {
        if (!value) return "";
        return new Date(`1970-01-01T${value}Z`).toLocaleTimeString("en-PH", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
    }

    if (loading) {
        return <main className="moon-page"><div className="customer-state" role="status"><span className="eyebrow">MOON KOFI</span><h1>Loading the menu…</h1><p>Getting today’s drinks ready.</p></div></main>;
    }

    if (error) {
        return <main className="moon-page"><div className="customer-state error-state" role="alert"><span className="eyebrow">MENU UNAVAILABLE</span><h1>We can’t load the menu right now.</h1><p>{error}</p><button className="primary-button" onClick={() => { setError(""); setLoading(true); setMenuReload(value => value + 1); }}>Try again</button></div></main>;
    }

    return (
        <main className="moon-page">

            {/* HEADER */}
            <header className="site-header">
                <a className="brand-lockup" href="#top" aria-label="Moon Kofi home">
                    <span><strong>moon kofi<span className="brand-period">.</span></strong><small>Good coffee, good moments.</small></span>
                </a>
                <nav className="customer-nav" aria-label="Main navigation">
                    <a href="#menu">Menu</a><a href="#story">Our promise</a>
                </nav>
                <a href="#cart" className="cart-link" aria-label={`Cart with ${cartQuantityCount} item${cartQuantityCount === 1 ? "" : "s"}`}><span aria-hidden="true">Bag</span><strong>{cartQuantityCount}</strong></a>
            </header>

            {/* MENU HEADING */}
            <section className="menu-heading customer-hero" id="top">
                <div className="customer-hero-copy"><p className="eyebrow">MADE FOR YOUR MOMENTS</p><h2>A little moonlight<br />in every cup.</h2><p>Find your favorite, make it yours, and we’ll have it ready for pickup.</p><a href="#menu" className="hero-cta">Explore the menu <span aria-hidden="true">↓</span></a></div>
                <div className="customer-hero-art" aria-hidden="true"><span className="hero-orbit orbit-one" /><span className="hero-orbit orbit-two" /><div className="hero-cup"><span>☾</span></div><small>YOUR DAILY LITTLE JOY</small></div>
            </section>

            {/* CATEGORY FILTERS */}
            <section className="menu-intro" id="menu"><div><span className="eyebrow">BREWED FOR YOU</span><h2>Find your favorite.</h2></div><p>Choose a drink, then make it just right.</p></section>
            <nav className="category-tabs" aria-label="Menu categories">
                {categories.map(category => (
                    <button
                        key={category}
                        className={
                            activeCategory === category ? "active" : ""
                        }
                        onClick={() => setActiveCategory(category)}
                        aria-pressed={activeCategory === category}
                    >
                        {category}
                    </button>
                ))}
            </nav>

            {/* MENU PRODUCTS */}
            <section className="menu-grid">
                {filteredMenu.length === 0 ? <div className="customer-empty-state"><span>☾</span><h3>No drinks in this category yet</h3><p>Choose another category to keep browsing.</p></div> : filteredMenu.map(item => (
                    <article className="menu-card" key={item.itemId}>
                        {item.imageUrl ? <><img className="menu-product-image" src={item.imageUrl} alt={`${item.itemName} drink`} loading="lazy" decoding="async" width="640" height="400" onError={event => { event.currentTarget.hidden = true; event.currentTarget.nextElementSibling?.removeAttribute("hidden"); }} /><div className="menu-image-placeholder" hidden aria-hidden="true"><span>☾</span><small>moon kofi</small></div></> : <div className="menu-image-placeholder" aria-hidden="true"><span>☾</span><small>moon kofi</small></div>}
                        <div className="product-top">
                            <span>{item.categoryName}</span>

                            {item.badge && (
                                <span className="product-badge">
                                    {item.badge === "best_seller"
                                        ? "Best Seller"
                                        : "Must Try"}
                                </span>
                            )}
                        </div>

                        <h3>{item.itemName}</h3>
                        <p>{item.description}</p>

                        <div className="product-prices">
                            {item.sizes.map(option => (
                                <span key={option.name}>
                                    {option.name}: ₱
                                    {Number(option.price).toFixed(2)}
                                </span>
                            ))}
                        </div>

                        {item.isSoldOut || item.isAvailable === false ? (
                            <button
                                className="sold-out-button"
                                disabled
                            >
                                Sold Out
                            </button>
                        ) : (
                            <button
                                className="primary-button"
                                onClick={() => openCustomization(item)}
                            >
                                Customize
                            </button>
                        )}
                    </article>
                ))}
            </section>

            {/* CUSTOMIZATION MODAL */}
            {selectedProduct && (
                <div
                    className="modal-backdrop"
                    onClick={closeCustomization}
                    role="presentation"
                >
                    <section
                        className="customization-modal"
                        onClick={event => event.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="customization-title"
                        ref={customizationRef}
                        tabIndex={-1}
                    >
                        <div className="modal-header">
                            <div>
                                <span className="eyebrow">
                                    CUSTOMIZE YOUR DRINK
                                </span>
                                <h2 id="customization-title">{selectedProduct.itemName}</h2>
                            </div>

                            <button
                                className="close-button"
                                onClick={closeCustomization}
                            >
                                ×
                            </button>
                        </div>

                        <div className="form-section">
                            <label>Temperature <span className="required-hint">Required</span></label>

                            <div className="choice-group">
                                {selectedProduct.allowedTemperatures.map(
                                    option => (
                                        <button
                                            key={option}
                                            type="button"
                                            aria-pressed={temperature === option}
                                            className={
                                                temperature === option
                                                    ? "choice active"
                                                    : "choice"
                                            }
                                            onClick={() =>
                                                changeTemperature(option)
                                            }
                                        >
                                            {option === "hot"
                                                ? "☕ Hot"
                                                : "🧊 Iced"}
                                        </button>
                                    )
                                )}
                            </div>
                        </div>

                        <div className="form-section">
                            <label>Size <span className="required-hint">Required</span></label>

                            <div className="choice-group">
                                {availableSizes.map(option => (
                                    <button
                                        key={option.name}
                                        type="button"
                                        aria-pressed={size === option.name}
                                        className={
                                            size === option.name
                                                ? "choice active"
                                                : "choice"
                                        }
                                        onClick={() =>
                                            setSize(option.name)
                                        }
                                    >
                                        {option.name}
                                        <small>
                                            ₱{Number(option.price).toFixed(2)}
                                        </small>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="form-section">
                            <label htmlFor="drink-sugar">Sugar Level <span className="required-hint">Required</span></label>

                            <select
                                id="drink-sugar"
                                value={sugar}
                                onChange={event =>
                                    setSugar(event.target.value)
                                }
                            >
                                {sugarOptions.map(option => (
                                    <option
                                        key={option.sugarId}
                                        value={option.optionName}
                                    >
                                        {option.optionName}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="form-section">
                            <h3>Extra add-ons <span className="optional-hint">Optional</span></h3>

                            <div className="addon-list">
                                {availableAddons.map(addon => (
                                    <label
                                        className="addon-option"
                                        key={addon.addonId}
                                    >
                                            <input
                                            type="checkbox"
                                            checked={selectedAddons.includes(
                                                addon.addonId
                                            )}
                                            onChange={() =>
                                                toggleAddon(addon.addonId)
                                            }
                                        />

                                        <span>{addon.addonName}</span>

                                        <strong>
                                            +₱{Number(addon.price).toFixed(2)}
                                        </strong>
                                    </label>
                                ))}
                            </div>
                        </div>

                        <div className="form-section">
                            <label htmlFor="drink-notes">Special instructions <span className="optional-hint">Optional</span></label>

                            <textarea
                                id="drink-notes"
                                value={notes}
                                onChange={event =>
                                    setNotes(event.target.value)
                                }
                                placeholder="Example: Less ice, no whipped cream..."
                                rows="3"
                            />
                        </div>

                        <div className="form-section">
                            <label>Quantity</label>

                            <div className="quantity-control">
                                <button
                                    type="button"
                                    aria-label="Decrease quantity"
                                    onClick={() =>
                                        setQuantity(q => Math.max(1, q - 1))
                                    }
                                >
                                    −
                                </button>

                                <strong>{quantity}</strong>

                                <button
                                    type="button"
                                    aria-label="Increase quantity"
                                    onClick={() =>
                                        setQuantity(q => Math.min(20, q + 1))
                                    }
                                >
                                    +
                                </button>
                            </div>
                        </div>

                        <div className="modal-total">
                            <span>Item total</span>
                            <strong>₱{itemTotal.toFixed(2)}</strong>
                        </div>

                        {customizationError && <p className="customer-inline-error" role="alert">{customizationError}</p>}

                        <button
                            className="primary-button full-button"
                            type="button"
                                        disabled={!availableSizes.some(option => option.name === size) || !sugarOptions.some(option => option.optionName === sugar)}
                            onClick={addToCart}
                        >
                            {editingCartItemId ? "Save changes" : "Add to Cart"} — ₱{itemTotal.toFixed(2)}
                        </button>
                    </section>
                </div>
            )}

            {/* CART */}
            <section className="cart-section" id="cart">
                <div className="cart-heading">
                    <h2>Your Cart</h2>
                    <span>{cartQuantityCount} item{cartQuantityCount === 1 ? "" : "s"}</span>
                </div>

                {cartError && <p className="customer-inline-error" role="alert">{cartError}</p>}
                {cart.length === 0 ? (
                    <p className="empty-cart">
                        Your cart is empty. Choose a drink to get started!
                    </p>
                ) : (
                    <>
                        {cart.map(item => (
                            <article
                                className={`cart-item${item.unavailable ? " cart-item-unavailable" : ""}`}
                                key={item.cartItemId}
                            >
                                <div>
                                    <h3>
                                        {item.quantity} × {item.itemName}
                                    </h3>

                                    <p>
                                        {item.temperature} · {item.size} ·{" "}
                                        {item.sugar} sugar
                                    </p>

                                    {item.addons.map(addon => (
                                        <small key={addon.addonId}>
                                            + {addon.addonName}
                                        </small>
                                    ))}

                                    {item.notes && (
                                        <p>Note: {item.notes}</p>
                                    )}
                                    {item.unavailable && <p className="customer-inline-error" role="alert">{item.unavailableReason}</p>}
                                </div>

                                <div className="cart-item-actions">
                                    <strong>₱{Number(item.total || 0).toFixed(2)}</strong>
                                    {!item.unavailable && <div className="cart-quantity-control" aria-label={`Quantity for ${item.itemName}`}>
                                        <button type="button" aria-label={`Decrease ${item.itemName} quantity`} disabled={item.quantity <= 1} onClick={() => updateCartQuantity(item.cartItemId, item.quantity - 1)}>−</button>
                                        <span>{item.quantity}</span>
                                        <button type="button" aria-label={`Increase ${item.itemName} quantity`} disabled={item.quantity >= 20} onClick={() => updateCartQuantity(item.cartItemId, item.quantity + 1)}>+</button>
                                    </div>}
                                    {!item.unavailable && <button type="button" className="cart-edit-button" onClick={() => editCartItem(item)}>Edit</button>}

                                    <button
                                        type="button"
                                        className="remove-button"
                                        onClick={() =>
                                            removeFromCart(item.cartItemId)
                                        }
                                    >
                                        Remove
                                    </button>
                                </div>
                            </article>
                        ))}

                        <div className="cart-total">
                            <span>Subtotal</span>
                            <strong>₱{cartTotal.toFixed(2)}</strong>
                        </div>

                        <button
                            type="button"
                            className="primary-button full-button"
                            onClick={openCheckout}
                            disabled={scheduleLoading || cart.some(item => item.unavailable)}
                        >
                            {scheduleLoading
                                ? "Loading Pickup Schedules..."
                                : "Continue to Checkout"}
                        </button>

                        {scheduleError && <p className="customer-inline-error" role="alert">{scheduleError}</p>}
                    </>
                )}
            </section>

            {/* CHECKOUT */}
            {showCheckout && (
                <section
                    className="cart-section checkout-section"
                    id="checkout"
                >
                    <div className="cart-heading">
                        <div>
                            <p className="eyebrow">ALMOST THERE</p>
                            <h2>Choose Your Pickup Schedule</h2>
                            <p>
                                Select your preferred date and pickup time.
                            </p>
                        </div>

                        <button
                            type="button"
                            className="remove-button"
                            onClick={() => setShowCheckout(false)}
                        >
                            Back to Cart
                        </button>
                    </div>

                    {scheduleLoading ? (
                        <p className="page-message">
                            Loading available schedules...
                        </p>
                    ) : scheduleError ? (
                        <p className="error">{scheduleError}</p>
                    ) : availableSchedules.length === 0 ? (
                        <div className="customer-empty-state"><span aria-hidden="true">◷</span><h3>No pickup times are available right now</h3><p>Please try again later or contact Moon Kofi on Messenger.</p></div>
                    ) : (
                        <>
                            {/* PICKUP DATE */}
                            <div className="form-section">
                                <label>Available pickup dates <span className="required-hint">Choose one</span></label>

                                <div className="choice-group">
                                    {[...new Set(
                                        availableSchedules.map(
                                            slot => slot.pickupDate
                                        )
                                    )].map(date => (
                                        <button
                                            key={date}
                                            type="button"
                                            aria-pressed={selectedPickupDate === date}
                                            className={
                                                selectedPickupDate === date
                                                    ? "choice active"
                                                    : "choice"
                                            }
                                            onClick={() => refreshPickupDate(date)}
                                        >
                                            {formatPickupDate(date)}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* PICKUP TIMES */}
                            <div className="form-section">
                                <label>Available pickup times <span className="required-hint">Choose one</span></label>
                                {dateRefreshing && <p className="customer-loading-inline" role="status">Refreshing times for {formatPickupDate(selectedPickupDate)}…</p>}

                                <div className="choice-group">
                                    {availableSchedules
                                        .filter(
                                            slot =>
                                                slot.pickupDate ===
                                                selectedPickupDate
                                        )
                                        .filter(slot => Number(slot.remaining_capacity) > 0)
                                        .map(slot => (
                                            <button
                                                key={slot.slot_id}
                                                type="button"
                                                aria-pressed={selectedPickupSlot?.slot_id === slot.slot_id}
                                                className={
                                                    selectedPickupSlot?.slot_id ===
                                                    slot.slot_id
                                                        ? "choice active"
                                                        : "choice"
                                                }
                                                onClick={() =>
                                                    setSelectedPickupSlot(slot)
                                                }
                                                disabled={dateRefreshing ||
                                                    Number(
                                                        slot.remaining_capacity
                                                    ) <= 0
                                                }
                                            >
                                                <strong>
                                                    {new Date(
                                                        `1970-01-01T${slot.start_time}Z`
                                                    ).toLocaleTimeString(
                                                        "en-PH",
                                                        {
                                                            timeZone: "UTC",
                                                            hour: "numeric",
                                                            minute: "2-digit"
                                                        }
                                                    )}
                                                    {" – "}
                                                    {new Date(
                                                        `1970-01-01T${slot.end_time}Z`
                                                    ).toLocaleTimeString(
                                                        "en-PH",
                                                        {
                                                            timeZone: "UTC",
                                                            hour: "numeric",
                                                            minute: "2-digit"
                                                        }
                                                    )}
                                                </strong>

                                                <small>
                                                    {slot.remaining_capacity}{" "}
                                                    {Number(slot.remaining_capacity) === 1 ? "spot" : "spots"} left
                                                </small>
                                            </button>
                                        ))}
                                </div>

                                {dateRefreshError && <p className="customer-inline-error" role="alert">{dateRefreshError}</p>}

                                {availableSchedules.filter(
                                    slot =>
                                        slot.pickupDate ===
                                        selectedPickupDate
                                ).filter(slot => Number(slot.remaining_capacity) > 0).length === 0 && (
                                    <p className="customer-empty-state">No pickup times are available for this date. Choose another date.</p>
                                )}
                            </div>

                            {/* CUSTOMER INFORMATION */}
                            <div className="form-section">
                                <h3>Customer Information</h3>
                                <p>
                                    Please provide your contact details
                                    for your order.
                                </p>

                                <label htmlFor="customerName">
                                    Full Name
                                </label>

                                <input
                                    id="customerName"
                                    type="text"
                                    autoComplete="name"
                                    required
                                    value={customerName}
                                    onChange={event => {
                                        setCustomerName(event.target.value);
                                        setCustomerError("");
                                    }}
                                    placeholder="Enter your full name"
                                    maxLength={150}
                                />

                                <label htmlFor="contactNumber">
                                    Contact Number
                                </label>

                                <input
                                    id="contactNumber"
                                    type="tel"
                                    inputMode="tel"
                                    autoComplete="tel"
                                    pattern="(09[0-9]{9}|\\+639[0-9]{9})"
                                    required
                                    value={contactNumber}
                                    onChange={event => {
                                        setContactNumber(event.target.value);
                                        setCustomerError("");
                                    }}
                                    placeholder="09XXXXXXXXX"
                                    maxLength={30}
                                />

                                <label htmlFor="customerNotes">
                                    Additional order instructions (optional)
                                </label>

                                <textarea
                                    id="customerNotes"
                                    value={customerNotes}
                                    onChange={event =>
                                        setCustomerNotes(event.target.value)
                                    }
                                    placeholder="Any additional instructions for your order..."
                                    rows="3"
                                />

                                {customerError && (
                                    <p className="error">
                                        {customerError}
                                    </p>
                                )}
                            </div>

                            {/* COUPON SECTION */}
                            <div className="form-section coupon-section">
                                <h3>Have a coupon code?</h3>
                                <p>
                                    Enter your discount code to enjoy
                                    savings on your order.
                                </p>

                                <div className="coupon-input-group">
                                    <label className="visually-hidden" htmlFor="customer-coupon">Coupon code</label>
                                    <input
                                        id="customer-coupon"
                                        type="text"
                                        value={couponCode}
                                        onChange={event => {
                                            setCouponCode(
                                                event.target.value.toUpperCase()
                                            );
                                            setAppliedCoupon(null);
                                            setCouponError("");
                                        }}
                                        placeholder="Enter coupon code"
                                        disabled={couponLoading}
                                    />

                                    <button
                                        type="button"
                                        onClick={handleApplyCoupon}
                                        disabled={
                                            couponLoading ||
                                            !!appliedCoupon
                                        }
                                    >
                                        {couponLoading
                                            ? "Checking..."
                                            : "Apply"}
                                    </button>
                                </div>

                                {couponError && (
                                    <p className="customer-inline-error" role="alert">
                                        {couponError}
                                    </p>
                                )}

                                {appliedCoupon && (
                                    <div className="coupon-success">
                                        <p>
                                            Coupon{" "}
                                            <strong>
                                                {appliedCoupon.code}
                                            </strong>{" "}
                                            applied successfully!
                                        </p>

                                        <p>
                                            Discount: −₱
                                            {Number(
                                                appliedCoupon.discountAmount
                                            ).toFixed(2)}
                                        </p>

                                        <button
                                            type="button"
                                            className="remove-button"
                                            onClick={handleRemoveCoupon}
                                        >
                                            Remove Coupon
                                        </button>
                                    </div>
                                )}
                            </div>

                            {/* CHECKOUT ORDER SUMMARY */}
                            <div className="checkout-item-summary"><h3>Order review</h3>{cart.map(item => <div className="checkout-item-row" key={item.cartItemId}><span>{item.quantity} × {item.itemName}<small>{item.temperature} · {item.size} · {item.sugar}{item.addons.length ? ` · +${item.addons.map(addon => addon.addonName).join(", ")}` : ""}</small></span><strong>₱{Number(item.total).toFixed(2)}</strong></div>)}</div>
                            {selectedPickupSlot && (
                                <div className="cart-total">
                                    <span>Selected Pickup</span>
                                    <strong>
                                        {formatPickupDate(selectedPickupDate)} ·{" "}
                                        {selectedPickupSlot.start_time}
                                    </strong>
                                </div>
                            )}

                            <div className="cart-total">
                                <span>Order Subtotal</span>
                                <strong>
                                    ₱{cartTotal.toFixed(2)}
                                </strong>
                            </div>

                            {appliedCoupon && (
                                <div className="cart-total">
                                    <span>Coupon Discount</span>
                                    <strong className="discount-text">
                                        -₱
                                        {Number(
                                            appliedCoupon.discountAmount
                                        ).toFixed(2)}
                                    </strong>
                                </div>
                            )}

                            <div className="cart-total">
                                <span>
                                    {appliedCoupon
                                        ? "Estimated Total"
                                        : "Order Total"}
                                </span>
                                <strong>
                                    ₱{estimatedTotal.toFixed(2)}
                                </strong>
                            </div>

                            <button
                                type="button"
                                className="primary-button full-button"
                                disabled={
                                    !selectedPickupSlot ||
                                    orderSubmitting || cart.some(item => item.unavailable) || (submissionUncertain && !retryVerified)
                                }
                                onClick={handleCustomerContinue}
                            >
                                {orderSubmitting
                                    ? "Placing Your Order..."
                                    : "Place Order"}
                            </button>

                            {orderError && <p className="customer-inline-error" role="alert">{orderError}</p>}
                            {submissionUncertain && <div className="submission-recovery" role="alert"><strong>Please verify before retrying.</strong><p>We kept your cart, but the connection ended before we could confirm whether the order was saved. Contact Moon Kofi through Messenger and ask them to check for your order. Retry only after they confirm it was not received.</p><a className="messenger-button" href="https://m.me/61561477386960" target="_blank" rel="noopener noreferrer">Check order status on Messenger</a><label><input type="checkbox" checked={retryVerified} onChange={event => setRetryVerified(event.target.checked)} /> Moon Kofi confirmed no order was created</label></div>}
                        </>
                    )}
                </section>
            )}

            {/* ORDER CONFIRMATION */}
            {orderConfirmation && (
                <section className="cart-section checkout-section order-confirmation" aria-labelledby="confirmation-heading">
                    <div className="cart-heading">
                        <div>
                            <p className="eyebrow">ORDER RECEIVED</p>
                            <h2 id="confirmation-heading">Thank you for ordering!</h2>
                            <p>
                                Your Moon Kofi order has been received.
                            </p>
                        </div>
                    </div>

                    {/* ORDER NUMBER */}
                    <div className="form-section">
                        <p>Order number</p>
                        <div className="order-number-card"><h2>{orderConfirmation.orderNumber}</h2><button type="button" onClick={copyOrderNumber}>{orderNumberCopied ? "Copied" : "Copy order number"}</button></div>
                        <p>Keep this number for reference and when contacting Moon Kofi.</p>
                    </div>

                    {/* ORDERED DRINKS SUMMARY */}
                    <div className="form-section">
                        <h3>Order Summary</h3>

                        {orderConfirmation.items?.map((item, index) => (
                            <div
                                className="cart-item"
                                key={`${item.itemId}-${index}`}
                            >
                                <div>
                                    <h3>
                                        {item.quantity} × {item.itemName}
                                    </h3>

                                    <p>
                                        {item.temperature} · {item.size} ·{" "}
                                        {item.sugar} sugar
                                    </p>

                                    {item.addons?.length > 0 && (
                                        <div>
                                            <small>Add-ons:</small>

                                            {item.addons.map(addon => (
                                                <p key={addon.addonId}>
                                                    + {addon.addonName} — ₱
                                                    {Number(
                                                        addon.price
                                                    ).toFixed(2)}
                                                </p>
                                            ))}
                                        </div>
                                    )}

                                    {item.notes && (
                                        <p>
                                            Special Instructions: {item.notes}
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <strong>
                                        ₱
                                        {Number(item.total).toFixed(2)}
                                    </strong>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* CUSTOMER DETAILS */}
                    <div className="cart-total">
                        <span>Customer</span>
                        <strong>
                            {orderConfirmation.customerName}
                        </strong>
                    </div>

                    <div className="cart-total">
                        <span>Contact Number</span>
                        <strong>
                            {orderConfirmation.contactNumber}
                        </strong>
                    </div>

                    <div className="cart-total">
                        <span>Pickup Date</span>
                        <strong>
                                {formatPickupDate(orderConfirmation.pickupDate)}
                        </strong>
                    </div>

                    <div className="cart-total">
                        <span>Pickup Time</span>
                        <strong>
                                {formatPickupTime(orderConfirmation.pickupStartTime)}{orderConfirmation.pickupEndTime ? ` – ${formatPickupTime(orderConfirmation.pickupEndTime)}` : ""}
                        </strong>
                    </div>

                    {/* PAYMENT SUMMARY */}
                    <div className="form-section payment-summary">
                        <h3>Payment Summary</h3>

                        <div className="cart-total">
                            <span>Subtotal</span>
                            <strong>
                                ₱
                                {Number(
                                    orderConfirmation.subtotal
                                ).toFixed(2)}
                            </strong>
                        </div>

                        {orderConfirmation.couponCode && (
                            <div className="cart-total">
                                <span>
                                    Coupon · {orderConfirmation.couponCode}
                                </span>
                                <strong className="discount-text">
                                    −₱{Number(orderConfirmation.discountAmount).toFixed(2)}
                                </strong>
                            </div>
                        )}

                        {Number(orderConfirmation.discountAmount) > 0 && (
                            <div className="cart-total">
                                <span>Discount</span>
                                <strong className="discount-text">
                                    -₱
                                    {Number(
                                        orderConfirmation.discountAmount
                                    ).toFixed(2)}
                                </strong>
                            </div>
                        )}

                        <div className="cart-total final-total">
                            <span>Final Total</span>
                            <strong>
                                ₱
                                {Number(
                                    orderConfirmation.totalAmount
                                ).toFixed(2)}
                            </strong>
                        </div>
                    </div>

                    {/* ORDER STATUS */}
                    <p className="empty-cart">
                        Your order is <strong>{orderConfirmation.status || "Pending"}</strong>. Please wait for Moon Kofi to confirm your pickup.
                    </p>

                    {/* MESSENGER CONTACT */}
                    <div className="form-section messenger-section">
                        <h3>Next Step</h3>

                        <p>
                            Your order was saved. Please send your order number to Moon Kofi on Messenger so the team can confirm your pickup details.
                        </p>

                        <a
                            href="https://m.me/61561477386960"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="messenger-button"
                        >
                            Message Us on Messenger
                        </a>
                    </div>
                    <button type="button" className="secondary-button new-order-button" onClick={() => { setOrderConfirmation(null); setCustomerName(""); setContactNumber(""); setCustomerNotes(""); setShowCheckout(false); setOrderError(""); }}>Start a new order</button>
                </section>
            )}
            <footer className="site-footer" id="story"><h2>moon kofi</h2><p>Good coffee, good moments.</p><p>Made for your moments, one cup at a time.</p><a href="mailto:moon.kofi26@gmail.com">moon.kofi26@gmail.com</a></footer>
        </main>
    );
}

export default MenuPage;
