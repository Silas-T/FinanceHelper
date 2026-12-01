-- =====================================================================
-- db/schema.sql – Datenbankschema von FinanceHelper (SQLite / libSQL)
--
-- Konventionen:
--   * Geldbeträge als INTEGER in Cent (z. B. 12,34 € = 1234) -> keine Rundungsfehler
--   * Datumswerte als TEXT im ISO-Format "YYYY-MM-DD"
--   * Jede Tabelle mit Nutzerdaten hat user_id -> Abfragen filtern immer danach
--   * user_id = NULL bei categories/asset_groups bedeutet "Standard für alle Nutzer"
--   * "IF NOT EXISTS" macht das Skript wiederholbar (läuft bei jedem Serverstart)
-- =====================================================================

-- Benutzerkonten für Login / Registrierung
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  email           TEXT    NOT NULL UNIQUE,
  password_hash   TEXT    NOT NULL,
  display_name    TEXT    NOT NULL,
  income_bracket  TEXT,                         -- Einkommensklasse für den Ausgabenvergleich
  household_size  INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Bankkonten (Giro, Spar, Tagesgeld, Bargeld …)
CREATE TABLE IF NOT EXISTS accounts (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                   TEXT    NOT NULL,
  type                   TEXT    NOT NULL DEFAULT 'checking'
                         CHECK (type IN ('checking','savings','overnight','brokerage','cash','other')),
  bank_name              TEXT,
  iban_last4             TEXT,                  -- nur die letzten 4 Ziffern, keine volle IBAN
  opening_balance_cents  INTEGER NOT NULL DEFAULT 0,
  opening_date           TEXT    NOT NULL,
  currency               TEXT    NOT NULL DEFAULT 'EUR',
  archived               INTEGER NOT NULL DEFAULT 0
);

-- Kategorien für Einnahmen und Ausgaben (Standard + eigene)
CREATE TABLE IF NOT EXISTS categories (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- NULL = Standard
  kind            TEXT    NOT NULL CHECK (kind IN ('income','expense')),
  name            TEXT    NOT NULL,
  color           TEXT    NOT NULL DEFAULT '#64748b',
  icon            TEXT,
  comparison_key  TEXT                          -- Verknüpfung zu benchmark_spending
);

-- Buchungen: einmalig ODER wiederkehrend (dann wird nur die Regel gespeichert)
CREATE TABLE IF NOT EXISTS transactions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id         INTEGER NOT NULL REFERENCES accounts(id),
  category_id        INTEGER REFERENCES categories(id),            -- bei Umbuchungen NULL
  kind               TEXT    NOT NULL CHECK (kind IN ('income','expense','transfer')),
  amount_cents       INTEGER NOT NULL CHECK (amount_cents > 0),
  description        TEXT,
  date               TEXT    NOT NULL,                             -- Datum bzw. Startdatum
  is_recurring       INTEGER NOT NULL DEFAULT 0,
  interval           TEXT    CHECK (interval IN ('weekly','monthly','quarterly','yearly')),
  interval_count     INTEGER NOT NULL DEFAULT 1,                   -- z. B. alle 2 Monate
  end_date           TEXT,                                         -- NULL = unbegrenzt
  target_account_id  INTEGER REFERENCES accounts(id),              -- nur bei Umbuchung
  created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Gruppen für Vermögenswerte (Immobilien, Aktien, Edelmetalle …)
CREATE TABLE IF NOT EXISTS asset_groups (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id              INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- NULL = Standard
  name                 TEXT    NOT NULL,
  color                TEXT    NOT NULL DEFAULT '#64748b',
  expected_return_pct  REAL    NOT NULL DEFAULT 0   -- jährliche Rendite für den Forecast
);

-- Einzelne Vermögenswerte
CREATE TABLE IF NOT EXISTS assets (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id              INTEGER NOT NULL REFERENCES asset_groups(id),
  name                  TEXT    NOT NULL,
  purchase_date         TEXT    NOT NULL,
  purchase_price_cents  INTEGER NOT NULL DEFAULT 0,
  notes                 TEXT
);

-- Manuell erfasste Werte eines Vermögenswerts über die Zeit
CREATE TABLE IF NOT EXISTS asset_valuations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id     INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date         TEXT    NOT NULL,
  value_cents  INTEGER NOT NULL
);

-- Kredite (Annuitäten- oder Tilgungsdarlehen)
CREATE TABLE IF NOT EXISTS loans (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                   TEXT    NOT NULL,
  lender                 TEXT,
  principal_cents        INTEGER NOT NULL CHECK (principal_cents > 0),
  interest_rate_pct      REAL    NOT NULL CHECK (interest_rate_pct >= 0),
  start_date             TEXT    NOT NULL,
  term_months            INTEGER NOT NULL CHECK (term_months > 0),
  monthly_payment_cents  INTEGER,                -- NULL = wird aus Zins/Laufzeit berechnet
  loan_type              TEXT    NOT NULL DEFAULT 'annuity'
                         CHECK (loan_type IN ('annuity','fixed_principal')),
  linked_asset_id        INTEGER REFERENCES assets(id) ON DELETE SET NULL,
  payment_account_id     INTEGER REFERENCES accounts(id) ON DELETE SET NULL
);

-- Sondertilgungen eines Kredits
CREATE TABLE IF NOT EXISTS loan_extra_payments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  loan_id       INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  date          TEXT    NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0)
);

-- Vergleichswerte: durchschnittliche monatliche Ausgaben je Kategorie
-- income_bracket = 'all' -> alle Haushalte, sonst eine Einkommensklasse
CREATE TABLE IF NOT EXISTS benchmark_spending (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  comparison_key     TEXT    NOT NULL,
  income_bracket     TEXT    NOT NULL,
  monthly_avg_cents  INTEGER NOT NULL,
  source             TEXT    NOT NULL,
  year               INTEGER NOT NULL,
  UNIQUE (comparison_key, income_bracket)
);

-- Indizes für häufige Abfragen (Filter nach Nutzer und Datum)
CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_accounts_user          ON accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_assets_user            ON assets(user_id);
CREATE INDEX IF NOT EXISTS idx_valuations_asset_date  ON asset_valuations(asset_id, date);
CREATE INDEX IF NOT EXISTS idx_loans_user             ON loans(user_id);
