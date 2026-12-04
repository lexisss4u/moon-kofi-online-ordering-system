# Moon Kofi Deployment Plan — Phase 11A

**Research date:** 3 December 2026  
**Scope:** Hosting research and architecture only. No deployment, accounts, billing, database access, migrations, code changes, or Git operations were performed.

## Decision

A conditional **₱0.00/month** architecture is technically plausible using Cloudflare Workers Static Assets, Cloudflare Workers, the existing TiDB Cloud Starter free allowance, and Cloudinary Free. It is **not a drop-in deployment of the current project** and is not a production-readiness approval. It requires a substantial Worker-compatible backend port, durable authentication/rate-limit state, staging migration and QA work, and verification that TiDB connectivity and the free-tier limits fit measured traffic. Free quotas can cause requests or database operations to fail; free services have no availability guarantee. If Moon Kofi needs conventional always-on Node.js/Express, stronger backup retention, guaranteed uptime, or no quota-related interruption, the exact-₱0 requirement conflicts with those needs.

Use only free tiers and provider subdomains. Do not enable usage-based paid services, spending limits above zero, optional paid add-ons, paid domains, or auto-recharge. If a provider requires a payment method to activate the specific free service, stop and reconsider rather than add one.

## Current project and deployment needs

- The frontend is React/Vite and builds to static assets. It reads `VITE_API_URL`; production defaults to same-origin `/api` if no URL is set.
- The backend is conventional Express 5 on Node.js, starts an HTTP listener, uses `mysql2/promise`, and currently creates a pooled TiDB connection using `TIDB_*` settings and TLS.
- The order expiration process is a `setInterval` worker started with the API process. It sweeps due orders, using MySQL transactions and the project's order-expiration logic.
- Admin sessions and failed-login counters are held in module-level in-memory `Map`s. These are lost on restart and are not shared between instances. `backend/SECURITY.md` likewise documents the single-instance assumption.
- Admin password verification uses Node `crypto.scrypt`; the encoded verifier is in environment configuration, not a database field. Cloudflare documents Node crypto compatibility, but its Free Worker CPU budget is only 10 ms per invocation; scrypt login latency must be benchmarked against that budget before choosing this runtime.
- Cloudinary image upload signing is performed by the backend and requires its API secret. Keep all Cloudinary credentials on the backend/Worker, never in Vite `VITE_*` variables.
- Cookie authentication currently expects a trusted frontend origin and secure production cookies. Serving frontend and API from one Worker origin avoids cross-site cookie behavior and minimizes CORS complexity.
- Production migrations still pending according to the project status supplied for this phase: `20261130_menu_management.up.sql`, `20261130_coupon_discount_cap.up.sql`, `20261130_add_order_expiration_index.up.sql`, and `20261130_coupon_redemption_order_unique.up.sql`. They were not inspected against or applied to any live database. Phase 10 QA remains deferred because a separate staging database is not configured.
- No production environment-file values were read or included here. The root `database/` directory was empty at inspection time. No environment values or secrets are recorded in this document.

## Proposed zero-price architecture (conditional)

| Layer | Candidate | Role and fit |
| --- | --- | --- |
| Frontend + API | One Cloudflare Worker with Static Assets, at a `workers.dev` hostname | Serve the Vite build and dispatch `/api/*` to a Worker handler on the same origin. Static asset delivery and API invocation have different billing/limits; API and scheduled invocations use the Workers Free allowance. No persistent Node process or `app.listen()` is available as the architecture model. |
| Backend runtime | Cloudflare Workers Free | Port Express routes/middleware to a Worker `fetch` handler (or a compatible adapter after proof-of-concept). Connect to TiDB through Hyperdrive and `mysql2` 3.13.0+; the official MySQL example shows the Promise driver and TLS-enabled Hyperdrive connection. Replace `setInterval` with a Cron Trigger. |
| Database | Existing TiDB Cloud Starter, MySQL-compatible | Keep the existing schema/data provider; no provider switch is proposed. Free allowance is 5 GiB row storage, 5 GiB columnar storage, and 50 million RUs/month for each of the first five eligible MySQL-compatible Starter instances in an organization. Do not set a positive spending limit. |
| Image storage | Existing Cloudinary Free | Keep signed backend uploads. Free plan currently includes 25 credits (shared by storage, transformations, and bandwidth) and advertises no credit card requirement. Monitor usage; free-plan overages can lead to account disablement after warnings. |
| Domain + TLS | Worker-provided `*.workers.dev` hostname and HTTPS | No paid domain is included. A custom domain requires ownership/registration and is not assumed to be free. |

