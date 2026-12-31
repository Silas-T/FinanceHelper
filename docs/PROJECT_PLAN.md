# FinanceHelper – Project Plan

## Context
For the course project we are building a web app that gives an overview of personal finances:
accounts, income/expenses (one-off and recurring), spending analysis with comparison values,
assets, loans and net worth history with a forecast.

Course requirements: course stack (HTML/CSS/JS + framework), data persists, ≥ 4 pages with
navigation, validated forms, responsive layout, Git commits from every team member, README.

**Decisions:** Node.js + Express · vanilla HTML/CSS/JS (no build step) · SQLite via
**libSQL/Turso** (local file, Turso cloud in production) · hosting on Render (free) · team of 2 ·
code is commented throughout · all repo content and commit messages in English.

---

## 1. Architecture

```
Browser (HTML/CSS/JS, Chart.js)
   │  fetch() → JSON REST API (/api/...)
   ▼
Express server (Node.js) ── auth middleware (JWT in httpOnly cookie)
   │  @libsql/client
   ▼
SQLite database
   local:  file:./data/finance.db
   Render: libsql://<db>.turso.io  (Turso, persistent)
```

- **One** database client (`@libsql/client`) for both setups – only the `DATABASE_URL`
  environment variable changes.
- The server serves the static pages from `public/` and provides the API. All calculations
  (balances, recurrence, forecast) happen in the backend in `services/`; the frontend only displays.

**Dependencies:** `express`, `@libsql/client`, `dotenv`, `helmet` (installed) · `bcrypt`,
`jsonwebtoken`, `cookie-parser`, `express-rate-limit` (added with the login feature).
Frontend: `Chart.js` via CDN (cdn.jsdelivr.net, pinned version).

---

## 2. File and folder structure (~45 files)

```
FinanceHelper/
├── package.json, .env.example, .gitignore, README.md
├── server.js                      # entry point: Express app, middleware, routes, start
├── db/
│   ├── connection.js              # libSQL client from DATABASE_URL / DATABASE_AUTH_TOKEN
│   ├── schema.sql                 # all CREATE TABLE statements
│   ├── init.js                    # runs schema.sql + seed on start (idempotent)
│   └── seed.js                    # default categories, asset groups, comparison values
├── middleware/
│   ├── auth.js                    # checks JWT cookie, sets req.userId, otherwise 401
│   └── validate.js                # reusable validation helpers (required, number, date …)
├── routes/                        # one file per resource (REST endpoints)
│   ├── auth.js, accounts.js, categories.js, transactions.js, dashboard.js
│   ├── analysis.js                # income/expense summary, later benchmarks
│   ├── assets.js, assetGroups.js, loans.js, wealth.js   # phase 2
├── services/                      # pure calculation logic, easy to test
│   ├── recurrence.js              # expands recurring transactions into concrete dates
│   ├── balances.js                # account balances at a given date
│   ├── loanCalc.js, wealthCalc.js, forecast.js          # phase 2
├── public/
│   ├── index.html, login.html, register.html, dashboard.html, accounts.html,
│   ├── transactions.html, overview.html, analysis.html, assets.html, loans.html,
│   ├── wealth.html, settings.html
│   ├── css/  base.css, layout.css, components.css
│   └── js/   api.js, nav.js, format.js, formValidation.js, charts.js, pages/<page>.js
└── tests/                         # node:test – calculation logic
```

**Principle:** validation happens twice – in the browser (fast feedback) **and** on the server
(security). On errors the server responds with `400 { error, errors: { field: "message" } }`
and the frontend shows the message directly below the field.

---

## 3. Database (SQLite schema)

Amounts are stored as **integers in cents** (no rounding errors). Dates as `TEXT` in ISO format
`YYYY-MM-DD`. Every table with user data has `user_id` and every query filters by it.

| Table | Key columns |
|---|---|
| `users` | id, email (unique), password_hash, display_name, income_bracket, household_size, created_at |
| `accounts` | id, user_id, name, type (checking/savings/overnight/brokerage/cash/other), bank_name, iban_last4, opening_balance_cents, opening_date, currency, archived |
| `categories` | id, user_id (NULL = default), kind (income/expense), name, color, icon, comparison_key |
| `transactions` | id, user_id, account_id, category_id, kind (income/expense/transfer), amount_cents, description, date, is_recurring, interval (weekly/monthly/quarterly/yearly), interval_count, end_date, target_account_id |
| `asset_groups` | id, user_id (NULL = default), name, color, expected_return_pct |
| `assets` | id, user_id, group_id, name, purchase_date, purchase_price_cents, notes |
| `asset_valuations` | id, asset_id, date, value_cents |
| `loans` | id, user_id, name, lender, principal_cents, interest_rate_pct, start_date, term_months, monthly_payment_cents, loan_type, linked_asset_id, payment_account_id |
| `loan_extra_payments` | id, loan_id, date, amount_cents |
| `benchmark_spending` | id, comparison_key, income_bracket ('all' or a bracket), monthly_avg_cents, source, year |

