/**
 * services/forecast.js
 * --------------------
 * Forecast of the net worth for the coming years, month by month
 * (pure calculation, no database access, easy to test).
 *
 * Starting point: today's account total, asset values per group and loans.
 * Every month
 *   - assets grow with the expected yearly return of their group
 *     (converted to a monthly rate: (1 + r)^(1/12) − 1, i.e. with compound interest),
 *   - the account total (cash) grows with the return on savings and receives
 *     the monthly savings,
 *   - loans follow their repayment schedule.
 *
 * Loan payments: usually they are recorded as recurring expenses, so they are
 * already part of the monthly savings ("loan payments in expenses" = true).
 * Then, once a running loan is repaid, its payment is saved from then on.
 * If they are not recorded (false), every scheduled payment is taken from
 * the cash instead. Loans that start in the future are never in the expenses
 * yet: their payout adds cash (and the same debt) and their payments are
 * taken from the cash.
 *
 * Three scenarios: pessimistic / realistic / optimistic = all returns
 * minus / plus `spread_pct` percentage points.
 */
const { addMonths, remainingAt } = require('./loanCalc');

const SCENARIOS = { pessimistic: -1, realistic: 0, optimistic: 1 };

/** Yearly return in % -> monthly growth factor */
function monthlyFactor(yearlyPct) {
  return (1 + yearlyPct / 100) ** (1 / 12);
}

/**
 * @param {object} input
 * @param {string} input.start             "YYYY-MM-DD", usually today
 * @param {number} input.years             1–30
 * @param {number} input.accounts_cents    account total at the start
 * @param {{ id, value_cents, return_pct }[]} input.groups  asset value per group at the start
 * @param {{ start_date, rows }[]} input.loans  loans with their schedule (loanCalc.schedule)
 * @param {number} input.monthly_savings_cents
 * @param {number} [input.savings_return_pct=0]
 * @param {number} [input.spread_pct=2]
 * @param {boolean} [input.loan_payments_in_expenses=true]
 * @returns {Object<string, { date, accounts_cents, assets_cents, loans_cents, net_cents }[]>}
 *          one point per month (month 0 = start) for each scenario
 */
function forecast(input) {
  const {
    start, years, groups, loans, monthly_savings_cents: savings,
    savings_return_pct: savingsReturn = 0, spread_pct: spread = 2,
    loan_payments_in_expenses: inExpenses = true,
  } = input;
  const months = years * 12;
  const dates = Array.from({ length: months + 1 }, (_, month) => addMonths(start, month));
  // Debt per loan and month is the same in every scenario: calculate once
  const debtAt = dates.map((date) => loans.reduce((sum, loan) => sum + remainingAt(loan, loan.rows, date), 0));
  // What a running loan costs per month today (its next payment): saved once it is repaid
  const plans = loans.map((loan) => ({
    ...loan,
    next_payment_cents: loan.rows.find((row) => row.date > start)?.payment_cents ?? 0,
  }));

  const result = {};
  for (const [name, direction] of Object.entries(SCENARIOS)) {
    const shift = direction * spread;
    const cashFactor = monthlyFactor(savingsReturn + shift);
    const groupFactors = groups.map((group) => monthlyFactor(group.return_pct + shift));
    let cash = input.accounts_cents;
    let groupValues = groups.map((group) => group.value_cents);

    const points = [point(dates[0], cash, groupValues, debtAt[0])];
    for (let month = 1; month <= months; month += 1) {
      const from = dates[month - 1];
      const to = dates[month];
      cash = cash * cashFactor + savings + loanCashFlow(plans, from, to, start, inExpenses);
      groupValues = groupValues.map((value, index) => value * groupFactors[index]);
      points.push(point(to, cash, groupValues, debtAt[month]));
    }
    result[name] = points;
  }
  return result;
}

/**
 * Money that loans add to (+) or take from (−) the cash between two dates
 * (after `from`, up to and including `to`), on top of the monthly savings.
 */
function loanCashFlow(loans, from, to, start, inExpenses) {
  let flow = 0;
  for (const loan of loans) {
    const startsLater = loan.start_date > start;
    if (startsLater && loan.start_date > from && loan.start_date <= to) {
      flow += loan.principal_cents; // payout of a future loan
    }
    const paidHere = loan.rows.filter((row) => row.date > from && row.date <= to && row.date > start);
    if (!inExpenses || startsLater) {
      // Payments are not part of the savings: they leave the cash
      flow -= paidHere.reduce((sum, row) => sum + row.payment_cents, 0);
    } else {
      // Payments are part of the expenses: after the last payment the money is saved
      const lastPayment = loan.rows.at(-1)?.date;
      const runningAtStart = loan.start_date <= start && lastPayment && lastPayment > start;
      if (runningAtStart && lastPayment <= from) flow += loan.next_payment_cents;
    }
  }
  return flow;
}

function point(date, cash, groupValues, debt) {
  const accounts = Math.round(cash);
  const assets = Math.round(groupValues.reduce((sum, value) => sum + value, 0));
  return { date, accounts_cents: accounts, assets_cents: assets, loans_cents: debt, net_cents: accounts + assets - debt };
}

/** One row per year (after 1, 2, … years) for the table below the chart */
function yearlyRows(result) {
  const rows = [];
  for (let month = 12; month < result.realistic.length; month += 12) {
    const realistic = result.realistic[month];
    rows.push({
      year: month / 12,
      date: realistic.date,
      pessimistic_cents: result.pessimistic[month].net_cents,
      optimistic_cents: result.optimistic[month].net_cents,
      ...realistic,
    });
  }
  return rows;
}

module.exports = { SCENARIOS, monthlyFactor, forecast, yearlyRows };