Cloudflare Hyperdrive officially supports MySQL-compatible services and `mysql2` 3.13.0+, and is included on Workers Free with a limit of 100,000 database statements/day. Workers Free is limited to 100,000 requests/day, 10 ms CPU/request, 128 MB memory, 50 subrequests/request, and five Cron Triggers/account. Requests or database statements beyond the free allowance fail rather than requiring an automatic paid upgrade; this means the service can stop serving parts of the application at the cap. Cron execution uses UTC, so the job schedule must be translated from the desired Asia/Manila cadence.

### Required compatibility and security work before any deployment

1. Split the application entrypoint into Worker `fetch` handling and static asset fallback. Prove all Express middleware, request body parsing, route behavior, and response/cookie handling in the Worker runtime. Do not assume the existing Express listener can run unchanged.
2. Replace the module-local session and failed-login `Map`s with durable shared state. The preferred first option is a carefully designed TiDB-backed store with token hashes, expiry, revocation, and atomic rate-limit updates; this likely needs a migration and transaction review. Never persist raw session tokens or passwords. Verify the migration with a separate staging database before production.
3. Rework database lifecycle for Worker requests and Hyperdrive. Hyperdrive's example creates a `mysql2` connection for a request; review pool assumptions, transaction boundaries, cleanup, row locks, retries, and concurrency carefully. Confirm TiDB endpoint/network access from Hyperdrive without weakening database access controls.
4. Convert the expiration worker to a scheduled handler, retain the existing expiration transaction logic where compatible, and make retries/idempotency safe. Since Cron runs UTC, configure the interval to match the required business schedule in Asia/Manila.
5. Benchmark scrypt verification, critical order transactions, Cloudinary signing, and bundle size against Worker CPU/runtime constraints. Verify any use of Node APIs and npm packages in deployed Worker compatibility mode. If login exceeds 10 ms CPU or crucial work exceeds runtime limits, this free runtime is unsuitable without changing the design or accepting paid Workers.
6. Keep admin cookies `HttpOnly`, `Secure`, and `SameSite=Lax` or stricter as compatible; keep frontend/API same-origin. Enforce owner-only authorization server-side, strict input validation, exact origin policy where applicable, safe logs, and least-privilege TiDB credentials. Use Cloudflare secrets for server-side credentials and Vite environment settings only for non-secret public build values.
7. Cloudflare's terms prohibit processing or collecting personal/business card information on a web property receiving its Free Services. The current project must not collect card numbers or security codes if this provider is selected; confirm the actual payment flow complies before deployment. Payment confirmation that does not collect card data still needs its own review.

## Provider comparison