**Default seed:**
- Expenses: Housing/Rent, Utilities & Energy, Groceries, Restaurants/Cafés, Transport, Insurance,
  Phone/Internet, Leisure & Culture, Health, Clothing, Education, Subscriptions, Holidays, Other.
- Income: Salary, Side job, Investment income, Rental income, Child/social benefits, Gifts, Other.
- Asset groups: Real estate (2 %), Stocks/ETFs (6 %), Precious metals (3 %), Crypto, Bonds,
  Cash/Savings, Other – returns are editable defaults.

**Recurring transactions:** only the *rule* is stored (start, interval, end). `services/recurrence.js`
generates the concrete dates for a period on the fly. Changing the rent from date X = end the old
rule and create a new one, so history stays correct.

---

## 4. API endpoints (all under `/api`, all except auth require login)

- `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- CRUD: `/accounts`, `/categories`, `/transactions` (GET list, POST, PUT `/:id`, DELETE `/:id`)
- `GET /transactions?from&to&kind&account&category` – including expanded recurring entries
- `GET /analysis/summary?from&to` – totals, per category, per month
- `GET /dashboard` – key figures for the dashboard
- Phase 2: `/asset-groups`, `/assets` (+ valuations), `/loans` (+ schedule, extra payments),
  `/analysis/benchmark`, `/wealth/history`, `/wealth/forecast`

Delete protection: an account/category still in use cannot be deleted (error message) → archive instead.

---

## 5. Pages

1. **Landing page** – app description, log in / sign up buttons.
2. **Sign up / Log in** – see F1.
3. **Dashboard** – see F7.
4. **Accounts** – see F3.
5. **Transactions** – see F4.
6. **Income & expense overview** – see F6.
7. **Spending analysis** (phase 2) – category shares, monthly trend, 3-month moving average, own
   median per category, **comparison per category:** me (avg/month) · avg of same income bracket ·
   avg of all households · deviation in % with traffic light (green < 0 %, yellow up to +20 %, red above).
8. **Assets** (phase 2) – cards per asset with current value, gain/loss vs. purchase price,
   "update value", donut by group (how much is in real estate/stocks/precious metals …).
9. **Loans** (phase 2) – amount, rate, term, start date, payment, type, linked asset/account;
   outstanding balance, interest paid, end date, repayment schedule, extra payments.
10. **Net worth & forecast** (phase 2) – selectable period; stacked area chart (accounts + asset
    groups positive, loans negative, line = net worth); forecast 1–30 years with pessimistic /
    realistic / optimistic scenario and adjustable savings rate and returns.
11. **Settings** (phase 2) – own categories & asset groups, profile (name, income bracket,
    household size), change password, delete account.

**Optional extras:** budgets per category with warnings · CSV export · dark mode · demo account
with sample data (useful for the presentation).

---

## 6. Calculation logic

- **Account balance(date)** = opening balance + income − expenses ± transfers up to the date
  (including expanded recurring entries).
- **Asset value(date)** = latest valuation ≤ date (before that: purchase price).
- **Loan balance(date)** – annuity calculation: monthly interest = balance × rate / 12,
  principal = payment − interest, minus extra payments.
- **Net worth** = Σ accounts + Σ assets − Σ loan balances.
- **Forecast (monthly iteration):** savings rate from recurring income − recurring expenses
  (prefilled, editable); assets grow with their group's `expected_return_pct`, scenarios ±2
  percentage points; loans follow their schedule, after payoff the payment becomes savings.

**Comparison data:** `benchmark_spending` based on Destatis "Laufende Wirtschaftsrechnungen"
(consumer spending of private households by net household income, latest available year).
Exact figures are taken from the source during implementation and documented with source and year
in the app and README. UI note: average per household, not per person.

---

## 7. Security
bcrypt password hashes (cost 12) · JWT in httpOnly, SameSite=Lax cookie (secure in production) ·
parameterised SQL only · every query filtered by `user_id` · rate limit on login/sign-up · `helmet` ·
secrets only in `.env` (never committed), `.env.example` in the repo.

## 8. Responsive design
Mobile-first CSS with CSS variables. Breakpoints 600 px / 900 px. Sidebar on laptops, burger menu
on phones. Cards in a CSS grid (1 → 2 → 3–4 columns). Wide tables scroll horizontally. Charts with
`responsive: true, maintainAspectRatio: false` inside fixed-height containers.

## 9. Hosting (Render + Turso)
1. Create a Turso account and database → `DATABASE_URL` (libsql://…) + `DATABASE_AUTH_TOKEN`.
2. Render "Web Service" from the GitHub repo, build `npm install`, start `npm start`.
3. Environment variables on Render: `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `JWT_SECRET`, `NODE_ENV=production`.
4. `db/init.js` creates tables on start (CREATE TABLE IF NOT EXISTS) and only seeds when empty.
5. Render free sleeps when idle – the first request takes ~30–60 s; data stays thanks to Turso.

