/**
 * services/wealthCalc.js
 * ----------------------
 * Net worth over time:
 *
 *   net worth(date) = Σ account balances(date) + Σ asset values(date) − Σ remaining debt(date)
 *
 * The rules per part are the same as everywhere else in the app:
 *   - accounts: services/balances.js (opening balance + bookings from the
 *     opening date on, recurring transactions on each scheduled date);
 *     before its opening date an account counts as 0. Archived accounts are
 *     included – money on them still belongs to the user.
 *   - assets:   services/assetValues.js valueAt() (latest valuation, else
 *     purchase price; 0 before the purchase)
 *   - loans:    services/loanCalc.js remainingAt() (0 before the payout)
 *
 * For a history with many points the data is loaded once and every date is
 * calculated in memory (instead of one database query per month), which keeps
 * long periods fast also with the online database.
 */
const db = require('../db/connection');
const { occurrenceDates, monthlyAmount } = require('./recurrence');
const { loadAssets, valueAt } = require('./assetValues');
const { loadLoans } = require('./loans');
const { addMonths, schedule, remainingAt } = require('./loanCalc');

// ---------- Dates ----------

/** Last day of the month of an ISO date: "2026-02-10" -> "2026-02-28" */
function monthEnd(iso) {
  const [year, month] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/**
 * The dates of a history: `from`, every month end in between, and `to`.
 * "2026-01-15" .. "2026-03-10" -> ["2026-01-15", "2026-01-31", "2026-02-28", "2026-03-10"]
 */
function historyDates(from, to) {
  const dates = [from];
  for (let date = monthEnd(from); date < to; date = monthEnd(addMonths(date.slice(0, 8) + '01', 1))) {
    if (date > from) dates.push(date);
  }
  if (to > from) dates.push(to);
  return dates;
}

/** Calendar months from one date to another, with the rest as a fraction: 31 Oct -> 31 Dec = 2 */
function monthsBetween(from, to) {
  let whole = 0;
  while (addMonths(from, whole + 1) <= to) whole += 1;
  const rest = (Date.parse(to) - Date.parse(addMonths(from, whole))) / 86_400_000;
  return whole + rest / 30.4375;
}

// ---------- Loading ----------

/** Everything the net worth needs, loaded with a few queries */
async function loadWealthData(userId) {
  const [accountResult, transactionResult, assets, loans] = await Promise.all([
    db.execute({
      sql: `SELECT id, name, opening_date, opening_balance_cents, archived
              FROM accounts WHERE user_id = ? ORDER BY name COLLATE NOCASE`,
      args: [userId],
    }),
    db.execute({
      sql: `SELECT id, kind, account_id, target_account_id, amount_cents, date,
                   is_recurring, interval, interval_count, end_date
              FROM transactions WHERE user_id = ?`,
      args: [userId],
    }),
    loadAssets(userId),
    loadLoans(userId),
  ]);

  const accounts = accountResult.rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    opening_date: row.opening_date,
    opening_balance_cents: Number(row.opening_balance_cents),
    archived: Boolean(row.archived),
  }));
  const transactions = transactionResult.rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    account_id: Number(row.account_id),
    target_account_id: row.target_account_id === null ? null : Number(row.target_account_id),
    amount_cents: Number(row.amount_cents),
    date: row.date,
    is_recurring: Boolean(row.is_recurring),
    interval: row.interval,
    interval_count: Number(row.interval_count ?? 1),
    end_date: row.end_date,
  }));
  // The schedule of each loan is needed for every date, so it is built once here
  const loansWithRows = loans.map((loan) => ({ ...loan, rows: schedule(loan, loan.extra_payments) }));
  return { accounts, transactions, assets, loans: loansWithRows };
}

/** The earliest date anything is known about (first account, asset or loan) */
function earliestDate(data) {
  const dates = [
    ...data.accounts.map((account) => account.opening_date),
    ...data.assets.map((asset) => asset.purchase_date),
    ...data.loans.map((loan) => loan.start_date),
  ];
  return dates.length ? dates.sort()[0] : null;
}

// ---------- Accounts ----------

/**
 * Account balances at several dates in one pass.
 * @param {object[]} accounts
 * @param {object[]} transactions all transactions of the user (rules not expanded)
 * @param {string[]} dates sorted ascending
 * @returns {Map<string, number>} date -> sum of all account balances in cents
 */
