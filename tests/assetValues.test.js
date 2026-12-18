/**
 * tests/assetValues.test.js
 * -------------------------
 * Unit tests for valueAt(): which value an asset has at a given date.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { valueAt } = require('../services/assetValues');

const flat = { purchase_date: '2020-03-15', purchase_price_cents: 30000000 };
const valuations = [
  { date: '2022-01-01', value_cents: 34000000 },
  { date: '2024-06-30', value_cents: 36500000 },
];

test('before the purchase the asset is worth nothing', () => {
  assert.deepEqual(valueAt(flat, valuations, '2020-03-14'),
    { value_cents: 0, value_date: null, source: 'not_owned' });
});

test('without a valuation the purchase price counts', () => {
  assert.deepEqual(valueAt(flat, valuations, '2020-03-15'),
    { value_cents: 30000000, value_date: '2020-03-15', source: 'purchase' });
  assert.equal(valueAt(flat, [], '2030-01-01').value_cents, 30000000);
});

test('the latest valuation on or before the date counts', () => {
  assert.equal(valueAt(flat, valuations, '2022-01-01').value_cents, 34000000);
  assert.equal(valueAt(flat, valuations, '2024-06-29').value_cents, 34000000);
  assert.deepEqual(valueAt(flat, valuations, '2026-12-01'),
    { value_cents: 36500000, value_date: '2024-06-30', source: 'valuation' });
});

test('a value of zero is a real value, not "missing"', () => {
  const shares = { purchase_date: '2021-01-01', purchase_price_cents: 500000 };
  assert.equal(valueAt(shares, [{ date: '2023-01-01', value_cents: 0 }], '2024-01-01').value_cents, 0);
});
