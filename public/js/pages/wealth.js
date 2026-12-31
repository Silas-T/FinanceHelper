/**
 * pages/wealth.js
 * ---------------
 * Net worth page:
 *   - key figures today (net worth, accounts, assets, loans), each linked to its page
 *   - history of the net worth for a chosen period as a stacked area chart
 *     (accounts and asset groups above zero, loans below, net worth as a line)
 *     with a table view
 *   - forecast for 1–30 years with three scenarios, adjustable savings,
 *     returns and range, plus a table per year
 *
 * API: GET /api/wealth/history?from&to, GET /api/wealth/forecast?…
 * Links: /wealth?period=6m|1y|3y|5y|all, /wealth?from=…&to=…, /wealth#forecast
 * All user data (names of groups) is inserted with textContent.
 */
(function () {
  const { validators, showErrors, clearErrors, clearErrorOnInput } = window.formValidation;
  const { format } = window;
  const $ = (id) => document.getElementById(id);
  const percent = new Intl.NumberFormat('en-IE', { maximumFractionDigits: 1, signDisplay: 'always' });

  // Colours of the fixed parts (checked for colour-blind separation against the default group colours)
  const COLORS = { accounts: '#f59e0b', loans: '#dc2626', net: '#0f2147', forecast: '#1d5fd8' };
  const PRESET_MONTHS = { '6m': 6, '1y': 12, '3y': 36, '5y': 60 };

  const periodForm = $('period-form');
  const forecastForm = $('forecast-form');
  const fields = forecastForm.elements;
  const pageAlert = $('page-alert');

  let period = { preset: '1y', from: null, to: null };
  let historyRequest = 0;
  let forecastRequest = 0;
  let forecastTimer = null;
  let suggestedSavings = null; // monthly savings suggested by the server (cents)
  let returnsBuilt = false;

  // ---------- Helpers ----------

  /** "2026-12-31" minus n months, day capped at the month's end (same rule as the server) */
  function addMonths(iso, count) {
    const [year, month, day] = iso.split('-').map(Number);
    const target = new Date(Date.UTC(year, month - 1 + count, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    return target.toISOString().slice(0, 10);
  }

  function showPageMessage(message, type = 'error') {
    pageAlert.className = `alert alert--${type}`;
    pageAlert.textContent = message;
    pageAlert.hidden = false;
  }

  /** "3,5" or "3.5" -> 3.5, empty -> NaN */
  function readNumber(input) {
    const text = input.value.trim().replace(',', '.');
    return text === '' ? NaN : Number(text);
  }

  function signedEuro(cents) {
    return (cents > 0 ? '+' : cents < 0 ? '−' : '') + format.euro(Math.abs(cents));
  }

  /** Builds a table body from rows of cells: [text, className?] */
  function fillTable(table, rows) {
    const body = table.tBodies[0];
    body.replaceChildren(...rows.map((cells) => {
      const tr = document.createElement('tr');
      for (const [text, className] of cells) {
        const td = document.createElement('td');
        if (className) td.className = className;
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }));
  }

  // ---------- Period ----------

  function readPeriodFromUrl() {
    const params = new URLSearchParams(location.search);
    const from = params.get('from');
    const to = params.get('to');
    if (from && to) period = { preset: 'custom', from, to };
    else if (params.get('period') in PRESET_MONTHS || params.get('period') === 'all') {
      period = { preset: params.get('period'), from: null, to: null };
    }
  }

  function writePeriodToUrl() {
    const params = new URLSearchParams();
    if (period.preset === 'custom') {
      params.set('from', period.from);
      params.set('to', period.to);
    } else if (period.preset !== '1y') {
      params.set('period', period.preset);
    }
    const query = params.toString();
    history.replaceState(null, '', location.pathname + (query ? `?${query}` : '') + location.hash);
  }

  function markPeriodButtons() {
    document.querySelectorAll('[data-period]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.period === period.preset));
    });
    periodForm.hidden = period.preset !== 'custom';
  }

  /** Query string of the history request for the current period */
  function historyQuery() {
    const today = format.today();
    if (period.preset === 'custom') return `?from=${period.from}&to=${period.to}`;
    if (period.preset === 'all') return '';
    return `?from=${addMonths(today, -PRESET_MONTHS[period.preset])}&to=${today}`;
  }

  document.querySelectorAll('[data-period]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.period === 'custom') {
        period.preset = 'custom';
        markPeriodButtons();
        if (!periodForm.elements.to.value) periodForm.elements.to.value = format.today();
        if (!periodForm.elements.from.value) periodForm.elements.from.value = addMonths(format.today(), -12);
        periodForm.elements.from.focus();
        return;
      }
      period = { preset: button.dataset.period, from: null, to: null };
      markPeriodButtons();
      writePeriodToUrl();
      loadHistory();
    });
  });

  periodForm.addEventListener('submit', (event) => {
    event.preventDefault();
    clearErrors(periodForm);
    const from = periodForm.elements.from.value;
    const to = periodForm.elements.to.value;
    const today = format.today();
    const errors = {};
    if (!from) errors.from = 'Please choose a start date.';
    if (!to) errors.to = 'Please choose an end date.';
    else if (to > today) errors.to = 'The history ends today at the latest – see the forecast below for the future.';
    if (from && to && from > to) errors.from = 'The start date must be before the end date.';
    else if (from && to && from < addMonths(to, -600)) errors.from = 'The period can be at most 50 years.';
    if (Object.keys(errors).length) return showErrors(periodForm, errors);
    period = { preset: 'custom', from, to };
    writePeriodToUrl();
    loadHistory();
  });

  // ---------- History ----------

  async function loadHistory() {
    const id = ++historyRequest;
    const chartBox = $('history-chart');
    chartBox.classList.add('is-loading'); // keep the old chart while loading
    try {
      const data = await window.api('/wealth/history' + historyQuery());
      if (id !== historyRequest) return;
      renderHistory(data);
    } catch (err) {
      if (err.fieldErrors && period.preset === 'custom') showErrors(periodForm, err.fieldErrors);
      else if (err.status !== 401) showPageMessage(err.message);
    } finally {
      if (id === historyRequest) chartBox.classList.remove('is-loading');
    }
  }

  function renderHistory(data) {
    const { points } = data;
    const now = points.at(-1);
    const empty = data.first_date === null;
    $('wealth-empty').hidden = !empty;

    $('net-today').textContent = format.euro(now.net_cents);
    $('accounts-today').textContent = format.euro(now.accounts_cents);
    $('assets-today').textContent = format.euro(now.assets_cents);
    $('loans-today').textContent = format.euro(now.loans_cents);
    const change = $('net-change');
    change.textContent = `${signedEuro(data.change.net_cents)}`
      + (data.change.net_pct === null ? '' : ` (${percent.format(data.change.net_pct)} %)`)
      + ` since ${format.date(data.from)}`;
    change.className = 'card__delta ' + (data.change.net_cents > 0 ? 'positive' : data.change.net_cents < 0 ? 'negative' : 'muted');

    $('history-period').textContent = `${format.date(data.from)} – ${format.date(data.to)}`
      + (data.starts_at_first_date ? ' (from your first entry; nothing is known before it)' : '')
      + ' · values at each month end';

    // Stacked parts: accounts at the bottom, then one layer per asset group; loans below zero
    const accounts = points.map((point) => point.accounts_cents);
    const stacks = [{
      label: 'Accounts', color: COLORS.accounts, href: '/accounts', values: accounts.map((cents) => Math.max(0, cents)),
    }];
    for (const group of data.groups) {
      stacks.push({
        label: group.name, color: group.color, href: `/assets#group-${group.id}`,
        values: points.map((point) => point.groups[group.id] ?? 0),
      });
    }
    const negative = [{ label: 'Loans', color: COLORS.loans, href: '/loans', values: points.map((point) => point.loans_cents) }];
    if (accounts.some((cents) => cents < 0)) {
      negative.unshift({
        label: 'Accounts (overdrawn)', color: COLORS.accounts, href: '/accounts', values: accounts.map((cents) => Math.max(0, -cents)),
      });
    }
    window.svgCharts.timeChart($('history-chart'), {
      dates: points.map((point) => point.date),
      stacks,
      negative,
      lines: [{ label: 'Net worth', color: COLORS.net, values: points.map((point) => point.net_cents), endLabel: true }],
    }, {
      ariaLabel: `Net worth from ${format.date(data.from)} to ${format.date(data.to)}: `
        + `${format.euro(points[0].net_cents)} to ${format.euro(now.net_cents)}. The table below lists every value.`,
      format: format.euro,
      formatDate: format.date,
    });

    // Table view: newest first
    fillTable($('history-table'), [...points].reverse().map((point) => [
      [format.date(point.date)],
      [format.euro(point.accounts_cents), 'num'],
      [format.euro(point.assets_cents), 'num'],
      [point.loans_cents ? `−${format.euro(point.loans_cents)}` : format.euro(0), 'num'],
      [format.euro(point.net_cents), 'num'],
    ]));
  }

  // ---------- Forecast ----------

  /** Reads and validates the forecast form; returns the query string or null if invalid */
  function forecastQuery() {
    clearErrors(forecastForm);
    const errors = {};
    const params = new URLSearchParams();
    const years = Number(fields.years.value);
    if (!Number.isInteger(years) || years < 1 || years > 30) errors.years = 'Please choose between 1 and 30 years.';
    params.set('years', String(years));

    if (fields.monthly_savings.value.trim() !== '') {
      const cents = format.parseEuroToCents(fields.monthly_savings.value);
      if (!Number.isInteger(cents) || Math.abs(cents) > 1e10) {
        errors.monthly_savings = 'Please enter an amount, e.g. 500 or 1.250,00 (negative if you spend more than you earn).';
      } else params.set('monthly_savings_cents', String(cents));
    }
    const checkPct = (name, min, max, message) => {
      const value = readNumber(fields[name]);
      const error = validators.required(fields[name].value.trim(), message)
        || (!Number.isFinite(value) || value < min || value > max ? message : '');
      if (error) errors[name] = error;
      else params.set(name, String(value));
    };
    checkPct('savings_return_pct', -50, 50, 'Please enter a return between −50 and 50 %.');
    checkPct('spread_pct', 0, 10, 'Please enter a value between 0 and 10.');
    params.set('loan_payments_in_expenses', String(fields.loan_payments_in_expenses.checked));
    for (const input of $('returns-list').querySelectorAll('input')) checkPct(input.name, -50, 50, 'Please enter a return between −50 and 50 %.');

    if (Object.keys(errors).length) {
      showErrors(forecastForm, errors);
      return null;
    }
    return '?' + params.toString();
  }

  function scheduleForecast() {
    clearTimeout(forecastTimer);
    forecastTimer = setTimeout(loadForecast, 350);
  }

  async function loadForecast() {
    const query = forecastQuery();
    if (query === null) return;
    const id = ++forecastRequest;
    const chartBox = $('forecast-chart');
    chartBox.classList.add('is-loading');
    try {
      const data = await window.api('/wealth/forecast' + query);
      if (id !== forecastRequest) return;
      renderForecast(data);
    } catch (err) {
      if (err.fieldErrors) {
        // Server names: monthly_savings_cents -> field monthly_savings
        if (err.fieldErrors.monthly_savings_cents) err.fieldErrors.monthly_savings = err.fieldErrors.monthly_savings_cents;
        showErrors(forecastForm, err.fieldErrors);
      } else if (err.status !== 401) showPageMessage(err.message);
    } finally {
      if (id === forecastRequest) chartBox.classList.remove('is-loading');
    }
  }

  /** The first answer fills the form with the suggestions from the user's data */
  function fillSuggestions(data) {
    const { baseline, assumptions } = data;
    suggestedSavings = baseline.monthly_savings_cents;
    if (fields.monthly_savings.value.trim() === '') fields.monthly_savings.value = format.euroInput(suggestedSavings);

    const months = baseline.months === 12 ? 'the last 12 months' : `the last ${baseline.months} months`;
    $('savings-explain').textContent = `Suggested from your bookings: ${format.euro(baseline.recurring_income_cents)} `
      + `recurring income − ${format.euro(baseline.recurring_expense_cents)} recurring expenses `
      + `+ ${format.euro(baseline.one_off_income_cents)} one-off income − ${format.euro(baseline.one_off_expense_cents)} `
      + `one-off expenses per month (average of ${months}) = ${format.euro(baseline.monthly_savings_cents)}.`;

    $('loan-check').hidden = assumptions.loans.length === 0;

    if (!returnsBuilt) {
      returnsBuilt = true;
      const list = $('returns-list');
      for (const group of assumptions.groups) {
        const field = document.createElement('div');
        field.className = 'form__field';
        const label = document.createElement('label');
        label.htmlFor = `return_${group.id}`;
        label.textContent = `${group.name} (% per year)`;
        const input = document.createElement('input');
        input.type = 'text';
        input.inputMode = 'decimal';
        input.id = `return_${group.id}`;
        input.name = `return_${group.id}`;
        input.value = String(group.return_pct);
        input.setAttribute('aria-describedby', `return_${group.id}-hint return_${group.id}-error`);
        const hint = document.createElement('div');
        hint.className = 'form__hint';
        hint.id = `return_${group.id}-hint`;
        hint.textContent = `Default of the group: ${group.expected_return_pct} % · today ${format.euro(group.value_cents)}`;
        const error = document.createElement('div');
        error.className = 'form__error';
        error.id = `return_${group.id}-error`;
        field.append(label, input, hint, error);
        list.append(field);
      }
      $('forecast-returns').hidden = assumptions.groups.length === 0;
    }
  }

  function renderForecast(data) {
    if (suggestedSavings === null) fillSuggestions(data);
    const saved = format.parseEuroToCents(fields.monthly_savings.value);
    $('savings-reset').hidden = saved === suggestedSavings;

    const { realistic, pessimistic, optimistic } = data.scenarios;
    const end = realistic.at(-1);
    $('forecast-label').textContent = `In ${data.years} ${data.years === 1 ? 'year' : 'years'} (${format.date(end.date)}), realistic`;
    $('forecast-realistic').textContent = format.euro(end.net_cents);
    $('forecast-pessimistic').textContent = format.euro(pessimistic.at(-1).net_cents);
    $('forecast-optimistic').textContent = format.euro(optimistic.at(-1).net_cents);

    window.svgCharts.timeChart($('forecast-chart'), {
      dates: realistic.map((point) => point.date),
      band: {
        label: 'Pessimistic – optimistic', color: COLORS.forecast,
        low: pessimistic.map((point) => point.net_cents), high: optimistic.map((point) => point.net_cents),
      },
      lines: [{ label: 'Realistic', color: COLORS.forecast, values: realistic.map((point) => point.net_cents), endLabel: true }],
    }, {
      ariaLabel: `Forecast of the net worth for ${data.years} years: from ${format.euro(data.today.net_cents)} today to `
        + `${format.euro(end.net_cents)} (between ${format.euro(pessimistic.at(-1).net_cents)} and `
        + `${format.euro(optimistic.at(-1).net_cents)}). The table below lists every year.`,
      format: format.euro,
      formatDate: format.date,
    });

    fillTable($('forecast-table'), data.yearly.map((row) => [
      [`${row.year} ${row.year === 1 ? 'year' : 'years'} (${row.date.slice(0, 4)})`],
      [format.euro(row.pessimistic_cents), 'num'],
      [format.euro(row.net_cents), 'num strong'],
      [format.euro(row.optimistic_cents), 'num'],
      [format.euro(row.accounts_cents), 'num'],
      [format.euro(row.assets_cents), 'num'],
      [row.loans_cents ? `−${format.euro(row.loans_cents)}` : format.euro(0), 'num'],
    ]));
  }

  fields.years.addEventListener('input', () => {
    $('years-output').textContent = fields.years.value;
  });
  forecastForm.addEventListener('input', scheduleForecast);
  forecastForm.addEventListener('change', scheduleForecast); // checkbox, amount normalised on leaving the field
  forecastForm.addEventListener('submit', (event) => {
    event.preventDefault();
    loadForecast();
  });
  $('savings-reset').addEventListener('click', () => {
    fields.monthly_savings.value = format.euroInput(suggestedSavings);
    loadForecast();
  });
  clearErrorOnInput(periodForm);

  // ---------- Start ----------

  function start() {
    readPeriodFromUrl();
    markPeriodButtons();
    if (period.preset === 'custom') {
      periodForm.elements.from.value = period.from;
      periodForm.elements.to.value = period.to;
    }
    loadHistory();
    loadForecast();
    if (location.hash === '#forecast') $('forecast').scrollIntoView();
  }

  if (window.currentUser) start();
  else document.addEventListener('auth:ready', start, { once: true });
})();
