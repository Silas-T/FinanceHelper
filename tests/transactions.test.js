const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { startTestServer, registerUser } = require('./helpers/testServer');
const { todayIso } = require('../middleware/validate');

let server;
let alice;
let bob;
let draft;
let foreignAccount;
let foreignCategory;
let incomeCategory;
const request = (...args) => server.request(...args);

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'transactions-alice@example.com');
  bob = await registerUser(request, 'transactions-bob@example.com');
  async function account(cookie) {
    const response = await request('POST', '/accounts', {
      cookie,
      body: { name: 'Cash', type: 'cash', opening_balance_cents: 0, opening_date: '2024-01-01' },
    });
    assert.equal(response.status, 201);
    return response.body.id;
  }
  foreignAccount = await account(bob);
  const ownCategory = await request('POST', '/categories', {
    cookie: bob, body: { kind: 'expense', name: 'Private' },
  });
  assert.equal(ownCategory.status, 201);
  foreignCategory = ownCategory.body.id;
  const { body: categories } = await request('GET', '/categories', { cookie: alice });
  incomeCategory = categories.find((category) => category.kind === 'income').id;
  draft = {
    kind: 'expense',
    amount: '12,50',
    account_id: await account(alice),
    category_id: categories.find((category) => category.kind === 'expense').id,
    date: '2025-01-31',
    description: 'Groceries',
  };
});

after(() => server?.stop());

test('Create, filter, edit and delete a transaction', async () => {
  const anonymous = await request('GET', '/transactions');
  assert.equal(anonymous.status, 401);
  const created = await request('POST', '/transactions', { cookie: alice, body: draft });
  assert.equal(created.status, 201);
  assert.equal(created.body.amount_cents, 1250);
  const id = created.body.id;
  const path = '/transactions?from=2025-01-31&to=2025-01-31&kind=expense'
    + '&account=' + draft.account_id + '&category=' + draft.category_id;
  assert.deepEqual((await request('GET', path, { cookie: alice })).body.map((row) => row.id), [id]);
  assert.deepEqual((await request('GET', path, { cookie: bob })).body, []);
  assert.equal((await request('GET', '/transactions/' + id, { cookie: bob })).status, 404);
  assert.equal((await request('PUT', '/transactions/' + id, { cookie: bob, body: draft })).status, 404);
  assert.equal((await request('DELETE', '/transactions/' + id, { cookie: bob })).status, 404);

  const edited = await request('PUT', '/transactions/' + id, {
    cookie: alice, body: { ...draft, amount: '12.75', description: 'Updated' },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.amount_cents, 1275);
  assert.equal(edited.body.description, 'Updated');
  assert.equal((await request('DELETE', '/transactions/' + id, { cookie: alice })).status, 204);
  assert.deepEqual((await request('GET', path, { cookie: alice })).body, []);
});

test('Rejects invalid amounts, dates and foreign or mismatched references', async () => {
  for (const [field, value] of [
    ['amount', '0'], ['amount', '12.501'], ['amount', '1e2'], ['date', '2025-02-29'],
    ['account_id', foreignAccount], ['category_id', foreignCategory], ['category_id', incomeCategory],
  ]) {
    const invalid = await request('POST', '/transactions', { cookie: alice, body: { ...draft, [field]: value } });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.body.errors[field]);
  }
  const invalidEnd = await request('POST', '/transactions', {
    cookie: alice, body: { ...draft, is_recurring: true, interval: 'monthly', end_date: draft.date },
  });
  assert.equal(invalidEnd.status, 400);
  assert.ok(invalidEnd.body.errors.end_date);
});

test('End a recurring series from today while keeping past occurrences', async () => {
  const created = await request('POST', '/transactions', {
    cookie: alice, body: { ...draft, is_recurring: true, interval: 'monthly' },
  });
  assert.equal(created.status, 201);
  const id = created.body.id;
  const history = '/transactions?from=2025-01-31&to=2025-03-31';
  const dates = async () => (await request('GET', history, { cookie: alice })).body
    .map((row) => row.occurrence_date);
  assert.deepEqual(await dates(), ['2025-03-31', '2025-02-28', '2025-01-31']);
  const active = await request('GET', '/transactions/recurring', { cookie: alice });
  assert.ok(active.body[0].next_due_date >= todayIso());
  assert.equal(active.body[0].monthly_amount_cents, 1250);
  assert.equal((await request('PATCH', '/transactions/' + id + '/end', { cookie: bob })).status, 404);
  assert.equal((await request('PATCH', '/transactions/' + id + '/end', { cookie: alice })).status, 204);
  assert.deepEqual(await dates(), ['2025-03-31', '2025-02-28', '2025-01-31']);
  const ended = await request('GET', '/transactions/recurring', { cookie: alice });
  assert.equal(ended.body[0].next_due_date, null);
  const todayForward = '/transactions?from=' + todayIso() + '&to=2099-12-31';
  assert.deepEqual((await request('GET', todayForward, { cookie: alice })).body, []);
  assert.equal((await request('DELETE', '/transactions/' + id, { cookie: alice })).status, 204);
  assert.deepEqual(await dates(), []);
});

test('account balances include only recurring dates after opening and through today', async () => {
  const account = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Recurring balance', type: 'cash', opening_balance_cents: 5000, opening_date: '2025-02-01' },
  });
  assert.equal(account.status, 201);
  const created = await request('POST', '/transactions', {
    cookie: alice,
    body: {
      ...draft, account_id: account.body.id, is_recurring: true, interval: 'monthly', end_date: '2025-03-31',
    },
  });
  assert.equal(created.status, 201);
  const updated = await request('GET', '/accounts/' + account.body.id, { cookie: alice });
  assert.equal(updated.body.balance_cents, 2500);
});

test('analysis and drill-down use the same recurrence dates and owner scope', async () => {
  const summaryPath = '/analysis/summary?from=2025-01-01&to=2025-04-30';
  assert.equal((await request('GET', summaryPath)).status, 401);
  assert.equal((await request('GET', '/analysis/summary?from=2025-02-30', { cookie: alice })).status, 400);
  const { body: summary } = await request('GET', summaryPath, { cookie: alice });
  assert.equal(summary.totals.expense_cents, 3750);
  assert.deepEqual(summary.months.map((month) => month.expense_cents), [1250, 1250, 1250, 0]);
  const { body: rows } = await request('GET',
    '/transactions?from=2025-01-01&to=2025-04-30&kind=expense&category=' + summary.categories.expense[0].category_id,
    { cookie: alice });
  assert.equal(rows.reduce((sum, row) => sum + row.amount_cents, 0), summary.categories.expense[0].total_cents);
  const { body: other } = await request('GET', summaryPath, { cookie: bob });
  assert.equal(other.totals.expense_cents, 0);
});
