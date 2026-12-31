# FinanceHelper

Project for *Web Application Programming* by Alexander Rogalski and Silas Tausch.

FinanceHelper is a web app that gives you an overview of your personal finances:

- **Bank accounts** – create accounts and track their balances
- **Income and expenses** – one-off or recurring (salary, rent, insurance …)
- **Spending analysis** by category with trends over time and a comparison with the average
  of your own income bracket and of all households
- **Assets** (real estate, stocks, precious metals …) with manually updatable values
- **Loans** with repayment schedule and outstanding balance
- **Net worth history** over selectable periods and a **forecast** for the coming years
- Predefined categories and groups plus user-defined ones

> Status: accounts, transactions, the income & expense overview, the dashboard, assets, loans
> and the net worth history with forecast are done; spending analysis with benchmarks and the
> settings page are in progress. The full plan and the work split are in [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md).

## What already works

- Sign up with name, email, password and optional income bracket
- Log in / log out; passwords are stored as bcrypt hashes, the login is kept in an
  httpOnly cookie for 7 days
- Clear error messages below each form field (checked in the browser and on the server)
- App pages are only reachable when logged in; after login you return to the page you wanted
- Bank accounts: create, edit, archive/restore and delete (only without transactions), with the
  current balance per account and the total of all active accounts
- Categories API with predefined income/expense categories and user-defined ones
- Transactions: add, edit and delete income and expenses, one-off or recurring (weekly, monthly,
  quarterly, yearly, optional end date); filter by period, type, account and category; a
  "Recurring payments" view with the next due date and the monthly amount; recurring payments
  are included in all balances and totals
- Income & expense overview for a chosen period: totals, savings rate, table per category and
  four charts (expenses and income by category, income vs. expenses per month, expense trend)
- Dashboard: net worth with its last 12 months as a mini chart; tiles for accounts, assets,
  loans, income, expenses and savings rate of the month; foldable sections for upcoming
  recurring payments, account balances, spending (top categories, income vs. expenses of the
  last 6 months) and the last 5 transactions, each with a one-line summary – open on laptops,
  closed on phones, remembered per browser; every figure, chart segment and list row links to
  the page or the exact entry with the details; new users get a getting-started guide
- Assets (real estate, stocks/ETFs, precious metals, …): current value, gain/loss since
  purchase, value history with manual value updates, value per group as a ring chart; own asset
  groups with an expected yearly return
- Loans (annuity or fixed principal): remaining debt today, repaid share, next and last payment,
  interest paid and still due, repayment schedule per year or month, extra repayments with the
  interest they save, live calculation while filling in the form; a loan can be linked to the
  financed asset (shows the equity in it) and to the account it is paid from
- Net worth (accounts + assets − loans): history for 6 months to all time or a custom period as
  a stacked chart (accounts and asset groups above zero, loans below, net worth as a line) with
  a hover readout and a table view; forecast for 1–30 years with a pessimistic, realistic and
  optimistic case – monthly savings suggested from your bookings, returns per asset group and
  interest on savings adjustable, repaid loans free their payment
- Responsive blue/white layout with sidebar (laptop) and burger menu (phone)

## Tech stack

| Area      | Technology |
|-----------|------------|
| Frontend  | HTML, CSS, vanilla JavaScript (charts drawn with Canvas/SVG, no chart library) |
| Backend   | Node.js + Express |
| Database  | SQLite via `@libsql/client` (local file, Turso in production) |
| Hosting   | Render (web service) + Turso (database) |

## Running locally

Requirement: [Node.js](https://nodejs.org/) version 20 or newer.

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

Then open <http://localhost:3000> in your browser. On first start the database is created
automatically at `data/finance.db` and filled with the default categories. Data persists across
restarts.

Other commands:

- `npm start` – start the server without auto-reload (production)
- `npm test` – run the automated tests (starts the server with a temporary database)

## Project structure

```
server.js        Entry point (Express app)
db/              Database connection, schema (schema.sql), initialisation, default data
routes/          API endpoints per resource (/api/...)
middleware/      Login check (auth.js) and validation helpers (validate.js)
config/          Shared constants (e.g. income brackets)
services/        Calculation logic (recurring transactions, loans, forecast)
public/          Frontend: HTML pages, css/, js/ (shared helpers + one script per page)
tests/           Tests using Node's built-in test runner
docs/            Project plan
```

## Deployment (Render + Turso)

Render (free tier) deletes local files on every restart. That is why the database lives online at
[Turso](https://turso.tech) (hosted SQLite), so the data is kept permanently.

1. Create a database at Turso and generate its URL (`libsql://…`) and an auth token.
2. On Render, create a **Web Service** from this GitHub repository:
   - Build command: `npm install`
   - Start command: `npm start`
3. Under *Environment*, set these variables:
   `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `JWT_SECRET`, `NODE_ENV=production`.

Note: a free Render service goes to sleep when idle; the first request can then take 30–60 s.
