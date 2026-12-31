/**
 * services/loans.js
 * -----------------
 * Loads a user's loans from the database, together with their extra
 * repayments and the names of the linked asset and payment account.
 * Used by the loans API and by the net worth history and forecast.
 * The calculation itself (schedule, remaining debt) is in loanCalc.js.
 */
const db = require('../db/connection');

/** The user's loans with their extra repayments (and names of linked asset / account) */
async function loadLoans(userId, loanId = null) {
  const [loanResult, extraResult] = await Promise.all([
    db.execute({
      sql: `SELECT l.id, l.name, l.lender, l.principal_cents, l.interest_rate_pct, l.start_date,
                   l.term_months, l.monthly_payment_cents, l.loan_type,
                   l.linked_asset_id, a.name AS linked_asset_name,
                   l.payment_account_id, acc.name AS payment_account_name
              FROM loans l
              LEFT JOIN assets a ON a.id = l.linked_asset_id AND a.user_id = l.user_id
              LEFT JOIN accounts acc ON acc.id = l.payment_account_id AND acc.user_id = l.user_id
             WHERE l.user_id = ? AND (? IS NULL OR l.id = ?)
             ORDER BY l.start_date, l.name COLLATE NOCASE`,
      args: [userId, loanId, loanId],
    }),
    db.execute({
      sql: `SELECT e.id, e.loan_id, e.date, e.amount_cents
              FROM loan_extra_payments e
              JOIN loans l ON l.id = e.loan_id
             WHERE l.user_id = ? AND (? IS NULL OR l.id = ?)
             ORDER BY e.date, e.id`,
      args: [userId, loanId, loanId],
    }),
  ]);

  const extrasByLoan = new Map();
  for (const row of extraResult.rows) {
    const id = Number(row.loan_id);
    if (!extrasByLoan.has(id)) extrasByLoan.set(id, []);
    extrasByLoan.get(id).push({ id: Number(row.id), date: row.date, amount_cents: Number(row.amount_cents) });
  }

  return loanResult.rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    lender: row.lender,
    principal_cents: Number(row.principal_cents),
    interest_rate_pct: Number(row.interest_rate_pct),
    start_date: row.start_date,
    term_months: Number(row.term_months),
    monthly_payment_cents: row.monthly_payment_cents === null ? null : Number(row.monthly_payment_cents),
    loan_type: row.loan_type,
    linked_asset_id: row.linked_asset_id === null || row.linked_asset_name === null ? null : Number(row.linked_asset_id),
    linked_asset_name: row.linked_asset_name,
    payment_account_id: row.payment_account_id === null || row.payment_account_name === null
      ? null : Number(row.payment_account_id),
    payment_account_name: row.payment_account_name,
    extra_payments: extrasByLoan.get(Number(row.id)) ?? [],
  }));
}

module.exports = { loadLoans };
