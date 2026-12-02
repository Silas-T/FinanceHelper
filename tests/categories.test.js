/**
 * tests/categories.test.js
 * ------------------------
 * API tests for /api/categories (F2).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, registerUser } = require('./helpers/testServer');

let server;
let alice; // login cookie of user 1
let bob;   // login cookie of user 2
const request = (...args) => server.request(...args);

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'alice@example.com', 'Alice');
  bob = await registerUser(request, 'bob@example.com', 'Bob');
});

after(() => server.stop());

test('categories require login', async () => {
  const res = await request('GET', '/categories');
  assert.equal(res.status, 401);
});

test('lists the default categories, filtered by kind', async () => {
  const expenses = await request('GET', '/categories?kind=expense', { cookie: alice });
  assert.equal(expenses.status, 200);
  assert.equal(expenses.body.length, 14);
  assert.ok(expenses.body.every((c) => c.kind === 'expense' && c.is_default));
  // "Other" is the fallback and therefore listed last
  assert.equal(expenses.body.at(-1).name, 'Other');

  const income = await request('GET', '/categories?kind=income', { cookie: alice });
  assert.equal(income.body.length, 7);

  const invalid = await request('GET', '/categories?kind=foo', { cookie: alice });
  assert.equal(invalid.status, 400);
});

test('creating a category validates the input', async () => {
  const res = await request('POST', '/categories', {
    cookie: alice,
    body: { kind: 'savings', name: 'x', color: 'red' },
  });
  assert.equal(res.status, 400);
  assert.ok(res.body.errors.kind);
  assert.ok(res.body.errors.name);
  assert.ok(res.body.errors.color);
});

test('names must be unique per kind (also against defaults, ignoring case)', async () => {
  const clash = await request('POST', '/categories', {
    cookie: alice,
    body: { kind: 'expense', name: 'groceries' },
  });
  assert.equal(clash.status, 400);
  assert.ok(clash.body.errors.name);
});

test('own categories are created and only visible to their owner', async () => {
  const created = await request('POST', '/categories', {
    cookie: alice,
    body: { kind: 'expense', name: '  Pets ', color: '#ff8800' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, 'Pets'); // trimmed
  assert.equal(created.body.is_default, false);

  const aliceList = await request('GET', '/categories?kind=expense', { cookie: alice });
  assert.ok(aliceList.body.some((c) => c.name === 'Pets'));

  const bobList = await request('GET', '/categories?kind=expense', { cookie: bob });
  assert.ok(!bobList.body.some((c) => c.name === 'Pets'));

  // Bob may still create his own "Pets" category
  const bobPets = await request('POST', '/categories', {
    cookie: bob,
    body: { kind: 'expense', name: 'Pets' },
  });
  assert.equal(bobPets.status, 201);
  assert.equal(bobPets.body.color, '#64748b'); // default colour
});
