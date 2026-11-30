-- Add an optional per-coupon discount ceiling for percentage promotions.
-- Existing coupons remain uncapped (NULL) and retain their current behavior.
ALTER TABLE coupons
    ADD COLUMN max_discount DECIMAL(10,2) NULL DEFAULT NULL AFTER min_order;