**Why no committed `.db` file:** Render free resets the file system to the Git state on every
deploy/restart (also after ~15 min idle), so new data would be lost. Binary files also cause Git
conflicts and would put user data into the repo. The `.db` file therefore stays in `.gitignore`
and the app creates it itself. Alternatives considered: Supabase (Postgres, free, but not SQLite
and pauses after ~1 week idle), Render persistent disk (paid). Development runs entirely against
the local file; Turso is only set up for deployment.

---

## 10. Current state (2 Dec 2026)

**Done:** package.json · server.js (helmet, JSON, static files, `/api/health`, 404 + error
handler) · db/ (connection, full schema with 10 tables, init, seed with 14 expense, 7 income
categories and 7 asset groups) · responsive CSS (base/layout/components) · js helpers (api,
format, nav) · landing page, dashboard placeholder · README, .env.example, .gitignore.

**Missing:** middleware, routes, services, remaining pages, form validation, charts, tests,
comparison data, deployment.

**Update:** F0 and F1 are done (blue/white colour scheme, navigation without dead links,
sign-up/login/logout API with tests, login and sign-up pages, protected pages). The dashboard is
still a placeholder until F7. Implementation notes: `bcryptjs` is used instead of `bcrypt` (pure
JavaScript, no native build on Render); `npm test` runs all `*.test.js` files.

**Update:** F2 (categories API) and F3 (accounts API + page) are done. Account changes use
`PATCH /api/accounts/:id { archived }` for archiving. `services/balances.js` currently counts
one-off transactions; once B's `services/recurrence.js` (F5) exists, recurring transactions are
added there (F3 part 3). Tests: 25 API tests in `tests/` (auth, categories, accounts).

**Update:** F5, F4 and F6 are done (B), including recurring transactions in the account balances
(F3 part 3). F7 is done: `GET /api/dashboard` (`services/dashboard.js`) and the dashboard page.
Every figure, chart segment and list row on the dashboard links to the detailed page or the exact
entry (`/accounts#account-<id>`, `/transactions#transaction-<id>-<date>`, `#recurring-<id>`,
`/overview?from=…&to=…`). Charts are drawn with Canvas/SVG instead of Chart.js. Open for the end
of phase 1: cross-review and screenshots in the README. Tests: 43 API and unit tests.

---

## 11. Phase 1: core features

Focus: **sign-up/login, accounts, transactions (create/edit/delete, one-off + recurring),
income/expense overview and dashboard.** Analysis with benchmarks, assets, loans, forecast and
deployment follow in phase 2.

**Split:** vertical by feature – each person builds their feature end to end (route + page + JS),
so both have backend and frontend commits.

| Person | Area | Features |
|---|---|---|
| **A – Silas Tausch** | Users & accounts | F0, F1, F2, F3, F7 |
| **B – Alexander Rogalski** | Money flows | F5, F4, F6 |

### Shared agreements (before starting)
- **API error format:** `400 { error: "…", errors: { field: "message" } }`, `401` not logged in,
  `404` not found / belongs to another user.
- **Data format:** amounts always in cents (`amount_cents`), dates `YYYY-MM-DD`, JSON responses.
- **Reuse:** `public/js/api.js`, `public/js/format.js`, `public/js/nav.js`, CSS classes from
  `components.css` (`.card`, `.form__field`, `.form__error`, `.table`, `.btn`).
