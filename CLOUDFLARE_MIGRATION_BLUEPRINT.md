# Cloudflare Workers Migration Blueprint — Phase 11B

**Audit date:** 3 December 2026  
**Scope:** Read-only source and documentation audit. This is a planning artifact, not migration approval.

## 1. Executive summary

The repository confirms that Moon Kofi is a conventional Express 5 / Node.js service with a Vite/React frontend and a MySQL-compatible TiDB database. It is **not deployable unchanged** as a Cloudflare Worker: the server calls `app.listen`, starts an interval worker, relies on process-local session and rate-limit Maps, uses a process-wide mysql2 pool, and imports Node crypto/Buffer APIs.

A Worker port using Static Assets, a Worker request handler, Hyperdrive, and Cron Triggers is technically plausible in principle, but this audit did not verify provider terms, quotas, account requirements, or runtime compatibility. The most important feasibility risks are shared durable auth/rate-limit state, TiDB transaction behavior over Hyperdrive, scrypt CPU use, and preserving order/coupon/slot atomicity. The architecture must remain conditional; ₱0.00 is a target under eligible free plans and in-limit use, not a guarantee. No implementation or production-readiness conclusion is authorized.

## 2. Current architecture evidenced in this repository

- `backend/server.js` composes Express middleware/routes, creates a database pool, exposes health endpoints, calls `app.listen`, and starts/stops the order-expiration interval.
- `backend/package.json` uses CommonJS and lists Express `^5.3.0`, `mysql2` `^3.24.6`, and `cors` `^2.8.6`.
- `backend/config/db.js` creates one mysql2 Promise pool with connection limit 5 and queue limit 100. `databaseConfig.js` selects TiDB or guarded staging settings and requests TLS 1.2 minimum.
- Models use parameterized `connection.query(sql, params)` calls and explicit `getConnection`, `BEGIN PESSIMISTIC`, commit/rollback, and release patterns for order, schedule, menu, and order-management flows. `utils/transactions.js` explicitly requests TiDB pessimistic mode.
- `adminAuthModel.js` stores SHA-256 hashes of opaque random session tokens in a module-local Map and failed login windows in another Map. The configured password verifier uses scrypt (`N=16384,r=8,p=1`).
- `requestSecurity.js` creates process-local per-IP rate limiter Maps; `server.js` applies them to public menu, schedule, order, coupon, and admin image endpoints.
- `orderExpirationWorker.js` polls due accepted/unpaid orders, in batches, every configured interval. Each due order is rechecked under a pessimistic transaction; expiration changes status, clears the slot reservation, appends history, and releases coupon reservation through `expireOrderOnConnection`.
- `productImageStorage.js` validates base64 image data and image magic bytes, signs Cloudinary API requests using SHA-1 over sorted parameters plus secret, and sends multipart requests with `fetch`.
- `frontend/vite.config.js` is the standard React Vite config. `apiUrl.js` uses public `VITE_API_URL` when set, otherwise localhost in development and same-origin `/api` in production. `App.jsx` handles customer root and client-side admin paths.
- `DEPLOYMENT_PLAN.md` was present as an untracked file when this audit began. It already labels the architecture conditional and the application not production-ready. It was not edited.
- The four migration filenames described in the handoff exist under `backend/database/migrations/`. This audit did not apply or validate them against any database.

## 3. Compatibility audit

### A. Express-to-Workers compatibility

`server.js` uses Express application middleware, `cors`, `express.json`, `express.urlencoded`, `req.ip`, `req.socket.remoteAddress`, `req.get`, `req.path`, `res.status/json/setHeader/getHeader`, `res.headersSent`, and Express error middleware. The Worker port needs explicit equivalents for routing, body-size enforcement, response headers, cookies, CORS/preflight, and sanitized errors. The image route has an 8 MiB JSON parser while the general JSON parser is 32 KiB; URL-encoded bodies are capped at 16 KiB and 50 parameters. Those limits must be preserved intentionally (and account for base64 expansion).

