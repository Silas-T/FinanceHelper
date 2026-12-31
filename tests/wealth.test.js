/**
 * tests/wealth.test.js
 * --------------------
 * API tests for /api/wealth: history and forecast, validation, consistency
 * with the accounts, assets and loans APIs, and access protection.
 */
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { startTestServer, registerUser } = require('./helpers/testServer');
const { todayIso } = require('../middleware/validate');
const { addMonths } = require('../services/loanCalc');

let server;
let alice;
let bob;
let etfGroupId;
const today = todayIso();
const request = (...args) => server.request(...args);

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'wealth-alice@example.com');
  bob = await registerUser(request, 'wealth-bob@example.com');

  // Alice: an account for 6 months, salary and rent, an ETF and a car loan
  const account = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Checking', type: 'checking', opening_balance_cents: 100000, opening_date: addMonths(today, -6) },
  });
  const categories = (await request('GET', '/categories', { cookie: alice })).body;
  const category = (kind, name) => categories.find((c) => c.kind === kind && c.name === name).id;
  for (const [kind, name, amount, recurring] of [
    ['income', 'Salary', '3000', true],
    ['expense', 'Housing / Rent', '1200', true],
    ['expense', 'Clothing', '600', false],
  ]) {
    const created = await request('POST', '/transactions', {
      cookie: alice,
      body: {
        kind, amount, account_id: account.body.id, category_id: category(kind, name),
        date: addMonths(today, -5), description: name, is_recurring: recurring,
        ...(recurring ? { interval: 'monthly' } : {}),
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
  }
  const groups = (await request('GET', '/asset-groups', { cookie: alice })).body;
  etfGroupId = groups.find((g) => g.name === 'Stocks / ETFs').id;
  await request('POST', '/assets', {
    cookie: alice,
    body: {
      name: 'ETF', group_id: etfGroupId, purchase_date: addMonths(today, -3),
      purchase_price_cents: 1000000, current_value_cents: 1100000,
    },
  });
  await request('POST', '/loans', {
    cookie: alice,
    body: {
      name: 'Car', principal_cents: 1200000, interest_rate_pct: 0, start_date: addMonths(today, -4),
      term_months: 24, loan_type: 'annuity',
    },
  });
});

after(() => server.stop());

test('wealth routes require login', async () => {
  assert.equal((await request('GET', '/wealth/history')).status, 401);
  assert.equal((await request('GET', '/wealth/forecast')).status, 401);
});

test('history starts with the first data and matches the other pages today', async () => {
  const { status, body } = await request('GET', '/wealth/history', { cookie: alice });
  assert.equal(status, 200);
  assert.equal(body.from, addMonths(today, -6));
  assert.equal(body.to, today);
  assert.equal(body.points[0].date, body.from);
  assert.ok(body.points.length >= 7 && body.points.length <= 8);
  assert.deepEqual(body.groups.map((g) => g.name), ['Stocks / ETFs']);

  const now = body.points.at(-1);
  const accounts = (await request('GET', '/accounts', { cookie: alice })).body;
  const assets = (await request('GET', '/assets', { cookie: alice })).body;
  const loans = (await request('GET', '/loans', { cookie: alice })).body;
  assert.equal(now.accounts_cents, accounts.reduce((sum, a) => sum + a.balance_cents, 0));
  assert.equal(now.assets_cents, assets.total_value_cents);
  assert.equal(now.groups[etfGroupId], 1100000);
  assert.equal(now.loans_cents, loans.total_remaining_cents);
  assert.equal(now.net_cents, now.accounts_cents + now.assets_cents - now.loans_cents);
  assert.equal(body.change.net_cents, now.net_cents - body.points[0].net_cents);
});

test('history with a chosen period and its validation', async () => {
  const from = addMonths(today, -2);
  const { body } = await request('GET', `/wealth/history?from=${from}&to=${today}`, { cookie: alice });
  assert.equal(body.points[0].date, from);
  assert.equal(body.starts_at_first_date, false);
  // A period that starts before the first data begins with the first data
  const longer = (await request('GET', `/wealth/history?from=${addMonths(today, -60)}`, { cookie: alice })).body;
  assert.equal(longer.from, addMonths(today, -6));
  assert.equal(longer.starts_at_first_date, true);
  for (const [query, field] of [
    [`to=${addMonths(today, 1)}`, 'to'],
    [`from=${today}&to=${addMonths(today, -1)}`, 'from'],
    ['from=2026-02-30', 'from'],
    ['from=1950-01-01', 'from'],
    ['to=yesterday', 'to'],
  ]) {
    const response = await request('GET', `/wealth/history?${query}`, { cookie: alice });
    assert.equal(response.status, 400, query);
    assert.ok(response.body.errors[field], query);
  }
});

test('forecast uses the savings from the bookings and the group returns', async () => {
  const { status, body } = await request('GET', '/wealth/forecast', { cookie: alice });
  assert.equal(status, 200);
  assert.equal(body.years, 10);
  assert.equal(body.scenarios.realistic.length, 121);
  assert.equal(body.yearly.length, 10);
  // 3,000 − 1,200 recurring, 600 one-off clothes spread over 6 months = −100 per month
  assert.equal(body.baseline.recurring_income_cents, 300000);
  assert.equal(body.baseline.recurring_expense_cents, 120000);
  // (about 6 months – "6 months ago" can be a day more or less, depending on today's date)
  assert.ok(Math.abs(body.baseline.one_off_expense_cents - 10000) < 150, String(body.baseline.one_off_expense_cents));
  assert.equal(body.assumptions.monthly_savings_cents, 180000 - body.baseline.one_off_expense_cents);
  assert.equal(body.assumptions.groups[0].return_pct, 6); // default of "Stocks / ETFs"
  assert.equal(body.scenarios.realistic[0].net_cents, body.today.net_cents);
  // The car loan (0 %, 500 € a month) is repaid within the forecast
  assert.equal(body.scenarios.realistic.at(-1).loans_cents, 0);
  const year = body.yearly[0];
  assert.ok(year.pessimistic_cents < year.net_cents && year.net_cents < year.optimistic_cents);
});

test('forecast parameters can be changed and are validated', async () => {
  const base = (await request('GET', '/wealth/forecast?years=5&spread_pct=0', { cookie: alice })).body;
  const custom = (await request('GET',
    `/wealth/forecast?years=5&spread_pct=0&monthly_savings_cents=0&return_${etfGroupId}=0&savings_return_pct=1,5`,
    { cookie: alice })).body;
  assert.equal(custom.scenarios.realistic.length, 61);
  assert.equal(custom.assumptions.groups[0].return_pct, 0);
  assert.equal(custom.assumptions.savings_return_pct, 1.5);
  assert.equal(custom.yearly.at(-1).assets_cents, 1100000);       // no growth with 0 %
  assert.ok(custom.yearly.at(-1).net_cents < base.yearly.at(-1).net_cents);
  // Spread 0: all scenarios are equal
  assert.equal(base.yearly[0].pessimistic_cents, base.yearly[0].optimistic_cents);

  for (const query of ['years=0', 'years=31', 'years=2.5', 'monthly_savings_cents=abc', 'spread_pct=12',
    'savings_return_pct=80', 'loan_payments_in_expenses=maybe', 'return_99999=3', `return_${etfGroupId}=-60`]) {
    const response = await request('GET', `/wealth/forecast?${query}`, { cookie: alice });
    assert.equal(response.status, 400, query);
  }
});

test('other users only see their own (empty) net worth', async () => {
  const history = (await request('GET', '/wealth/history', { cookie: bob })).body;
  assert.equal(history.first_date, null);
  assert.equal(history.from, addMonths(today, -12));
  assert.ok(history.points.every((point) => point.net_cents === 0));
  assert.deepEqual(history.groups, []);
  const forecast = (await request('GET', '/wealth/forecast', { cookie: bob })).body;
  assert.equal(forecast.today.net_cents, 0);
  assert.equal(forecast.assumptions.monthly_savings_cents, 0);
  assert.deepEqual(forecast.assumptions.loans, []);
  assert.equal((await request('GET', `/wealth/forecast?return_${etfGroupId}=3`, { cookie: bob })).status, 400);
});
