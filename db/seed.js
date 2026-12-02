/**
 * db/seed.js
 * ----------
 * Default data every user sees (user_id = NULL):
 *   - predefined categories for income and expenses
 *   - predefined groups for assets
 * Users can additionally create their own categories/groups later.
 *
 * The comparison values (benchmark_spending) follow in a later milestone,
 * once the figures have been taken from the Destatis source.
 */

// comparison_key links an expense category to the comparison data.
const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Housing / Rent',          color: '#2563eb', comparison_key: 'housing' },
  { name: 'Utilities & Energy',      color: '#0891b2', comparison_key: 'energy' },
  { name: 'Groceries',               color: '#16a34a', comparison_key: 'food' },
  { name: 'Restaurants / Cafés',     color: '#ca8a04', comparison_key: 'restaurants' },
  { name: 'Transport',               color: '#9333ea', comparison_key: 'transport' },
  { name: 'Insurance',               color: '#475569', comparison_key: 'insurance' },
  { name: 'Phone / Internet',        color: '#0d9488', comparison_key: 'communication' },
  { name: 'Leisure & Culture',       color: '#db2777', comparison_key: 'leisure' },
  { name: 'Health',                  color: '#dc2626', comparison_key: 'health' },
  { name: 'Clothing',                color: '#ea580c', comparison_key: 'clothing' },
  { name: 'Education',               color: '#4f46e5', comparison_key: 'education' },
  { name: 'Subscriptions',           color: '#7c3aed', comparison_key: 'leisure' },
  { name: 'Holidays',                color: '#0284c7', comparison_key: 'leisure' },
  { name: 'Other',                   color: '#64748b', comparison_key: 'other' },
];

const DEFAULT_INCOME_CATEGORIES = [
  { name: 'Salary',                 color: '#16a34a' },
  { name: 'Side job',               color: '#65a30d' },
  { name: 'Investment income',      color: '#0891b2' },
  { name: 'Rental income',          color: '#2563eb' },
  { name: 'Child / social benefits', color: '#9333ea' },
  { name: 'Gifts',                  color: '#db2777' },
  { name: 'Other',                  color: '#64748b' },
];

// expected_return_pct = assumed yearly growth (changeable)
const DEFAULT_ASSET_GROUPS = [
  { name: 'Real estate',      color: '#2563eb', expected_return_pct: 2 },
  { name: 'Stocks / ETFs',    color: '#16a34a', expected_return_pct: 6 },
  { name: 'Precious metals',  color: '#ca8a04', expected_return_pct: 3 },
  { name: 'Crypto',           color: '#9333ea', expected_return_pct: 0 },
  { name: 'Bonds',            color: '#0891b2', expected_return_pct: 2.5 },
  { name: 'Cash / Savings',   color: '#64748b', expected_return_pct: 1.5 },
  { name: 'Other',            color: '#94a3b8', expected_return_pct: 0 },
];

/**
 * Inserts the default data – but only if none exists yet.
 * This makes it safe to call seed() on every server start.
 * @param {import('@libsql/client').Client} db
 */
async function seed(db) {
  const { rows } = await db.execute(
    'SELECT COUNT(*) AS n FROM categories WHERE user_id IS NULL'
  );
  if (Number(rows[0].n) > 0) return; // already seeded

  // All inserts as one transaction (batch) -> all or nothing
  const statements = [
    ...DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
      sql: 'INSERT INTO categories (user_id, kind, name, color, comparison_key) VALUES (NULL, ?, ?, ?, ?)',
      args: ['expense', c.name, c.color, c.comparison_key],
    })),
    ...DEFAULT_INCOME_CATEGORIES.map((c) => ({
      sql: 'INSERT INTO categories (user_id, kind, name, color) VALUES (NULL, ?, ?, ?)',
      args: ['income', c.name, c.color],
    })),
    ...DEFAULT_ASSET_GROUPS.map((g) => ({
      sql: 'INSERT INTO asset_groups (user_id, name, color, expected_return_pct) VALUES (NULL, ?, ?, ?)',
      args: [g.name, g.color, g.expected_return_pct],
    })),
  ];
  await db.batch(statements, 'write');
  console.log('[seed] Default categories and asset groups created');
}

module.exports = { seed };
