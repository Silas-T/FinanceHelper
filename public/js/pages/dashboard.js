/**
 * public/js/pages/dashboard.js
 * ----------------------------
 * Fills the dashboard with the data from GET /api/dashboard.
 *
 * Everything on the page is a link to the page with more details:
 *   - key figure cards     -> accounts / filtered transactions / overview
 *   - donut segments       -> transactions of that category this month
 *   - month bars           -> overview for that month
 *   - account rows         -> the account card on the accounts page
 *   - upcoming payments    -> the series in the "Recurring" view
 *   - recent transactions  -> the highlighted row in the transaction list
 * Links that point at one element end in "#<element id>"; the target page
 * scrolls to that element and highlights it (see js/highlight.js).
 *
 * Charts are drawn as SVG so that every segment or bar can be a real <a>
 * link (keyboard accessible, opens in a new tab with a middle click, ...).
 * All text is inserted with textContent, never as HTML.
 */
(() => {
  const { api, format } = window;
  const SVG = 'http://www.w3.org/2000/svg';
  const OTHER_COLOR = '#94a3b8';
  const percent = new Intl.NumberFormat('en-IE', { style: 'percent', maximumFractionDigits: 1 });
  const monthShort = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
  const monthLong = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const $ = (id) => document.getElementById(id);

  // ---------- Small helpers ----------

  /** Creates an HTML element with optional class and text. */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** Creates an SVG element with the given attributes. */
  function svg(tag, attributes = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  /** "/transactions?from=…&to=…&kind=…" (only the parameters that are set) */
  function transactionsUrl(params, hash = '') {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') query.set(key, value);
    }
    return '/transactions?' + query + (hash ? '#' + hash : '');
  }

  /** Signed amount: "+€1,200.00" for income, "−€45.00" for expenses. */
  function signedEuro(entry) {
    return (entry.kind === 'income' ? '+' : '−') + format.euro(entry.amount_cents);
  }

  /** Last day of the month of an ISO date ("2026-02-10" -> "2026-02-28"). */
  function monthEnd(isoMonth) {
    const [year, month] = isoMonth.split('-').map(Number);
    const last = new Date(Date.UTC(year, month, 0)); // day 0 = last day of previous month
    return last.toISOString().slice(0, 10);
  }

  // ---------- Header and key figures ----------

  function renderHeader(data) {
    const name = window.currentUser?.display_name;
    $('dashboard-greeting').textContent = name ? 'Hello, ' + name : 'Dashboard';
    $('dashboard-date').textContent = 'Your finances on ' + format.date(data.today);
  }

  function renderKeyFigures(data) {
    const { month } = data;
    const period = { from: month.from, to: month.to };

    const balance = $('kpi-balance-value');
    balance.textContent = format.euro(data.total_balance_cents);
    balance.classList.toggle('negative', data.total_balance_cents < 0);
    const count = data.accounts.length;
    $('kpi-balance-hint').textContent = count === 1 ? 'Across 1 account' : 'Across ' + count + ' accounts';

    $('kpi-income-value').textContent = format.euro(month.income_cents);
    $('kpi-income').href = transactionsUrl({ ...period, kind: 'income' });

    $('kpi-expenses-value').textContent = format.euro(month.expense_cents);
    $('kpi-expenses').href = transactionsUrl({ ...period, kind: 'expense' });

    const savings = $('kpi-savings-value');
    savings.textContent = month.savings_rate_pct === null ? '—' : percent.format(month.savings_rate_pct / 100);
    savings.classList.toggle('negative', month.savings_rate_pct !== null && month.savings_rate_pct < 0);
    savings.classList.toggle('positive', month.savings_rate_pct !== null && month.savings_rate_pct > 0);
    $('kpi-savings-hint').textContent = 'Balance ' + format.euro(month.balance_cents) + ' · open overview';
    $('kpi-savings').href = '/overview?' + new URLSearchParams(period);
  }

  // ---------- Donut: top expense categories ----------

  function renderCategories(data) {
    const { month } = data;
    const box = $('category-donut');
    const legend = $('category-legend');
    const slices = data.top_expense_categories.map((category) => ({
      label: category.name,
      color: category.color,
      cents: category.total_cents,
      href: transactionsUrl({
        from: month.from, to: month.to, kind: 'expense', category: category.category_id ?? 'uncategorized',
      }),
    }));
    if (data.other_expense_cents > 0) {
      slices.push({
        label: 'Other categories',
        color: OTHER_COLOR,
        cents: data.other_expense_cents,
        href: '/overview?' + new URLSearchParams({ from: month.from, to: month.to }),
      });
    }

    const hasData = slices.length > 0;
    $('category-empty').hidden = hasData;
    box.hidden = !hasData;
    legend.hidden = !hasData;
    $('categories-more').href = '/overview?' + new URLSearchParams({ from: month.from, to: month.to });
    if (!hasData) return;

    // Donut made of circle strokes: each slice is a dashed circle segment.
    const total = month.expense_cents;
    const radius = 70;
    const circumference = 2 * Math.PI * radius;
    const chart = svg('svg', { viewBox: '0 0 200 200', role: 'group', 'aria-label': 'Expenses by category' });
    let offset = 0;
    for (const slice of slices) {
      const length = (slice.cents / total) * circumference;
      const link = svg('a', { href: slice.href, class: 'chart-link' });
      const title = svg('title');
      title.textContent = slice.label + ': ' + format.euro(slice.cents);
      const segment = svg('circle', {
        cx: 100, cy: 100, r: radius,
        fill: 'none',
        stroke: slice.color,
        'stroke-width': 34,
        // A tiny gap between slices (only when there is more than one)
        'stroke-dasharray': Math.max(length - (slices.length > 1 ? 2 : 0), 0.5) + ' ' + circumference,
        'stroke-dashoffset': -offset,
        transform: 'rotate(-90 100 100)',
      });
      link.setAttribute('aria-label', title.textContent);
      link.append(title, segment);
      chart.append(link);
      offset += length;
    }
    // Total in the middle of the donut
    const label = svg('text', { x: 100, y: 96, 'text-anchor': 'middle', class: 'donut__label' });
    label.textContent = 'Spent';
    const value = svg('text', { x: 100, y: 118, 'text-anchor': 'middle', class: 'donut__value' });
    value.textContent = format.euro(total);
    chart.append(label, value);
    box.replaceChildren(chart);

    // Legend: same links as the segments, readable as a list
    legend.replaceChildren(...slices.map((slice) => {
      const item = el('li');
      const link = el('a', 'chart-legend__link');
      link.href = slice.href;
      const dot = el('span', 'category-dot');
      dot.style.backgroundColor = slice.color;
      link.append(dot, el('span', 'chart-legend__name', slice.label),
        el('span', 'num chart-legend__value', format.euro(slice.cents) + ' · ' + percent.format(slice.cents / total)));
      item.append(link);
      return item;
    }));
  }

  // ---------- Bars: income vs. expenses per month ----------

  function renderTrend(data) {
    const months = data.trend.months;
    const box = $('trend-chart');
    $('trend-more').href = '/overview?' + new URLSearchParams({ from: data.trend.from, to: data.trend.to });

    // Without any amounts the chart would only be an empty axis
    const hasData = months.some((m) => m.income_cents > 0 || m.expense_cents > 0);
    $('trend-empty').hidden = hasData;
    box.hidden = !hasData;
    $('trend-legend').hidden = !hasData;
    if (!hasData) return;

    const width = 320;
    const height = 180;
    const top = 10;
    const bottom = height - 24;          // room for the month labels
    const highest = Math.max(1, ...months.flatMap((m) => [m.income_cents, m.expense_cents]));
    const column = width / months.length;
    const barWidth = Math.min(18, column / 3);
    const y = (cents) => bottom - (cents / highest) * (bottom - top);

    const chart = svg('svg', {
      viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': 'Income and expenses per month',
    });
    chart.append(svg('line', { x1: 0, x2: width, y1: bottom, y2: bottom, class: 'trend-chart__axis' }));

    months.forEach((month, index) => {
      const from = month.month + '-01';
      const to = monthEnd(month.month) < data.today ? monthEnd(month.month) : data.today;
      const name = monthLong.format(new Date(from + 'T00:00:00Z'));
      const link = svg('a', { href: '/overview?' + new URLSearchParams({ from, to }), class: 'chart-link' });
      const title = svg('title');
      title.textContent = name + ': income ' + format.euro(month.income_cents)
        + ', expenses ' + format.euro(month.expense_cents);
      link.setAttribute('aria-label', title.textContent);

      const center = column * index + column / 2;
      // Invisible full-height area so the whole column is clickable
      link.append(title, svg('rect', {
        x: column * index, y: 0, width: column, height, class: 'trend-chart__hit',
      }));
      for (const [cents, className, shift] of [
        [month.income_cents, 'trend-chart__income', -barWidth - 1],
        [month.expense_cents, 'trend-chart__expense', 1],
      ]) {
        link.append(svg('rect', {
          x: center + shift, y: y(cents), width: barWidth, height: Math.max(bottom - y(cents), cents ? 1 : 0),
          rx: 2, class: className,
        }));
      }
      const label = svg('text', { x: center, y: height - 6, 'text-anchor': 'middle', class: 'trend-chart__label' });
      label.textContent = monthShort.format(new Date(from + 'T00:00:00Z'));
      link.append(label);
      chart.append(link);
    });
    box.replaceChildren(chart);
  }

  // ---------- Lists ----------

  /**
   * One list row as a link: coloured dot, title, small subtitle, amount.
   * @param {{ href, title, subtitle, amount, amountClass, color }} item
   */
  function linkItem(item) {
    const li = el('li');
    const link = el('a', 'link-list__item');
    link.href = item.href;
    const main = el('span', 'link-list__main');
    if (item.color) {
      const dot = el('span', 'category-dot');
      dot.style.backgroundColor = item.color;
      dot.setAttribute('aria-hidden', 'true');
      main.append(dot);
    }
    const text = el('span', 'link-list__text');
    text.append(el('span', 'link-list__title', item.title), el('span', 'muted small', item.subtitle));
    main.append(text);
    link.append(main, el('span', 'num link-list__amount ' + (item.amountClass || ''), item.amount));
    li.append(link);
    return li;
  }

  /** Shows the list, or the "empty" text when there are no items. */
  function fillList(listId, emptyId, items) {
    $(listId).replaceChildren(...items.map(linkItem));
    $(listId).hidden = items.length === 0;
    $(emptyId).hidden = items.length > 0;
  }

  function renderAccounts(data) {
    fillList('account-list', 'account-empty', data.accounts.map((account) => ({
      href: '/accounts#account-' + account.id,
      title: account.name,
      subtitle: typeLabel(account.type),
      amount: format.euro(account.balance_cents),
      amountClass: account.balance_cents < 0 ? 'negative' : '',
    })));
  }

  function renderUpcoming(data) {
    fillList('upcoming-list', 'upcoming-empty', data.upcoming.payments.map((entry) => ({
      href: '/transactions?view=recurring#recurring-' + entry.id,
      title: entry.description || entry.category_name,
      subtitle: format.date(entry.occurrence_date) + ' · ' + entry.account_name,
      amount: signedEuro(entry),
      amountClass: entry.kind === 'income' ? 'positive' : 'negative',
      color: entry.category_color,
    })));
  }

  function renderRecent(data) {
    fillList('recent-list', 'recent-empty', data.recent_transactions.map((entry) => ({
      // Open the list on exactly that day and highlight the row
      href: transactionsUrl({ from: entry.occurrence_date, to: entry.occurrence_date },
        'transaction-' + entry.id + '-' + entry.occurrence_date),
      title: entry.description || entry.category_name,
      subtitle: format.date(entry.occurrence_date) + ' · ' + entry.category_name + ' · ' + entry.account_name
        + (entry.is_recurring ? ' · recurring' : ''),
      amount: signedEuro(entry),
      amountClass: entry.kind === 'income' ? 'positive' : 'negative',
      color: entry.category_color,
    })));
  }

  /** Getting-started card: shown until there are accounts and transactions. */
  function renderGettingStarted(data) {
    const hasAccounts = data.accounts.length > 0;
    const hasTransactions = data.recent_transactions.length > 0 || data.upcoming.payments.length > 0;
    $('getting-started').hidden = hasAccounts && hasTransactions;
    $('step-account').classList.toggle('is-done', hasAccounts);
    $('step-transactions').classList.toggle('is-done', hasTransactions);
  }

  // Account type labels ("checking" -> "Checking account"), loaded once
  let typeLabels = {};
  function typeLabel(type) {
    return typeLabels[type] || type;
  }

  // ---------- Loading ----------

  async function start() {
    try {
      const [data, types] = await Promise.all([api('/dashboard'), api('/accounts/types')]);
      typeLabels = Object.fromEntries(types.map((t) => [t.value, t.label]));
      renderHeader(data);
      renderGettingStarted(data);
      renderKeyFigures(data);
      renderCategories(data);
      renderTrend(data);
      renderAccounts(data);
      renderUpcoming(data);
      renderRecent(data);
      $('dashboard-status').hidden = true;
      $('dashboard-content').hidden = false;
    } catch (err) {
      if (err.status === 401) return; // api.js already redirects to the login page
      $('dashboard-status').hidden = true;
      $('dashboard-error').textContent = 'The dashboard could not be loaded: ' + err.message;
      $('dashboard-error').hidden = false;
    }
  }

  // Start once auth.js has confirmed the login (or right away if it already has)
  if (window.currentUser) start();
  else document.addEventListener('auth:ready', start, { once: true });
})();