Middleware in `server.js` sets nosniff, frame denial, referrer policy, CSP frame ancestors, request IDs, no-store for admin APIs, and production HSTS. CORS allows the configured frontend origin with credentials and only GET/POST/PUT/PATCH/DELETE methods and Content-Type. Login/logout and unsafe authenticated admin calls also check the exact Origin. Do not assume same-origin removes the need to retain CSRF defenses.

Route inventory (mount prefix + route path; routes under `router.use(requireAdmin)` are owner-authenticated):

| Prefix | Routes | Access |
|---|---|---|
| `/api/menu` | `GET /` | Public |
| `/api/schedules` | `GET /available` | Public |
| `/api/orders` | `POST /` | Public, rate-limited |
| `/api/coupons` | `POST /validate` | Public, rate-limited |
| `/api/admin/auth` | `POST /login`, `POST /logout`, `GET /me` | Login/logout validate Origin; `/me` requires session |
| `/api/admin/dashboard` | `GET /` | Owner |
| `/api/admin/orders` | `GET /`, `GET /:id`, `PATCH /:id/status`, `PATCH /:id/payment` | Owner |
| `/api/admin/menu` | products list/create/detail/update/availability/archive; image upload; categories list/create/update; sugar options list/create/update; addons list/create/update | Owner |
| `/api/admin/schedules` | `GET /`, `PUT /weekly`, `GET /exceptions`, `POST /exceptions`, `PUT /exceptions/:id`, `DELETE /exceptions/:id`, `GET /preview` | Owner |
| `/api/admin/coupons` | list/create/detail/update/status and redemption list | Owner |
| `/api/health` | `GET /`, `GET /db` | Public health checks |

Native `fetch` handlers minimize adapters and improve direct control over Worker APIs, but mean more routing/body/error plumbing. Hono may reduce that plumbing, but introduces a dependency and adapter/runtime compatibility work. Decide only after a small representative-route proof of concept.

### B. Database and Hyperdrive

The runtime dependency is mysql2 Promise API `^3.24.6`; code uses `createPool`, `query`, `getConnection`, transaction methods, and `release`. It does not show use of mysql2 `execute()` in the audited query paths; parameterized `.query(sql, values)` is common and should be checked for all models before porting. Pool configuration assumes a persistent Node process, pool shutdown via `pool.end()`, and pooled connection semantics.

Transactions are business-critical. Order creation locks pickup capacity/menu/coupon-related rows and writes order snapshots in one transaction; schedule edits and order transitions also use pessimistic transactions. Worker compatibility requires proving that a connection obtained for a request remains usable throughout the transaction and is always released after commit/rollback, including exceptions and cancellation. Do not split transactional operations across requests. Check TiDB support for each SQL construct and lock behavior over the proposed Hyperdrive path; MySQL wire compatibility alone does not prove these semantics.

Current source confirms TLS is requested with minimum TLS 1.2 for TiDB. It does not establish that the deployed TiDB endpoint, network policy, region, or Hyperdrive binding will connect. Hyperdrive/mysql2 compatibility and connection lifecycle remain proof-of-concept items. A conventional global pool must not be copied into Worker module scope without confirming platform guidance and runtime behavior; compare a request-scoped connection with a supported reusable approach and measure connection churn and transaction safety.

### C. Admin authentication

`adminAuthModel.js` generates 32-byte random base64url tokens, stores only their SHA-256 hash as the Map key, enforces configured/default TTL, looks up expiry on each request, and revokes tokens by deleting the hash. A successful login clears failed counters, revokes any presented session, and creates a replacement. Logout revokes the presented token. Restarting or switching isolates loses all sessions and revocation state.

