
const db = require("../config/db");
const { beginPessimisticTransaction } = require("../utils/transactions");
const { menuManagementSchemaReady } = require("./menuSchema");
const scheduleModel = require("./scheduleModel");
const scheduleRules = require("../utils/scheduleRules");

async function createOrder(orderData) {
    const connection = await db.getConnection();

    try {
        await beginPessimisticTransaction(connection);
        const menuRulesReady = await menuManagementSchemaReady(connection);

        const {
            customerName,
            contactNumber,
            customerNotes,
            pickupDate,
            pickupStartTime,
            items,
            couponCode
        } = orderData;

        if (!Array.isArray(items) || items.length === 0) {
            throw new Error("Your cart is empty.");
        }

        // Lock the effective schedule before the slot to serialize order creation,
        // owner edits, schedule generation, and Phase 4 acceptance consistently.
        const { effective: effectiveSchedule } = await scheduleModel.getEffectiveSchedule(connection, pickupDate, true);
        if (!effectiveSchedule || !Number(effectiveSchedule.is_open)) throw new Error("The pickup schedule is closed for the selected date.");
        let configuredSchedule;
        try { configuredSchedule = scheduleRules.validateSchedule(effectiveSchedule, pickupDate); }
        catch (error) { throw new Error(error.message); }
        const startTime = String(pickupStartTime).length === 5 ? `${pickupStartTime}:00` : String(pickupStartTime).slice(0, 8);
        const startMinute = scheduleRules.timeToMinutes(startTime);
        const expectedEnd = startMinute + configuredSchedule.duration;
        const dateNow = await scheduleModel.getManilaNow(connection);
        if (pickupDate < dateNow.slice(0, 10) || (pickupDate === dateNow.slice(0, 10) && startTime <= dateNow.slice(11, 19))) {
            throw new Error("The selected pickup time has passed.");
        }
        if (startMinute < configuredSchedule.opening || expectedEnd > configuredSchedule.closing ||
            (startMinute - configuredSchedule.opening) % configuredSchedule.duration !== 0) {
            throw new Error("The selected pickup slot is no longer part of the current schedule.");
        }

        // Verify and lock the selected pickup slot after the schedule rows.
        const [slots] = await connection.query(
            `
            SELECT slot_id, pickup_date, start_time, end_time, max_orders
            FROM pickup_slots
            WHERE pickup_date = ?
              AND start_time = ?
              AND is_available = TRUE
            FOR UPDATE
            `,
            [pickupDate, startTime]
        );

        if (slots.length === 0) {
            throw new Error(
                "The selected pickup schedule is no longer available."
            );
        }

        const pickupSlot = slots[0];
        if (String(pickupSlot.end_time).slice(0, 8) !== scheduleRules.minutesToTime(expectedEnd)) throw new Error("The selected pickup slot is no longer part of the current schedule.");

        // Pending orders do not consume capacity.
        // Capacity is reserved when the owner accepts an order.
        const [reserved] = await connection.query(
            `
            SELECT COUNT(*) AS reservedOrders
            FROM orders
            WHERE pickup_date = ?
              AND pickup_start_time = ?
              AND slot_reserved = TRUE
              AND status IN ('Accepted', 'Preparing', 'Ready for Pickup')
            `,
            [pickupDate, startTime]
        );

        if (
            Number(reserved[0].reservedOrders) >=
            Math.min(Number(pickupSlot.max_orders), configuredSchedule.capacity)
        ) {
            throw new Error(
                "This pickup time is already fully booked."
            );
        }

        // 2. Validate menu items and calculate prices using database values.
        let subtotal = 0;
        const validatedItems = [];

        for (const item of items) {
            const quantity = Number(item.quantity);

            if (
                !Number.isInteger(quantity) ||
                quantity < 1 ||
                quantity > 20
            ) {
                throw new Error("Invalid item quantity.");
            }

            const [products] = await connection.query(
                `
                SELECT
                    m.item_id,
                    m.item_name,
                    m.category_id,
                    ${menuRulesReady ? "m.addons_configured" : "0 AS addons_configured"},
                    m.is_sold_out,
                    m.is_available,
                    s.price
                FROM menu_items m
                ${menuRulesReady ? "INNER JOIN categories c ON c.category_id=m.category_id AND c.is_active=TRUE" : ""}
                INNER JOIN item_sizes s
                    ON s.item_id = m.item_id
                WHERE m.item_id = ?
                  AND s.size_name = ?
                  AND m.is_available = TRUE
                FOR UPDATE
                `,
                [item.itemId, item.size]
            );

            if (
                products.length === 0 ||
                products[0].is_sold_out
            ) {
                throw new Error(
                    `${item.itemName || "A selected product"} is unavailable.`
                );
            }

            const product = products[0];

            // 3. Validate the selected temperature.
            const [validCombination] = await connection.query(menuRulesReady ? `
                SELECT temperature
                FROM category_size_temperatures
                WHERE category_id = ?
                  AND size_name = ?
                  AND temperature = ?
                FOR UPDATE
                ` : `SELECT temperature FROM category_temperatures WHERE category_id=? AND temperature=? FOR UPDATE`,
                menuRulesReady ? [product.category_id, item.size, item.temperature] : [product.category_id, item.temperature]);

            if (validCombination.length === 0) {
                throw new Error(
                    `The selected size and temperature are not available for ${product.item_name}.`
                );
            }

            // 4. Validate the selected sugar option.
            const [sugars] = await connection.query(
                `
                SELECT sugar_id
                FROM sugar_options
                WHERE option_name = ?
                  AND is_available = TRUE
                FOR UPDATE
                `,
                [item.sugar]
            );

            if (sugars.length === 0) {
                throw new Error(
                    "The selected sugar option is unavailable."
                );
            }

            // 5. Validate and calculate add-ons.
            const validatedAddons = [];
            let addonTotal = 0;

            const addonIds = (item.addons || []).map(addon =>
                Number(typeof addon === "number" ? addon : addon.addonId)
            );

            if (
                addonIds.some(id => !Number.isInteger(id) || id <= 0) ||
                new Set(addonIds).size !== addonIds.length
            ) {
                throw new Error("Invalid add-on selection.");
            }

            for (const addonId of addonIds) {
                const [addonRows] = await connection.query(menuRulesReady ? `
                    SELECT a.addon_id, a.addon_name, a.additional_price
                    FROM addons a
                    LEFT JOIN item_addons ia ON ia.addon_id=a.addon_id AND ia.item_id=?
                    WHERE a.addon_id = ? AND a.is_available = TRUE
                      AND (? = FALSE OR ia.addon_id IS NOT NULL)
                    FOR UPDATE
                    ` : `SELECT addon_id,addon_name,additional_price FROM addons WHERE addon_id=? AND is_available=TRUE FOR UPDATE`,
                    menuRulesReady ? [product.item_id, addonId, Boolean(product.addons_configured)] : [addonId]);

                if (addonRows.length === 0) {
                    throw new Error(
                        "One of your selected add-ons is unavailable."
                    );
                }

                const addon = addonRows[0];
                const price = Number(addon.additional_price);

                validatedAddons.push({
                    addonName: addon.addon_name,
                    price
                });

                addonTotal += price;
            }

            const basePrice = Number(product.price);
            const itemSubtotal = (basePrice + addonTotal) * quantity;

            subtotal += itemSubtotal;

            validatedItems.push({
                itemId: product.item_id,
                itemName: product.item_name,
                size: item.size,
                temperature: item.temperature,
                sugar: item.sugar,
                quantity,
                notes: item.notes || null,
                unitPrice: basePrice,
                addons: validatedAddons
            });
        }

        subtotal = Number(subtotal.toFixed(2));

        // 6. Validate and reserve the coupon, if provided.
        let couponId = null;
        let discountAmount = 0;
        let totalAmount = subtotal;
        let validatedCoupon = null;

        if (couponCode && couponCode.trim()) {
            const normalizedCode = couponCode.trim().toUpperCase();

            // Lock the coupon row so simultaneous orders cannot
            // claim the same remaining usage.
            const [couponRows] = await connection.query(
                `
                SELECT
                    coupon_id,
                    code,
                    discount_type,
                    discount_value,
                    min_order,
                    max_discount,
                    max_uses,
                    used_count,
                    is_active,
                    (start_date IS NULL OR start_date <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00')) AS has_started,
                    (end_date IS NULL OR end_date >= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00')) AS has_not_expired
                FROM coupons
                WHERE UPPER(code) = UPPER(?)
                LIMIT 1
                FOR UPDATE
                `,
                [normalizedCode]
            );

            if (couponRows.length === 0) {
                throw new Error("Invalid coupon code.");
            }

            const coupon = couponRows[0];

            if (!Number(coupon.is_active)) {
                throw new Error(
                    "This coupon is currently inactive."
                );
            }

            if (!Number(coupon.has_started)) {
                throw new Error(
                    "This coupon is not yet available."
                );
            }

            if (!Number(coupon.has_not_expired)) {
                throw new Error("This coupon has expired.");
            }

            if (
                coupon.max_uses !== null &&
                Number(coupon.used_count) >= Number(coupon.max_uses)
            ) {
                throw new Error(
                    "This coupon has reached its usage limit."
                );
            }

            if (subtotal < Number(coupon.min_order)) {
                throw new Error(
                    `Minimum order of ₱${Number(coupon.min_order).toFixed(2)} required.`
                );
            }

            // Calculate discount using the database subtotal.
            if (coupon.discount_type === "percentage") {
                discountAmount =
                    subtotal * (Number(coupon.discount_value) / 100);
                if (coupon.max_discount !== null && coupon.max_discount !== undefined) {
                    discountAmount = Math.min(discountAmount, Number(coupon.max_discount));
                }
            } else if (coupon.discount_type === "fixed") {
                discountAmount = Number(coupon.discount_value);
            } else {
                throw new Error(
                    "Unsupported coupon discount type."
                );
            }

            discountAmount = Number(
                Math.min(discountAmount, subtotal).toFixed(2)
            );

            totalAmount = Number(
                (subtotal - discountAmount).toFixed(2)
            );

            couponId = coupon.coupon_id;
            validatedCoupon = coupon;

            // Increment usage only if the coupon is still eligible.
            const [couponUpdate] = await connection.query(
                `
                UPDATE coupons
                SET used_count = COALESCE(used_count, 0) + 1
                WHERE coupon_id = ?
                  AND is_active = TRUE
                  AND (max_uses IS NULL OR COALESCE(used_count, 0) < max_uses)
                  AND (start_date IS NULL OR start_date <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00'))
                  AND (end_date IS NULL OR end_date >= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00'))
                `,
                [couponId]
            );

            if (couponUpdate.affectedRows !== 1) {
                throw new Error(
                    "This coupon is no longer available."
                );
            }
        }

        // 7. Generate a unique daily order number.
        await connection.query(
            `
            INSERT INTO order_sequences (sequence_date, last_number)
            VALUES (?, 0)
            ON DUPLICATE KEY UPDATE sequence_date = VALUES(sequence_date)
            `,
            [pickupDate]
        );

        const [sequenceRows] = await connection.query(
            `
            SELECT last_number
            FROM order_sequences
            WHERE sequence_date = ?
            FOR UPDATE
            `,
            [pickupDate]
        );

        const nextNumber = Number(sequenceRows[0].last_number) + 1;

        await connection.query(
            `
            UPDATE order_sequences
            SET last_number = ?
            WHERE sequence_date = ?
            `,
            [nextNumber, pickupDate]
        );

        const dateCode =
            pickupDate.slice(5, 7) + pickupDate.slice(8, 10);

        const orderNumber =
            `MK-${dateCode}-${String(nextNumber).padStart(3, "0")}`;

        // 8. Save the main order, including coupon information.
        const [orderResult] = await connection.query(
            `
            INSERT INTO orders (
                order_number,
                customer_name,
                contact_number,
                pickup_date,
                pickup_start_time,
                pickup_end_time,
                subtotal,
                discount_amount,
                total_amount,
                coupon_id,
                status,
                slot_reserved,
                customer_notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 0, ?)
            `,
            [
                orderNumber,
                customerName.trim(),
                contactNumber.trim(),
                pickupDate,
                pickupSlot.start_time,
                pickupSlot.end_time,
                subtotal,
                discountAmount,
                totalAmount,
                couponId,
                customerNotes?.trim() || null
            ]
        );

        const orderId = orderResult.insertId;

        // 9. Save the coupon redemption record.
        if (validatedCoupon) {
            await connection.query(
                `
                INSERT INTO coupon_redemptions (
                    coupon_id,
                    order_id,
                    customer_phone,
                    redemption_status
                )
                VALUES (?, ?, ?, 'RESERVED')
                `,
                [
                    couponId,
                    orderId,
                    contactNumber.trim()
                ]
            );
        }

        // 10. Save item snapshots and their add-ons.
        for (const item of validatedItems) {
            const [itemResult] = await connection.query(
                `
                INSERT INTO order_items (
                    order_id,
                    item_id,
                    item_name,
                    selected_size,
                    sugar_level,
                    quantity,
                    unit_price,
                    notes,
                    temperature
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                `,
                [
                    orderId,
                    item.itemId,
                    item.itemName,
                    item.size,
                    item.sugar,
                    item.quantity,
                    item.unitPrice,
                    item.notes,
                    item.temperature
                ]
            );

            const orderItemId = itemResult.insertId;

            for (const addon of item.addons) {
                await connection.query(
                    `
                    INSERT INTO order_item_addons (
                        order_item_id,
                        addon_name,
                        addon_price
                    )
                    VALUES (?, ?, ?)
                    `,
                    [
                        orderItemId,
                        addon.addonName,
                        addon.price
                    ]
                );
            }
        }

        // 11. Commit the complete order transaction.
        await connection.commit();

        return {
            orderId,
            orderNumber,
            subtotal,
            couponCode: validatedCoupon?.code || null,
            discountAmount,
            totalAmount,
            status: "Pending",
            pickupDate,
            pickupStartTime: pickupSlot.start_time,
            pickupEndTime: pickupSlot.end_time
        };

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }
}

module.exports = {
    createOrder
};