| Provider | Current free conditions found in official sources | Assessment for Moon Kofi |
| --- | --- | --- |
| **Cloudflare Workers / Static Assets** | Free Worker: 100,000 requests/day, 10 ms CPU/request; five Cron Triggers/account; Hyperdrive included with 100,000 SQL statements/day. Free services are subject to termination at Cloudflare's discretion and carry no liability for harm; the self-serve agreement does not state a general commercial-use ban, but Cloudflare describes its general Free website plan as for personal/hobby projects that are not business-critical. | Best technical zero-price candidate after a backend port. Runtime caps, lack of service guarantee, and card-data restriction are material business risks. Explicitly confirm signup can stay free without a payment method; this research did not create an account. |
| **Cloudflare Pages** | Free Pages build allowance is 500 builds/month, one concurrent build, 20-minute timeout, 20,000 assets/site, and 100 custom domains/project. Functions use the Workers plan quota. | Suitable for the static Vite frontend; Workers Static Assets is preferred in this design to serve frontend and API under one origin. |
| **Vercel Hobby** | $0, but Vercel's terms and plan documentation restrict Hobby to personal/non-commercial use. Usage caps apply; over-limit features wait for reset. | Not eligible for a Moon Kofi business/customer ordering site on Hobby. Pro is paid. |
| **Netlify Free** | $0/month, 300 monthly credits with a hard limit; when used up, affected projects pause until the next cycle. The free limit cannot auto-recharge. | Reasonable static frontend alternative, but not the whole architecture: it does not provide a persistent Express process/worker. No credit-card requirement was confirmed from the reviewed pricing docs; do not assume one is or is not required at signup. |
| **Render Free** | Free web services spin down after 15 minutes idle, take about a minute to wake, use ephemeral filesystems, may restart, and cannot run free workers or cron jobs. Free Postgres expires after 30 days; this project would keep TiDB instead. Render explicitly says not to use Free instances for production applications. | Reject for this app's continuously available API + expiration job. A free web service alone would silently break the background job while asleep. |
| **Railway Free** | Current pricing advertises a 30-day trial with $5 credits then a $1/month usage allowance; trial credits expire. Hobby has a $5 monthly minimum. Cron jobs are trial-only in the plan comparison. | Reject: trial/credit-based transition is not an unconditionally permanent zero-cost always-on backend, and the expiration worker requirement is not met on the post-trial Free plan. |
| **Fly.io** | Current official pricing/docs did not establish a permanent free compute plan suitable here; new-account credits are promotional and payment information may be required. | Reject under the no-trial/no-card/strict-zero rule. Verify current signup requirements if re-evaluated; community posts are not treated as authority. |
| **TiDB Cloud Starter** | Free allowance for first five eligible MySQL-compatible instances: 5 GiB row storage, 5 GiB columnar storage, and 50 million RUs/month. At quota, free MySQL Starter denies new connection attempts or throttles existing ones; additional instances require card and spending limit. Free MySQL Starter has daily automatic backups retained for one day, no manual backups, and no PITR. | Keep the existing provider if its actual account is on an eligible free instance and usage fits. It is MySQL-compatible and supports the current database driver. One-day backup retention is weak for order data: maintain an independently secured export/restore process and test it. |
| **Cloudinary Free** | $0 forever on the pricing page, 25 credits, no credit card required. One credit represents 1,000 transformations or 1 GB storage or image bandwidth, with resources consumed together. At sustained overage Cloudinary warns and may eventually disable the account; after account cancellation/disabled state beyond 30 days, environments/assets may be removed. | Keep the current provider for low-volume catalog images, but set alerts/monitor quota and retain original product images outside Cloudinary. Do not rely on overage as unlimited free capacity. |

Other hosting choices do not remove the central backend/runtime constraint. The app's database is TiDB rather than Render's short-lived free Postgres, and a scheduled expiration process plus authenticated admin state is essential.

### Free tier and commercial-use notes

- Cloudflare's Free website plan is positioned for personal/hobby work that is not business-critical, although its current self-serve agreement does not contain a general commercial-use prohibition. The agreement permits ending free services at Cloudflare's discretion and disclaims liability for harm arising from them. This makes it a conditional option, not a dependable business service commitment.
- Vercel Hobby is explicitly non-commercial, so it is excluded.
- Netlify's current Free plan has a hard cap and pauses projects at the cap; the reviewed official materials do not clearly answer card requirements for signup or a blanket commercial-use restriction. Do not rely on it as the primary plan without checking those details in the account flow.
- TiDB and Cloudinary free plans have hard/soft quota behavior and policies can change. Re-check official terms and limits immediately before provisioning. Free-tier continuity, retention, and support are not guaranteed by this research.

## Expected monthly cost