Cookies are HttpOnly, scoped to `/api/admin`, carry SameSite configuration (Strict by default), Max-Age, and Secure in production or when SameSite=None. Login/logout require trusted Origin; unsafe authenticated calls in `requireAdmin` require exact Origin. `ADMIN_COOKIE_SAME_SITE` allows Strict/Lax/None, but production requires HTTPS origin. Durable replacement must preserve opaque random tokens, hashed-at-rest storage, expiry, revocation, rotation, same cookie policy, and origin checks. Use atomic writes/expiry and define behavior when the state store is unavailable. Avoid session fixation and raw-token persistence.

Failed login counts track both observed IP and normalized username, with a five-failure/15-minute window in process memory. Password verification uses Node scrypt and timing-safe comparisons. Worker crypto compatibility and CPU time for the existing scrypt parameters are unverified; benchmark before choosing runtime. Do not replace with a weaker hash or remove throttling.

### D. Rate limiting

Public endpoint limiters in `requestSecurity.js` use a Map keyed by `req.ip`/socket remote address, prune expired entries, and cap map size. Login throttling uses a separate Map keyed by IP and username. These controls are process-local: Worker isolates, restarts, or multiple deployments can have independent counters, so an attacker may bypass aggregate limits and revocation/throttle behavior differs from current single-process behavior. Forwarded client-IP trust is currently configured through `TRUST_PROXY_HOPS`; Worker request metadata needs an explicit trusted-source design.

A future design must use atomic shared counters with bounded TTL and abuse-safe key normalization. Candidate stores might include the existing database or a platform durable service, but their consistency, latency, quota, billing/card requirements, and free availability were not verified here. TiDB counters add write load and contention; KV-style eventual consistency may be inadequate for strict login throttling. Select only after threat-model and quota testing; fail closed or define a safe degraded policy.

### E. Order expiration

Current interval default is 60 seconds and configurable between 5 and 3600 seconds. The sweep selects due Accepted/unpaid rows ordered by deadline, batches by configured size, and processes each in a separate pessimistic transaction. `expireOrderOnConnection` locks and rechecks the order, conditionally marks it Expired, clears `slot_reserved`, writes status history, and releases the coupon reservation. Conditional update plus locked recheck makes repeated attempts no-op after state transition, but does not by itself coordinate two simultaneous sweepers over the initial selection.

A future `scheduled(controller, env, ctx)` handler can call the same domain operation on a Cron Trigger. Cron schedules are UTC; Manila is UTC+8 with no daylight-saving change, so a desired local wall-clock time converts by subtracting eight hours (for example, local 08:00 corresponds to 00:00 UTC). Prefer a frequent UTC cadence for deadline processing, then test actual trigger timing and allowed cron patterns. Keep the database deadline comparison in the existing Asia/Manila conversion semantics or replace only after explicit date/time tests.

Cron delivery can be delayed/retried and invocations may overlap. Make work claim/selection safe under concurrency (e.g., transactionally lock/claim eligible rows or rely on proven per-order locking), bound work per invocation, and ensure unprocessed due rows remain eligible for the next run. Preserve one transaction per order or document/test any batch transaction. Verify coupon release is idempotent and reservation cleanup is coupled atomically with expiration. Existing business rule: expiration must release pickup capacity and coupon usage appropriately.

### F. Cloudinary

`productImageStorage.js` reads `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` from server environment only. It accepts PNG/JPEG/WebP/GIF data URLs, limits encoded and decoded size, checks magic bytes and declared content type, uses a generated product public ID, signs sorted `public_id`/`timestamp` parameters with SHA-1, uploads via multipart `fetch`, and validates the returned HTTPS Cloudinary URL and public ID. Delete signatures use the same approach.

Workers Web Crypto generally exposes SHA-1 digest primitives, but exact Cloudinary signature byte encoding, input normalization, and compatibility of the current `crypto.createHash` semantics must be proven with fixed test vectors against Cloudinary documentation/test environment before release. The present Node `Buffer` operations and byte checks need a Web API equivalent. Keep API secret in protected server-side configuration, never frontend `VITE_*`. Preserve 5 MiB decoded validation and image type/magic-byte checks; enforce request size before buffering to avoid memory exhaustion. Test `FormData`, `Blob`, outbound timeout/abort, response parsing, and deletion behavior in the Worker runtime.

