/**
 * tests/loans.test.js
 * -------------------
 * API tests for /api/loans: validation, calculation, preview, extra
 * repayments, links to assets/accounts and access protection.
 */
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { startTestServer, registerUser } = require('./helpers/testServer');
const { todayIso } = require('../middleware/validate');
const { addMonths } = require('../services/loanCalc');

let server;
let alice;
let bob;
let accountId;
let assetId;
let mortgageId;
const today = todayIso();
const request = (...args) => server.request(...args);

// Started 25 months ago -> 25 payments already made
const mortgage = () => ({
  name: 'Mortgage flat',
  lender: 'Sparkasse',
  principal_cents: 10000000,
  interest_rate_pct: 4,
  start_date: addMonths(today, -25),
  term_months: 240,
  loan_type: 'annuity',
});

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'loans-alice@example.com');
  bob = await registerUser(request, 'loans-bob@example.com');
  const account = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Checking', type: 'checking', opening_balance_cents: 0, opening_date: '2020-01-01' },
  });
  accountId = account.body.id;
  const groups = (await request('GET', '/asset-groups', { cookie: alice })).body;
  const asset = await request('POST', '/assets', {
    cookie: alice,
    body: {
      name: 'Flat', group_id: groups.find((g) => g.name === 'Real estate').id,
      purchase_date: '2020-01-01', purchase_price_cents: 25000000,
    },
  });
  assetId = asset.body.id;
});

after(() => server.stop());

test('loan routes require login', async () => {
  assert.equal((await request('GET', '/loans')).status, 401);
  assert.equal((await request('POST', '/loans/preview', { body: mortgage() })).status, 401);
});