- **Order:** B needs login (F1) and accounts (F3) for real tests → A does these first; B starts in
  parallel with F5 (pure logic, testable without login).
- **Commits:** English, small and logical, with a subject that says what was done and a body
  explaining the details.

### F0 – Clean up navigation (A, small) – ✅ done
- The menu in `nav.js` only shows pages that exist (at first only the dashboard); each feature
  adds its menu entry in the same commit as its page.
- **Done when:** no menu item leads to a 404 page.

### F1 – Sign up, log in, log out (A) – ✅ done
- **Sign up:** name, email, password, repeat password, income bracket (optional dropdown).
  Logged in automatically afterwards → dashboard.
- **Log in:** email + password. Wrong data → "Email or password is incorrect" (deliberately
  without saying which).
- **Log out:** button in the navigation, deletes the login cookie.
- **Page protection:** every app page calls `GET /api/auth/me`; not logged in → `/login`.
  Logged in on `/login` → `/dashboard`.
- **Validation:** name 2–60 chars · valid email · password ≥ 8 chars with at least 1 digit ·
  passwords match · email not taken. Errors shown in red below the field, both client and server side.
- **Security:** bcrypt, JWT in httpOnly cookie (7 days), rate limit on login/sign-up.
- **Files:** `middleware/auth.js`, `middleware/validate.js`, `routes/auth.js`, `public/login.html`,
  `public/register.html`, `public/js/formValidation.js`, `public/js/pages/login.js`, `public/js/pages/register.js`.
- **Commits:** (1) auth backend + middleware · (2) login/sign-up pages + form validation ·
  (3) page protection + logout.

### F2 – Categories (A, small) – ✅ done
- `GET /api/categories?kind=income|expense` returns defaults + the user's own categories.
- `POST /api/categories` creates an own category (name 2–40 chars, kind, colour, no duplicate name);
  offered in the transaction form as "+ New category".
- **Files:** `routes/categories.js`. **Commit:** one commit.

### F3 – Bank accounts (A) – ✅ done
- **Accounts page:** cards with name, bank, type and **current balance**; total of all accounts on top.
- Create / edit / archive (delete only if no transactions reference the account – otherwise hint
  "archive the account").
- **Fields & validation:** name (required), type (required), bank (optional), opening balance
  (number, may be negative), opening date (valid date, not in the future).
- **Balance** = opening balance + income − expenses up to today (incl. recurring) → uses B's
  `services/recurrence.js`.
- **Files:** `routes/accounts.js`, `services/balances.js`, `public/accounts.html`, `public/js/pages/accounts.js`.
- **Commits:** (1) accounts API · (2) accounts page · (3) balance calculation (once F5 is done).

### F4 – Create, edit, delete transactions (B) – ✅ done
- **Transactions page** with a form (on phones behind "+ New transaction") and a table below.
- **Fields:** type (income / expense), amount, account, category (filtered by type), date,
  description, checkbox **"recurring"** → interval (weekly, monthly, quarterly, yearly) and optional end date.
- **Validation:** amount > 0 with max. 2 decimals ("12,50" and "12.50" accepted) · account and
  category must belong to the user · valid date · end date after start date · description ≤ 200 chars.
- **Table:** date, description, category (colour dot), account, amount (green income / red
  expense), recurring icon; filters for period, type, account, category; newest first.
- **Edit:** prefills the form, button becomes "Save". **Delete:** with confirmation; for recurring
  entries choose "delete whole series" or "end from today" (sets end date).
- **Tab "Recurring payments":** all standing orders with interval, next due date and monthly amount.
- **Files:** `routes/transactions.js`, `public/transactions.html`, `public/js/pages/transactions.js`.
- **Commits:** (1) transactions API · (2) page: form + table · (3) edit + delete · (4) recurring in
  form/table + recurring tab.

### F5 – Recurring payment calculation (B) – ✅ done
- `services/recurrence.js` turns a rule (start, interval, end) into concrete dates within a period.
  Month-end edge case (31 Jan → 28/29 Feb → 31 Mar).
- Used by the transaction list, overview, balances and dashboard.
- **Tests** `tests/recurrence.test.js`: monthly, quarterly, yearly, end date, month end, period before start.
- **Commit:** one commit (logic + tests) – can start immediately in parallel to F1.