function accountTotals(accounts, transactions, dates) {
  const last = dates.at(-1);
  const openingById = new Map(accounts.map((account) => [account.id, account.opening_date]));
  const events = []; // [date, cents]

  // Opening balances count from the opening date on
  for (const account of accounts) {
    if (account.opening_date <= last) events.push([account.opening_date, account.opening_balance_cents]);
  }

  // One booking on one account, only from that account's opening date on
  const book = (accountId, date, cents) => {
    const opening = openingById.get(accountId);
    if (opening !== undefined && date >= opening && date <= last) events.push([date, cents]);
  };
  for (const t of transactions) {
    const dates = t.is_recurring ? occurrenceDates(t, t.date, last) : [t.date];
    for (const date of dates) {
      if (t.kind === 'income') book(t.account_id, date, t.amount_cents);
      else book(t.account_id, date, -t.amount_cents); // expense or transfer out
      if (t.kind === 'transfer' && t.target_account_id !== null) book(t.target_account_id, date, t.amount_cents);
    }
  }

  events.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const totals = new Map();
  let total = 0;
  let index = 0;
  for (const date of dates) {
    while (index < events.length && events[index][0] <= date) {
      total += events[index][1];
      index += 1;
    }
    totals.set(date, total);
  }
  return totals;
}

// ---------- Net worth ----------

/** Asset groups that appear in the data, in a fixed order (by name, "Other" last) */
function groupsOf(assets) {
  const groups = new Map();
  for (const asset of assets) {
    if (!groups.has(asset.group_id)) {
      groups.set(asset.group_id, {
        id: asset.group_id,
        name: asset.group_name,
        color: asset.group_color,
        expected_return_pct: asset.expected_return_pct,
      });
    }
  }
  return [...groups.values()].sort((a, b) => (a.name === 'Other') - (b.name === 'Other') || a.name.localeCompare(b.name));
}

/**
 * Net worth and its parts at each date.
 * @param {object} data from loadWealthData()
 * @param {string[]} dates sorted ascending
 * @returns {{ date, accounts_cents, assets_cents, loans_cents, net_cents, groups: Object<number, number> }[]}
 */
function netWorthSeries(data, dates) {
  const totals = accountTotals(data.accounts, data.transactions, dates);
  return dates.map((date) => {
    const groups = {};
    let assetsCents = 0;
    for (const asset of data.assets) {
      const { value_cents: value } = valueAt(asset, asset.valuations, date);
      groups[asset.group_id] = (groups[asset.group_id] ?? 0) + value;
      assetsCents += value;
    }
    const loansCents = data.loans.reduce((sum, loan) => sum + remainingAt(loan, loan.rows, date), 0);
    const accountsCents = totals.get(date);
    return {
      date,
      accounts_cents: accountsCents,
      assets_cents: assetsCents,
      loans_cents: loansCents,
      net_cents: accountsCents + assetsCents - loansCents,
      groups,
    };
  });
}

// ---------- Starting point of the forecast ----------

/**
 * Suggested monthly savings for the forecast:
 *   recurring income − recurring expenses (running today, per month)
 *   + average one-off income − one-off expenses per month of the last 12 months
 * (or of the months since the first account was opened, if that is shorter).
 * Transfers between own accounts do not change the net worth and are ignored.
 */
function savingsBaseline(data, today) {
  let recurringIncome = 0;
  let recurringExpense = 0;
  let oneOffIncome = 0;
  let oneOffExpense = 0;
  const yearAgo = addMonths(today, -12);

  for (const t of data.transactions) {
    if (t.kind !== 'income' && t.kind !== 'expense') continue;
    if (t.is_recurring) {
      const running = t.date <= today && (!t.end_date || t.end_date >= today);
      if (!running) continue;
      if (t.kind === 'income') recurringIncome += monthlyAmount(t);
      else recurringExpense += monthlyAmount(t);
    } else if (t.date > yearAgo && t.date <= today) {
      if (t.kind === 'income') oneOffIncome += t.amount_cents;
      else oneOffExpense += t.amount_cents;
    }
  }

  // Months the one-off bookings are spread over: 12, or fewer for new users (at least 1)
  const firstOpening = data.accounts.map((account) => account.opening_date).sort()[0];
  const months = firstOpening && firstOpening > yearAgo ? Math.max(1, monthsBetween(firstOpening, today)) : 12;

  const oneOffIncomeMonthly = Math.round(oneOffIncome / months);
  const oneOffExpenseMonthly = Math.round(oneOffExpense / months);
  return {
    monthly_savings_cents: recurringIncome - recurringExpense + oneOffIncomeMonthly - oneOffExpenseMonthly,
    recurring_income_cents: recurringIncome,
    recurring_expense_cents: recurringExpense,
    one_off_income_cents: oneOffIncomeMonthly,
    one_off_expense_cents: oneOffExpenseMonthly,
    months: Math.round(months * 10) / 10,
  };
}

module.exports = {
  monthEnd, historyDates, loadWealthData, earliestDate, accountTotals, groupsOf, netWorthSeries, savingsBaseline,
};
