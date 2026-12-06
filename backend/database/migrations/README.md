# Manual staging migration rehearsal runbook

These SQL files are not applied by the application. The project currently has no migration ledger, so determine the state of each change from the target database schema before running any file.

## Staging-only rehearsal

1. Use a dedicated TiDB staging cluster/database with synthetic data only. Never rehearse against the configured `.env` database or a production data copy.
2. Take a staging snapshot/export and verify it can be restored to a separate scratch staging database.
3. Check `INFORMATION_SCHEMA.COLUMNS`, `INFORMATION_SCHEMA.TABLES`, and `INFORMATION_SCHEMA.STATISTICS` for exact columns, tables, indexes, and constraints each script adds. Do not infer that a migration is unapplied only because an environment variable or application feature is missing.
4. Run one migration at a time using a staging-only DDL account, then verify the schema and synthetic customer/admin flows that depend on it.

## Suggested dependency order

After confirming the base ordering schema and the actual applied state, use this order for outstanding changes:

1. `20261130_menu_management.up.sql` — required for the admin menu rules and addon configuration.
2. `20261130_coupon_discount_cap.up.sql` — required by coupon models that select and write `coupons.max_discount`.
3. `20261130_coupon_redemption_order_unique.up.sql` — enforces the existing one-coupon-per-order model. Recheck duplicate order IDs in `coupon_redemptions` immediately before applying.
4. `20261130_add_order_expiration_index.up.sql` — optional performance index; apply only after checking that the index does not already exist and reviewing TiDB's index build impact.
5. `20261206_admin_sessions.up.sql` — required for Vercel admin authentication; stores only hashed session tokens and their expiry so serverless instances share login state.

The expiration index is independent of the first two migrations. The order above makes the application-feature dependencies explicit; it is not a claim about any database's migration state.

## Rollback cautions

- `20261130_menu_management.down.sql` drops the size-temperature rules table and two columns. Export the category rules, sort values, and addon configuration before rollback; the down script cannot restore them.
- `20261130_coupon_discount_cap.down.sql` drops `max_discount`, permanently removing configured caps. Export those values before rollback.
- `20261130_coupon_redemption_order_unique.down.sql` removes the one-redemption-per-order safeguard; it does not alter existing rows.
- `20261130_add_order_expiration_index.down.sql` only removes the optional index.

Do not run a down migration as a routine recovery step, even in staging. Restore from the verified staging snapshot or prepare a data-preserving repair plan first. This runbook is not authorization to apply these migrations to production.
