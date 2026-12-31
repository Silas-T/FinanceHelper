/**
 * routes/wealth.js
 * ----------------
 * Net worth history and forecast – mounted under /api/wealth.
 * All routes require login and only use the user's own data.
 *
 *   GET /api/wealth/history?from=YYYY-MM-DD&to=YYYY-MM-DD
 *       net worth and its parts (accounts, asset groups, loans) at the start,
 *       at every month end and at the end of the period.
 *       Without `from`, or with a `from` before the first account, asset or loan,
 *       the history starts with that first date.
 *
 *   GET /api/wealth/forecast?years=10&monthly_savings_cents=…&savings_return_pct=0
 *                           &spread_pct=2&loan_payments_in_expenses=true&return_<groupId>=…
 *       forecast per month for the three scenarios plus one row per year.
 *       Every parameter is optional; the defaults come from the user's data
 *       (savings from recurring and one-off bookings, returns from the groups).
 *
 * The calculations are in services/wealthCalc.js and services/forecast.js.
 */
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const {
  isValidIsoDate, todayIso, hasErrors, sendValidationErrors,
} = require('../middleware/validate');
const {
  historyDates, loadWealthData, earliestDate, groupsOf, netWorthSeries, savingsBaseline,
} = require('../services/wealthCalc');
const { forecast, yearlyRows } = require('../services/forecast');
const { addMonths, remainingAt } = require('../services/loanCalc');

const router = express.Router();
router.use(requireAuth);

const MAX_HISTORY_YEARS = 50;
const MAX_FORECAST_YEARS = 30;
const RETURN_LIMIT = 50; // ± % per year

/** Query value -> number ("3,5" and "3.5" both work); missing -> undefined; invalid -> NaN */
function queryNumber(value) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') return NaN;
  return Number(value.trim().replace(',', '.'));
}

// ---------- History ----------

router.get('/history', async (req, res, next) => {
  try {
    const today = todayIso();
    const data = await loadWealthData(req.userId);
    const first = earliestDate(data);
    const to = req.query.to || today;
    const errors = {};

    if (!isValidIsoDate(to)) errors.to = 'Please enter a valid end date.';
    else if (to > today) errors.to = 'The history ends today at the latest – see the forecast for the future.';
    let from = req.query.from;
    if (from === undefined || from === '') from = first && first < to ? first : addMonths(to, -12);
    if (!isValidIsoDate(from)) errors.from = 'Please enter a valid start date.';
    else if (!errors.to && from > to) errors.from = 'The start date must be before the end date.';
    else if (!errors.to && from < addMonths(to, -12 * MAX_HISTORY_YEARS)) {
      errors.from = `The period can be at most ${MAX_HISTORY_YEARS} years.`;
    }
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    // Nothing is known before the first account, asset or loan: start there
    const startsAtFirst = Boolean(first && from < first && first <= to);
    if (startsAtFirst) from = first;

    const points = netWorthSeries(data, historyDates(from, to));
    const start = points[0];
    const end = points.at(-1);
    const change = end.net_cents - start.net_cents;
    res.json({
      from,
      to,
      first_date: first,
      starts_at_first_date: startsAtFirst,
      groups: groupsOf(data.assets).map(({ id, name, color }) => ({ id, name, color })),
      points,
      change: {
        net_cents: change,
        // Percentage only makes sense when the start was positive
        net_pct: start.net_cents > 0 ? (change / start.net_cents) * 100 : null,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Forecast ----------

router.get('/forecast', async (req, res, next) => {
  try {
    const today = todayIso();
    const data = await loadWealthData(req.userId);
    const [now] = netWorthSeries(data, [today]);
    const baseline = savingsBaseline(data, today);
    const groups = groupsOf(data.assets);
    const query = req.query;
    const errors = {};

    const years = queryNumber(query.years) ?? 10;
    if (!Number.isInteger(years) || years < 1 || years > MAX_FORECAST_YEARS) {
      errors.years = `Please choose between 1 and ${MAX_FORECAST_YEARS} years.`;
    }
    const savings = queryNumber(query.monthly_savings_cents) ?? baseline.monthly_savings_cents;
    if (!Number.isInteger(savings) || Math.abs(savings) > 1e10) {
      errors.monthly_savings_cents = 'Please enter a valid monthly amount (it may be negative).';
    }
    const savingsReturn = queryNumber(query.savings_return_pct) ?? 0;
    if (!Number.isFinite(savingsReturn) || Math.abs(savingsReturn) > RETURN_LIMIT) {
      errors.savings_return_pct = `Please enter a return between −${RETURN_LIMIT} and ${RETURN_LIMIT} %.`;
    }
    const spread = queryNumber(query.spread_pct) ?? 2;
    if (!Number.isFinite(spread) || spread < 0 || spread > 10) {
      errors.spread_pct = 'Please enter a difference between 0 and 10 percentage points.';
    }
    const inExpensesText = query.loan_payments_in_expenses ?? 'true';
    if (inExpensesText !== 'true' && inExpensesText !== 'false') {
      errors.loan_payments_in_expenses = 'Please answer with true or false.';
    }

    // Own expected return per group: return_<groupId>=3.5 (only for groups the user has assets in)
    const returns = new Map(groups.map((group) => [group.id, group.expected_return_pct]));
    for (const [key, value] of Object.entries(query)) {
      const match = /^return_(\d+)$/.exec(key);
      if (!match) continue;
      const id = Number(match[1]);
      const pct = queryNumber(value);
      if (!returns.has(id)) errors[key] = 'You have no assets in this group.';
      else if (!Number.isFinite(pct) || Math.abs(pct) > RETURN_LIMIT) {
        errors[key] = `Please enter a return between −${RETURN_LIMIT} and ${RETURN_LIMIT} %.`;
      } else if (pct !== undefined) returns.set(id, pct);
    }
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const groupInput = groups.map((group) => ({
      ...group,
      value_cents: now.groups[group.id] ?? 0,
      return_pct: returns.get(group.id),
    }));
    const scenarios = forecast({
      start: today,
      years,
      accounts_cents: now.accounts_cents,
      groups: groupInput,
      loans: data.loans,
      monthly_savings_cents: savings,
      savings_return_pct: savingsReturn,
      spread_pct: spread,
      loan_payments_in_expenses: inExpensesText === 'true',
    });

    res.json({
      start_date: today,
      years,
      today: {
        accounts_cents: now.accounts_cents,
        assets_cents: now.assets_cents,
        loans_cents: now.loans_cents,
        net_cents: now.net_cents,
      },
      baseline,
      assumptions: {
        monthly_savings_cents: savings,
        savings_return_pct: savingsReturn,
        spread_pct: spread,
        loan_payments_in_expenses: inExpensesText === 'true',
        groups: groupInput.map(({ id, name, color, value_cents: value, expected_return_pct: expected, return_pct: used }) => ({
          id, name, color, value_cents: value, expected_return_pct: expected, return_pct: used,
        })),
        loans: data.loans.map((loan) => ({
          id: loan.id,
          name: loan.name,
          remaining_cents: remainingAt(loan, loan.rows, today),
          end_date: loan.rows.at(-1)?.date ?? null,
        })),
      },
      scenarios,
      yearly: yearlyRows(scenarios),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
