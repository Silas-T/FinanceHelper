/**
 * tests/wealthCalc.test.js
 * ------------------------
 * Unit tests for the net worth history (services/wealthCalc.js) and the
 * forecast (services/forecast.js) with hand-made data – no database needed.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  monthEnd, historyDates, accountTotals, netWorthSeries, savingsBaseline,
} = require('../services/wealthCalc');
const { forecast, monthlyFactor, yearlyRows } = require('../services/forecast');
const { schedule } = require('../services/loanCalc');

const account = (id, opening, cents) => ({ id, name: `A${id}`, opening_date: opening, opening_balance_cents: cents });
const booking = (fields) => ({
  is_recurring: false, interval: null, interval_count: 1, end_date: null, target_account_id: null, ...fields,
});

test('history dates: start, every month end in between, end', () => {
  assert.equal(monthEnd('2028-02-10'), '2028-02-29');
  assert.deepEqual(historyDates('2026-01-15', '2026-03-10'), ['2026-01-15', '2026-01-31', '2026-02-28', '2026-03-10']);
  assert.deepEqual(historyDates('2026-01-31', '2026-02-28'), ['2026-01-31', '2026-02-28']);
  assert.deepEqual(historyDates('2026-05-05', '2026-05-05'), ['2026-05-05']);
});

test('account totals follow the same rules as the balance of an account', () => {
  const accounts = [account(1, '2026-01-01', 100000), account(2, '2026-03-01', 0)];
  const transactions = [
    booking({ kind: 'income', account_id: 1, amount_cents: 50000, date: '2026-01-10' }),
    booking({ kind: 'expense', account_id: 1, amount_cents: 20000, date: '2025-12-31' }), // before opening: ignored
    // 100 € rent every month from 15 Jan
    booking({ kind: 'expense', account_id: 1, amount_cents: 10000, date: '2026-01-15', is_recurring: true, interval: 'monthly' }),
    // Transfer of 300 € to account 2 on 10 Feb: account 2 opens later, so only the outflow counts
    booking({ kind: 'transfer', account_id: 1, target_account_id: 2, amount_cents: 30000, date: '2026-02-10' }),
  ];
  const totals = accountTotals(accounts, transactions, ['2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(totals.get('2025-12-31'), 0);                         // nothing opened yet
  assert.equal(totals.get('2026-01-31'), 100000 + 50000 - 10000);    // 1,400 €
  assert.equal(totals.get('2026-02-28'), 140000 - 10000 - 30000);    // 1,000 €
  assert.equal(totals.get('2026-03-31'), 100000 - 10000);            // 900 €
});

test('net worth = accounts + assets − loans, with value per asset group', () => {
  const loan = {
    principal_cents: 1200000, interest_rate_pct: 0, start_date: '2026-01-01', term_months: 12,
    loan_type: 'annuity', monthly_payment_cents: null, extra_payments: [],
  };
  const data = {
    accounts: [account(1, '2026-01-01', 500000)],
    transactions: [],
    assets: [
      {
        group_id: 7, purchase_date: '2026-01-01', purchase_price_cents: 2000000,
        valuations: [{ date: '2026-02-15', value_cents: 2100000 }],
      },
      { group_id: 8, purchase_date: '2026-03-01', purchase_price_cents: 100000, valuations: [] },
    ],
    loans: [{ ...loan, rows: schedule(loan) }],
  };
  const [jan, feb, mar] = netWorthSeries(data, ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.deepEqual(jan.groups, { 7: 2000000, 8: 0 });
  assert.equal(jan.loans_cents, 1200000);                // first payment on 1 Feb
  assert.equal(jan.net_cents, 500000 + 2000000 - 1200000);
  assert.equal(feb.assets_cents, 2100000);               // new valuation
  assert.equal(feb.loans_cents, 1100000);
  assert.equal(mar.assets_cents, 2200000);               // second asset bought in March
  assert.equal(mar.net_cents, 500000 + 2200000 - 1000000);
});

test('savings baseline: recurring per month plus average one-off bookings', () => {
  const data = {
    accounts: [account(1, '2025-01-01', 0)],
    transactions: [
      booking({ kind: 'income', account_id: 1, amount_cents: 300000, date: '2025-01-25', is_recurring: true, interval: 'monthly' }),
      booking({ kind: 'expense', account_id: 1, amount_cents: 120000, date: '2025-01-01', is_recurring: true, interval: 'monthly' }),
      booking({ kind: 'expense', account_id: 1, amount_cents: 60000, date: '2025-01-01', is_recurring: true, interval: 'yearly' }),
      // Ended rule and transfers do not count
      booking({ kind: 'expense', account_id: 1, amount_cents: 99999, date: '2025-01-01', is_recurring: true, interval: 'monthly', end_date: '2025-06-30' }),
      booking({ kind: 'transfer', account_id: 1, target_account_id: 1, amount_cents: 99999, date: '2026-05-01' }),
      // One-off within the last 12 months: 1,200 € expenses, 600 € income -> −50 € per month
      booking({ kind: 'expense', account_id: 1, amount_cents: 120000, date: '2026-03-01' }),
      booking({ kind: 'income', account_id: 1, amount_cents: 60000, date: '2026-08-01' }),
      booking({ kind: 'expense', account_id: 1, amount_cents: 500000, date: '2025-06-01' }), // older than 12 months
    ],
  };
  const baseline = savingsBaseline(data, '2026-12-31');
  assert.equal(baseline.recurring_income_cents, 300000);
  assert.equal(baseline.recurring_expense_cents, 125000);
  assert.equal(baseline.one_off_income_cents, 5000);
  assert.equal(baseline.one_off_expense_cents, 10000);
  assert.equal(baseline.monthly_savings_cents, 300000 - 125000 + 5000 - 10000);
  assert.equal(baseline.months, 12);

  // A new user (account opened 2 months ago): one-off bookings spread over 2 months
  const fresh = savingsBaseline({
    accounts: [account(1, '2026-10-31', 0)],
    transactions: [booking({ kind: 'expense', account_id: 1, amount_cents: 20000, date: '2026-11-15' })],
  }, '2026-12-31');
  assert.equal(fresh.one_off_expense_cents, 10000);
});

test('forecast: savings, compound returns and scenarios', () => {
  assert.ok(Math.abs(monthlyFactor(12) ** 12 - 1.12) < 1e-12);
  const result = forecast({
    start: '2027-01-01', years: 2, accounts_cents: 100000, monthly_savings_cents: 10000,
    groups: [{ id: 1, value_cents: 1000000, return_pct: 5 }], loans: [], spread_pct: 2,
  });
  assert.equal(result.realistic.length, 25);
  assert.equal(result.realistic[0].net_cents, 1100000);
  const afterYear = result.realistic[12];
  assert.equal(afterYear.date, '2028-01-01');
  assert.equal(afterYear.accounts_cents, 100000 + 12 * 10000);     // no return on cash by default
  assert.equal(afterYear.assets_cents, 1050000);                   // exactly +5 % after a year
  assert.equal(result.pessimistic[12].assets_cents, 1030000);      // 3 %
  assert.equal(result.optimistic[12].assets_cents, 1070000);       // 7 %
  // Cash return also shifts with the scenario: pessimistic −2 % on cash
  assert.ok(result.pessimistic[12].accounts_cents < afterYear.accounts_cents);

  const rows = yearlyRows(result);
  assert.deepEqual(rows.map((row) => row.year), [1, 2]);
  assert.equal(rows[0].net_cents, afterYear.net_cents);
  assert.ok(rows[1].pessimistic_cents < rows[1].net_cents && rows[1].net_cents < rows[1].optimistic_cents);
});

test('forecast: a repaid loan frees its payment, or payments leave the cash', () => {
  const loan = {
    principal_cents: 600000, interest_rate_pct: 0, start_date: '2026-07-01', term_months: 12,
    loan_type: 'annuity', monthly_payment_cents: null,
  };
  const loans = [{ ...loan, rows: schedule(loan) }]; // 500 € a month until 1 Jul 2027
  const base = { start: '2027-01-01', years: 1, accounts_cents: 0, monthly_savings_cents: 0, groups: [], loans, spread_pct: 0 };

  // Payments are in the expenses: nothing changes until the loan is repaid, then 500 € a month are saved
  const inExpenses = forecast(base).realistic;
  assert.equal(inExpenses[0].loans_cents, 300000);
  assert.equal(inExpenses[6].loans_cents, 0);           // last payment 1 Jul 2027
  assert.equal(inExpenses[6].accounts_cents, 0);
  assert.equal(inExpenses[12].accounts_cents, 6 * 50000);
  assert.equal(inExpenses[12].net_cents, 300000);

  // Payments are not recorded: they are taken from the cash, net worth stays the same
  const notRecorded = forecast({ ...base, loan_payments_in_expenses: false }).realistic;
  assert.equal(notRecorded[6].accounts_cents, -300000);
  assert.equal(notRecorded[12].net_cents, notRecorded[0].net_cents);

  // A loan that starts in the future: payout adds cash and debt (net worth unchanged)
  const future = { ...loan, start_date: '2027-03-15' };
  const later = forecast({ ...base, loans: [{ ...future, rows: schedule(future) }] }).realistic;
  assert.equal(later[2].loans_cents, 0);
  assert.equal(later[3].loans_cents, 600000);
  assert.equal(later[3].accounts_cents, 600000);
  assert.equal(later[3].net_cents, 0);
  assert.equal(later[12].net_cents, 0);                 // payments come from the payout money
});
