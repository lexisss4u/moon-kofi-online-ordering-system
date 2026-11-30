-- Removes only the optional cap setting; coupon usage and redemption history are unchanged.
ALTER TABLE coupons
    DROP COLUMN max_discount;