**Target: ₱0.00/month** if every component remains on an active free plan and usage stays within limits. This is conditional, not a guaranteed bill or a provider SLA. There is no paid custom domain in this estimate. The design does not use temporary credits or trials as recurring capacity.

| Component | Expected at free-tier usage |
| --- | ---: |
| Cloudflare Worker + static assets | ₱0.00 |
| TiDB Cloud Starter existing eligible free allowance | ₱0.00 |
| Cloudinary Free | ₱0.00 |
| Provider subdomain + HTTPS | ₱0.00 |
| **Total** | **₱0.00/month** |

No third-party exchange-rate conversion is needed for these stated $0 tiers. Domain registration, paid plans, paid quotas, and optional services are excluded. If a threshold is exceeded, the recommended policy is to fail closed and pause or degrade service rather than attach billing or permit automatic paid usage.

## Production environment checklist (names only)

Keep these in the backend platform's protected secret/configuration store, never in source control or `VITE_*` variables:

- `ADMIN_USERNAME`
- `ADMIN_PASSWORD_HASH`
- `ADMIN_SESSION_TTL_SECONDS`
- `ADMIN_COOKIE_SAME_SITE`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- TiDB settings currently named `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_DATABASE`, `TIDB_ENABLE_SSL`; if Hyperdrive is used, credentials move into its protected binding and the app consumes the binding rather than exposing the connection string as a frontend value.
- `FRONTEND_ORIGIN` (or equivalent exact-origin configuration if the single-origin Worker design changes it)
- `ORDER_PAYMENT_DEADLINE_MINUTES`
- `ORDER_EXPIRATION_BATCH_SIZE`
- Cron schedule for the expiration job (deployment configuration, UTC)
- `VITE_API_URL` only if same-origin routing is not implemented; it must contain only a public API URL.

`PORT` and `ORDER_EXPIRATION_INTERVAL_SECONDS` are Node-process settings and would be replaced by Worker entrypoint and Cron configuration. `TRUST_PROXY_HOPS` must be reassessed for the Worker request model rather than copied blindly. Staging `QA_DB_*` and flags belong only to an isolated QA deployment, never production.

## Deployment sequence (future work; not executed)

1. Obtain owner approval for the Worker rewrite and accept/reject the provider and card-data terms described above.
2. Prepare a separate staging TiDB database and credentials. Do not point staging at production. Rehearse the four pending migrations in order against staging, verify rollback/recovery, then run the full Phase 10 QA suite. Do not proceed while migration or QA results are unresolved.
3. Implement the Worker-compatible application entrypoint, shared session/rate-limit storage, Hyperdrive adapter, Cron expiration handler, same-origin cookie policy, and deployment configuration in a separate implementation phase.
4. Run tests for customer APIs, admin authentication, expired/revoked sessions, rate limits across invocations, ordering transactions and slot/coupon races, expiration retries, Cloudinary signatures, CORS/cookies, quota behavior, and Asia/Manila dates. Load-test Worker CPU and RU/query budgets with safe staging data.
5. Provision only free Cloudflare/TiDB/Cloudinary tiers if signup can be completed without adding a payment method or enabling billing. Configure zero spend limits or hard caps where available; do not enable Workers Paid, paid Cloudinary add-ons, TiDB positive spending limits, or Netlify auto-recharge.
6. Deploy to a provider subdomain; configure production secrets by name from the checklist; verify HTTPS, cookies, owner-only admin access, customer ordering, expiration schedule, and database TLS/connectivity.
7. After explicit owner approval, schedule production migration execution as a separate operation with a reviewed backup and maintenance plan. This phase did not authorize or perform it.

## Rollback and recovery

- For an application release, retain the last known-good Worker/static-asset deployment and source commit; route traffic back to that version or redeploy the preceding known-good release. Test this process in staging.
- Application rollback does not undo database schema or order writes. Make schema changes backward-compatible where possible. Never automatically reverse a production migration without a reviewed data-preservation plan.
- TiDB's free MySQL Starter automatic backup retention is one day and it has no manual backup or PITR. Before a migration or release with schema/data impact, create an encrypted, access-controlled SQL export outside Git and verify restore to a separate staging database. This operator-managed backup process is not included as a hosted backup service and has not been tested in this phase.
- Preserve Cloudinary originals separately; a Worker rollback will not restore an asset deleted from Cloudinary.