### F6 – Income & expense overview (B) – ✅ done
- **Overview page** with period selection: this month, last month, this year, last 12 months, custom.
- **Key figure cards:** total income, total expenses, balance, savings rate (balance / income in %).
- **Charts (Chart.js):** donut expenses by category, donut income by source, bar chart income vs.
  expenses per month, line chart of spending over the months.
- **Table per category:** total, share in %, avg per month; click → transactions filtered by that category.
- **Files:** `routes/analysis.js` (summary endpoint first), `public/overview.html`,
  `public/js/pages/overview.js`, `public/js/charts.js`.
- **Commits:** (1) summary API · (2) page with key figures + table · (3) charts.

### F7 – Dashboard (A, after F3–F6) – ✅ done
- Greeting with name; cards: total balance, income this month, expenses this month, savings rate.
- Account balances (short list), last 5 transactions ("show all"), recurring payments due in the
  next 30 days, top 3 expense categories of the month as a mini donut, quick "+ Transaction" button.
- Empty state for new users: "1. Create an account → 2. Add salary/rent".
- **Files:** `routes/dashboard.js` (`GET /api/dashboard`), `public/dashboard.html`, `public/js/pages/dashboard.js`.
- **Commits:** (1) dashboard API · (2) dashboard page.

### End of phase 1 (both)
- Review and test each other's features (access control: a second user never sees foreign data).
- Extend README with feature list + screenshots, update this plan.

**Rough size:** A ≈ 11 commits, B ≈ 10 commits.

---

## 12. Phase 2: wealth, analysis and settings
Phase 1 is complete and merged (dashboard included); the app runs on Render with the Turso
database. Phase 2 is split into two areas that do **not** depend on each other: both only build
on finished parts (accounts, transactions, categories), and all tables already exist in
`db/schema.sql`.

- **Person A – Silas Tausch: "Wealth & loans"** – F8, F9, F10, F11 (in this order)
- **Person B – Alexander Rogalski: "Analysis & settings"** – F12 and F14 in parallel, F13 after F12

### Rules so nobody blocks the other
- Shared files are only touched minimally: one menu entry each in `public/js/nav.js`, one
  route line each in `server.js`, an own section at the end of `public/css/components.css`.
- **Do not change existing tables** without telling the other person. Since the live app uses
  Turso, a new column only reaches the online database with a small migration in `db/init.js`
  (`CREATE TABLE IF NOT EXISTS` never alters an existing table).
- One branch per feature, small pull requests, pull the latest `main` before continuing.
- After every feature: the complete `npm test` suite, new API/unit tests for the feature, and a
  browser check of every affected page (links, phone width, no console errors).

### F8 – Assets (A) – ✅ done
- Page **Assets**: one card per asset with current value, gain/loss compared to the purchase
  price, "Update value" (date + value), small value history; donut of the total by group.
- Asset groups: predefined (real estate, stocks/ETFs, precious metals, …) plus own groups with
  colour and expected yearly return (used by the forecast in F10), created on the assets page.
- Value at a date = latest valuation on or before that date, otherwise the purchase price.
- **Files:** `routes/assets.js`, `routes/assetGroups.js`, `services/assetValues.js`,
  `public/assets.html`, `public/js/pages/assets.js`, `tests/assets.test.js`.
- **API:** `GET/POST /api/asset-groups`, `GET/POST /api/assets`, `GET/PUT/DELETE /api/assets/:id`,
  `GET/POST /api/assets/:id/valuations`, `DELETE /api/assets/:id/valuations/:valuationId`.

### F9 – Loans (A) – ✅ done
- `services/loanCalc.js`: repayment schedule (annuity and fixed principal), remaining debt at a
  date, interest paid and still due, end date, extra repayments (booked with the next regular
  payment, so the loan ends earlier); unit tests with known examples (100,000 € at 4 % over
  20 years = 605.98 € per month).
- Page **Loans**: form (name, lender, amount, interest, payout date, term in years + months, type,
  optional own monthly payment, linked asset and payment account) with a live preview; cards with
  remaining debt today, progress, next/last payment, interest, equity in the financed asset;
  schedule per year or month; extra repayments in a dialog.
- The payments themselves are recorded as recurring expenses on the transactions page (tip on
  the page), so account balances stay correct; the loans page tracks the remaining debt.
- **Files:** `routes/loans.js`, `services/loanCalc.js`, `public/loans.html`, `public/js/pages/loans.js`,
  `tests/loanCalc.test.js`, `tests/loans.test.js`.
