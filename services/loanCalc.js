/**
 * services/loanCalc.js
 * --------------------
 * Pure calculation of loans (no database access, easy to test).
 *
 * Two common loan types:
 *   - annuity          the monthly payment stays the same; the interest part
 *                      shrinks and the repayment part grows over time
 *                      (typical for mortgages and consumer loans)
 *   - fixed_principal  the repayment part stays the same; the payment
 *                      shrinks because less interest is due every month
 *
 * Rules used here:
 *   - All amounts are integer cents, rounded to the cent every month.
 *   - The loan is paid out on start_date; the first payment is due one
 *     month later on the same day (capped at the month's end, e.g. 31 Jan ->
 *     28/29 Feb -> 31 Mar), then every month.
 *   - Monthly interest = remaining debt × yearly rate / 12.
 *   - An extra repayment is booked together with the first regular payment
 *     on or after its date. It lowers the debt, so the loan ends earlier
 *     (the regular payment stays the same).
 *   - The last payment pays exactly what is left (including the few cents
 *     that rounding the annuity to the cent leaves over).
 */

const MAX_MONTHS = 1200; // safety net: never calculate more than 100 years

/** "YYYY-MM-DD" -> { year, month (0-11), day } */
function parts(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return { year, month: month - 1, day };
}

/**
 * The date `count` months after `iso`, keeping the original day where the
 * month allows it (2026-01-31 + 1 -> 2026-02-28, + 2 -> 2026-03-31).
 */
function addMonths(iso, count) {
  const { year, month, day } = parts(iso);
  const target = new Date(Date.UTC(year, month + count, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

/**
 * Regular monthly payment of an annuity loan, rounded to the cent:
 *   payment = principal × r / (1 − (1 + r)^−n)   with r = yearly rate / 12
 * Without interest it is simply principal / n.
 */
function annuityPayment(principalCents, ratePct, months) {
  const r = ratePct / 100 / 12;
  if (r === 0) return Math.ceil(principalCents / months);
  return Math.round((principalCents * r) / (1 - (1 + r) ** -months));
}

/** Interest of the first month – a payment must be higher, or the loan never ends. */
function firstMonthInterest(loan) {
  return Math.round((loan.principal_cents * loan.interest_rate_pct) / 100 / 12);
}

/**
 * The regular payment that applies to a loan: the one entered by the user,
 * otherwise the calculated annuity. For fixed-principal loans it is the
 * first (highest) payment.
 */
function regularPayment(loan) {
  if (loan.loan_type === 'fixed_principal') {
    return Math.ceil(loan.principal_cents / loan.term_months) + firstMonthInterest(loan);
  }
  return loan.monthly_payment_cents ?? annuityPayment(loan.principal_cents, loan.interest_rate_pct, loan.term_months);
}

/**
 * Full repayment schedule.
 * @param {{ principal_cents, interest_rate_pct, start_date, term_months,
 *           loan_type, monthly_payment_cents? }} loan
 * @param {{ date: string, amount_cents: number }[]} [extraPayments]
 * @returns {{ number, date, payment_cents, interest_cents, principal_cents,
 *             extra_cents, balance_cents }[]} one row per monthly payment
 */
function schedule(loan, extraPayments = []) {
  const rate = loan.interest_rate_pct / 100 / 12;
  const fixedPrincipal = Math.ceil(loan.principal_cents / loan.term_months);
  const payment = regularPayment(loan);
  const extras = [...extraPayments].sort((a, b) => a.date.localeCompare(b.date));
  let extraIndex = 0;
  let balance = loan.principal_cents;
  const rows = [];

  for (let number = 1; balance > 0 && number <= MAX_MONTHS; number += 1) {
    const date = addMonths(loan.start_date, number);
    const interest = Math.round(balance * rate);
    // Regular repayment part, never more than what is left
    let principal = loan.loan_type === 'fixed_principal' ? fixedPrincipal : payment - interest;
    if (principal <= 0) break; // payment does not even cover the interest (prevented by validation)
    // The calculated annuity is rounded to the cent, which can leave a few
    // cents after the last planned month: the last payment settles them.
    if (number === loan.term_months && loan.loan_type === 'annuity' && loan.monthly_payment_cents == null) {
      principal = balance;
    }
    principal = Math.min(principal, balance);
    balance -= principal;

    // Extra repayments dated up to this payment are booked now
    let extra = 0;
    while (extraIndex < extras.length && extras[extraIndex].date <= date) {
      extra += extras[extraIndex].amount_cents;
      extraIndex += 1;
    }
    extra = Math.min(extra, balance);
    balance -= extra;

    rows.push({
      number,
      date,
      payment_cents: principal + interest,
      interest_cents: interest,
      principal_cents: principal,
      extra_cents: extra,
      balance_cents: balance,
    });
  }
  return rows;
}

/**
 * Remaining debt at a date: 0 before the payout, the full amount until the
 * first payment, then the balance after the last payment on or before it.
 */
function remainingAt(loan, rows, date) {
  if (date < loan.start_date) return 0;
  let balance = loan.principal_cents;
  for (const row of rows) {
    if (row.date > date) break;
    balance = row.balance_cents;
  }
  return balance;
}

/**
 * Key figures of a loan at a date (default today): everything the loans
 * page and later the net worth calculation need.
 */
function summarise(loan, extraPayments, date) {
  const rows = schedule(loan, extraPayments);
  const withoutExtras = extraPayments.length ? schedule(loan) : rows;
  const sum = (list, key) => list.reduce((total, row) => total + row[key], 0);
  const past = rows.filter((row) => row.date <= date);
  const next = rows.find((row) => row.date > date) ?? null;
  const remaining = remainingAt(loan, rows, date);
  const totalInterest = sum(rows, 'interest_cents');

  return {
    monthly_payment_cents: regularPayment(loan),
    remaining_cents: remaining,
    repaid_cents: loan.principal_cents - remaining,
    progress_pct: date < loan.start_date ? 0 : ((loan.principal_cents - remaining) / loan.principal_cents) * 100,
    interest_paid_cents: sum(past, 'interest_cents'),
    interest_remaining_cents: totalInterest - sum(past, 'interest_cents'),
    total_interest_cents: totalInterest,
    total_paid_cents: loan.principal_cents + totalInterest,
    interest_saved_cents: sum(withoutExtras, 'interest_cents') - totalInterest,
    payment_count: rows.length,
    first_payment_date: rows[0]?.date ?? null,
    end_date: rows.at(-1)?.date ?? null,
    planned_end_date: addMonths(loan.start_date, loan.term_months),
    next_payment: next && { date: next.date, payment_cents: next.payment_cents + next.extra_cents },
    is_active: remaining > 0 && date >= loan.start_date,
    is_paid_off: date >= loan.start_date && remaining === 0,
  };
}

module.exports = {
  addMonths, annuityPayment, firstMonthInterest, regularPayment, schedule, remainingAt, summarise,
};