## Principal risks and blockers

1. **Not deployable unchanged:** Express `listen`, in-process `setInterval`, module-local Maps, and conventional pool lifecycle do not provide the required Worker semantics.
2. **Stateful authentication:** sessions and login throttles need durable shared storage; a new DB migration/design and security review are required.
3. **10 ms CPU cap:** scrypt and transaction preparation may exceed the Free Worker CPU allowance. Must be benchmarked; no such test was performed in this planning phase.
4. **Database/network access:** Hyperdrive supports MySQL-compatible databases and `mysql2`, but the existing TiDB instance's exact endpoint, access policy, TLS mode, region, and successful Hyperdrive path were not verified. Do not expose the database broadly to make it work.
5. **Quota/availability:** Workers/Hyperdrive, TiDB, and Cloudinary limits can stop requests or writes; free services can be modified or ended. No service-level uptime or robust support commitment is included.
6. **Data recovery:** TiDB free tier's one-day backup retention and lack of PITR/manual backups are a serious operational tradeoff for orders.
7. **Business use:** Cloudflare's plan positioning and free-service disclaimer mean the owner must decide whether its lack of an uptime commitment is acceptable for a business storefront. Confirm no card data is collected.
8. **Not production-ready:** Staging database, four migration rehearsals, and Phase 10 QA are still outstanding. No provider account, database access, migration, deployment, or live test was attempted.

## Official sources

- Cloudflare Workers [limits](https://developers.cloudflare.com/workers/platform/limits/), [pricing and included quotas](https://developers.cloudflare.com/workers/platform/pricing/), [MySQL/Hyperdrive + mysql2](https://developers.cloudflare.com/hyperdrive/examples/connect-to-mysql/), [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Node.js crypto compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/), [self-serve subscription terms](https://www.cloudflare.com/terms/), and [Cloudflare plan positioning](https://www.cloudflare.com/plans/).
- Vercel [Terms of Service](https://vercel.com/legal/terms), [pricing](https://vercel.com/pricing), and [Hobby plan conditions](https://vercel.com/docs/plans/hobby).
- Netlify [credit-based plan limits](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/), [pricing](https://www.netlify.com/pricing/), and [Free versus Personal](https://www.netlify.com/pricing/personal-vs-free/).
- Render [Free service limitations](https://render.com/docs/free).
- Railway [pricing and trial/free conditions](https://railway.com/pricing) and [billing behavior](https://docs.railway.com/pricing/understanding-your-bill).
- TiDB [Starter limits and quotas](https://docs.pingcap.com/tidbcloud/serverless-limitations/), [Starter FAQ](https://docs.pingcap.com/tidbcloud/serverless-faqs/), and [backup/restore retention](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/).
- Cloudinary [pricing](https://cloudinary.com/pricing), [billing/credits and over-limit behavior](https://cloudinary.com/documentation/billing_and_plans), and [usage quotas](https://cloudinary.com/documentation/programmable_media_asset_usage_data).

---

This document records research only. It does not assert that Moon Kofi is deployed, that the proposed Worker architecture has been implemented or tested, or that the current app is production-ready.

## Phase 11D status — blocked

Phase 11D did not begin implementation or database testing because a dedicated synthetic staging database and approved staging-only connection configuration were not confirmed. No POC code, resources, database records, migrations, or deployments were created. See [PHASE_11D_POC_RESULTS.md](PHASE_11D_POC_RESULTS.md).

**Next step:** confirm that the isolated synthetic staging database exists and its approved connection configuration is available locally without sharing secret values. Resume only the isolated POC after that prerequisite is confirmed. Do not connect to production or proceed to full migration/deployment.
