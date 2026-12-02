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

> Status: milestone 1 (project foundation) is done. The full plan and the work split are in
> [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md).

## Tech stack

| Area      | Technology |
|-----------|------------|
| Frontend  | HTML, CSS, vanilla JavaScript, Chart.js (CDN) |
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
- `npm test` – run the tests for the calculation logic

## Project structure

```
server.js        Entry point (Express app)
db/              Database connection, schema (schema.sql), initialisation, default data
routes/          API endpoints per resource (/api/...)
middleware/      Login check and validation helpers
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
