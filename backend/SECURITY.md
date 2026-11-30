# Security and deployment notes

## Authentication and instance topology

Owner sessions are random opaque tokens stored as hashes in the backend process memory. A backend restart invalidates active sessions. The current design is suitable only for a single backend instance; multiple instances will not share sessions or login failure counters. Sticky load balancing can reduce cross-instance logouts but does not provide shared revocation or restart persistence. Before scaling beyond one instance, move sessions and rate-limit counters to a shared store such as Redis, with TTLs, access controls, and TLS. No database session table is introduced by this phase.

Login failures are tracked by both observed client IP and normalized owner username. This prevents changing only the username or only the source address from resetting the lockout. Login and public-endpoint rate-limit counters remain process-local, so distributed attacks and multiple instances require a shared rate-limit store.

If deployed behind a reverse proxy, set `TRUST_PROXY_HOPS` to the exact number of trusted proxy hops. Do not set it to an unbounded/boolean trust value; incorrect proxy trust can let clients spoof their apparent IP.

## Cookies and browser origin

The default admin cookie is HttpOnly, Path-scoped to `/api/admin`, and SameSite=Strict. Prefer serving the frontend and API on the same site. For a genuinely cross-site frontend/API deployment, configure `ADMIN_COOKIE_SAME_SITE=None` only over HTTPS; production cookies are Secure and unsafe admin requests require the exact configured `FRONTEND_ORIGIN`. Credentialed CORS accepts only that origin.

## Environment variables

Backend-only secrets and settings belong in `backend/.env` for local development or the deployment secret manager:

- `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_DATABASE`, `TIDB_ENABLE_SSL`: TiDB connection. Production requires TLS.
- `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_TTL_SECONDS`, `ADMIN_COOKIE_SAME_SITE`: owner login and cookie policy. Generate the scrypt verifier with `scripts/createAdminPasswordHash.js`.
- `FRONTEND_ORIGIN`: one exact browser origin, including scheme and port where applicable.
- `TRUST_PROXY_HOPS`: exact proxy hop count, if applicable.
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: backend image storage credentials.
- `ORDER_PAYMENT_DEADLINE_MINUTES`, `ORDER_EXPIRATION_INTERVAL_SECONDS`, `ORDER_EXPIRATION_BATCH_SIZE`, `PORT`: order expiry and server settings.

`frontend/.env` may set `VITE_API_URL` to the public API base URL. Vite embeds `VITE_*` values in browser code; never put credentials or secrets there. Production frontend builds default to same-origin `/api` if `VITE_API_URL` is omitted.

## Database migrations

See [database/migrations/README.md](database/migrations/README.md). The application does not apply migrations automatically. No migration was applied in this phase. Existing order-history attribution rows are preserved; the application will no longer copy the configured owner password verifier into a newly created audit identity, but any previously copied verifier requires a separately reviewed, schema-verified cleanup plan.
