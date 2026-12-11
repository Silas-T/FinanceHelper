function monthBuckets(from, to) {
  const months = new Map();
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  while (true) {
    const key = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0');
    if (key > to.slice(0, 7)) break;
    months.set(key, { month: key, income_cents: 0, expense_cents: 0 });
    month += 1;
    if (month === 13) {
      year += 1;
      month = 1;
    }
  }
  return months;
}

async function summariseTransactions(transactions, { from, to }) {
  const months = monthBuckets(from, to);
  const categories = { income: new Map(), expense: new Map() };
  const totals = { income_cents: 0, expense_cents: 0 };
  for await (const entry of transactions) {
    const totalKey = entry.kind + '_cents';
    totals[totalKey] += entry.amount_cents;
    months.get(entry.occurrence_date.slice(0, 7))[totalKey] += entry.amount_cents;

    const groups = categories[entry.kind];
    const id = entry.category_id;
    if (!groups.has(id)) {
      groups.set(id, {
        category_id: id,
        name: entry.category_name ?? 'Uncategorized',
        color: entry.category_color ?? '#64748b',
        total_cents: 0,
      });
    }
    groups.get(id).total_cents += entry.amount_cents;
  }

  const balance = totals.income_cents - totals.expense_cents;
  return {
    from,
    to,
    totals: {
      ...totals,
      balance_cents: balance,
      savings_rate_pct: totals.income_cents === 0 ? null : balance / totals.income_cents * 100,
    },
    months: [...months.values()],
    categories: Object.fromEntries(Object.entries(categories).map(([kind, groups]) => {
      const total = totals[kind + '_cents'];
      const data = [...groups.values()].map((category) => ({
        ...category,
        share_pct: category.total_cents / total * 100,
        average_monthly_cents: Math.round(category.total_cents / months.size),
      })).sort((a, b) => b.total_cents - a.total_cents || a.name.localeCompare(b.name));
      return [kind, data];
    })),
  };
}

module.exports = { summariseTransactions };