### G. Frontend

`vite.config.js` uses the React plugin and standard Vite build behavior; package script is `vite build`. `App.jsx` implements client-side paths for `/`, `/admin/login`, `/admin`, `/admin/orders`, `/admin/menu`, `/admin/schedules`, and `/admin/coupons`; unknown `/admin/*` routes resolve to the login page. Production API defaults to `/api`; `VITE_API_URL` is public and may be embedded into the bundle.

Static Assets can plausibly serve the built output, but future deployment config must establish the exact build directory, asset binding, SPA fallback for direct admin-path navigation, and `/api/*` precedence. Same-origin serving simplifies credentialed cookies, but preserve HttpOnly/Secure/SameSite and Origin checks. If split origins are retained, explicitly configure exact CORS origin, credentials, preflight, cookie SameSite=None/Secure needs, and CSRF protections. Never place backend secrets in Vite variables.

### H. Provider/free-tier claims

No network requests or provider-documentation checks were made in this Phase 11B task. Thus all current quota, price, commercial-use, card, and overage statements in `DEPLOYMENT_PLAN.md` remain **carried-over claims, not reverified facts**. The project files do not establish account eligibility, actual plan status, signup card requirements, automatic billing behavior, free-plan continuity, or what happens at quota.

| Provider / claim in deployment plan | Status in this audit | Required check before provisioning |
|---|---|---|
| Cloudflare Workers / Static Assets free limits, CPU/request quotas, service availability and business-use terms | Not reverified; carried over from `DEPLOYMENT_PLAN.md` | Current official limits/terms, commercial eligibility, card/signup flow, hard quota behavior, any billing toggle; do not enter billing details during this audit |
| Hyperdrive included limits and MySQL/mysql2 compatibility | Not reverified; carried over | Official current docs plus connection/TLS/transaction proof of concept to TiDB |
| Cron Trigger availability, UTC scheduling and limits | UTC model is a technical assumption to verify in current official docs; quota claims carried over | Confirm allowed schedules, delivery/retry behavior, account-level trigger limits |
| TiDB Cloud Starter quota, backup retention, connection-throttle/deny behavior | Not reverified; carried over | Confirm existing account and instance eligibility, actual usage, card/spend requirements, quota failure and export/restore options |
| Cloudinary Free credits, card requirements, business use and overage behavior | Not reverified; carried over | Confirm current plan terms and account behavior; test signed upload without exposing credentials |
| Vercel Hobby non-commercial rule; Netlify Free caps/card unknowns; Render/Railway/Fly limitations | Not reverified; carry-over comparison only | Recheck official terms if alternatives are reconsidered; no account created |
| ₱0.00 total | Not guaranteed; conditional estimate from prior deployment plan | Confirm each service can be activated without payment method, disable billing/auto-recharge where possible, establish quota alerts and stop policy |

## 4. File-by-file expected changes for a future implementation phase

This is an anticipated map, not authorization to edit these files. Final scope depends on proof-of-concept results.