- **API:** `GET/POST /api/loans`, `POST /api/loans/preview`, `GET/PUT/DELETE /api/loans/:id`,
  `GET /api/loans/:id/schedule`, `POST /api/loans/:id/extra-payments`,
  `DELETE /api/loans/:id/extra-payments/:paymentId`.

### F10 – Net worth history & forecast (A) – ✅ done
- Net worth = accounts + assets − loans at the start of the period, every month end and today;
  selectable period (6 M, 1 Y, 3 Y, 5 Y, all, custom – starts at the first entry at the earliest).
  Accounts include archived ones (their money still belongs to the user).
- Chart: accounts and asset groups stacked above zero, loans below, net worth as a line; hover /
  tap / arrow keys show all values at a date; table view. Drawn with `svgCharts.timeChart()`.
- Forecast per month for 1–30 years: assets grow with the expected return of their group
  (compound), cash with the interest on savings plus the monthly savings, loans follow their
  schedule. Savings suggestion = recurring income − recurring expenses + average one-off bookings
  of the last 12 months. If loan payments are recorded as expenses, a repaid loan's payment is
  saved afterwards; otherwise payments are taken from the cash. Pessimistic / optimistic = all
  returns −/+ a range (default 2 percentage points). Table per year.
- **Files:** `services/wealthCalc.js`, `services/forecast.js`, `services/loans.js`, `routes/wealth.js`,
  `public/wealth.html`, `public/js/pages/wealth.js`, `tests/wealthCalc.test.js`, `tests/wealth.test.js`.
- **API:** `GET /api/wealth/history?from&to`, `GET /api/wealth/forecast?years&monthly_savings_cents&`
  `savings_return_pct&spread_pct&loan_payments_in_expenses&return_<groupId>`.
- **Links:** `/wealth?period=6m|1y|3y|5y|all`, `/wealth?from=…&to=…`, `/wealth#forecast`.

### F11 – Extend the dashboard (A) – ✅ done
- Net worth at the top with its change and a 12-month mini chart (links to `/wealth`); the same
  calculation as the net worth page.
- Six compact tiles: accounts, assets, loans, income, expenses and savings rate of the month,
  each a link (`/accounts`, `/assets`, `/loans`, filtered transactions, overview).
- To keep it an overview on phones (before: ~3.5 screen heights, now ~1.4): upcoming payments,
  account balances, spending (ring chart + 6-month bars) and recent transactions are foldable
  `<details>` sections with a one-line summary next to the title. Open on wide screens, closed on
  phones; what the user opens or closes is remembered (localStorage); `/dashboard#<list id>`
  opens the section around that list.
- **Files:** `services/dashboard.js`, `public/dashboard.html`, `public/js/pages/dashboard.js`,
  `public/css/components.css`, `tests/dashboard.test.js`.
- **API:** `GET /api/dashboard` additionally returns `wealth { net_cents, accounts_cents,
  assets_cents, loans_cents, asset_count, loan_count, change_cents, since, trend[] }` and
  `upcoming.count` / `upcoming.net_cents`.
- Also fixed: the API test helper now asks the OS for a free port (random ports sometimes hit a
  running server, which made tests fail now and then).

### F12 – Benchmark data (B)
- Research the Destatis "Laufende Wirtschaftsrechnungen" (consumer spending of private households
  by household net income), map them to the categories' `comparison_key` and seed
  `benchmark_spending` with source and year; test that seeding twice creates no duplicates.

### F13 – Spending analysis (B)
- Page **Analysis**: spending per category over time with 3-month moving average and own median;
  comparison own average vs. average of the same income bracket vs. all households, deviation in
  % with a traffic light. Extends `routes/analysis.js`.

### F14 – Settings (B)
- Page **Settings**: profile (name, income bracket, household size), change password, edit and
  delete own categories (delete only when unused), delete the user account with password
  confirmation.

### End of phase 2 (both)
- Demo account with sample data for the presentation, cross-review, README with screenshots,
  responsive check on phone and laptop, final check of the live app (Render + Turso).

## 13. Verification
- `npm test` (node:test) for `recurrence`, later `loanCalc` and `forecast` with known examples.
- Manual: sign up → account, salary (monthly), rent, one-off expense → dashboard and overview correct.
- Empty/invalid input in every form → clear error, no crash; broken JSON to the API → 400, not 500.
- Persistence: restart server / reload page → data still there.
- Responsive: screenshots at 375 px and 1440 px width for every page.
- Access control: a second user sees none of the first user's data; protected pages redirect to login.
