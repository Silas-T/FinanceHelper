/**
 * config/constants.js
 * -------------------
 * Fixed values that are shared by several parts of the server.
 */

/**
 * Monthly net household income brackets.
 * Used at sign-up / in the settings and later for the spending comparison
 * (average spending of households in the same bracket).
 * The frontend loads this list from GET /api/auth/income-brackets,
 * so it only has to be maintained here.
 */
const INCOME_BRACKETS = [
  { value: 'under_1300', label: 'Under €1,300' },
  { value: '1300_2600',  label: '€1,300 – €2,600' },
  { value: '2600_3600',  label: '€2,600 – €3,600' },
  { value: '3600_5000',  label: '€3,600 – €5,000' },
  { value: 'over_5000',  label: 'Over €5,000' },
];

module.exports = { INCOME_BRACKETS };
