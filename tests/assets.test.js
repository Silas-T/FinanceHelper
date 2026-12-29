/**
 * tests/assets.test.js
 * --------------------
 * API tests for asset groups (/api/asset-groups) and assets (/api/assets):
 * validation, value updates, totals, deleting and access protection.
 */
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { startTestServer, registerUser } = require('./helpers/testServer');
const { todayIso } = require('../middleware/validate');

let server;
let alice;
let bob;
let groups;          // Alice's groups (defaults)
let realEstate;      // id of the default group "Real estate"
let flatId;
const today = todayIso();
const request = (...args) => server.request(...args);

const validFlat = () => ({
  name: 'Flat Berlin',
  group_id: realEstate,
  purchase_date: '2020-03-15',
  purchase_price_cents: 30000000,
  notes: 'Two rooms',
});

before(async () => {
  server = await startTestServer();
  alice = await registerUser(request, 'assets-alice@example.com');
  bob = await registerUser(request, 'assets-bob@example.com');
  groups = (await request('GET', '/asset-groups', { cookie: alice })).body;
  realEstate = groups.find((group) => group.name === 'Real estate').id;
});

after(() => server.stop());

test('asset routes require login', async () => {
  assert.equal((await request('GET', '/assets')).status, 401);
  assert.equal((await request('GET', '/asset-groups')).status, 401);
});

test('default asset groups are listed with their expected return, "Other" last', () => {
  assert.equal(groups.length, 7);
  assert.ok(groups.every((group) => group.is_default));
  assert.equal(groups.at(-1).name, 'Other');
  assert.equal(groups.find((group) => group.name === 'Stocks / ETFs').expected_return_pct, 6);
});

