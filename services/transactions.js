const db = require('../db/connection');
const { occurrenceDates } = require('./recurrence');

const KINDS = ['income', 'expense'];
const SELECT_TRANSACTIONS = `
  SELECT t.id, t.kind, t.amount_cents, t.description, t.date, t.is_recurring,
         t.interval, t.interval_count, t.end_date,
         a.id AS account_id, a.name AS account_name,
         c.id AS category_id, c.name AS category_name, c.color AS category_color
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
    LEFT JOIN categories c ON c.id = t.category_id
      AND (c.user_id IS NULL OR c.user_id = t.user_id)
   WHERE t.user_id = ? AND t.kind IN ('income', 'expense')`;

async function selectTransactions(userId, condition = '', args = []) {
  const { rows } = await db.execute({
    sql: SELECT_TRANSACTIONS + condition,
    args: [userId, ...args],
  });
  return rows.map((row) => ({ ...row, is_recurring: Boolean(row.is_recurring) }));
}

async function* transactionsInPeriod(userId, { from, to, kind, account, category }) {
  const rows = await selectTransactions(userId, `
    AND t.date <= ?
    AND ((t.is_recurring = 0 AND t.date >= ?)
      OR (t.is_recurring = 1 AND (t.end_date IS NULL OR t.end_date >= ?)))
    AND (? IS NULL OR t.kind = ?)
    AND (? IS NULL OR t.account_id = ?)
    AND (? IS NULL OR (? = 'uncategorized' AND c.id IS NULL) OR c.id = ?)`,
  [to, from, from, kind, kind, account, account, category, category, category].map((value) => value ?? null));

  for (const row of rows) {
    if (row.is_recurring) {
      for (const date of occurrenceDates(row, from, to)) {
        yield { ...row, occurrence_date: date };
      }
    } else {
      yield { ...row, occurrence_date: row.date };
    }
  }
}

module.exports = { KINDS, selectTransactions, transactionsInPeriod };
