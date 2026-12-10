const assert = require('node:assert/strict');
const { test } = require('node:test');
const { occurrenceDates, nextOccurrence, monthlyAmount } = require('../services/recurrence');

function expand(date, interval, from, to, options = {}) {
  return [...occurrenceDates({ date, interval, ...options }, from, to)];
}

test('Monthly recurrence Test: Edge Case February and Leap Year', () => {
  assert.deepEqual(expand('2025-01-31', 'monthly', '2025-01-01', '2025-04-30'),
    ['2025-01-31', '2025-02-28', '2025-03-31', '2025-04-30']);
  assert.deepEqual(expand('2024-01-31', 'monthly', '2024-02-01', '2024-03-31'),
    ['2024-02-29', '2024-03-31']);
});

test('Quarterly recurrence Test: standard and with rule interval_count', () => {
  assert.deepEqual(expand('2025-01-31', 'quarterly', '2025-03-01', '2025-12-31'),
    ['2025-04-30', '2025-07-31', '2025-10-31']);
  assert.deepEqual(expand('2025-01-31', 'quarterly', '2025-03-01', '2026-03-01', { interval_count: 2 }),
    ['2025-07-31', '2026-01-31']);
});

test('Yearly recurrence Test: Edge case Leap Years', () => {
  assert.deepEqual(expand('2024-02-29', 'yearly', '2027-01-01', '2028-03-01'),
    ['2027-02-28', '2028-02-29']);
});

test('Weekly recurrence stays on Sundays across the spring clock change', () => {
  assert.deepEqual(expand('2025-03-23', 'weekly', '2025-03-26', '2025-04-06'),
    ['2025-03-30', '2025-04-06']);
});

test('bounds are inclusive and series outside the window yield no dates', () => {
  assert.deepEqual(expand('2025-01-01', 'monthly', '2025-02-01', '2025-04-01', { end_date: '2025-03-01' }),
    ['2025-02-01', '2025-03-01']);
  assert.deepEqual(expand('2025-01-01', 'monthly', '2024-01-01', '2024-12-31'), 
    []);
  assert.deepEqual(expand('2025-01-01', 'monthly', '2025-02-01', '2025-03-01', { end_date: '2025-01-01' }), 
    []);
  assert.deepEqual(expand('2025-01-01', 'monthly', '2025-01-01', '2025-01-01', { end_date: '2025-01-01',}),
    ['2025-01-01']);
});

test('Next due date skips past occurrences and returns null after a series ends', () => {
  const rule = { date: '2025-01-31', interval: 'monthly', end_date: '2025-03-01' };
  assert.equal(nextOccurrence(rule, '2025-02-28'), '2025-02-28');
  assert.equal(nextOccurrence(rule, '2025-03-01'), null);
});

test('monthly amount converts other frequencies to a rounded monthly estimate', () => {
  assert.equal(monthlyAmount({ interval: 'monthly', interval_count: 2, amount_cents: 50001 }), 25001);
  assert.equal(monthlyAmount({ interval: 'quarterly', interval_count: 1, amount_cents: 60000 }), 20000);
  assert.equal(monthlyAmount({ interval: 'yearly', interval_count: 1, amount_cents: 120000 }), 10000);
  assert.equal(monthlyAmount({ interval: 'weekly', interval_count: 1, amount_cents: 700 }), 3044);
});