test('own asset groups are validated, unique and private', async () => {
  const invalid = await request('POST', '/asset-groups', {
    cookie: alice, body: { name: 'X', color: 'blue', expected_return_pct: 80 },
  });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.body.errors.name && invalid.body.errors.color && invalid.body.errors.expected_return_pct);

  const duplicate = await request('POST', '/asset-groups', { cookie: alice, body: { name: 'real ESTATE' } });
  assert.equal(duplicate.status, 400);

  const created = await request('POST', '/asset-groups', {
    cookie: alice, body: { name: 'Watches', color: '#aa5500', expected_return_pct: 4.5 },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.is_default, false);
  assert.equal(created.body.expected_return_pct, 4.5);

  // Bob neither sees nor changes Alice's group, and defaults cannot be changed
  const bobGroups = (await request('GET', '/asset-groups', { cookie: bob })).body;
  assert.ok(!bobGroups.some((group) => group.id === created.body.id));
  assert.equal((await request('PUT', `/asset-groups/${created.body.id}`, {
    cookie: bob, body: { name: 'Mine now' },
  })).status, 404);
  assert.equal((await request('PUT', `/asset-groups/${realEstate}`, {
    cookie: alice, body: { name: 'Houses' },
  })).status, 404);

  const renamed = await request('PUT', `/asset-groups/${created.body.id}`, {
    cookie: alice, body: { name: 'Luxury watches', color: '#aa5500', expected_return_pct: 3 },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, 'Luxury watches');
});

test('creating an asset validates every field', async () => {
  const response = await request('POST', '/assets', {
    cookie: alice,
    body: { name: '', group_id: 99999, purchase_date: '2999-01-01', purchase_price_cents: -5, notes: 'x'.repeat(501) },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(Object.keys(response.body.errors).sort(),
    ['group_id', 'name', 'notes', 'purchase_date', 'purchase_price_cents']);

  // A group of another user is not allowed either
  const bobGroup = await request('POST', '/asset-groups', { cookie: bob, body: { name: 'Bob stuff' } });
  const foreign = await request('POST', '/assets', {
    cookie: alice, body: { ...validFlat(), group_id: bobGroup.body.id },
  });
  assert.equal(foreign.status, 400);
  assert.ok(foreign.body.errors.group_id);
});

test('an asset without valuations is worth its purchase price', async () => {
  const created = await request('POST', '/assets', { cookie: alice, body: validFlat() });
  assert.equal(created.status, 201);
  flatId = created.body.id;
  assert.equal(created.body.current_value_cents, 30000000);
  assert.equal(created.body.value_source, 'purchase');
  assert.equal(created.body.gain_cents, 0);
  assert.equal(created.body.group_name, 'Real estate');

  const duplicate = await request('POST', '/assets', { cookie: alice, body: validFlat() });
  assert.equal(duplicate.status, 400);
  assert.ok(duplicate.body.errors.name);
});

test('value updates: latest value counts, same day replaces, not before purchase', async () => {
  const early = await request('POST', `/assets/${flatId}/valuations`, {
    cookie: alice, body: { date: '2019-01-01', value_cents: 1 },
  });
  assert.equal(early.status, 400);
  assert.ok(early.body.errors.date);

  await request('POST', `/assets/${flatId}/valuations`, {
    cookie: alice, body: { date: '2022-01-01', value_cents: 34000000 },
  });
  const latest = await request('POST', `/assets/${flatId}/valuations`, {
    cookie: alice, body: { date: '2024-06-30', value_cents: 36000000 },
  });
  assert.equal(latest.status, 201);
  assert.equal(latest.body.current_value_cents, 36000000);
  assert.equal(latest.body.value_date, '2024-06-30');
  assert.equal(latest.body.gain_cents, 6000000);
  assert.equal(latest.body.gain_pct, 20);

  // Correcting the same day replaces the value instead of adding a second one
  const corrected = await request('POST', `/assets/${flatId}/valuations`, {
    cookie: alice, body: { date: '2024-06-30', value_cents: 36500000 },
  });
  assert.equal(corrected.body.valuations.length, 2);
  assert.equal(corrected.body.current_value_cents, 36500000);

  // The purchase date cannot move behind the first recorded value
  const moved = await request('PUT', `/assets/${flatId}`, {
    cookie: alice, body: { ...validFlat(), purchase_date: '2023-01-01' },
  });
  assert.equal(moved.status, 400);
  assert.ok(moved.body.errors.purchase_date);
});

test('a current value given at creation is stored as today\'s valuation', async () => {
  const gold = groups.find((group) => group.name === 'Precious metals').id;
  const created = await request('POST', '/assets', {
    cookie: alice,
    body: {
      name: 'Gold coins', group_id: gold, purchase_date: '2021-05-01',
      purchase_price_cents: 200000, current_value_cents: 260000,
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.current_value_cents, 260000);
  assert.deepEqual(created.body.valuations.map((v) => v.date), [today]);
});

test('the list contains totals and the value per group', async () => {
  const { status, body } = await request('GET', '/assets', { cookie: alice });
  assert.equal(status, 200);
  assert.equal(body.assets.length, 2);
  assert.equal(body.total_value_cents, 36500000 + 260000);
  assert.equal(body.total_purchase_cents, 30000000 + 200000);
  assert.equal(body.gain_cents, 6500000 + 60000);
  assert.deepEqual(body.groups.map((group) => [group.name, group.value_cents]),
    [['Real estate', 36500000], ['Precious metals', 260000]]);
  const shares = body.groups.reduce((sum, group) => sum + group.share_pct, 0);
  assert.ok(Math.abs(shares - 100) < 1e-9);
});

test('other users can neither see nor change the assets', async () => {
  const list = await request('GET', '/assets', { cookie: bob });
  assert.deepEqual(list.body.assets, []);
  assert.equal(list.body.total_value_cents, 0);
  for (const [method, url, body] of [
    ['GET', `/assets/${flatId}`],
    ['PUT', `/assets/${flatId}`, validFlat()],
    ['DELETE', `/assets/${flatId}`],
    ['GET', `/assets/${flatId}/valuations`],
    ['POST', `/assets/${flatId}/valuations`, { date: '2025-01-01', value_cents: 1 }],
  ]) {
    assert.equal((await request(method, url, { cookie: bob, body })).status, 404, `${method} ${url}`);
  }
});

test('deleting a valuation falls back to the previous value', async () => {
  const { body: flat } = await request('GET', `/assets/${flatId}`, { cookie: alice });
  const newest = flat.valuations.at(-1);
  const response = await request('DELETE', `/assets/${flatId}/valuations/${newest.id}`, { cookie: alice });
  assert.equal(response.status, 200);
  assert.equal(response.body.current_value_cents, 34000000);
  const again = await request('DELETE', `/assets/${flatId}/valuations/${newest.id}`, { cookie: alice });
  assert.equal(again.status, 404);
});

test('groups in use cannot be deleted; assets and their values can', async () => {
  const watches = (await request('GET', '/asset-groups', { cookie: alice })).body
    .find((group) => group.name === 'Luxury watches');
  const watch = await request('POST', '/assets', {
    cookie: alice,
    body: { name: 'Chronograph', group_id: watches.id, purchase_date: '2024-01-01', purchase_price_cents: 450000 },
  });
  assert.equal(watch.status, 201);

  const blocked = await request('DELETE', `/asset-groups/${watches.id}`, { cookie: alice });
  assert.equal(blocked.status, 409);

  assert.equal((await request('DELETE', `/assets/${watch.body.id}`, { cookie: alice })).status, 204);
  assert.equal((await request('GET', `/assets/${watch.body.id}`, { cookie: alice })).status, 404);
  assert.equal((await request('DELETE', `/asset-groups/${watches.id}`, { cookie: alice })).status, 204);

  assert.equal((await request('DELETE', `/assets/${flatId}`, { cookie: alice })).status, 204);
  assert.equal((await request('GET', `/assets/${flatId}/valuations`, { cookie: alice })).status, 404);
});
