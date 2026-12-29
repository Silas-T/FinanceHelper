/**
 * tests/loanCalc.test.js
 * ----------------------
 * Unit tests for services/loanCalc.js with well-known example values.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  addMonths, annuityPayment, schedule, remainingAt, summarise,
} = require('../services/loanCalc');

// Classic example: 100,000 € at 4 % for 20 years -> 605.98 € per month
const mortgage = {
  principal_cents: 10000000,
  interest_rate_pct: 4,
  start_date: '2025-01-15',
  term_months: 240,
  loan_type: 'annuity',
  monthly_payment_cents: null,
};

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

test('addMonths keeps the day and caps it at the end of short months', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29'); // leap year
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15');
});

test('annuity payment matches the textbook value', () => {
  assert.equal(annuityPayment(10000000, 4, 240), 60598);
  assert.equal(annuityPayment(1000000, 0, 10), 100000); // no interest: just divided
});

test('annuity schedule: constant payment, debt reaches exactly 0 after the term', () => {
  const rows = schedule(mortgage);
  assert.equal(rows.length, 240);
  assert.equal(rows[0].date, '2025-02-15');
  assert.equal(rows[0].interest_cents, 33333);                 // 100,000 € × 4 % / 12
  assert.equal(rows[0].principal_cents, 60598 - 33333);
  assert.ok(rows.slice(0, -1).every((row) => row.payment_cents === 60598));
  assert.equal(rows.at(-1).balance_cents, 0);
  assert.equal(sum(rows, 'principal_cents'), 10000000);       // everything is repaid, not a cent more
  // Interest over 20 years is about 45,435 € (small differences from rounding per month)
  assert.ok(Math.abs(sum(rows, 'interest_cents') - 4543520) < 200);
});

test('fixed principal: same repayment every month, falling payments', () => {
  const rows = schedule({
    principal_cents: 1200000, interest_rate_pct: 6, start_date: '2026-01-01', term_months: 12,
    loan_type: 'fixed_principal',
  });
  assert.equal(rows.length, 12);
  assert.ok(rows.every((row) => row.principal_cents === 100000));
  assert.equal(rows[0].payment_cents, 106000);  // 1,000 € + 60 € interest
  assert.equal(rows.at(-1).payment_cents, 100500); // 1,000 € + 5 € interest
  assert.equal(sum(rows, 'interest_cents'), 39000);
});

test('an extra repayment shortens the loan and saves interest', () => {
  const extras = [{ date: '2030-01-10', amount_cents: 1000000 }]; // 10,000 € after 5 years
  const rows = schedule(mortgage, extras);
  const booked = rows.find((row) => row.extra_cents > 0);
  assert.equal(booked.date, '2030-01-15');      // with the next regular payment
  assert.equal(booked.extra_cents, 1000000);
  assert.ok(rows.length < 240);
  assert.equal(rows.at(-1).balance_cents, 0);
  assert.equal(sum(rows, 'principal_cents') + sum(rows, 'extra_cents'), 10000000);

  const summary = summarise(mortgage, extras, '2026-12-01');
  assert.ok(summary.interest_saved_cents > 0);
  assert.equal(summary.payment_count, rows.length);
  assert.equal(summary.planned_end_date, '2045-01-15');
  assert.ok(summary.end_date < summary.planned_end_date);
});

test('an extra repayment is capped at the remaining debt', () => {
  const rows = schedule(mortgage, [{ date: '2025-02-15', amount_cents: 99999999 }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].balance_cents, 0);
  assert.equal(rows[0].principal_cents + rows[0].extra_cents, 10000000);
});

test('a higher own payment ends the loan earlier', () => {
  const rows = schedule({ ...mortgage, monthly_payment_cents: 100000 });
  assert.ok(rows.length < 240);
  assert.equal(rows.at(-1).balance_cents, 0);
});

test('remaining debt: 0 before the payout, full amount until the first payment', () => {
  const rows = schedule(mortgage);
  assert.equal(remainingAt(mortgage, rows, '2025-01-14'), 0);
  assert.equal(remainingAt(mortgage, rows, '2025-01-15'), 10000000);
  assert.equal(remainingAt(mortgage, rows, '2025-02-14'), 10000000);
  assert.equal(remainingAt(mortgage, rows, '2025-02-15'), rows[0].balance_cents);
  assert.equal(remainingAt(mortgage, rows, '2099-01-01'), 0);
});

test('summary at a date splits paid and remaining interest', () => {
  const summary = summarise(mortgage, [], '2026-01-15'); // 12 payments made
  const rows = schedule(mortgage);
  assert.equal(summary.monthly_payment_cents, 60598);
  assert.equal(summary.remaining_cents, rows[11].balance_cents);
  assert.equal(summary.interest_paid_cents, sum(rows.slice(0, 12), 'interest_cents'));
  assert.equal(summary.interest_paid_cents + summary.interest_remaining_cents, summary.total_interest_cents);
  assert.equal(summary.next_payment.date, '2026-02-15');
  assert.equal(summary.is_active, true);
  assert.ok(summary.progress_pct > 3 && summary.progress_pct < 4);

  const before = summarise(mortgage, [], '2024-12-01');
  assert.equal(before.remaining_cents, 0);
  assert.equal(before.is_active, false);
  assert.equal(before.is_paid_off, false);
  assert.equal(summarise(mortgage, [], '2046-01-01').is_paid_off, true);
});
