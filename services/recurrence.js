const DAY_MS = 86_400_000;
const MONTH_STEPS = new Map([
  ['monthly', 1],
  ['quarterly', 3],
  ['yearly', 12],
]);
const INTERVALS = ['weekly', ...MONTH_STEPS.keys()];

function utcDate(value) {
  return new Date(value + 'T00:00:00Z');
}

function monthIndex(date) {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function dateInMonth(monthIndex, day) {
  const date = new Date(0);
  date.setUTCFullYear(Math.floor(monthIndex / 12), monthIndex % 12 + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date;
}

/**
 * Expand a stored transaction rule within inclusive ISO date bounds. The
 * original day stays the anchor when a shorter month caps an occurrence.
 */
function* occurrenceDates(rule, from, to) {
  const { date, interval, interval_count: count = 1, end_date: end } = rule;
  if (!INTERVALS.includes(interval) || !Number.isSafeInteger(count) || count < 1) {
    throw new RangeError('Invalid recurrence interval.');
  }

  const lower = from > date ? from : date;
  const upper = end && end < to ? end : to;
  if (lower > upper) return;

  const start = utcDate(date);
  const first = utcDate(lower);
  const last = utcDate(upper);

  if (interval === 'weekly') {
    const step = 7 * count * DAY_MS;
    const stepsToFirst = Math.ceil((first - start) / step);
    for (let time = start.getTime() + stepsToFirst * step; time <= last.getTime(); time += step) {
      yield new Date(time).toISOString().slice(0, 10);
    }
    return;
  }

  const step = MONTH_STEPS.get(interval) * count;
  const anchor = monthIndex(start);
  const stepsToFirst = Math.ceil((monthIndex(first) - anchor) / step);
  for (let month = anchor + stepsToFirst * step; month <= monthIndex(last); month += step) {
    const occurrence = dateInMonth(month, start.getUTCDate());
    if (occurrence >= first && occurrence <= last) {
      yield occurrence.toISOString().slice(0, 10);
    }
  }
}

function nextOccurrence(rule, from) {
  return occurrenceDates(rule, from, '9999-12-31').next().value ?? null;
}

function monthlyAmount(rule) {
  const { interval, interval_count: count, amount_cents: amount } = rule;
  // Weekly estimates use the average number of weeks in a Gregorian year.
  const occurrencesPerYear = interval === 'weekly' ? 365.2425 / 7 : 12 / MONTH_STEPS.get(interval);
  return Math.round(amount * occurrencesPerYear / (12 * count));
}

module.exports = { INTERVALS, occurrenceDates, nextOccurrence, monthlyAmount };
