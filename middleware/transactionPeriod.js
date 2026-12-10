const { isValidIsoDate, todayIso } = require('./validate');

function transactionPeriod(query) {
  const today = todayIso();
  const from = query.from ?? today.slice(0, 7) + '-01';
  const to = query.to ?? today;
  const errors = {};

  if (!isValidIsoDate(from)) errors.from = 'Please enter a valid start date.';
  if (!isValidIsoDate(to)) errors.to = 'Please enter a valid end date.';
  if (!errors.from && !errors.to && from > to) errors.to = 'The end date must be on or after the start date.';
  return { from, to, errors };
}

module.exports = { transactionPeriod };
