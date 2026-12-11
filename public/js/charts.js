(() => {
  const TAU = 2 * Math.PI;
  const money = new Intl.NumberFormat('en-IE', {
    style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 2,
  });
  const monthShort = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const monthLong = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const palette = getComputedStyle(document.documentElement);
  const cssColor = (name) => palette.getPropertyValue(name).trim();
  const colors = {
    income: cssColor('--color-income'),
    expense: cssColor('--color-expense'),
    text: cssColor('--color-text-muted'),
    grid: cssColor('--color-border'),
  };
  const boxes = Object.fromEntries(['expense', 'income', 'comparison', 'trend']
    .map((name) => [name, document.querySelector('#' + name + '-chart')]));
  let current;

  function draw(box, painter) {
    const { width, height } = box.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    const canvas = box.querySelector('canvas');
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.scale(scale, scale);
    painter(context, width, height);
  }

  function doughnut(context, width, height, categories) {
    const total = categories.reduce((sum, item) => sum + item.total_cents, 0);
    const radius = Math.max(1, Math.min(width, height) * 0.39);
    context.lineWidth = radius * 0.44;
    let start = -Math.PI / 2;
    for (const category of categories) {
      const end = start + TAU * category.total_cents / total;
      context.beginPath();
      context.strokeStyle = category.color;
      const gap = categories.length === 1 ? 0 : Math.min(0.018, (end - start) / 5);
      context.arc(width / 2, height / 2, radius * 0.77, start + gap, end - gap);
      context.stroke();
      start = end;
    }
  }

  function monthDate(month) {
    return new Date(month + '-01T00:00:00Z');
  }

  function monthlyPlot(context, width, height, months, line) {
    const highest = months.reduce((max, month) => Math.max(max,
      month.expense_cents, line ? 0 : month.income_cents), 0);
    const step = Math.max(1, Math.ceil(highest / 4));
    const max = step * 4;
    const label = (value) => money.format(value / 100);
    context.font = '12px system-ui, sans-serif';
    const left = Math.ceil(context.measureText(label(max)).width) + 10;
    const right = width - 8;
    const top = 14;
    const bottom = height - 31;
    if (right <= left) return;
    const col = (right - left) / months.length;
    const x = (index) => left + (index + 0.5) * col;
    const y = (value) => bottom - value / max * (bottom - top);

    context.fillStyle = colors.text;
    context.strokeStyle = colors.grid;
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    for (let tick = 0; tick <= 4; tick += 1) {
      const value = tick * step;
      const axisY = y(value);
      context.beginPath();
      context.moveTo(left, axisY);
      context.lineTo(right, axisY);
      context.stroke();
      context.fillText(label(value), left - 6, axisY);
    }

    const labelCount = Math.max(1, Math.floor((right - left) / 58));
    const labelStep = Math.ceil(months.length / labelCount);
    context.textAlign = 'center';
    months.forEach((month, index) => {
      if (index % labelStep !== 0) return;
      const axisX = Math.min(right - 25, Math.max(left + 25, x(index)));
      context.fillText(monthShort.format(monthDate(month.month)), axisX, height - 13);
    });

    if (line) {
      context.beginPath();
      context.strokeStyle = colors.expense;
      context.lineWidth = 2;
      months.forEach((month, index) => {
        if (index === 0) context.moveTo(x(index), y(month.expense_cents));
        else context.lineTo(x(index), y(month.expense_cents));
      });
      context.stroke();
      if (months.length <= 24) {
        context.fillStyle = colors.expense;
        months.forEach((month, index) => {
          context.beginPath();
          context.arc(x(index), y(month.expense_cents), 3, 0, TAU);
          context.fill();
        });
      }
      return;
    }

    const bar = Math.min(24, col * 0.36);
    months.forEach((month, index) => {
      const center = x(index);
      context.fillStyle = colors.income;
      context.fillRect(center - bar, y(month.income_cents), bar, bottom - y(month.income_cents));
      context.fillStyle = colors.expense;
      context.fillRect(center, y(month.expense_cents), bar, bottom - y(month.expense_cents));
    });
  }

  function paint() {
    if (!current) return;
    for (const kind of ['expense', 'income']) {
      const categories = current.categories[kind];
      if (categories.length) draw(boxes[kind], (context, w, h) => doughnut(context, w, h, categories));
    }
    draw(boxes.comparison, (context, w, h) => monthlyPlot(context, w, h, current.months, false));
    draw(boxes.trend, (context, w, h) => monthlyPlot(context, w, h, current.months, true));
  }

  function render(summary) {
    current = summary;
    for (const kind of ['expense', 'income']) {
      const categories = summary.categories[kind];
      document.querySelector('#' + kind + '-chart-empty').hidden = categories.length > 0;
      boxes[kind].hidden = categories.length === 0;
      const legend = document.querySelector('#' + kind + '-chart-legend');
      legend.replaceChildren(...categories.map((category) => {
        const item = document.createElement('li');
        const dot = document.createElement('span');
        dot.className = 'category-dot';
        dot.style.backgroundColor = category.color;
        dot.setAttribute('aria-hidden', 'true');
        item.append(dot, category.name);
        return item;
      }));
    }

    const tbody = document.querySelector('#monthly-chart-data tbody');
    const rows = document.createDocumentFragment();
    for (const month of summary.months) {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = monthLong.format(monthDate(month.month));
      row.append(heading);
      for (const amount of [month.income_cents, month.expense_cents]) {
        const cell = row.insertCell();
        cell.className = 'num';
        cell.textContent = window.format.euro(amount);
      }
      rows.append(row);
    }
    tbody.replaceChildren(rows);
    paint();
  }

  const observer = new ResizeObserver(paint);
  Object.values(boxes).forEach((box) => observer.observe(box));
  window.cashFlowCharts = { render };
})();
