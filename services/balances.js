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
 * Current scope: one-off transactions. Recurring transactions (salary, rent …)
 * are only stored as a rule; they will be included here as soon as
 * services/recurrence.js (feature F5) can expand them into single dates.
 */
const db = require('../db/connection');
const { todayIso } = require('../middleware/validate');

/**
 * Returns the balance of every account of a user at the given date.
 * @param {number} userId
 * @param {string} [date] "YYYY-MM-DD", default today
 * @returns {Promise<Map<number, number>>} accountId -> balance in cents
 */
async function getBalances(userId, date = todayIso()) {
  const { rows } = await db.execute({
    sql: `SELECT a.id,
                 a.opening_balance_cents
                 -- money booked on this account
                 + COALESCE((SELECT SUM(CASE WHEN t.kind = 'income' THEN t.amount_cents
                                             ELSE -t.amount_cents END)   -- expense + transfer out
                               FROM transactions t
                              WHERE t.account_id = a.id
                                AND t.is_recurring = 0
                                AND t.date >= a.opening_date
                                AND t.date <= ?), 0)
                 -- transfers coming in from another account
                 + COALESCE((SELECT SUM(t.amount_cents)
                               FROM transactions t
                              WHERE t.target_account_id = a.id
                                AND t.kind = 'transfer'
                                AND t.is_recurring = 0
                                AND t.date >= a.opening_date
                                AND t.date <= ?), 0)
                 AS balance_cents
            FROM accounts a
           WHERE a.user_id = ?`,
    args: [date, date, userId],
  });
  return new Map(rows.map((row) => [Number(row.id), Number(row.balance_cents)]));
}

module.exports = { getBalances };
