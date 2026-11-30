const db = require("../config/db");

const DISPLAY_STATUSES = [
    "Pending",
    "Accepted",
    "Preparing",
    "Ready for Pickup",
    "Done"
];

function getManilaDateTime(now = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
        hourCycle: "h23"
    }).formatToParts(now).reduce((result, part) => {
        if (part.type !== "literal") result[part.type] = part.value;
        return result;
    }, {});
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    const time = `${parts.hour}:${parts.minute}:${parts.second}`;
    const monthStart = `${parts.year}-${parts.month}-01 00:00:00`;
    const nextMonth = new Date(Date.UTC(Number(parts.year), Number(parts.month), 1));
    const nextParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(nextMonth).reduce((result, part) => {
        if (part.type !== "literal") result[part.type] = part.value;
        return result;
    }, {});
    return {
        date,
        time,
        todayStart: `${date} 00:00:00`,
        tomorrowStart: `${dateAddOneDay(date)} 00:00:00`,
        monthStart,
        nextMonthStart: `${nextParts.year}-${nextParts.month}-01 00:00:00`
    };
}

function dateAddOneDay(date) {
    const [year, month, day] = date.split("-").map(Number);
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

async function getDashboard() {
    const manila = getManilaDateTime();
    const [statusRows, salesRows, todayRows, upcomingRows, recentRows] = await Promise.all([
        db.query(`SELECT LOWER(TRIM(status)) AS status_key, COUNT(*) AS order_count FROM orders GROUP BY LOWER(TRIM(status))`),
        db.query(`
            SELECT
                COALESCE(SUM(CASE WHEN paid_at IS NOT NULL
                    AND LOWER(TRIM(status)) NOT IN ('declined','cancelled','canceled','expired')
                    AND paid_at >= CONVERT_TZ(?, '+08:00', @@session.time_zone)
                    AND paid_at < CONVERT_TZ(?, '+08:00', @@session.time_zone)
                    THEN total_amount ELSE 0 END), 0) AS today_sales,
                COALESCE(SUM(CASE WHEN paid_at IS NOT NULL
                    AND LOWER(TRIM(status)) NOT IN ('declined','cancelled','canceled','expired')
                    AND paid_at >= CONVERT_TZ(?, '+08:00', @@session.time_zone)
                    AND paid_at < CONVERT_TZ(?, '+08:00', @@session.time_zone)
                    THEN total_amount ELSE 0 END), 0) AS month_sales,
                SUM(CASE WHEN LOWER(TRIM(status)) = 'done' THEN 1 ELSE 0 END) AS completed_orders,
                AVG(CASE WHEN LOWER(TRIM(status)) = 'done' AND paid_at IS NOT NULL
                    THEN total_amount ELSE NULL END) AS average_completed_order_value
            FROM orders
        `, [manila.todayStart, manila.tomorrowStart, manila.monthStart, manila.nextMonthStart]),
        db.query(`
            SELECT order_number, customer_name, contact_number,
                DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
                TIME_FORMAT(pickup_start_time, '%H:%i:%s') AS pickup_start_time,
                status, total_amount
            FROM orders
            WHERE pickup_date = ?
            ORDER BY pickup_start_time, order_id
            LIMIT 100
        `, [manila.date]),
        db.query(`
            SELECT order_number, customer_name,
                DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
                TIME_FORMAT(pickup_start_time, '%H:%i:%s') AS pickup_start_time,
                status
            FROM orders
            WHERE LOWER(TRIM(status)) IN ('accepted','preparing','ready for pickup')
              AND (pickup_date > ? OR (pickup_date = ? AND pickup_start_time >= ?))
            ORDER BY pickup_date, pickup_start_time, order_id
            LIMIT 12
        `, [manila.date, manila.date, manila.time]),
        db.query(`
            SELECT order_number, customer_name,
                DATE_FORMAT(CONVERT_TZ(created_at, @@session.time_zone, '+08:00'), '%Y-%m-%d %H:%i:%s') AS ordered_at,
                DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
                TIME_FORMAT(pickup_start_time, '%H:%i:%s') AS pickup_start_time,
                total_amount, status
            FROM orders
            ORDER BY created_at DESC, order_id DESC
            LIMIT 10
        `)
    ]);

    const counts = new Map(statusRows[0].map(row => [row.status_key, Number(row.order_count)]));
    const sales = salesRows[0][0] || {};
    const statusStats = DISPLAY_STATUSES.map(status => ({
        status,
        count: counts.get(status.toLowerCase()) || 0
    }));

    return {
        generatedAt: new Date().toISOString(),
        businessDate: manila.date,
        businessTime: manila.time,
        orderStats: {
            total: [...counts.values()].reduce((sum, count) => sum + count, 0),
            byStatus: statusStats,
            declined: counts.get("declined") || 0,
            cancelled: (counts.get("cancelled") || 0) + (counts.get("canceled") || 0)
        },
        sales: {
            today: Number(sales.today_sales || 0),
            month: Number(sales.month_sales || 0),
            completedOrders: Number(sales.completed_orders || 0),
            averageCompletedOrderValue: Number(sales.average_completed_order_value || 0),
            basis: "Sales include only orders with paid_at recorded, based on Asia/Manila payment dates; declined, cancelled, and expired orders are excluded."
        },
        todayOrders: todayRows[0].map(row => ({
            orderNumber: row.order_number,
            customerName: row.customer_name,
            contactNumber: row.contact_number,
            pickupDate: row.pickup_date,
            pickupTime: row.pickup_start_time,
            status: row.status,
            totalAmount: Number(row.total_amount)
        })),
        upcomingPickups: upcomingRows[0].map(row => ({
            orderNumber: row.order_number,
            customerName: row.customer_name,
            pickupDate: row.pickup_date,
            pickupTime: row.pickup_start_time,
            status: row.status
        })),
        recentOrders: recentRows[0].map(row => ({
            orderNumber: row.order_number,
            customerName: row.customer_name,
            orderedAt: row.ordered_at,
            pickupDate: row.pickup_date,
            pickupTime: row.pickup_start_time,
            totalAmount: Number(row.total_amount),
            status: row.status
        }))
    };
}

module.exports = { getDashboard, getManilaDateTime };
