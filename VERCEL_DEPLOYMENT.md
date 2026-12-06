# Vercel deployment

This repository has a Vite frontend and an Express/MySQL backend. Deploy them as two Vercel projects from the same Git repository.

## 1. Frontend project

- Root Directory: `frontend`
- Framework Preset: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- The production API default is already set to `https://moon-kofi-online-ordering-system-qx.vercel.app/api`. Set `VITE_API_URL` in Vercel only if you want to override it.
- If you change `VITE_API_URL`, redeploy the frontend; Vite embeds it into the browser bundle at build time.

`frontend/vercel.json` sends client-side routes to `index.html` so refreshing a page such as `/admin` works.

## 2. Backend project

- Root Directory: `backend`
- Framework Preset: Other (Vercel detects the Express app exported by `server.js`)
- Build Command: leave blank
- Output Directory: leave blank
- Add the backend environment variables listed below in Vercel Project Settings → Environment Variables.
- Set `FRONTEND_ORIGIN` to the exact deployed frontend origin shown in the browser address bar (scheme and host only, no path or trailing slash). Do not rely on the code default; preview and production domains differ.
- Set `CRON_SECRET` to a long random secret. Vercel Cron sends it as a Bearer token to the scheduled order-expiration endpoint.

`backend/vercel.json` schedules order expiration once per day at 00:00 UTC (08:00 Asia/Manila), which fits Vercel Hobby's daily Cron limit. The scheduled function checks due orders in TiDB and uses the existing transaction logic. Vercel Cron schedules use UTC; the expiration query itself compares deadlines using the app's Manila timezone logic. Because unpaid orders have a 30-minute payment deadline, this daily schedule can leave expired orders active and their slots or coupons reserved for up to nearly 24 hours. Use a plan with more frequent Cron runs or a separate scheduler if orders need timely expiration.

Before deploying the backend, apply `backend/database/migrations/20261206_admin_sessions.up.sql` to the same TiDB database configured for this project. It is required for durable admin sessions across Vercel function instances. The migration is manual; do not run it until the target database and migration state have been verified.

## 3. Backend environment variables

Set these only on the backend Vercel project. Use production credentials only after verifying the database and migration status.

- `NODE_ENV=production`
- `TIDB_HOST`
- `TIDB_PORT=4000`
- `TIDB_USER`
- `TIDB_PASSWORD`
- `TIDB_DATABASE`
- `TIDB_ENABLE_SSL=true`
- `ADMIN_USERNAME`
- `ADMIN_PASSWORD_HASH`
- `ADMIN_SESSION_TTL_SECONDS=7200`
- `ADMIN_COOKIE_SAME_SITE=None` (required when the frontend and API use different sites; production cookies also require HTTPS)
- `FRONTEND_ORIGIN=<exact deployed frontend origin>`
- `CRON_SECRET`
- `ORDER_PAYMENT_DEADLINE_MINUTES=30`
- `ORDER_EXPIRATION_BATCH_SIZE=100`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`

Do not add database, admin, Cloudinary, or cron secrets to the frontend project or any `VITE_*` variable.

## 4. Verify after deploying

1. Open `https://<backend-project>.vercel.app/api/health` and confirm the API responds.
2. Open `https://<backend-project>.vercel.app/api/health/db` and confirm `database_connected`.
3. Open the frontend and confirm the menu and schedule load. In browser developer tools, API requests should go to the backend URL, not `localhost` or the frontend host.
4. Sign in to `/admin`, refresh, and confirm the session remains active. Check Vercel function logs if sign-in or database requests fail.
5. Check the backend project's Cron Jobs page and function logs for `/api/internal/expire-orders`.

## Known deployment limitation

Failed-login counters and request rate limits still use process-local memory, so they are not shared across Vercel instances. Admin sessions use TiDB after the migration above. The current repository also records pending migrations and staging QA; verify those against a separate staging database before applying any migration to production.
