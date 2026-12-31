/**
 * tests/dashboard.test.js
 * -----------------------
 * Tests GET /api/dashboard: login protection, empty state, key figures,
 * top categories, recent and upcoming payments, and that users only see
 * their own data.
 */
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { startTestServer, registerUser } = require('./helpers/testServer');
const { todayIso } = require('../middleware/validate');
const { addDays, monthStart } = require('../services/dashboard');

let server;
let alice;
let bob;
let accountId;
let expenseCategories;
const today = todayIso();
const request = (...args) => server.request(...args);

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'dashboard-alice@example.com');
  bob = await registerUser(request, 'dashboard-bob@example.com');

  const account = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Checking', type: 'checking', opening_balance_cents: 100000, opening_date: '2024-01-01' },
  });
  assert.equal(account.status, 201);
  accountId = account.body.id;

  const { body: categories } = await request('GET', '/categories?kind=expense', { cookie: alice });
  expenseCategories = categories;
});

after(() => server.stop());

/** Creates a transaction for Alice and checks that it was accepted. */
async function addTransaction(fields) {
  const response = await request('POST', '/transactions', {
    cookie: alice,
    body: { kind: 'expense', account_id: accountId, date: today, ...fields },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

test('dashboard requires login', async () => {
  const response = await request('GET', '/dashboard');
  assert.equal(response.status, 401);
});

test('a new user gets an empty dashboard', async () => {
  const { status, body } = await request('GET', '/dashboard', { cookie: bob });
  assert.equal(status, 200);
  assert.equal(body.today, today);
  assert.deepEqual(body.accounts, []);
  assert.equal(body.total_balance_cents, 0);
  assert.equal(body.month.income_cents, 0);
  assert.equal(body.month.expense_cents, 0);
  assert.equal(body.month.savings_rate_pct, null);
  assert.deepEqual(body.top_expense_categories, []);
  assert.deepEqual(body.recent_transactions, []);
  assert.deepEqual(body.upcoming.payments, []);
  assert.equal(body.trend.months.length, 6);
  assert.equal(body.wealth.net_cents, 0);
  assert.equal(body.wealth.trend.length, 13); // a year ago, 11 month ends, today
  assert.ok(body.wealth.trend.every((point) => point.cents === 0));
});

test('dashboard combines balances, month totals, top categories and payments', async () => {
  // Four one-off expenses today in four categories (1 €, 2 €, 3 €, 0,50 €)
  const amounts = ['1.00', '2.00', '3.00', '0.50'];
  for (const [index, amount] of amounts.entries()) {
    await addTransaction({ amount, category_id: expenseCategories[index].id, description: 'Item ' + index });
  }
  // A weekly subscription starting today -> due today and in the coming weeks
  const weekly = await addTransaction({
    amount: '10.00',
    category_id: expenseCategories[0].id,
    description: 'Weekly box',
    is_recurring: true,
    interval: 'weekly',
  });
  // Income this month
  const { body: incomeCategories } = await request('GET', '/categories?kind=income', { cookie: alice });
  await addTransaction({ kind: 'income', amount: '100.00', category_id: incomeCategories[0].id, description: 'Bonus' });

  const { status, body } = await request('GET', '/dashboard', { cookie: alice });
  assert.equal(status, 200);

  // Balance: 1000 € + 100 € − (1 + 2 + 3 + 0,50 + 10) € = 1083,50 €
  assert.equal(body.total_balance_cents, 108350);
  assert.equal(body.accounts.length, 1);
  assert.equal(body.accounts[0].balance_cents, 108350);

  // This month (from the 1st up to today)
  assert.equal(body.month.from, monthStart(today));
  assert.equal(body.month.income_cents, 10000);
  assert.equal(body.month.expense_cents, 1650);
  assert.equal(body.month.balance_cents, 8350);

  // Top 3 categories: category 0 (1 € + 10 €), then 3 €, then 2 €; 0,50 € is "other"
  assert.deepEqual(body.top_expense_categories.map((c) => c.total_cents), [1100, 300, 200]);
  assert.equal(body.top_expense_categories[0].category_id, expenseCategories[0].id);
  assert.equal(body.other_expense_cents, 50);

  // Last 5 transactions, newest first; all of them are from today
  assert.equal(body.recent_transactions.length, 5);
  assert.ok(body.recent_transactions.every((entry) => entry.occurrence_date === today));

  // Upcoming: only the recurring payment, weekly within the next 30 days
  const dates = body.upcoming.payments.map((entry) => entry.occurrence_date);
  assert.deepEqual(dates, [0, 7, 14, 21, 28].map((days) => addDays(today, days)));
  assert.ok(body.upcoming.payments.every((entry) => entry.id === weekly.id));
  assert.equal(body.upcoming.to, addDays(today, 30));
  assert.equal(body.upcoming.count, 5);
  assert.equal(body.upcoming.net_cents, -5000);
});

test('users never see the dashboard data of others', async () => {
  const { body } = await request('GET', '/dashboard', { cookie: bob });
  assert.deepEqual(body.accounts, []);
  assert.deepEqual(body.recent_transactions, []);
  assert.deepEqual(body.upcoming.payments, []);
});

test('dashboard shows the same net worth as the net worth page', async () => {
  const groups = (await request('GET', '/asset-groups', { cookie: alice })).body;
  await request('POST', '/assets', {
    cookie: alice,
    body: { name: 'ETF', group_id: groups[0].id, purchase_date: today, purchase_price_cents: 500000 },
  });
  await request('POST', '/loans', {
    cookie: alice,
    body: { name: 'Car', principal_cents: 300000, interest_rate_pct: 4, start_date: today, term_months: 36, loan_type: 'annuity' },
  });
  const { body } = await request('GET', '/dashboard', { cookie: alice });
  const history = (await request('GET', '/wealth/history', { cookie: alice })).body;
  const now = history.points.at(-1);
  assert.equal(body.wealth.net_cents, now.net_cents);
  assert.equal(body.wealth.assets_cents, 500000);
  assert.equal(body.wealth.loans_cents, 300000);
  assert.equal(body.wealth.net_cents, body.total_balance_cents + 500000 - 300000);
  assert.equal(body.wealth.asset_count, 1);
  assert.equal(body.wealth.loan_count, 1);
  assert.equal(body.wealth.trend.at(-1).cents, body.wealth.net_cents);
  assert.equal(body.wealth.change_cents, body.wealth.net_cents - body.wealth.trend[0].cents);

  const other = (await request('GET', '/dashboard', { cookie: bob })).body;
  assert.equal(other.wealth.net_cents, 0);
  assert.equal(other.wealth.asset_count, 0);
});
