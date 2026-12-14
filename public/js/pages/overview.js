(() => {
  const { api, format, formValidation: validation } = window;
  const form = document.querySelector('#overview-period');
  const results = document.querySelector('#overview-results');
  const status = document.querySelector('#overview-status');
  const fields = form.elements;
  const customFields = document.querySelector('#overview-custom');
  const percentage = new Intl.NumberFormat('en-IE', { style: 'percent', maximumFractionDigits: 1 });
  let loadId = 0;

  function isoDate(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')].join('-');
  }

  function selectedPeriod() {
    const today = new Date();
    const year = today.getFullYear();
    const month = today.getMonth();

    switch (fields.preset.value) {
      case 'last-month':
        return { from: isoDate(new Date(year, month - 1, 1)), to: isoDate(new Date(year, month, 0)) };
      case 'this-year':
        return { from: year + '-01-01', to: isoDate(today) };
      case 'last-12-months':
        return { from: isoDate(new Date(year, month - 11, 1)), to: isoDate(today) };
      case 'custom':
        return { from: fields.from.value, to: fields.to.value };
      default:
        return { from: isoDate(new Date(year, month, 1)), to: isoDate(today) };
    }
  }

  function updateCustomFields() {
    customFields.hidden = fields.preset.value !== 'custom';
    fields.from.disabled = customFields.hidden;
    fields.to.disabled = customFields.hidden;
  }

  function renderCategories(kind, categories, period) {
    const table = document.querySelector('#' + kind + '-categories');
    const empty = document.querySelector('#' + kind + '-categories-empty');
    table.tBodies[0].replaceChildren();
    for (const category of categories) {
      const row = table.tBodies[0].insertRow();
      const link = document.createElement('a');
      const query = new URLSearchParams({
        ...period,
        kind,
        category: category.category_id ?? 'uncategorized',
      });
      link.href = '/transactions?' + query;
      const dot = document.createElement('span');
      dot.className = 'category-dot';
      dot.style.backgroundColor = category.color;
      dot.setAttribute('aria-hidden', 'true');
      link.append(dot, category.name);
      row.insertCell().append(link);
      for (const value of [
        format.euro(category.total_cents),
        percentage.format(category.share_pct / 100),
        format.euro(category.average_monthly_cents),
      ]) {
        const cell = row.insertCell();
        cell.className = 'num';
        cell.textContent = value;
      }
    }
    empty.hidden = categories.length > 0;
    table.parentElement.hidden = categories.length === 0;
  }

  function render(summary) {
    const { totals, from, to } = summary;
    document.querySelector('#total-income').textContent = format.euro(totals.income_cents);
    document.querySelector('#total-expenses').textContent = format.euro(totals.expense_cents);
    document.querySelector('#total-balance').textContent = format.euro(totals.balance_cents);
    document.querySelector('#savings-rate').textContent = totals.savings_rate_pct === null
      ? '—' : percentage.format(totals.savings_rate_pct / 100);
    renderCategories('expense', summary.categories.expense, { from, to });
    renderCategories('income', summary.categories.income, { from, to });
    status.textContent = 'Showing ' + format.date(from) + ' to ' + format.date(to) + '.';
    results.hidden = false;
    window.cashFlowCharts.render(summary);
  }

  async function loadOverview() {
    const id = ++loadId;
    validation.clearErrors(form);
    const period = selectedPeriod();
    const { from, to } = period;
    if (!from || !to || from > to) {
      validation.showErrors(form, {
        from: !from ? 'Choose a start date.' : '',
        to: !to ? 'Choose an end date.' : from > to ? 'Choose an end date on or after the start.' : '',
      });
      status.textContent = '';
      return;
    }
    status.textContent = 'Loading overview…';
    results.hidden = true;
    try {
      const summary = await api('/analysis/summary?' + new URLSearchParams(period));
      if (id === loadId) render(summary);
    } catch (error) {
      if (id === loadId) {
        status.textContent = '';
        validation.showApiError(form, error);
      }
    }
  }

  function initialise() {
    // Links like "/overview?from=2026-11-01&to=2026-11-30" (e.g. from the
    // dashboard) open the page with exactly that period as custom dates.
    const query = new URLSearchParams(location.search);
    const linked = { from: query.get('from'), to: query.get('to') };
    if (/^\d{4}-\d{2}-\d{2}$/.test(linked.from) && /^\d{4}-\d{2}-\d{2}$/.test(linked.to)) {
      fields.preset.value = 'custom';
      fields.from.value = linked.from;
      fields.to.value = linked.to;
    }
    const { from, to } = selectedPeriod();
    fields.from.value = from;
    fields.to.value = to;
    updateCustomFields();
    loadOverview();
  }

  fields.preset.addEventListener('change', () => {
    validation.clearErrors(form);
    updateCustomFields();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    loadOverview();
  });
  validation.clearErrorOnInput(form);
  if (window.currentUser) initialise();
  else document.addEventListener('auth:ready', initialise, { once: true });
})();
