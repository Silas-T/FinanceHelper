/**
 * services/balances.js
 * --------------------
 * Calculates account balances.
 *
 *   balance(date) = opening balance
 *                 + income            (from opening date up to `date`)
 *                 − expenses          (from opening date up to `date`)
 *                 − transfers out     (this account is the source)
 *                 + transfers in      (this account is the target)
 *
 * Transactions before the opening date are ignored, because the opening
 * balance already contains everything that happened before it.
 *
 * Recurring transactions contribute on each scheduled date in the same window.
 */
const db = require('../db/connection');
const { todayIso } = require('../middleware/validate');
const { occurrenceDates } = require('./recurrence');

/**
 * Returns the balance of every account of a user at the given date.
 * @param {number} userId
 * @param {string} [date] "YYYY-MM-DD", default today
 * @returns {Promise<Map<number, number>>} accountId -> balance in cents
 */
async function getBalances(userId, date = todayIso()) {
  const { rows } = await db.execute({
    sql: `WITH base AS (
          SELECT a.id, a.user_id, a.opening_date,
                 a.opening_balance_cents
                 -- money booked on this account
                 + COALESCE((SELECT SUM(CASE WHEN t.kind = 'income' THEN t.amount_cents
                                             ELSE -t.amount_cents END)   -- expense + transfer out
                               FROM transactions t
                              WHERE t.account_id = a.id
                                AND t.user_id = a.user_id
                                AND t.is_recurring = 0
                                AND t.date >= a.opening_date
                                AND t.date <= ?), 0)
                 -- transfers coming in from another account
                 + COALESCE((SELECT SUM(t.amount_cents)
                               FROM transactions t
                              WHERE t.target_account_id = a.id
                                AND t.kind = 'transfer'
                                AND t.user_id = a.user_id
                                AND t.is_recurring = 0
                                AND t.date >= a.opening_date
                                AND t.date <= ?), 0)
                 AS balance_cents
            FROM accounts a
           WHERE a.user_id = ?
        )
        SELECT base.id, base.opening_date, base.balance_cents, t.id AS rule_id,
               t.date, t.end_date, t.interval, t.interval_count, t.amount_cents,
               CASE WHEN t.kind = 'transfer' AND t.account_id = base.id AND t.target_account_id = base.id THEN 0
                    WHEN t.kind = 'income' OR (t.kind = 'transfer' AND t.target_account_id = base.id) THEN 1
                    ELSE -1 END AS sign
          FROM base
          LEFT JOIN transactions t ON t.user_id = base.user_id AND t.is_recurring = 1
            AND (t.account_id = base.id OR (t.kind = 'transfer' AND t.target_account_id = base.id))
            AND t.date <= ? AND (t.end_date IS NULL OR t.end_date >= base.opening_date)`,
    args: [date, date, userId, date],
  });
  const balances = new Map();
  for (const row of rows) {
    const id = Number(row.id);
    let balance = balances.get(id) ?? Number(row.balance_cents);
    if (row.rule_id !== null) {
      for (const _date of occurrenceDates(row, row.opening_date, date)) {
        balance += Number(row.amount_cents) * Number(row.sign);
      }
    }
    balances.set(id, balance);
  }
  return balances;
}

module.exports = { getBalances };
