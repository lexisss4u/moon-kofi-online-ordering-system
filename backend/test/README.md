# Backend test safety

Run the default, database-independent suite with `npm test`. The owner-auth/order lifecycle integration test is skipped by default. It refuses to start if `MOON_KOFI_ENABLE_DB_INTEGRATION=1` is set without all of these safeguards:

- Start the test process with `APP_ENV=staging`.
- Set `QA_DATABASE_ENABLED=true` and all `QA_DB_*` values in `backend/.env.staging`, including `QA_DB_SSL=true`.
- Use a dedicated database named `moon_kofi_staging*`, `moon_kofi_stage*`, `moon_kofi_qa*`, or `moon_kofi_test*`.
- Set `MOON_KOFI_TEST_DATASET=synthetic` and a `MOON_KOFI_TEST_ORDER_NUMBER` matching `QA-...`.

From PowerShell, after you provision staging and complete `backend/.env.staging`:

```powershell
Set-Location backend
$env:APP_ENV = "staging"
# First run with MOON_KOFI_ENABLE_DB_INTEGRATION=0 to check non-DB tests.
npm test
# Only after staging is verified and contains synthetic fixtures, set the flag to 1 in .env.staging and rerun.
npm test
```

The test expects exactly one matching synthetic pending order and reads whole-database dashboard aggregates. Its order state exercises are rollback-only. Therefore every row in the target DB must be synthetic; a QA-prefixed order in a production or mixed dataset does not make it safe. It may create a `test-owner` actor row inside a transaction, which is rolled back. The test does not create its order fixture or perform cleanup.

For environment selection, see [QA_STAGING.md](../QA_STAGING.md). Never place real credentials in test files or commit `.env.staging`.
