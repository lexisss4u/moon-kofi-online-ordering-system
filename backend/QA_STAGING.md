# Moon Kofi staging QA preparation

This document prepares an isolated QA environment. No database, migration, order, coupon, or Cloudinary asset was created or changed while preparing it.

## Staging boundary

The backend loads `backend/.env` only when `APP_ENV` is not `staging`. When the process starts with `APP_ENV=staging`, it loads only `backend/.env.staging` and selects only `QA_DB_*` database settings. Staging exits with a configuration error unless `QA_DATABASE_ENABLED=true`, all `QA_DB_*` values are set, the database name matches `moon_kofi_staging*`, `moon_kofi_stage*`, `moon_kofi_qa*`, or `moon_kofi_test*`, and TLS is enabled. It never falls back to `TIDB_*`.

Copy `backend/.env.staging.example` to `backend/.env.staging`, then fill it with values for a separate staging TiDB cluster and separate staging-only owner/Cloudinary accounts. Set `APP_ENV=staging` in the process before Node starts; this is intentionally required so the loader knows not to read `.env`.

PowerShell example after a staging database has been provisioned:

```powershell
Set-Location backend
Copy-Item .env.staging.example .env.staging
$env:APP_ENV = "staging"
npm test
```

The copied file has DB integration disabled by default. Do not enable it until the isolation checks below are complete. Staging does not become safe merely because its database name contains “staging”; provision a separate cluster/database and credentials that cannot access production.

## Provisioning checklist

1. Create a separate TiDB staging cluster or isolated project. Do not reuse production host, account, password, or database.
2. Create a database named, for example, `moon_kofi_staging_202612`. Create a least-privilege runtime account scoped to that database and require TLS. Use a separate temporary migration account for DDL privileges.
3. The repository contains supplemental migrations, not a complete base-schema bootstrap. Obtain a reviewed schema-only baseline through the project owner; do not copy production business rows. Seed only synthetic categories, products, sizes, schedule rows, and other minimum references required for tests.
4. Configure `QA_DB_HOST`, `QA_DB_PORT`, `QA_DB_USER`, `QA_DB_PASSWORD`, `QA_DB_NAME`, and `QA_DB_SSL=true` in `.env.staging`. Keep `TIDB_*` values out of this file. Use a dedicated test owner account and password hash for browser checks.
5. Before enabling integration, verify via the TiDB console that the staging account can connect only to this staging database and that the database contains no real customer or business records. Confirm a restorable staging snapshot exists.
6. Start backend/frontend only with `APP_ENV=staging`; use `NODE_ENV=production` and an HTTPS staging origin for production-like cookie/CORS checks. Confirm the backend's DB health endpoint works and that staging-origin CORS matches the browser origin. Never place production values in the staging file.

## Synthetic fixture strategy

The existing `adminAuth.test.js` integration test does not create fixtures. It requires exactly one order selected by `MOON_KOFI_TEST_ORDER_NUMBER`, checks dashboard/list/detail reads, and performs order transitions in rollback-only transactions. It expects the selected order to be a pending, synthetic `QA-...` order with synthetic item snapshots. Dashboard totals include every row in the database, so the entire target database must contain synthetic data only. The test may create its `test-owner` actor row inside a transaction; that transaction is rolled back.

For browser QA, create synthetic customer data only through the staging UI. Use customer name `QA Test Customer`, a reserved synthetic phone number agreed by the project owner, order/coupon identifiers beginning `QA-<run-id>-`, and no real contact details. Record each created primary key and QA identifier in a per-run fixture manifest before any cleanup. Do not point tests at a production clone containing customer data.

Cleanup plan for each run:

1. Stop the test process and capture the manifest of exact order, redemption, coupon, schedule-exception, and menu-record IDs created by that run.
2. Review the manifest against the `QA-<run-id>-` identifiers; require an exact row-count match and abort cleanup if any selected row lacks the prefix or belongs to another run.
3. Clean only those exact IDs in a reviewed transaction, in child-before-parent foreign-key order, and verify the deleted IDs match the manifest. Reconcile coupon usage/reservations and schedule capacity through application rules before removing associated rows.
4. Roll back on any count or ownership mismatch. Never use broad `DELETE`, `TRUNCATE`, database reset, or cleanup by date/status alone.

The repository does not include a full base schema or a safe fixture factory, and the live schema has not been verified for staging. Therefore no generic cleanup SQL is supplied: its table/foreign-key order must be derived from the provisioned staging schema before implementing a fixture factory. The current integration test itself has no inserted business fixture to clean up.

## Guarded database integration test

The test runs only if all of these are present in the staging process environment:

- `APP_ENV=staging`
- `QA_DATABASE_ENABLED=true`
- all `QA_DB_*` values, including `QA_DB_SSL=true`
- a dedicated database name matching the staging/test name rule above
- `MOON_KOFI_ENABLE_DB_INTEGRATION=1`
- `MOON_KOFI_TEST_DATASET=synthetic`
- `MOON_KOFI_TEST_ORDER_NUMBER=QA-...`

If the integration flag is set but the staging boundary or fixture markers are missing, the test process exits before requiring the DB pool. Once a dedicated staging DB and fixture exist, run `npm test` from `backend` in a shell where `APP_ENV=staging`. The integration test remains skipped during ordinary development. Never run it against a mixed or production dataset.

## Staging migration rehearsal

Use a recoverable, synthetic-only staging snapshot. The project has no migration ledger and these scripts are not idempotent; inspect the schema before every individual migration and skip any change already present.

### Before migration

- Confirm the SQL client is connected to the dedicated staging host and `DATABASE()` returns the exact `QA_DB_NAME`; verify the migration account is not usable against production.
- Take a staging snapshot/export and prove it can be restored to a separate scratch staging database.
- Capture row counts for categories, menu items, item sizes, coupons, coupon redemptions, orders, order items, and schedule tables. Keep the snapshot and counts with the QA run.
- Inspect `INFORMATION_SCHEMA.COLUMNS`, `TABLES`, and `STATISTICS` for the objects below. The repository has no migration ledger, so do not rely on filenames or application behavior to infer migration state.
- Validate the base tables and foreign keys exist. For the menu seed, verify category names/IDs and avoid duplicate category names that would multiply seeded rules.

Read-only preflight examples (run only in the provisioned staging SQL session):

```sql
SELECT DATABASE();
SELECT TABLE_NAME, COLUMN_NAME
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('categories', 'menu_items', 'coupons', 'coupon_redemptions', 'orders')
ORDER BY TABLE_NAME, ORDINAL_POSITION;
SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('coupon_redemptions', 'orders')
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;
SELECT order_id, COUNT(*) AS row_count
FROM coupon_redemptions
GROUP BY order_id
HAVING COUNT(*) > 1;
```

Confirm the first query returns exactly the dedicated QA database. Run the duplicate query only after verifying the base `coupon_redemptions` table exists.

### Apply in dependency order

1. `20261130_menu_management.up.sql`: verify `categories.sort_order`, `menu_items.addons_configured`, and `category_size_temperatures` are absent. Check referenced category values (`Coffee`, `Non-Coffee`, `Frappe`, `Sparkling`) and confirm the seed will generate the expected supported size/temperature rules. This migration alters category/product rows and creates/seeds a rules table.
2. `20261130_coupon_discount_cap.up.sql`: verify `coupons.max_discount` is absent. Existing coupon rows should receive `NULL` caps and retain prior behavior.
3. `20261130_coupon_redemption_order_unique.up.sql`: immediately before applying, run `SELECT order_id, COUNT(*) FROM coupon_redemptions GROUP BY order_id HAVING COUNT(*) > 1`; resolve any duplicate order IDs with an approved data repair before adding `uq_coupon_redemptions_order`.
4. `20261130_add_order_expiration_index.up.sql`: optional. Verify `idx_orders_expiration` is absent, review TiDB's index-build plan/impact, then add `(status, paid_at, payment_deadline)`.

