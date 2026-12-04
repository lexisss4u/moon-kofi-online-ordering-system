# Phase 11C — Architecture Decisions and Isolated Proof-of-Concept Plan

**Prepared:** 3 December 2026  
**Scope:** Read-only architecture decisions and proof-of-concept planning. No migration implementation is authorized by this document.

## 1. Executive summary

The repository is still a Node.js/Express 5 application. A Cloudflare Workers deployment is a **conditional candidate**, not a drop-in host change. The high-risk gates are TiDB transaction behavior through Hyperdrive, atomic shared authentication/rate-limit state, scrypt execution within the Free CPU budget, and preserving order/payment/coupon/pickup behavior under retries and concurrency.

Recommended next decision: authorize only an isolated Phase 11D proof of concept after reviewing the test plan below. Do not port all endpoints yet. Start with an isolated Worker project or branch that proves the DB driver and a representative pessimistic transaction against a dedicated synthetic staging database, then measure scrypt. No production database, credentials, Cloudflare resource, migration, or deployment was touched in this phase.

The ₱0.00 target remains **conditionally plausible** for a low-volume service using provider free allowances and provider subdomains. It is not guaranteed: Worker/Hyperdrive hard limits can reject requests/statements, TiDB throttles or denies new connections at quota, Cloudinary has a finite allowance, and custom domains cost money. In particular, Cloudflare describes its Free plan as suited to personal/hobby projects that are not business-critical; that positioning is a material fit concern for a business ordering site. Owner acceptance of this service level and business-use position is required before deployment.

## 2. Repository state and actual architecture

### Git and scope

- Current branch: main.
- Current local HEAD: 29a97f3 (Merge remote-tracking branch 'origin/main').
- Configured remote name/URL is origin / the handoff GitHub repository. This read-only audit did not contact GitHub, so it does not verify that remote main is still synchronized.
- git status --short at the start showed CLOUDFLARE_MIGRATION_BLUEPRINT.md and DEPLOYMENT_PLAN.md as untracked. Both are untracked in this checkout; they are preserved. The first is the prior Phase 11B artifact and the second was already an existing untracked document. This task will add only this Phase 11C document.
- No .env contents were inspected. Environment names below come from source/templates only.

### Application

- Backend: CommonJS Node.js, Express ^5.3.0, mysql2 ^3.24.6, cors ^2.8.6; backend/server.js uses app.listen, Express middleware and error handling, and starts an interval expiration service.
- Database: mysql2/promise pool with a pool size of 5 and queue limit 100. Database configuration supports TiDB TLS 1.2 and a separately guarded staging configuration. Models issue parameterized .query(sql, params) operations and explicit transactions, including BEGIN PESSIMISTIC, commit/rollback and connection release.
- Admin: scrypt password verification; 32-byte opaque session token with only its SHA-256 hash stored in a process-local Map; 2-hour default session TTL; revocation by removal; failed-login counters keyed by IP and normalized username are also process-local. Cookies are HttpOnly, path-scoped to /api/admin, SameSite Strict by default and Secure in production. Unsafe admin actions check exact Origin.
- Rate limiting: process-local Maps per IP. Public menu, schedule, order, coupon validation and image upload endpoints have configured limits. Login has separate in-memory throttling.
- Expiration: setInterval defaults to 60 seconds. The worker selects due accepted/unpaid orders, then locks and rechecks each order in a pessimistic transaction. It marks the order Expired, releases the pickup reservation, writes history and releases reserved coupon redemption.
- Images: backend validates PNG/JPEG/WebP/GIF content and a decoded size up to 5 MiB, signs Cloudinary upload/delete requests with SHA-1, and keeps credentials server-side.
- Frontend: React 19 + Vite 8 with client-side admin routes. VITE_API_URL is public build configuration; production defaults to same-origin /api. No Cloudflare deployment configuration or Worker dependency currently exists.
- Current automated test inventory: eight backend test files (adminAuth, adminCouponRoutes, couponManagement, menuValidation, productImageStorage, qaDatabaseConfig, requestSecurity, scheduleRules) plus backend/test/README.md. README documents the database integration test as gated and requiring a synthetic staging dataset. Frontend scripts include build and lint. Prior handoff reports earlier local QA results, but this phase did not rerun tests and makes no new pass claim.

