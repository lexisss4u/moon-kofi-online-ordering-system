-- Optional performance index for bounded payment-deadline sweeps.
-- Apply manually after reviewing the production TiDB migration plan.
ALTER TABLE orders ADD INDEX idx_orders_expiration (status, paid_at, payment_deadline);