The expiration index is independent of the first three; the order above follows the repository's feature dependency runbook.

### After each migration

- Verify each expected column, table, constraint, and index in `INFORMATION_SCHEMA` before moving to the next script.
- For the menu migration, check the number and values of rows in `category_size_temperatures` and confirm existing product/category/order counts are unchanged.
- For coupon changes, verify all old `max_discount` values are `NULL`, no coupon/redemption/order rows disappeared, and the unique index has the expected order.
- For the expiration index, verify its exact ordered columns.
- Compare pre/post row counts and run the relevant synthetic-only customer/admin flow before proceeding.
- Keep all migration output and schema snapshots with the staging run. Do not run down migrations casually: menu and coupon-cap downs drop data-bearing schema. Restore the verified staging snapshot or prepare a reviewed repair plan instead.

No migration should be rehearsed against the database currently configured in `.env`.

## Browser QA preparation

No Playwright, Cypress, Testing Library, or browser-test runner is installed in the frontend. Do not add one for this preparation phase. First use a manual browser checklist against the isolated local/staging frontend and backend; if repeatable CI automation is later required, select and approve a browser framework then. Do not run UI checks against a production site or production API.

At each viewport width **320, 360, 375, 390, 430, 768, 1024, and 1440 px**, check page overflow, visible controls, readable errors, and keyboard focus. Use a desktop browser's responsive design mode and record screenshots/notes for each width.

Checklist:

- Customer: load menu/categories; open each product; verify allowed size/temperature and sugar/add-on choices; add/edit/remove cart rows; check totals and unavailable-item recovery.
- Coupon: validate a synthetic active code and invalid/expired code; confirm discount/total and removal behavior.
- Pickup/checkout: choose an available date/time, test no-slot/refresh/error states, submit synthetic customer details, verify one QA order and confirmation, then check retry/ambiguous-result messaging.
- Admin authentication: unauthenticated deep links redirect to login; invalid credentials show a safe error; staging owner login opens admin; reload/check-current-admin; logout clears session; invalid/expired session returns to login.
- Dashboard/orders: verify synthetic-only totals, search/filter/detail, allowed status transitions, payment-required behavior, and terminal order behavior.
- Menu: list/filter, edit a synthetic product, validate fields, availability, category/sugar/add-on settings, and image upload using the separate QA Cloudinary account.
- Schedule: preview, weekly schedule validation, exception create/update/delete, and conflicts with synthetic reservations; clean only the current run's exception IDs.
- Coupons: create/update/status, capped discount validation, redemption history, and run-scoped cleanup.

## Cloudinary QA preparation

The integration reads `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. Configure only credentials for a separate Cloudinary staging cloud/account in `.env.staging`; never reuse production credentials. The upload route also requires an authenticated admin session and accepts PNG, JPEG, WebP, or GIF data up to 5 MB with matching file signature. It stores under `moon-kofi/products/<generated UUID>` and returns an HTTPS `res.cloudinary.com` URL and public ID.

For a later upload test, create a tiny synthetic PNG named `QA-<run-id>-moon-kofi.png` with no customer imagery or metadata, sign in to the staging admin, upload it to a synthetic staging product, and record the returned URL/public ID in the run manifest. Verify URL host, file rendering, and product persistence. Remove only that exact recorded public ID after confirming it belongs to the QA cloud and `moon-kofi/products/` prefix. This preparation did not upload or delete any asset.

## Current tool/test status

- Installed browser automation: none.
- Backend test command: `node --test` (`npm test`); the DB integration is guarded and skipped by default.
- Database schema baseline: not present in this repository; staging schema and fixture factory are prerequisites.
- This document and configuration guard are preparation only; no staging connection or full-stack QA has been performed.
