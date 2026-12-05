# Moon Kofi Demo Guide

This guide is a practical runbook for a customer-to-admin demonstration. It assumes an isolated demo or staging database with synthetic data and a provisioned admin account.

## Demo goals

In about 8–10 minutes, show how a customer finds a drink, chooses options, selects a pickup time, and places an order; then show how the owner reviews and manages that order and maintains the menu, pickup schedule, and coupons.

## Setup before the demo

### You will need

- Node.js and npm installed.
- The project’s frontend and backend dependencies installed.
- A reachable TiDB/MySQL database with the application’s complete base schema and synthetic demo data. The repository contains supplemental migrations, not a complete base-schema bootstrap or a general-purpose demo seeder.
- An admin username and password configured for this demo environment. The password is not stored in the repository.
- Cloudinary credentials if you plan to demonstrate product image uploads. Image upload is not needed for the rest of the walkthrough.

Use a dedicated demo or staging database. Do not use production data or create test orders against a live customer environment.

### Configure the backend

1. In a terminal, go to `backend` and install dependencies if needed:

   ```powershell
   cd backend
   npm install
   ```

2. Copy `.env.example` to `.env` and enter the values for the isolated demo environment. Set the `TIDB_*` connection values, `ADMIN_USERNAME`, and `ADMIN_PASSWORD_HASH`. Set `FRONTEND_ORIGIN` to the exact frontend origin, normally `http://localhost:5173` for local development.

3. To create an admin password hash, run `node scripts/createAdminPasswordHash.js` from `backend` in an interactive terminal and enter a password of at least 12 characters. Put the resulting hash in `.env`; never put the plain password in the file or in this guide.

4. Start the API:

   ```powershell
   npm run dev
   ```

   It listens on port `5000` by default. Check `http://localhost:5000/api/health` and `http://localhost:5000/api/health/db` before opening the frontend.

The backend does not automatically apply database migrations. Follow [backend/database/migrations/README.md](backend/database/migrations/README.md) only for a reviewed, isolated environment; do not run its scripts against production as part of demo setup.

### Configure the frontend

1. Open a second terminal, go to `frontend`, and install dependencies if needed:

   ```powershell
   cd frontend
   npm install
   ```

2. The default API URL is `http://localhost:5000/api`. If your demo API uses another origin, set `VITE_API_URL` in `frontend/.env` to that API base URL.

3. Start Vite:

   ```powershell
   npm run dev
   ```

4. Open the local URL printed by Vite, normally `http://localhost:5173`.

### Prepare demo records

Before presenting, confirm that the synthetic dataset includes:

- Several available menu items across categories, with size/price options.
- At least one pickup date with available slots.
- One active demo coupon if you plan to show coupon validation.
- A few synthetic orders in useful statuses so the admin dashboard and order list are populated.

If these records do not exist, arrange for them to be added in the isolated demo database using the project’s approved provisioning process. This repository does not provide a general-purpose demo fixture loader. Do not improvise database changes during the presentation.

## Quick pre-demo check

1. Confirm both terminals are running and both API health URLs return success.
2. Load the customer menu and check that products and categories appear.
3. Search for a product, select a category, open a product, and add a size to the cart.
4. Open checkout and confirm that a demo pickup date and time are selectable. Check that the coupon field is available if coupons are in scope.
5. Open `/admin/login` and confirm the demo admin account can sign in.
6. Check the dashboard and orders list for synthetic data. If demonstrating an order from end to end, use synthetic customer details and submit only to the demo database.
7. For a mobile portion, use browser device emulation at a phone-sized viewport and verify the menu and admin navigation before sharing your screen.

## Suggested run of show

### 1. Introduce the workflow — 30 seconds

**Say:** “Moon Kofi brings customer ordering and owner operations into one web app. The customer chooses a drink and pickup time; the owner can then review and manage the order.”

Start on the customer menu at `/`.

### 2. Find and configure a drink — 1–2 minutes

1. Use the search field to find a menu item, then select a category chip to show the menu filters working together.
2. Point out the product image, description, size choices, and price presentation.
3. Open a product and select an available option. Add it to the cart.

**Explain:** The customer menu loads its data through frontend service modules. Search/category selection and the cart are handled in the React customer page; menu and price records come from the API rather than being hard-coded into the demo steps.

### 3. Review cart and schedule pickup — 2 minutes

1. Open the cart and adjust or remove an item if useful.
2. Proceed to checkout.
3. Choose an available pickup date and time, then enter synthetic customer details.
4. If prepared, enter an active demo coupon and show the resulting order total.
5. Submit the order only when connected to the isolated demo environment. Show the confirmation.

**Explain:** Available pickup slots and coupon validation are requested from the API. Checkout sends the selected order details to the backend, which records the order and applies server-side rules. Do not promise payment processing unless that has separately been configured; the app’s admin workflow includes payment confirmation/status management.