| Existing area | Likely future work |
|---|---|
| `backend/server.js` | Replace `listen` composition with Worker `fetch` routing and static/API dispatch; preserve security headers, limits, errors, health behavior, origin/cookie policy. |
| `backend/routes/*.js`, `backend/controllers/*.js`, middleware | Adapt Express request/response interfaces to Worker-native handlers or a selected adapter; preserve every route, validation and status code. |
| `backend/config/db.js`, `backend/config/databaseConfig.js` | Replace process pool/lifecycle with proven Hyperdrive-compatible connection access and per-request cleanup; retain TLS and staging guards. |
| `backend/models/adminAuthModel.js`, `backend/middleware/requireAdmin.js` | Replace in-memory sessions and login counters with persistent, atomic shared storage; add reviewed schema/migration if needed. |
| `backend/middleware/requestSecurity.js`, `backend/server.js` | Implement shared rate limits and trusted client IP handling; preserve limits, headers, CORS and sanitized errors. |
| `backend/services/orderExpirationWorker.js`, `backend/models/orderManagementModel.js` | Extract scheduled sweep callable, Cron Trigger configuration, overlap-safe bounded selection and retry behavior while preserving transaction and coupon/slot behavior. |
| `backend/services/productImageStorage.js` | Replace Node crypto/Buffer use with supported Worker APIs and verify signature vectors, validation, body bounds and outbound timeout. |
| `backend/package.json` and lockfile | Only after runtime proof, adjust dependency set and add selected Worker tooling; confirm mysql2/adapter compatibility. |
| `frontend/vite.config.js`, build/deployment config (new file names TBD) | Configure output/static asset serving, SPA fallback, API routing and Cron trigger without leaking secrets. |
| `frontend/src/services/apiUrl.js` and `.env.example` | Usually retain same-origin `/api`; document public `VITE_API_URL` only if needed. Never add secrets. |
| `backend/database/migrations/*` | A separately reviewed migration may be needed for sessions/rate limits. Existing pending migrations need safe staging rehearsal first; no migration should be inferred from this blueprint. |
| `backend/test/*` | Add Worker handler, cross-isolate persistence, concurrency/idempotency, runtime budget and integration coverage without weakening staging safety gates. |

## 5. Environment/configuration names (names only)