### Migration inventory verified

There are **four migration pairs**, not a count inferred from the handoff: eight SQL files plus the migration README.

1. 20261130_menu_management.up.sql / .down.sql
2. 20261130_coupon_discount_cap.up.sql / .down.sql
3. 20261130_add_order_expiration_index.up.sql / .down.sql
4. 20261130_coupon_redemption_order_unique.up.sql / .down.sql

No migration was run and no database schema was inspected. The four pairs remain unverified against any live/staging database.

## 3. Phase 11B blueprint verification

The blueprint is broadly aligned with current source: Express listener, mysql2 pool, local auth/rate maps, interval expiration, Cloudinary SHA-1 signing and Vite same-origin API default are all present. It correctly flags major Worker incompatibilities and says no provider quota research was done in that phase.

This Phase 11C review adds/corrects the following:

- The repository has eight migration SQL files (four up/down pairs); the earlier “four migration files” phrase should mean four migration pairs/up migrations, not four total SQL files.
- Hyperdrive has a published Free limit of 100,000 SQL statements/day and about 20 origin connections per configuration (with a documented caveat that distributed pool behavior may exceed the nominal count). Reaching free query limits causes additional operations to fail. This makes query-count measurement and connection lifetime important.
- Current Cloudflare docs state that static asset requests/storage are free and unlimited, but requests routed through a Worker script count against Worker quotas. Free Workers have 100,000 requests/day, 10 ms CPU/request, 128 MB memory, 50 subrequests/request, and five Cron Triggers per account. A route configured run_worker_first can return 429 after request quota is exhausted; static asset delivery remains available when served without the Worker.
- The platform also documents 10 ms CPU for Cron Trigger invocations at intervals under one hour in the Free tier. A one-minute expiration schedule is supported by cron syntax, but the real handler must fit the CPU cap. I/O waiting is different from CPU time, but query preparation, row processing and JS work still require measurement.
- Node crypto compatibility is broader than the blueprint stated: with nodejs_compat, node:crypto (including scrypt per Cloudflare changelog) is available. This does not settle scrypt suitability: CPU limit, exact async implementation, package bundling and timing still need a Worker runtime test. node:util/Buffer and all dependencies also need verification.
- Static Assets explicitly supports SPA fallback with not_found_handling = single-page-application, while /api/* can be routed Worker-first. The project still needs an explicit deployment configuration and browser check.
- Cloudflare Worker Free and Durable Objects are not automatically “no card” or acceptable for this commercial workload just because documentation lists a Free allowance. Signup/payment-method requirements remain unverified at account-flow level. Cloudflare’s own product positioning says Free is for personal/hobby projects that are not business-critical; legal eligibility must be confirmed for this business use.
- Cloudinary’s current official pricing/docs confirm the Free plan is $0, 25 monthly credits and no credit card required. Usage is shared across transformations, storage and image bandwidth; account eligibility and practical usage remain to be checked.
- TiDB’s official Starter FAQ confirms 5 GiB row storage, 5 GiB columnar storage and 50 million RUs/month for each of the first five eligible Starter instances in an organization. When the free quota is reached, reads/writes are throttled and new connections can be denied until reset or a spending limit is set. Do not set a positive spending limit for this target.
- Existing blueprint is right to recommend a separate staging database and explicit rollback. It should continue to avoid implying a database integration suite has passed.

## 4. Recommended target architecture

**Conditional recommendation:** one Cloudflare Worker serves /api/* and invokes static React/Vite assets on the same workers.dev origin; TiDB remains the system of record, reached through Hyperdrive; a Cron Trigger calls the existing expiration domain logic after it is separated from the Node interval lifecycle; Cloudinary remains the image provider with its secret only in Worker secret bindings.

For durable sessions and security-sensitive login throttling, prefer a small schema-backed store in the same TiDB database **only if** atomic transaction tests and RU measurement pass. Session rows store token hashes, expiry and revocation state. Login attempt counters need atomic updates and TTL cleanup. Do not use KV for enforcement that must be immediately consistent across locations. A Durable Object is a technically plausible serialized alternative for per-key counters, but introduces a second state system and its own free-tier quotas; do not select it without comparison testing. Coarse best-effort public edge throttling may be separate from strict login protection.

This is conditional because the most important work is still unproven: Hyperdrive/TiDB can support the application’s exact mysql2 and pessimistic transaction behavior, and the production order paths fit request and quota limits. If scrypt or DB transactions fail their POC, stop and revise architecture; do not remove password protections or alter order semantics to fit a host.

## 5. Component-by-component decisions

| Component | Current implementation | Recommended direction / alternatives | Main concern and fallback | Required POC |
|---|---|---|---|---|
| Workers runtime | Express 5 Node listener (app.listen) | Target a module Worker fetch handler only after proof. A real port is required. | No long-lived process or setInterval; Free CPU is 10 ms. If CPU or required behavior fails, stop and reconsider host; paid Workers conflicts with ₱0 target. | Minimal handler with health and one real route; measure cold/warm CPU and bundle compatibility. |
| Routing/framework | Express routers/controllers use req/res, middleware and error conventions | Do not run Express unchanged. Evaluate native Fetch routing versus Hono. Prefer Hono for new routing only if a thin compatibility layer is unnecessary; otherwise native handler with explicit route dispatch. Avoid assuming an Express adapter preserves semantics. | Rewriting 10 route groups/controllers is substantial; body parsing/error/cookie contract can drift. If a representative route needs extensive shims, choose a clean Worker-native service boundary and migrate controllers incrementally. | Port one public GET, one admin cookie route and one bounded JSON route; compare status/body/headers to existing behavior. |
| TiDB + Hyperdrive | MySQL-compatible TiDB with mysql2 pool and pessimistic transactions | Hyperdrive is the leading candidate; current mysql2 version exceeds published minimum 3.13.0. Use a connection model designed for request-scoped transactions; do not assume the existing global pool is suitable. | Exact TLS, query encoding, lock behavior, retries, connection cleanup and TiDB endpoint reachability are untested. If any order transaction cannot be proven, do not cut over. | Priority 1 matrix in §6 against an isolated synthetic staging DB. |
| Durable sessions | Hashed opaque token in local Map; expiry and revocation local to isolate | Store token hash, username/owner identity, expiry and revocation in TiDB; TTL cleanup can be lazy plus scheduled cleanup. Store only hash, never raw token. | Need a new reviewed migration and DB dependency for auth. On store failure, fail closed and return unavailable; do not accept unverified sessions. Alternative SQLite Durable Object requires cross-store and quota review. | Login/rotate/logout/expiry/revocation across distinct isolates and DB outage. |
| Shared rate limiting | Per-IP Map and separate IP+username login Map | Durable atomic TiDB counters for login controls, provided a serialized/upsert design passes concurrency tests. Consider a lightweight edge limiter only as extra defense for public endpoints. | KV eventual consistency should not be trusted for brute-force enforcement. TiDB writes add RU cost and can contend; if unavailable, fail closed for login attempts and return a controlled 503. For public routes, define safe degraded policy. | Concurrent attempts from separate isolates, reset window boundary, storage outage and RU cost. |
| Order expiration | 60-second interval + per-order pessimistic transaction | Extract sweep callable and invoke from UTC Cron (every minute if allowed and within free CPU). Keep one row recheck and atomic status/slot/coupon update. | Cron may be delayed/retried/overlap. If locking/claiming is not safe, use a transactionally claimed batch or keep serialization in the DB; do not assume exactly-once triggers. | Overlap, retry, delayed schedule, payment race and reservation/coupon release tests in §6. |
| Cloudinary | Node crypto SHA-1 + Buffer validation + multipart fetch | Retain Cloudinary; use compatible node:crypto or Web Crypto only after exact signature vectors pass. Keep credentials as server-side secrets. | SHA-1 API compatibility, body buffering and timeout behavior untested. On upload failure, return sanitized error and do not persist an invalid asset URL. | All image types, signatures, size boundary, malformed bytes, timeout and failed response. |
| React/Vite assets | Vite build; browser routes; production API default /api | Worker Static Assets from Vite output, SPA fallback, Worker-first /api/*, same-origin cookies. | Asset routing can accidentally send /api to index.html or cause deep-link failures. If Static Assets routing conflicts, split static site and API origins only after cookie/CORS/CSRF review. | Production build, reload each admin route, verify /api dispatch and cookies in browser. |
| Configuration/secrets | Node environment variables and dotenv locally; templates are checked in | Map names to Worker vars/secrets and protected Hyperdrive binding; define only public Vite variables in build. Do not copy .env files. | Worker binding names and limits are not established. Account-level card/billing state unknown. | Deploy-config validation locally; scan built artifacts for secrets (without printing them). No actual secrets in this planning phase. |
| Logs/monitoring/rollback | Sanitized console errors with request IDs; Node SIGINT/SIGTERM closes pool/worker | Structured request IDs, sanitized error categories, platform observability and alerting; retain previous Worker version. Define DB export/restore and one-active-expirer cutover. | Free observability quotas/retention, alert coverage and restore ability are unverified. Application rollback does not roll back DB writes/schema. | Inject 4xx/5xx and quota-like failures; confirm no secret/PII logs; rehearse staging rollback and restore. |

Framework selection is intentionally conditional. The existing controllers are tightly coupled to Express req/res shapes. Hono is not installed and would not automatically make those controllers Worker-compatible. For a small representative proof, compare: (a) native route handler with a narrow adapter for a controller and (b) Hono route plus the same adapter. Choose based on behavioral parity, maintainability, testability and package support, not brand preference.

### Configuration and secret mapping

Keep existing business configuration where it still applies, but do not copy Node process settings literally into Worker configuration:

| Current name(s) observed in source/templates | Future treatment to evaluate |
|---|---|
| ADMIN_USERNAME, ADMIN_PASSWORD_HASH, ADMIN_SESSION_TTL_SECONDS | Protected Worker configuration/secrets as appropriate; password verifier remains secret; TTL remains bounded. |
| ADMIN_COOKIE_SAME_SITE, FRONTEND_ORIGIN | Worker runtime configuration; same-origin design should still enforce exact Origin for state-changing admin requests. |
| CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET | Server-only Worker config/secrets. Never define these as VITE_* build values. |
| TIDB_HOST, TIDB_PORT, TIDB_USER, TIDB_PASSWORD, TIDB_DATABASE, TIDB_ENABLE_SSL | Existing Node connection settings are expected to move behind a protected Hyperdrive binding. Exact binding name and app-facing interface are not yet chosen. |
| ORDER_PAYMENT_DEADLINE_MINUTES, ORDER_EXPIRATION_BATCH_SIZE | Preserve business behavior and bounded batch size; map to Worker configuration only after tests. |
| ORDER_EXPIRATION_INTERVAL_SECONDS, PORT, TRUST_PROXY_HOPS | Node process settings; replace interval with Cron configuration, listener with Worker entrypoint, and IP extraction with a reviewed Worker trusted-client-IP rule. |
| APP_ENV, NODE_ENV and QA_DATABASE_ENABLED / QA_DB_* | Keep staging/production separation and test guards; Worker-specific environment organization must be designed without production fallback. |
| VITE_API_URL | Prefer unset for same-origin production so the frontend uses /api. If set, it must remain a public API base URL only. |

Cloudflare documents limits of 64 combined text variables/secrets per Free Worker and 5 KB per variable. Current configuration needs fewer than that, but deployment validation must include any future bindings and avoid putting secret values in source or build output.

## 6. Prioritized isolated proof-of-concept matrix

Do not point any test at production. Database tests require an explicitly identified synthetic staging database and separate credentials. The current test safety instructions in backend/test/README.md and backend/QA_STAGING.md remain applicable.

| Priority | Test | Procedure and pass criteria | Stop condition |
|---|---|---|---|
| P0 | Hyperdrive/mysql2 connectivity and TLS | From a minimal Worker, create a Hyperdrive-backed connection using the current mysql2 Promise API; run a health query, confirm TLS, query timeout/error handling, release/close lifecycle and repeat requests. Observe TiDB connection counts. | TLS cannot be demonstrated, connection cleanup leaks, or connection limits are exceeded. |
| P0 | Transaction/locking/rollback | In staging, reproduce BEGIN PESSIMISTIC, lock a slot/order/coupon row, update, rollback and verify no persisted change. Test actual transaction connection reused through full transaction. | TiDB/Hyperdrive changes lock semantics or rollback leaves partial state. |
| P0 | One remaining slot race | Create synthetic slot with one capacity remaining. Start two independent Worker invocations concurrently; exactly one order must reserve the remaining capacity and the other must receive the established unavailable response. Verify order snapshots and slot counts. | Both orders succeed, neither succeeds unexpectedly, or orphan order/reservation appears. |
| P0 | Scrypt and Worker CPU | Verify current encoded scrypt hashes using same parameters in the Workers runtime with nodejs_compat. Record CPU time (not just wall time), p50/p95 and failure behavior under repeated login. | CPU approaches/exceeds Free 10 ms budget or compatibility/timing differs. Do not reduce work factor without separate security approval. |
| P1 | Session state across isolates | Login, retain cookie, authenticate through a distinct isolate, rotate by login, logout, retry prior token, and test expiration; DB rows contain only hashes and expiry. | Any isolate accepts revoked/expired sessions or raw token is persisted/logged. |
| P1 | Shared failed-login rate control | Concurrently issue wrong credentials from distinct isolates using same IP/account and then changed IP/account. Confirm atomic threshold and window, reset boundary, no race allowing unbounded attempts, and controlled fail-closed behavior when store errors. | Counters diverge across isolates, bypass is easy, or outage allows login attempts without restriction. |
| P1 | Rate control on public endpoints | Test configured thresholds and shared-state choice across locations/isolates; measure DB RUs/query count if TiDB is used. Explicitly test a storage outage. | RU overhead is unsustainable or public API failure policy is unclear. |
| P1 | Expiration overlap/retry | Invoke scheduled sweep twice concurrently and repeat after timeout/retry. Only one Expired transition/history event occurs; reservations/coupon are released once; non-due/paid/changed orders remain unchanged. | Duplicate history/redemption updates, stranded reservations, or double release. |
| P1 | Payment vs expiration race | Race owner payment confirmation against an expired deadline sweep. Outcome must follow current locking/deadline rules exactly; no order is both paid and Expired, and state history is consistent. | Both actions commit incompatibly or race outcome differs from established application behavior. |
| P1 | Delayed Cron + Manila time | Simulate a late invocation and deadlines around UTC/Manila date boundaries. Due work is eventually swept on next trigger; schedule semantics remain Asia/Manila. Confirm Cron expression in UTC. | Any order remains permanently missed or is expired early. |
| P1 | Cloudinary signature and payload handling | Fixed signature vectors; upload PNG, JPEG, WebP, GIF; reject wrong magic bytes, malformed data, over-5-MiB decoded body, MIME mismatch; test timeout and non-2xx provider response. Validate URL/public ID and delete path. | Signature differs, validation weakens, memory/body cap is bypassed, or any secret reaches logs/client. |
| P2 | Static Assets and cookie routing | Build frontend, deploy only to isolated preview when authorized, direct-load/reload all current routes and unknown paths, confirm static asset responses, /api/* Worker routing, credentialed cookie behavior and secure flags. | SPA fallback captures API paths or admin cookies fail/leak across origin. |
| P2 | Failure, observability and rollback | Exercise sanitized 4xx/5xx and database unavailable behavior; check logs for secrets/credentials/customer PII; rehearse prior-version rollback and staging data restore. | Logs expose sensitive data or rollback cannot preserve/reconcile writes. |

## 7. Free-tier and ₱0 deployment feasibility

Official documentation was checked on 3 December 2026. These facts are subject to change and do not prove that this account can activate any service without a card or that actual usage fits.

| Requirement/provider | Current official information checked | Cost/risk conclusion |
|---|---|---|
| Workers Free | Docs list 100,000 requests/day, 10 ms CPU per HTTP request, 128 MB memory, 50 subrequests/request and five Cron Triggers/account. Exceeding CPU causes request failure; Workers usage must remain within Free limits. | Potentially $0 for low traffic, but strict CPU and daily ceilings make order API/scrypt the main gate. Signup/payment method flow was not completed; card requirement unresolved. |
| Static Assets | Static asset requests and storage are documented as free/unlimited. Script-invoking requests are subject to Workers limits; requests exceeding Free Worker quota may return 429. Asset count per Free Worker version is 20,000; each file up to 25 MiB. SPA fallback is explicitly configurable. | Strong candidate for frontend. Ensure API routes invoke Worker and don't rely on static fallback; static delivery remains available independently if served without the Worker. |
| Hyperdrive | Included in Workers Free; 100,000 SQL statements/day, with excess operations failing. Current limit docs show ~20 origin DB connections/config on Free (distributed pool may sometimes exceed nominal count); max statement duration 60 sec. | Candidate if SQL budget and connection behavior fit. Each statement can count, so count statements/order and auth writes with staging traces. |
| Cron | UTC; five triggers/account Free per Workers limits. Current limits page lists Cron CPU of 10 ms for intervals under an hour. Every-minute cadence can be expressed, but execution cost and timing must be tested. | Technically plausible, not guaranteed to keep every expiration within current 60-sec polling latency. |
| Durable Objects alternative | SQLite-backed DOs are available on Free; current pricing docs list daily included limits (5M row reads/day, 100k row writes/day, 5 GB total storage) and operations fail at free limits; free plan is not charged for excess but requests fail. KV-backed DOs are not the free-plan option. | Could serialize rate-state but introduces another datastore, cost dimensions and availability path; TiDB-first design is simpler only if atomic DB logic passes. |
| TiDB Starter | Official FAQ lists 5 GiB row + 5 GiB columnar storage and 50M RUs/month for each of first five eligible Starter instances; reaching quota throttles reads/writes and denies new connection attempts until reset or spending limit change. | Existing account eligibility/card requirement is not established. Keep monthly spending limit unset/zero; plan for ordering outage at quota. |
| Cloudinary Free | Official pricing/billing docs list $0, 25 monthly credits and no card required to sign up. Credits are shared across transformations, storage and image bandwidth. | $0 at in-limit usage, but quota is finite. Alert/monitor usage; do not assume unlimited uploads/delivery. |
| Domain | Workers offers provider subdomain; custom domain requires separately owned/registered domain. | Use workers.dev for strict zero cost; no paid domain is in estimate. |
| Commercial terms and Cloudflare account signup | Cloudflare materials position Free for personal/hobby projects not business-critical. This is a business storefront. Terms/account activation and card requirements were not conclusively established through an account flow. | Material unresolved fit issue. Confirm business eligibility and signup/billing conditions before any provisioning. Do not infer from “Free” label. |

**Cost decision:** conditional ₱0.00 remains feasible in the narrow sense that the documented free allowances cover these products at low usage and Cloudinary explicitly says no card is required. It is not yet an approved or guaranteed architecture. Workers and Hyperdrive impose hard limits that fail closed; TiDB quota blocks/throttles DB activity. The free business-use positioning and account-level card/billing behavior need resolution. If any component requires card entry, positive spending limit, paid service, or custom domain, stop and present the choice to the owner.

## 8. Security and data-integrity requirements

- Keep password hashing parameters and constant-time verification unchanged unless separate security review approves a change; measure performance first.
- Never store raw session tokens. Persist a cryptographic hash, expiry and revocation state; require same-origin cookies and retain exact Origin checks for state-changing actions.
- Use atomic, bounded login counters shared across isolates. Do not use eventually consistent storage as the sole brute-force control.
- Fail closed for owner authentication when session storage is unavailable. Return controlled 503 for DB-dependent customer operations rather than fabricate availability.
- Preserve request-size bounds, image signature/type/magic-byte validation, and all existing input validation.
- Preserve database transaction boundaries and BEGIN PESSIMISTIC behavior for slot capacity, coupons, order snapshots, owner status transitions and expiration.
- Payment confirmation must serialize against expiration. Only one correct state transition may commit, with correct history and coupon/reservation outcomes.
- Store Worker secrets only as protected server-side secrets/bindings. VITE_* remains public. Never copy real .env files into Worker configuration or source control.
- Sanitize errors, maintain request IDs, do not log passwords, cookies, session tokens, Cloudinary signature material, database connection details, or unnecessary customer data.
- Treat free-tier exhaustion as service interruption. Define customer messaging and monitoring without enabling auto-billing.

## 9. Migration sequence

1. **Phase 11D POC approval:** isolate work in a separate branch/worktree/project, no production credentials. Prove Hyperdrive/mysql2 transaction, scrypt CPU and shared state choice before route migration.
2. **Staging database readiness:** owner provisions/identifies a dedicated synthetic TiDB staging instance, verifies export/restore, reviews and rehearses the four pending migration pairs in staging only. Do not use production data.
3. **Worker foundation:** select native routing or Hono after route comparison; build a minimal Worker health endpoint, security/error middleware, Worker-first /api/*, and static asset SPA fallback.
4. **Persistence/auth:** implement durable hashed sessions and atomic rate limits only after the chosen store passes cross-isolate tests and schema review.
5. **Read routes and menu/schedule:** port and compare response contracts; then order creation and admin write paths with concurrency/transaction tests.
6. **Expiration and Cloudinary:** scheduled expiration and image service port; test race behavior and signatures before end-to-end customer/admin flows.
7. **Complete QA:** local tests, isolated DB integration, production frontend build, browser QA, limits/load measurements, backup/restore and rollback rehearsal. Phase 10 remains deferred until these complete.
8. **Provider review and release gate:** reconfirm official terms, commercial use, account/payment flow, quotas and spend controls. Obtain explicit owner approval before resources, deployment or any production migration.

## 10. Rollback strategy

- Keep the existing Node/Express release available until the Worker implementation has passed isolated staging and owner approval. Never cut over both writers without proving schema and state compatibility.
- Use backward-compatible schema changes where possible. If app rollback occurs, do not automatically reverse migrations or database order writes; reconcile state deliberately.
- Ensure only one expiration mechanism is active at cutover (Node interval or Cron), then check due orders, reservations, coupon redemptions and history after rollback.
- Retain a protected TiDB export and rehearse restore into a separate database. Free-tier automated backup claims/retention should be rechecked for the actual account; a code rollback is not a data restore.
- Retain Cloudinary original assets and check database references before cleanup. Worker rollback cannot recover deleted provider assets.
- Roll back quickly to known-good app version if API, authentication, payment confirmation, slot capacity, coupon lifecycle, or expiration invariants fail. Keep a written maintenance/fallback plan for accepting orders during outage.

## 11. Unresolved questions and risks

1. Does the actual TiDB Starter instance accept Hyperdrive-origin connections with TLS and the account/network settings, and does mysql2 preserve all required transaction behavior?
2. Can the existing scrypt verification and core order requests meet 10 ms Worker CPU under realistic payloads?
3. Can one shared TiDB state design provide sufficiently atomic login throttling without excessive RU/lock contention?
4. What is the exact Worker response behavior for reaching 100,000/day and Hyperdrive statement quota in the intended account/runtime?
5. Does Cloudflare permit this specific business storefront on its Free offering, and can required services be activated without a payment method or paid plan? Current official materials do not answer the account flow conclusively.
6. Are the existing TiDB and Cloudinary accounts currently on the stated eligible free plans, and what are actual usage and retention levels? No accounts were inspected.
7. Can Worker Cron meet the existing expected expiration cadence during delays/retries while staying inside CPU/quota constraints?
8. Which routing option (native handler or Hono) produces the simplest parity proof without broad controller rewrites?
9. Is there an owner-approved backup/export procedure with a verified restore for customer order data?
10. Existing Git status includes untracked deployment documentation; it is not clean. No GitHub sync was tested.

## 12. Exact next steps for Phase 11D

Phase 11D should be limited to a **small, isolated POC**, not a production migration:

1. Get explicit owner authorization for code changes in an isolated branch/worktree and identify a dedicated synthetic staging database. Do not use production credentials/data.
2. Make no schema or app changes until test design is reviewed. Start with a temporary POC handler and no deployment; use local Worker emulation where possible.
3. Prove Hyperdrive + current mysql2 against staging: TLS, query, connection cleanup, pessimistic transaction, rollback, and simultaneous one-slot order reservation.
4. Measure current scrypt verification CPU in the actual Worker runtime. Stop if it cannot fit Free limits without changing password protection.
5. Compare DB-backed atomic login counters/session persistence against a Durable Object option on consistency, failure mode, quota and operational complexity. Choose only with test evidence.
6. Run expiration overlap/payment race tests and Cloudinary signature vectors only after the DB/auth foundation passes.
7. Report exact commands, changed files, test results, quota/CPU measurements, and all failures. Do not deploy, create provider resources, apply production migrations, commit, or push without separate authorization.
8. Revisit the cost and business-use decision with current official terms and account-level payment requirements before any deployment phase.

## Sources checked for current provider facts

- Cloudflare [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Static Assets billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [Static Assets routing and SPA fallback](https://developers.cloudflare.com/workers/static-assets/), [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/), [Hyperdrive limits](https://developers.cloudflare.com/hyperdrive/platform/limits/), [Hyperdrive MySQL connection example](https://developers.cloudflare.com/hyperdrive/examples/connect-to-mysql/), [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/), [Node crypto and scrypt changelog](https://developers.cloudflare.com/workers/platform/changelog/), [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [workers.dev route positioning](https://developers.cloudflare.com/workers/configuration/routing/), and [Cloudflare plan positioning](https://www.cloudflare.com/plans/).
- TiDB [Starter FAQ](https://docs.pingcap.com/tidbcloud/serverless-faqs/) and [Starter limitations](https://docs.pingcap.com/tidbcloud/serverless-limitations/).
- Cloudinary [pricing](https://cloudinary.com/pricing) and [billing and plans](https://cloudinary.com/documentation/billing_and_plans).

This phase created planning documentation only. No code, dependencies, tests, migrations, account settings, databases, production data, Cloudflare resources, secrets, Git remotes, branches, commits or pushes were changed. No tests were run in this phase, and no production readiness is asserted.
