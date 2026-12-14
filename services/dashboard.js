/**
 * services/dashboard.js
 * ---------------------
 * Collects everything the dashboard shows in ONE object, so the page needs a
 * single request. It only combines existing building blocks:
 *   - services/balances.js      -> current account balances
 *   - services/transactions.js  -> transactions incl. expanded recurring dates
 *   - services/analysis.js      -> totals and category sums for a period
 *
 * All amounts are integer cents, all dates "YYYY-MM-DD".
 */
const db = require('../db/connection');
const { todayIso } = require('../middleware/validate');
const { getBalances } = require('./balances');
const { transactionsInPeriod } = require('./transactions');
const { summariseTransactions } = require('./analysis');

const RECENT_LIMIT = 5;        // "last 5 transactions"
const UPCOMING_DAYS = 30;      // recurring payments due in the next 30 days
const UPCOMING_LIMIT = 8;      // keep the list short on the dashboard
const TOP_CATEGORIES = 3;      // top 3 expense categories of the month
const TREND_MONTHS = 6;        // small income vs. expenses chart

/** Adds days to an ISO date (UTC, so no daylight-saving surprises). */
function addDays(iso, days) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** First day of the month that lies `monthsBack` months before `iso`. */
function monthStart(iso, monthsBack = 0) {
  const date = new Date(iso.slice(0, 7) + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() - monthsBack);
  return date.toISOString().slice(0, 10);
}

/** Only the fields the dashboard lists need (keeps the response small). */
function toListEntry(entry) {
  return {
    id: entry.id,
    kind: entry.kind,
    amount_cents: entry.amount_cents,
    description: entry.description,
    occurrence_date: entry.occurrence_date,
    is_recurring: entry.is_recurring,
    account_id: entry.account_id,
    account_name: entry.account_name,
    category_id: entry.category_id,
    category_name: entry.category_name ?? 'Uncategorized',
    category_color: entry.category_color ?? '#64748b',
  };
}

/** Active accounts with their balance today, plus the total. */
async function accountOverview(userId, today) {
  const { rows } = await db.execute({
    sql: `SELECT id, name, type, opening_balance_cents
            FROM accounts
           WHERE user_id = ? AND archived = 0
           ORDER BY name COLLATE NOCASE`,
    args: [userId],
  });
  const balances = await getBalances(userId, today);
  const accounts = rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    type: row.type,
    balance_cents: balances.get(Number(row.id)) ?? Number(row.opening_balance_cents),
  }));
  const total = accounts.reduce((sum, account) => sum + account.balance_cents, 0);
  return { accounts, total_balance_cents: total };
}

/** The newest transactions up to today (recurring ones by their due dates). */
async function recentTransactions(userId, today) {
  const { rows: [first] } = await db.execute({
    sql: "SELECT MIN(date) AS first_date FROM transactions WHERE user_id = ? AND kind IN ('income', 'expense')",
    args: [userId],
  });
  if (!first || !first.first_date || first.first_date > today) return [];

  const entries = [];
  for await (const entry of transactionsInPeriod(userId, { from: first.first_date, to: today })) {
    entries.push(entry);
  }
  entries.sort((a, b) => b.occurrence_date.localeCompare(a.occurrence_date) || b.id - a.id);
  return entries.slice(0, RECENT_LIMIT).map(toListEntry);
}

/** Recurring payments that fall due between today and today + 30 days. */
async function upcomingPayments(userId, today) {
  const period = { from: today, to: addDays(today, UPCOMING_DAYS) };
  const entries = [];
  for await (const entry of transactionsInPeriod(userId, period)) {
    if (entry.is_recurring) entries.push(entry);
  }
  entries.sort((a, b) => a.occurrence_date.localeCompare(b.occurrence_date) || a.id - b.id);
  return { ...period, payments: entries.slice(0, UPCOMING_LIMIT).map(toListEntry) };
}

/**
 * Builds the complete dashboard for one user.
 * @param {number} userId
 * @param {string} [today] "YYYY-MM-DD" (parameter so tests could fix the date)
 */
async function buildDashboard(userId, today = todayIso()) {
  const month = { from: monthStart(today), to: today };
  const trend = { from: monthStart(today, TREND_MONTHS - 1), to: today };

  const [accounts, monthSummary, trendSummary, recent, upcoming] = await Promise.all([
    accountOverview(userId, today),
    summariseTransactions(transactionsInPeriod(userId, month), month),
    summariseTransactions(transactionsInPeriod(userId, trend), trend),
    recentTransactions(userId, today),
    upcomingPayments(userId, today),
  ]);

  // Top 3 expense categories; the rest is summed up as "other".
  const expenses = monthSummary.categories.expense;
  const top = expenses.slice(0, TOP_CATEGORIES).map((category) => ({
    category_id: category.category_id,
    name: category.name,
    color: category.color,
    total_cents: category.total_cents,
    share_pct: category.share_pct,
  }));
  const otherCents = expenses.slice(TOP_CATEGORIES).reduce((sum, category) => sum + category.total_cents, 0);

  return {
    today,
    ...accounts,
    month: { ...month, ...monthSummary.totals },
    top_expense_categories: top,
    other_expense_cents: otherCents,
    trend: { ...trend, months: trendSummary.months },
    recent_transactions: recent,
    upcoming,
  };
}

module.exports = { buildDashboard, addDays, monthStart };