Names observed in current templates/source or prior deployment plan: `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_TTL_SECONDS`, `ADMIN_COOKIE_SAME_SITE`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_DATABASE`, `TIDB_ENABLE_SSL`, `FRONTEND_ORIGIN`, `TRUST_PROXY_HOPS`, `ORDER_PAYMENT_DEADLINE_MINUTES`, `ORDER_EXPIRATION_INTERVAL_SECONDS`, `ORDER_EXPIRATION_BATCH_SIZE`, `PORT`, `APP_ENV`, `NODE_ENV`, `QA_DATABASE_ENABLED`, `QA_DB_HOST`, `QA_DB_PORT`, `QA_DB_USER`, `QA_DB_PASSWORD`, `QA_DB_NAME`, `QA_DB_SSL`, `MOON_KOFI_ENABLE_DB_INTEGRATION`, `MOON_KOFI_TEST_DATASET`, `MOON_KOFI_TEST_ORDER_NUMBER`, `VITE_API_URL`.

Likely Worker-specific bindings/configuration names are **not yet defined**. Do not treat names such as `DB`, `ASSETS`, or secret binding identifiers as existing project variables; choose them only in a later reviewed deployment design. Hyperdrive should provide a protected binding/connection configuration according to its current interface, not a frontend variable.

## 6. Dependency compatibility

| Dependency/API | Repository fact | Worker status from this audit |
|---|---|---|
| Express 5 | Current backend framework | `app.listen` is Node server composition; adapter/runtime behavior not tested. Port/adapt routes. |
| `mysql2/promise` `^3.24.6` | Promise pool and connection APIs used | Hyperdrive compatibility claim not reverified; exact transaction, TLS and Worker lifecycle need proof. |
| `cors` | Express middleware | Replace/adapt deliberately; preserve exact origin/credentials/method/header rules. |
| `dotenv` | Backend dependency used by `loadEnv` | Worker secrets/config are platform-provided; do not assume dotenv file loading in production. |
| Node `crypto`, `Buffer`, `node:util` | Used by scrypt/session/security/image code | Worker compatibility and CPU budget untested; Web Crypto rewrite or compatibility support must be proven. |
| Web `fetch`, `FormData`, `Blob`, `AbortSignal.timeout` | Used by image service today | Test exact platform support, timeout, and response behavior in target runtime. |
| React 19, Vite 8, Vite React plugin | Frontend dependencies/build | Static output is plausible; deployment asset config and SPA fallback untested. |
| Hono (not installed) | No current dependency | Optional candidate only; not selected or evaluated in runtime. |

## 7. Phased testing plan for later implementation

1. **Baseline and route contract:** capture existing public/admin route responses, cookies, error codes, body limits and headers using existing tests and source; no DB test against production.
2. **Worker unit/runtime proof:** port one public read route, one authenticated route, and one body-limited route; test request parsing, headers, cookies, CORS/preflight, SPA/static fallback, error sanitization and CPU/memory limits.
3. **Authentication and rate-state proof:** test hashed token persistence, expiry, logout/revocation across isolates, concurrent login throttling, atomic counters, store outage behavior and scrypt duration.
4. **Hyperdrive + isolated staging:** provision only after separate authorization. Use a dedicated synthetic staging database, rehearse the four pending migrations there, run TLS/connectivity tests, verify pessimistic locks, transaction rollback, prepared parameters, connection cleanup, and concurrent capacity/coupon/order creation. Never point the test at production.
5. **Expiration tests:** trigger scheduled handler manually in staging; cover due/not-due/paid/changed orders, overlapping calls, retries, batch boundaries, coupon release, slot release, status history, and Manila/UTC boundary timestamps.
6. **Cloudinary tests:** use a separate test cloud if available; fixed signature vectors, malformed/mismatched image content, 5 MiB boundary, timeout, API errors, upload and delete, with credentials only in protected runtime config.
7. **Frontend/browser QA:** production build, direct navigation/reload on all admin paths, customer ordering, cookies, same-origin API, mobile layouts, admin login/logout, menu/schedule/coupon/order flows, network failures and no secret exposure in assets.
8. **Quota and recovery:** measure expected Worker CPU/requests, database RU/statements/storage and image credits; verify hard cap/denial behavior and alerts. Rehearse application rollback plus data export/restore against staging.
9. **Release gate:** complete deferred Phase 10 QA, review migrations/backups, verify exact provider terms and no-card/no-auto-billing constraints, then request explicit owner approval before provisioning/deployment or production data changes.

## 8. Rollback plan

- Keep the current Node/Express deployment and source revision available until the Worker system passes staging and production-readiness review. Route traffic back to the known-good service if the Worker fails, provided database compatibility and writes are not being split between versions.
- Prefer backward-compatible schema changes. If Worker and Node versions may overlap, test both against the same schema and ensure session and order writes are coherent; otherwise use a controlled cutover and maintenance window.
- Application rollback does not undo successful order, coupon, payment-confirmation, or schedule writes. Never reverse a schema migration automatically. Take a protected export and prove restore to a separate staging database before any production migration.
- Cron rollback must stop duplicate sweepers. Ensure only one expiration mechanism is active during cutover, then verify no due orders were stranded or processed twice.
- Cloudinary uploads/deletes and database writes are external side effects; retain image originals and define recovery for orphaned assets. Do not delete assets as part of rollback without checking database references.
- Test rollback and restoration before deployment approval. Current backup claims in `DEPLOYMENT_PLAN.md` have not been reverified during this audit.

## 9. Migration risks and user-visible impact

| Area | Risk if port is incorrect | Required preservation |
|---|---|---|
| Ordering and pickup capacity | Lost transaction/locking could oversell a slot or create partial orders | Keep capacity reservation and order snapshot writes atomic under proven TiDB pessimistic behavior. |
| Payment confirmation | Concurrent expiration/confirmation can mark a paid order expired or vice versa | Serialize and conditionally update exactly as domain logic requires; test race outcomes. |
| Sessions | Isolate-local state can log out owner unexpectedly or fail to revoke stolen sessions | Durable hashed-token store, expiry and immediate revocation shared by all isolates. |
| Coupons | Failed/duplicate expiry may retain or release redemption incorrectly | Couple coupon lifecycle changes to order transition transaction and test retries. |
| Pickup reservations | Expiration or terminal status may fail to free capacity | Preserve `slot_reserved` updates and schedule capacity accounting. |
| Expiration | Cron delay, overlap or missed trigger can leave orders accepted beyond deadline | Frequent bounded retryable sweep; idempotent row-level transaction and UTC/Manila tests. |
| Admin security | CORS/cookie/IP semantic changes can enable CSRF or weaken throttling | Preserve exact Origin checks, HttpOnly/Secure/SameSite settings, owner authorization, and durable limits. |
| Free quotas | A hard cap can stop new API/database operations and affect orders | Establish alert/stop policy and verify actual quota behavior; no auto-billing assumption. |
| Recovery | Free backup retention may be insufficient for order records | Verify provider backup terms and rehearse independent export/restore. |

## 10. Complexity estimate

**High / substantial backend port.** This is more than changing a hosting target: routing and middleware semantics, durable security state, database connection lifecycle, scheduled processing, Node crypto usage, deployment/static routing, and a full staging QA cycle all need work. Database transaction correctness and shared session/rate-limit design are the largest risks. Estimate effort only after the representative route + Hyperdrive + scrypt proof of concept; this audit cannot responsibly give a calendar estimate.

## 11. Confirmed facts vs. assumptions requiring testing

| Confirmed from checked-in source/docs | Assumption or unverified item |
|---|---|
| Express 5 listener, mysql2 Promise pool, local Maps, interval worker, scrypt, Cloudinary SHA-1 signing, and Vite same-origin API default are present. | All code will run in Workers or through an adapter. |
| SQL uses parameterized queries and explicit transaction/connection cleanup in major write flows. | Hyperdrive + TiDB preserves exact pessimistic locking, TLS, transaction and SQL behavior. |
| Order expiration rechecks each order in a transaction and changes order, slot and coupon state. | Scheduled executions will be timely, non-overlapping, or delivered exactly once. |
| Admin cookies include HttpOnly, path, SameSite and production Secure; origin checks protect unsafe operations. | Worker request metadata maps cleanly to current trusted IP and Origin assumptions. |
| Current Vite API base defaults to `/api` in production and routes are client-side. | Static Assets provides desired SPA fallback and API precedence without additional config. |
| Deployment plan includes provider links and prior research claims. | Those prices, commercial-use terms, quotas, card requirements and quota failure behaviors remain current. None were checked in this task. |
| Four migration files exist; test documentation requires a dedicated synthetic staging database for DB integration. | Migrations are safe for any current database or production; no schema state was read. |
| Current service names and environment variable names are present in source/templates. | Specific Worker binding names, account eligibility, and an always-₱0 outcome. |

## 12. Audit limits and completion statement

This audit created this documentation file only. It did not modify application code, deployment configuration, dependencies, tests, migrations, or `DEPLOYMENT_PLAN.md`; deploy resources; create accounts; access or connect to databases; apply migrations; alter records; upload secrets; or change Git history. It did not verify production readiness. Provider and free-tier statements above are not current-source verified and must be checked against authoritative documentation/account flows before provisioning.

### Unresolved proof-of-concept items

- Representative Express route port and exact request/response contract.
- mysql2 + Hyperdrive connection/TLS/cleanup and TiDB pessimistic transaction behavior.
- scrypt CPU time under Worker limits.
- Durable session and rate-limit storage design, atomicity and cost/quota behavior.
- Cron cadence, retries, overlap control, and UTC conversion in a deployed test environment.
- Cloudinary SHA-1 signature parity and upload limits in Workers.
- Static Asset SPA fallback and same-origin cookie behavior.
- Current provider commercial terms, card requirements, free quotas, automatic billing controls, and failure behavior.
- Dedicated staging database, four migration rehearsals, Phase 10 integration/browser QA, and tested rollback/restore.
