-- Each order stores at most one coupon_id, so it can have at most one redemption row.
-- A read-only duplicate check was clean when this migration was prepared; recheck before applying.
ALTER TABLE coupon_redemptions
    ADD UNIQUE INDEX uq_coupon_redemptions_order (order_id);