### 4. Review the owner dashboard — 1 minute

1. Go to `/admin/login` and sign in with the provisioned demo account.
2. Show the dashboard totals, sales summary, today’s pickups, upcoming pickups, and recent orders.
3. Find the order created in the previous step, if you submitted one.

**Explain:** The admin area uses session-based authentication. Dashboard data is requested from protected admin API routes; the backend checks the admin session before returning management data.

### 5. Manage an order — 1–2 minutes

1. Open **Orders** in the admin navigation.
2. Demonstrate search or a status/pickup-date filter.
3. Open an order’s details and show its item and pickup information.
4. If appropriate, demonstrate a permitted payment or order-status action on a synthetic order.

**Say:** “The order view gives the owner the information needed to prepare and hand off each pickup. Actions are constrained by the order’s current state.”

Avoid changing a record you need for another part of the demo. Prefer a disposable synthetic order.

### 6. Show daily operations — 1–2 minutes

- **Menu:** Open **Menu** to show product/category management and the existing size, price, availability, and add-on configuration controls. Avoid deleting or materially changing demo records.
- **Schedules:** Open **Schedules** to show the owner’s pickup availability controls and date-specific exceptions. Explain that available customer slots reflect the configured schedule and existing capacity.
- **Coupons:** Open **Coupons** to show coupon management and redemption history. If you created or edited a demo coupon, return to the customer menu and validate it there.

### 7. Show the mobile experience — 1 minute

Use the browser’s responsive/device emulation, preferably around 390 px wide. Show the customer menu/search, product selection, cart/checkout, and admin navigation drawer. Mention that the layout adapts for touch and smaller screens. If the demo is time-limited, show only one customer page and one admin page at mobile width.

### 8. Close — 30 seconds

Recap the flow: discover a drink → choose options → schedule pickup → owner reviews and manages the order. Sign out of admin if appropriate, then stop both local processes with `Ctrl+C` after the demo.

## Implementation overview

The application has a React/Vite frontend and an Express API backed by TiDB/MySQL.

| Area | Implementation |
| --- | --- |
| Page selection | [frontend/src/App.jsx](frontend/src/App.jsx) selects the customer menu or the admin pages from the URL path. Admin pages are loaded lazily. |
| Customer ordering | [frontend/src/pages/MenuPage.jsx](frontend/src/pages/MenuPage.jsx) contains the customer menu and ordering flow. API access is organized in `frontend/src/services/`, including menu, schedule, coupon, and order services. |
| Admin pages | `frontend/src/pages/AdminPage.jsx`, `AdminOrdersPage.jsx`, `AdminMenuPage.jsx`, `AdminSchedulePage.jsx`, `AdminCouponsPage.jsx`, and `AdminLoginPage.jsx` implement the owner-facing views. |
| Admin navigation | `frontend/src/components/AdminSidebar.jsx` and `AdminSidebarContext.jsx` provide shared admin navigation and sidebar state. |
| API | [backend/server.js](backend/server.js) configures Express middleware, health checks, and API routes. The route handlers delegate to controllers and models under `backend/routes/`, `backend/controllers/`, and `backend/models/`. |
| Data and access | The backend uses a MySQL-compatible connection pool in `backend/config/db.js`; admin routes use session authentication and protected middleware. The schema changes in `backend/database/migrations/` are supplemental and manually applied. |
| Styling | `frontend/src/App.css` and `frontend/src/index.css` contain shared application and global styling. |

## Troubleshooting during setup

| Symptom | Check |
| --- | --- |
| Menu or API requests fail | Confirm the backend is running, `/api/health` responds, and `VITE_API_URL` points to the API base ending in `/api`. Restart Vite after changing frontend environment values. |
| Database health check fails | Check the demo-only `TIDB_*` values and database availability. Use `/api/health/db`; do not copy production credentials into a local demo. |
| Browser reports a CORS error | Set backend `FRONTEND_ORIGIN` to the exact frontend origin, including scheme and port, then restart the backend. |
| Admin login fails | Confirm the configured `ADMIN_USERNAME` and generated `ADMIN_PASSWORD_HASH` belong to this environment, then check the backend log for configuration issues. Do not use or disclose a production password. |
| No pickup times are available | Check that the demo database has a configured schedule with capacity for the selected date and that existing synthetic reservations have not filled its slots. |
| Product images are missing | Check whether the demo records use valid image URLs. Cloudinary configuration is needed only for upload/storage operations. |

## Safe demo practices

- Use synthetic customer names, phone numbers, products, coupons, and orders.
- Keep demo credentials and environment files out of slides, screen recordings, and source control.
- Do not apply migrations, clean up records, or alter production configuration as part of the presentation.
- If an order is created, leave it in the demo database or clean it up later through the approved process for that environment.
