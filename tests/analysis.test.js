const assert = require('node:assert/strict');
const { test } = require('node:test');
const { summariseTransactions } = require('../services/analysis');

const period = { from: '2024-12-15', to: '2025-02-20' };

test('summary includes zero months and computes category shares and monthly averages', async () => {
  const entries = [
    { occurrence_date: '2024-12-31', kind: 'income', amount_cents: 6000, category_id: 1, category_name: 'Salary' },
    { occurrence_date: '2024-12-31', kind: 'expense', amount_cents: 2000, category_id: 2, category_name: 'Food' },
    { occurrence_date: '2025-02-20', kind: 'expense', amount_cents: 1000, category_id: 2, category_name: 'Food' },
    { occurrence_date: '2025-02-20', kind: 'expense', amount_cents: 1000, category_id: null, category_name: null },
  ];
  const summary = await summariseTransactions(entries, period);
  assert.deepEqual(summary.months, [
    { month: '2024-12', income_cents: 6000, expense_cents: 2000 },
    { month: '2025-01', income_cents: 0, expense_cents: 0 },
    { month: '2025-02', income_cents: 0, expense_cents: 2000 },
  ]);
  assert.equal(summary.totals.income_cents, 6000);
  assert.equal(summary.totals.expense_cents, 4000);
  assert.equal(summary.totals.balance_cents, 2000);
  assert.equal(summary.totals.savings_rate_pct.toFixed(2), '33.33');
  const [food, uncategorized] = summary.categories.expense;
  assert.equal(food.share_pct, 75);
  assert.equal(food.average_monthly_cents, 1000);
  assert.equal(uncategorized.name, 'Uncategorized');
  assert.equal(uncategorized.average_monthly_cents, 333);
});

test('zero income produces an undefined savings rate and empty category groups', async () => {
  const summary = await summariseTransactions([], period);
  assert.equal(summary.totals.savings_rate_pct, null);
  assert.deepEqual(summary.categories, { income: [], expense: [] });
});
