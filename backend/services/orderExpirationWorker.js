const db = require("../config/db");
const { beginPessimisticTransaction } = require("../utils/transactions");
const { expireOrderOnConnection } = require("../models/orderManagementModel");

function boundedEnv(name, fallback, min, max) {
    const value = Number(process.env[name] ?? fallback);
    return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function createOrderExpirationWorker() {
    const intervalMs = boundedEnv("ORDER_EXPIRATION_INTERVAL_SECONDS", 60, 5, 3600) * 1000;
    const batchSize = boundedEnv("ORDER_EXPIRATION_BATCH_SIZE", 100, 1, 1000);
    let timer = null;
    let inFlight = null;
    let stopping = false;

    async function sweep() {
        if (stopping) return;
        if (inFlight) return inFlight;
        inFlight = (async () => {
            const [due] = await db.query(`SELECT order_id FROM orders
                WHERE status='Accepted' AND paid_at IS NULL AND payment_deadline IS NOT NULL
                  AND payment_deadline <= CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+08:00')
                ORDER BY payment_deadline, order_id LIMIT ?`, [batchSize]);
            for (const { order_id: id } of due) {
                const connection = await db.getConnection();
                try {
                    await beginPessimisticTransaction(connection);
                    await expireOrderOnConnection(connection, id);
                    await connection.commit();
                } catch (error) {
                    await connection.rollback();
                    throw error;
                } finally { connection.release(); }
            }
        })().finally(() => { inFlight = null; });
        return inFlight;
    }

    function start() {
        if (timer || stopping) return;
        const runAndLogErrors = () => sweep().catch(error => {
            console.error("Order expiration sweep failed:", error.code || "database error");
        });
        void runAndLogErrors();
        timer = setInterval(runAndLogErrors, intervalMs);
        timer.unref?.();
    }

    async function stop() {
        stopping = true;
        if (timer) clearInterval(timer);
        timer = null;
        if (inFlight) await inFlight;
    }

    return { start, stop, sweep };
}

module.exports = { createOrderExpirationWorker };
