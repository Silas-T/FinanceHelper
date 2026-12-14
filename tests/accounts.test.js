/**
 * tests/accounts.test.js
 * ----------------------
 * API tests for /api/accounts (F3) incl. the balance calculation.
 *
 * The transactions API (F4) does not exist yet, so the balance test writes
 * transaction rows directly into the temporary test database.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('@libsql/client');
const { startTestServer, registerUser } = require('./helpers/testServer');

let server;
let alice;
let bob;
const request = (...args) => server.request(...args);

const validAccount = {
  name: 'Main account',
  type: 'checking',
  bank_name: 'Sparkasse',
  iban_last4: '1234',
  opening_balance_cents: 150000, // €1,500.00
  opening_date: '2026-01-01',
};

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'alice@example.com', 'Alice');
  bob = await registerUser(request, 'bob@example.com', 'Bob');
});

after(() => server.stop());

test('accounts require login', async () => {
  assert.equal((await request('GET', '/accounts')).status, 401);
});

test('account types are available for the form', async () => {
  const res = await request('GET', '/accounts/types', { cookie: alice });
  assert.equal(res.status, 200);
  assert.ok(res.body.some((t) => t.value === 'checking'));
});

test('empty or invalid input returns an error per field', async () => {
  const res = await request('POST', '/accounts', {
    cookie: alice,
    body: {
      name: '',
      type: 'bitcoin',
      iban_last4: '12a',
      opening_balance_cents: 12.5, // not whole cents
      opening_date: '2026-02-30',  // does not exist
    },
  });
  assert.equal(res.status, 400);
  for (const field of ['name', 'type', 'iban_last4', 'opening_balance_cents', 'opening_date']) {
    assert.ok(res.body.errors[field], `error for ${field}`);
  }

  const future = await request('POST', '/accounts', {
    cookie: alice,
    body: { ...validAccount, opening_date: '2999-01-01' },
  });
  assert.ok(future.body.errors.opening_date);
});

let aliceAccountId;

test('creating an account returns it with its balance', async () => {
  const res = await request('POST', '/accounts', { cookie: alice, body: validAccount });
  assert.equal(res.status, 201);
  assert.equal(res.body.name, 'Main account');
  assert.equal(res.body.balance_cents, 150000);
  assert.equal(res.body.archived, false);
  aliceAccountId = res.body.id;

  // Negative opening balance (overdrawn) is allowed, bank name is optional
  const overdrawn = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Credit line', type: 'other', opening_balance_cents: -5000, opening_date: '2026-01-01' },
  });
  assert.equal(overdrawn.status, 201);
  assert.equal(overdrawn.body.bank_name, null);
});

test('account names must be unique per user, ignoring case', async () => {
  const res = await request('POST', '/accounts', {
    cookie: alice,
    body: { ...validAccount, name: 'MAIN ACCOUNT' },
  });
  assert.equal(res.status, 400);
  assert.ok(res.body.errors.name);
});

test('other users can neither see nor change the account', async () => {
  const list = await request('GET', '/accounts', { cookie: bob });
  assert.deepEqual(list.body, []);

  const own = await request('GET', `/accounts/${aliceAccountId}`, { cookie: alice });
  assert.equal(own.status, 200);
  assert.equal(own.body.id, aliceAccountId);
  const single = await request('GET', `/accounts/${aliceAccountId}`, { cookie: bob });
  assert.equal(single.status, 404);

  const update = await request('PUT', `/accounts/${aliceAccountId}`, { cookie: bob, body: validAccount });
  assert.equal(update.status, 404);
  const remove = await request('DELETE', `/accounts/${aliceAccountId}`, { cookie: bob });
  assert.equal(remove.status, 404);
  const nonsense = await request('DELETE', '/accounts/abc', { cookie: bob });
  assert.equal(nonsense.status, 404);
});

test('updating keeps the id and re-validates', async () => {
  const res = await request('PUT', `/accounts/${aliceAccountId}`, {
    cookie: alice,
    body: { ...validAccount, name: 'Giro', opening_balance_cents: 100000 },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.id, aliceAccountId);
  assert.equal(res.body.name, 'Giro');
  assert.equal(res.body.balance_cents, 100000);
});

test('balance includes income, expenses and transfers since the opening date', async () => {
  // Second account as transfer target
  const savings = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Savings', type: 'savings', opening_balance_cents: 0, opening_date: '2026-01-01' },
  });
  const savingsId = savings.body.id;

  // Write transactions directly into the test database
  const db = createClient({ url: server.dbUrl });
  const { rows } = await db.execute("SELECT id FROM users WHERE email = 'alice@example.com'");
  const userId = Number(rows[0].id);
  const insert = (accountId, kind, cents, date, target = null) =>
    db.execute({
      sql: `INSERT INTO transactions (user_id, account_id, kind, amount_cents, date, target_account_id)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [userId, accountId, kind, cents, date, target],
    });
  await insert(aliceAccountId, 'income', 300000, '2026-02-01');            // +3,000
  await insert(aliceAccountId, 'expense', 120000, '2026-02-03');           // −1,200
  await insert(aliceAccountId, 'transfer', 50000, '2026-02-05', savingsId); // −500 / +500
  await insert(aliceAccountId, 'expense', 99999, '2025-12-31');            // before opening: ignored
  await insert(aliceAccountId, 'expense', 10000, '2999-01-01');            // future: not yet counted
  db.close();

  const list = await request('GET', '/accounts', { cookie: alice });
  const giro = list.body.find((a) => a.id === aliceAccountId);
  const sav = list.body.find((a) => a.id === savingsId);
  assert.equal(giro.balance_cents, 100000 + 300000 - 120000 - 50000);
  assert.equal(sav.balance_cents, 50000);
  assert.equal(giro.transaction_count, 5);
});

test('accounts with transactions cannot be deleted, but archived and restored', async () => {
  const del = await request('DELETE', `/accounts/${aliceAccountId}`, { cookie: alice });
  assert.equal(del.status, 409);

  const archived = await request('PATCH', `/accounts/${aliceAccountId}`, {
    cookie: alice,
    body: { archived: true },
  });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.archived, true);

  // Archived accounts are hidden by default
  const visible = await request('GET', '/accounts', { cookie: alice });
  assert.ok(!visible.body.some((a) => a.id === aliceAccountId));
  const all = await request('GET', '/accounts?include_archived=true', { cookie: alice });
  assert.ok(all.body.some((a) => a.id === aliceAccountId));

  const invalid = await request('PATCH', `/accounts/${aliceAccountId}`, {
    cookie: alice,
    body: { archived: 'yes' },
  });
  assert.equal(invalid.status, 400);

  const restored = await request('PATCH', `/accounts/${aliceAccountId}`, {
    cookie: alice,
    body: { archived: false },
  });
  assert.equal(restored.body.archived, false);
});

test('accounts without transactions can be deleted', async () => {
  const created = await request('POST', '/accounts', {
    cookie: alice,
    body: { name: 'Temporary', type: 'cash', opening_balance_cents: 0, opening_date: '2026-01-01' },
  });
  const del = await request('DELETE', `/accounts/${created.body.id}`, { cookie: alice });
  assert.equal(del.status, 204);
  const again = await request('DELETE', `/accounts/${created.body.id}`, { cookie: alice });
  assert.equal(again.status, 404);
});