test('creating a loan validates every field', async () => {
  const response = await request('POST', '/loans', {
    cookie: alice,
    body: {
      name: '', lender: 'x'.repeat(61), principal_cents: 0, interest_rate_pct: 45,
      start_date: '2026-02-30', term_months: 0, loan_type: 'balloon',
      linked_asset_id: 'abc', payment_account_id: 99999,
    },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(Object.keys(response.body.errors).sort(), [
    'interest_rate_pct', 'lender', 'linked_asset_id', 'loan_type', 'name',
    'payment_account_id', 'principal_cents', 'start_date', 'term_months',
  ]);
});

test('an own monthly payment must cover the interest', async () => {
  // 100,000 € at 4 % -> 333.33 € interest in the first month
  const response = await request('POST', '/loans', {
    cookie: alice, body: { ...mortgage(), monthly_payment_cents: 33333 },
  });
  assert.equal(response.status, 400);
  assert.match(response.body.errors.monthly_payment_cents, /333\.33/);
});

test('preview calculates without saving', async () => {
  const response = await request('POST', '/loans/preview', { cookie: alice, body: mortgage() });
  assert.equal(response.status, 200);
  assert.equal(response.body.monthly_payment_cents, 60598);
  assert.equal(response.body.payment_count, 240);
  const list = await request('GET', '/loans', { cookie: alice });
  assert.equal(list.body.loans.length, 0);
});

test('a loan is created with its key figures and links', async () => {
  const response = await request('POST', '/loans', {
    cookie: alice, body: { ...mortgage(), linked_asset_id: assetId, payment_account_id: accountId },
  });
  assert.equal(response.status, 201);
  mortgageId = response.body.id;
  const { summary } = response.body;
  assert.equal(summary.monthly_payment_cents, 60598);
  assert.equal(summary.is_active, true);
  assert.ok(summary.remaining_cents < 10000000 && summary.remaining_cents > 9000000);
  assert.equal(summary.next_payment.date, addMonths(mortgage().start_date, 26));
  assert.equal(response.body.linked_asset_name, 'Flat');
  assert.equal(response.body.payment_account_name, 'Checking');

  const duplicate = await request('POST', '/loans', { cookie: alice, body: mortgage() });
  assert.equal(duplicate.status, 400);
  assert.ok(duplicate.body.errors.name);
});

test('the detail view contains the full schedule', async () => {
  const { status, body } = await request('GET', `/loans/${mortgageId}`, { cookie: alice });
  assert.equal(status, 200);
  assert.equal(body.schedule.length, 240);
  assert.equal(body.schedule.at(-1).balance_cents, 0);
  const schedule = await request('GET', `/loans/${mortgageId}/schedule`, { cookie: alice });
  assert.deepEqual(schedule.body, body.schedule);
});

test('extra repayments are validated, shorten the loan and can be removed', async () => {
  const { start_date: start } = mortgage();
  const early = await request('POST', `/loans/${mortgageId}/extra-payments`, {
    cookie: alice, body: { date: start, amount_cents: 100000 },
  });
  assert.equal(early.status, 400);
  assert.ok(early.body.errors.date);

  const future = await request('POST', `/loans/${mortgageId}/extra-payments`, {
    cookie: alice, body: { date: addMonths(today, 2), amount_cents: 100000 },
  });
  assert.equal(future.status, 400);

  const tooMuch = await request('POST', `/loans/${mortgageId}/extra-payments`, {
    cookie: alice, body: { date: addMonths(start, 12), amount_cents: 10000000 },
  });
  assert.equal(tooMuch.status, 400);
  assert.ok(tooMuch.body.errors.amount_cents);

  const added = await request('POST', `/loans/${mortgageId}/extra-payments`, {
    cookie: alice, body: { date: addMonths(start, 12), amount_cents: 1000000 },
  });
  assert.equal(added.status, 201);
  assert.equal(added.body.extra_payments.length, 1);
  assert.ok(added.body.summary.interest_saved_cents > 0);
  assert.ok(added.body.summary.end_date < added.body.summary.planned_end_date);

  // The payout cannot move behind a recorded extra repayment
  const moved = await request('PUT', `/loans/${mortgageId}`, {
    cookie: alice, body: { ...mortgage(), start_date: addMonths(start, 13) },
  });
  assert.equal(moved.status, 400);
  assert.ok(moved.body.errors.start_date);

  const paymentId = added.body.extra_payments[0].id;
  const removed = await request('DELETE', `/loans/${mortgageId}/extra-payments/${paymentId}`, { cookie: alice });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.summary.interest_saved_cents, 0);
  assert.equal((await request('DELETE', `/loans/${mortgageId}/extra-payments/${paymentId}`, { cookie: alice })).status, 404);
});

test('the list sums up debt and monthly payments of active loans', async () => {
  // A small consumer loan that starts next month does not count yet
  const future = await request('POST', '/loans', {
    cookie: alice,
    body: {
      name: 'New car', principal_cents: 1200000, interest_rate_pct: 6, start_date: addMonths(today, 1),
      term_months: 12, loan_type: 'fixed_principal', monthly_payment_cents: 99,
    },
  });
  assert.equal(future.status, 201);
  assert.equal(future.body.monthly_payment_cents, null); // own payment is ignored for fixed principal
  assert.equal(future.body.summary.remaining_cents, 0);

  const { body } = await request('GET', '/loans', { cookie: alice });
  assert.equal(body.loans.length, 2);
  assert.equal(body.active_count, 1);
  const mortgageLoan = body.loans.find((loan) => loan.id === mortgageId);
  assert.equal(body.total_remaining_cents, mortgageLoan.summary.remaining_cents);
  assert.equal(body.total_monthly_cents, 60598);
});

test('editing recalculates; deleting the linked asset keeps the loan', async () => {
  const edited = await request('PUT', `/loans/${mortgageId}`, {
    cookie: alice,
    body: { ...mortgage(), monthly_payment_cents: 100000, linked_asset_id: assetId, payment_account_id: accountId },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.summary.monthly_payment_cents, 100000);
  assert.ok(edited.body.summary.payment_count < 240);

  assert.equal((await request('DELETE', `/assets/${assetId}`, { cookie: alice })).status, 204);
  const after = await request('GET', `/loans/${mortgageId}`, { cookie: alice });
  assert.equal(after.body.linked_asset_id, null);
});

test('other users can neither see nor change the loans', async () => {
  const list = await request('GET', '/loans', { cookie: bob });
  assert.deepEqual(list.body.loans, []);
  assert.equal(list.body.total_remaining_cents, 0);
  for (const [method, url, body] of [
    ['GET', `/loans/${mortgageId}`],
    ['GET', `/loans/${mortgageId}/schedule`],
    ['PUT', `/loans/${mortgageId}`, mortgage()],
    ['DELETE', `/loans/${mortgageId}`],
    ['POST', `/loans/${mortgageId}/extra-payments`, { date: today, amount_cents: 100 }],
  ]) {
    assert.equal((await request(method, url, { cookie: bob, body })).status, 404, `${method} ${url}`);
  }
  // Bob cannot link Alice's account to his own loan either
  const foreign = await request('POST', '/loans', {
    cookie: bob, body: { ...mortgage(), payment_account_id: accountId },
  });
  assert.equal(foreign.status, 400);
  assert.ok(foreign.body.errors.payment_account_id);
});

test('deleting a loan removes it', async () => {
  assert.equal((await request('DELETE', `/loans/${mortgageId}`, { cookie: alice })).status, 204);
  assert.equal((await request('GET', `/loans/${mortgageId}`, { cookie: alice })).status, 404);
});
