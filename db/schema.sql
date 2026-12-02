-- =====================================================================
-- db/schema.sql – database schema of FinanceHelper (SQLite / libSQL)
--
-- Conventions:
--   * Money amounts as INTEGER in cents (e.g. €12.34 = 1234) -> no rounding errors
--   * Dates as TEXT in ISO format "YYYY-MM-DD"
--   * Every table with user data has user_id -> queries always filter by it
--   * user_id = NULL in categories/asset_groups means "default for all users"
--   * "IF NOT EXISTS" makes the script repeatable (runs on every server start)
-- =====================================================================

-- User accounts for login / sign-up
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  email           TEXT    NOT NULL UNIQUE,
  password_hash   TEXT    NOT NULL,
  display_name    TEXT    NOT NULL,
  income_bracket  TEXT,                         -- income bracket for the spending comparison
  household_size  INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Bank accounts (checking, savings, overnight, cash …)
CREATE TABLE IF NOT EXISTS accounts (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                   TEXT    NOT NULL,
  type                   TEXT    NOT NULL DEFAULT 'checking'
                         CHECK (type IN ('checking','savings','overnight','brokerage','cash','other')),
  bank_name              TEXT,
  iban_last4             TEXT,                  -- only the last 4 digits, never the full IBAN
  opening_balance_cents  INTEGER NOT NULL DEFAULT 0,
  opening_date           TEXT    NOT NULL,
  currency               TEXT    NOT NULL DEFAULT 'EUR',
  archived               INTEGER NOT NULL DEFAULT 0
);

-- Categories for income and expenses (defaults + user-defined)
CREATE TABLE IF NOT EXISTS categories (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- NULL = default
  kind            TEXT    NOT NULL CHECK (kind IN ('income','expense')),
  name            TEXT    NOT NULL,
  color           TEXT    NOT NULL DEFAULT '#64748b',
  icon            TEXT,
  comparison_key  TEXT                          -- link to benchmark_spending
);

-- Transactions: one-off OR recurring (then only the rule is stored)
CREATE TABLE IF NOT EXISTS transactions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id         INTEGER NOT NULL REFERENCES accounts(id),
  category_id        INTEGER REFERENCES categories(id),            -- NULL for transfers
  kind               TEXT    NOT NULL CHECK (kind IN ('income','expense','transfer')),
  amount_cents       INTEGER NOT NULL CHECK (amount_cents > 0),
  description        TEXT,
  date               TEXT    NOT NULL,                             -- date or start date
  is_recurring       INTEGER NOT NULL DEFAULT 0,
  interval           TEXT    CHECK (interval IN ('weekly','monthly','quarterly','yearly')),
  interval_count     INTEGER NOT NULL DEFAULT 1,                   -- e.g. every 2 months
  end_date           TEXT,                                         -- NULL = no end
  target_account_id  INTEGER REFERENCES accounts(id),              -- transfers only
  created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Groups for assets (real estate, stocks, precious metals …)
CREATE TABLE IF NOT EXISTS asset_groups (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id              INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- NULL = default
  name                 TEXT    NOT NULL,
  color                TEXT    NOT NULL DEFAULT '#64748b',
  expected_return_pct  REAL    NOT NULL DEFAULT 0   -- yearly return used by the forecast
);

-- Individual assets
CREATE TABLE IF NOT EXISTS assets (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id              INTEGER NOT NULL REFERENCES asset_groups(id),
  name                  TEXT    NOT NULL,
  purchase_date         TEXT    NOT NULL,
  purchase_price_cents  INTEGER NOT NULL DEFAULT 0,
  notes                 TEXT
);

-- Manually entered values of an asset over time
CREATE TABLE IF NOT EXISTS asset_valuations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id     INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date         TEXT    NOT NULL,
  value_cents  INTEGER NOT NULL
);

-- Loans (annuity or fixed-principal loans)
CREATE TABLE IF NOT EXISTS loans (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                   TEXT    NOT NULL,
  lender                 TEXT,
  principal_cents        INTEGER NOT NULL CHECK (principal_cents > 0),
  interest_rate_pct      REAL    NOT NULL CHECK (interest_rate_pct >= 0),
  start_date             TEXT    NOT NULL,
  term_months            INTEGER NOT NULL CHECK (term_months > 0),
  monthly_payment_cents  INTEGER,                -- NULL = calculated from rate/term
  loan_type              TEXT    NOT NULL DEFAULT 'annuity'
                         CHECK (loan_type IN ('annuity','fixed_principal')),
  linked_asset_id        INTEGER REFERENCES assets(id) ON DELETE SET NULL,
  payment_account_id     INTEGER REFERENCES accounts(id) ON DELETE SET NULL
);

-- Extra (special) repayments of a loan
CREATE TABLE IF NOT EXISTS loan_extra_payments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  loan_id       INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  date          TEXT    NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0)
);

-- Comparison values: average monthly spending per category
-- income_bracket = 'all' -> all households, otherwise one income bracket
CREATE TABLE IF NOT EXISTS benchmark_spending (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  comparison_key     TEXT    NOT NULL,
  income_bracket     TEXT    NOT NULL,
  monthly_avg_cents  INTEGER NOT NULL,
  source             TEXT    NOT NULL,
  year               INTEGER NOT NULL,
  UNIQUE (comparison_key, income_bracket)
);

-- Indexes for frequent queries (filter by user and date)
CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_accounts_user          ON accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_assets_user            ON assets(user_id);
CREATE INDEX IF NOT EXISTS idx_valuations_asset_date  ON asset_valuations(asset_id, date);
CREATE INDEX IF NOT EXISTS idx_loans_user             ON loans(user_id);
