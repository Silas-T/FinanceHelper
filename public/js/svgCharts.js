/**
 * public/js/svgCharts.js
 * ----------------------
 * Small chart helpers drawn as SVG (no chart library needed).
 * SVG is used instead of <canvas> so that every segment can be a real link
 * (<a>): clickable, reachable with the keyboard and readable by screen readers.
 *
 *   svgCharts.donut(box, slices, options)   ring chart, each slice a link
 *   svgCharts.sparkline(box, points, options) tiny line chart of a value over time
 *   svgCharts.timeChart(box, data, options)   stacked areas, lines and a range band over
 *                                             time, with axes, legend and a hover readout
 *
 * Used by the dashboard, the assets page and the net worth page.
 */
(() => {
  const SVG = 'http://www.w3.org/2000/svg';

  /** Creates an SVG element with the given attributes. */
  function svg(tag, attributes = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  /**
   * Ring chart. Each slice is a dashed circle stroke wrapped in a link.
   * @param {HTMLElement} box container, its content is replaced
   * @param {{ label: string, color: string, cents: number, href: string, title?: string }[]} slices
   * @param {{ ariaLabel: string, centerLabel: string, centerValue: string }} options
   */
  function donut(box, slices, { ariaLabel, centerLabel, centerValue }) {
    const total = slices.reduce((sum, slice) => sum + slice.cents, 0);
    const radius = 70;
    const circumference = 2 * Math.PI * radius;
    const chart = svg('svg', { viewBox: '0 0 200 200', role: 'group', 'aria-label': ariaLabel });
    let offset = 0;
    for (const slice of slices) {
      if (total <= 0 || slice.cents <= 0) continue;
      const length = (slice.cents / total) * circumference;
      const link = svg('a', { href: slice.href, class: 'chart-link' });
      const title = svg('title');
      title.textContent = slice.title || slice.label;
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
    // Label and total in the middle of the ring
    const label = svg('text', { x: 100, y: 96, 'text-anchor': 'middle', class: 'donut__label' });
    label.textContent = centerLabel;
    // Long amounts ("€281,300.00") get a smaller font so they fit into the hole
    const value = svg('text', {
      x: 100, y: 118, 'text-anchor': 'middle', class: 'donut__value',
      'font-size': Math.min(17, 160 / Math.max(centerValue.length, 1)).toFixed(1),
    });
    value.textContent = centerValue;
    chart.append(label, value);
    box.replaceChildren(chart);
  }

  /**
   * Tiny line chart (no axes) for a value over time, e.g. the value history
   * of an asset. With fewer than two points nothing is drawn.
   * @param {HTMLElement} box container, its content is replaced
   * @param {{ date: string, cents: number }[]} points sorted by date
   * @param {{ ariaLabel: string, rising?: boolean }} options rising -> green line, else red
   */
  function sparkline(box, points, { ariaLabel, rising = true }) {
    box.replaceChildren();
    if (points.length < 2) return;
    const width = 200;
    const height = 48;
    const pad = 4;
    // x by real time distance, so irregular update dates are shown correctly
    const times = points.map((point) => Date.parse(point.date + 'T00:00:00Z'));
    const first = times[0];
    const span = Math.max(times.at(-1) - first, 1);
    const values = points.map((point) => point.cents);
    const low = Math.min(...values);
    const range = Math.max(Math.max(...values) - low, 1);
    const coords = points.map((point, index) => [
      pad + ((times[index] - first) / span) * (width - 2 * pad),
      height - pad - ((point.cents - low) / range) * (height - 2 * pad),
    ]);

    const chart = svg('svg', {
      viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': ariaLabel, preserveAspectRatio: 'none',
    });
    const area = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    chart.append(
      svg('polygon', {
        points: `${coords[0][0]},${height} ${area} ${coords.at(-1)[0]},${height}`,
        class: 'sparkline__area' + (rising ? '' : ' sparkline__area--down'),
      }),
      svg('polyline', {
        points: area,
        class: 'sparkline__line' + (rising ? '' : ' sparkline__line--down'),
        'vector-effect': 'non-scaling-stroke',
      }),
    );
    box.append(chart);
  }

  // ---------- Time chart (net worth history and forecast) ----------

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const compactEuro = new Intl.NumberFormat('en-IE', {
    style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1,
  });

  /** Clean axis steps: 1, 2, 2.5, 5 × 10^n, about `count` ticks between min and max */
  function niceTicks(min, max, count = 4) {
    const raw = (max - min) / count || 1;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= raw);
    const ticks = [];
    for (let value = Math.floor(min / step) * step; value <= max + step * 0.001; value += step) {
      ticks.push(Math.round(value));
    }
    if (ticks.at(-1) < max) ticks.push(ticks.at(-1) + step);
    return ticks;
  }

  /** First days of months between two ISO dates, every `step` months (1, 3, 6, 12, 24 …) */
  function monthTicks(from, to, maxCount) {
    const [fromYear, fromMonth] = from.split('-').map(Number);
    const [toYear, toMonth] = to.split('-').map(Number);
    const span = (toYear - fromYear) * 12 + (toMonth - fromMonth);
    const step = [1, 2, 3, 6, 12, 24, 60, 120].find((candidate) => span / candidate <= maxCount) ?? 120;
    const ticks = [];
    // Start at the first month after `from` that is a multiple of the step (years start in January)
    let index = fromYear * 12 + fromMonth; // month after `from` (0-based months + 1)
    while (index % step !== 0) index += 1;
    for (; index <= toYear * 12 + toMonth - 1; index += step) {
      const year = Math.floor(index / 12);
      const month = index % 12;
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-01`;
      if (iso > from && iso <= to) ticks.push({ iso, label: step >= 12 ? String(year) : `${MONTHS[month]} ${String(year).slice(2)}` });
    }
    return ticks;
  }

  /**
   * Chart of values over time, drawn into `box` (its content is replaced).
   * Positive stacks are piled up from 0, negative stacks down from 0, lines are
   * drawn on top, an optional band (low–high) behind everything.
   * Hovering, touching or using the arrow keys shows all values at a date.
   *
   * @param {HTMLElement} box
   * @param {object} data
   * @param {string[]} data.dates ISO dates, ascending
   * @param {{ label, color, values: number[], href? }[]} [data.stacks]     areas above 0
   * @param {{ label, color, values: number[], href? }[]} [data.negative]   areas below 0 (values ≥ 0)
   * @param {{ label, color, values: number[], endLabel? }[]} [data.lines]
   * @param {{ label, color, low: number[], high: number[] }} [data.band]
   * @param {{ ariaLabel: string, format: (cents) => string, formatDate: (iso) => string, height?: number }} options
   */
  function timeChart(box, data, options) {
    const { dates } = data;
    const stacks = data.stacks ?? [];
    const negative = data.negative ?? [];
    const lines = data.lines ?? [];
    const { band } = data;
    const width = Math.max(280, Math.round(box.clientWidth || 600));
    const height = options.height ?? (width < 500 ? 240 : 300);
    const margin = { top: 16, right: 12, bottom: 28, left: width < 500 ? 52 : 64 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;

    // Running totals of the stacks: tops[i][k] = top edge of stack i at point k
    const pile = (list, sign) => {
      const edges = [dates.map(() => 0)];
      for (const stack of list) edges.push(stack.values.map((value, k) => edges.at(-1)[k] + sign * Math.max(0, value)));
      return edges;
    };
    const upEdges = pile(stacks, 1);
    const downEdges = pile(negative, -1);

    const allValues = [0, ...upEdges.at(-1), ...downEdges.at(-1), ...lines.flatMap((line) => line.values)];
    if (band) allValues.push(...band.low, ...band.high);
    const ticks = niceTicks(Math.min(...allValues), Math.max(...allValues));
    const yMin = ticks[0];
    const yMax = ticks.at(-1);
    const times = dates.map((date) => Date.parse(date));
    const t0 = times[0];
    const t1 = times.at(-1) > t0 ? times.at(-1) : t0 + 1;
    const x = (k) => margin.left + ((times[k] - t0) / (t1 - t0)) * plotWidth;
    const xTime = (time) => margin.left + ((time - t0) / (t1 - t0)) * plotWidth;
    const y = (value) => margin.top + (1 - (value - yMin) / (yMax - yMin || 1)) * plotHeight;

    const chart = svg('svg', {
      viewBox: `0 0 ${width} ${height}`, class: 'time-chart__svg', role: 'img', 'aria-label': options.ariaLabel,
      tabindex: '0', width, height,
    });

    // Grid lines and y-axis labels
    for (const tick of ticks) {
      chart.append(svg('line', {
        x1: margin.left, x2: width - margin.right, y1: y(tick), y2: y(tick),
        class: tick === 0 ? 'time-chart__zero' : 'time-chart__grid',
      }));
      const label = svg('text', { x: margin.left - 8, y: y(tick) + 4, class: 'time-chart__tick', 'text-anchor': 'end' });
      label.textContent = compactEuro.format(tick / 100);
      chart.append(label);
    }
    // X-axis labels
    for (const tick of monthTicks(dates[0], dates.at(-1), Math.max(2, Math.floor(plotWidth / 70)))) {
      const label = svg('text', { x: xTime(Date.parse(tick.iso)), y: height - 8, class: 'time-chart__tick', 'text-anchor': 'middle' });
      label.textContent = tick.label;
      chart.append(label);
    }

    // Band (e.g. pessimistic–optimistic) as a light wash with thin edges
    const pathOf = (values) => values.map((value, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(value).toFixed(1)}`).join('');
    if (band) {
      const back = band.low.map((_, k) => band.low.length - 1 - k);
      const outline = pathOf(band.high) + back.map((k) => `L${x(k).toFixed(1)},${y(band.low[k]).toFixed(1)}`).join('') + 'Z';
      chart.append(svg('path', { d: outline, fill: band.color, class: 'time-chart__band' }));
      chart.append(svg('path', { d: pathOf(band.high), stroke: band.color, class: 'time-chart__band-edge' }));
      chart.append(svg('path', { d: pathOf(band.low), stroke: band.color, class: 'time-chart__band-edge' }));
    }

    // Stacked areas; a white edge on top of each layer keeps neighbours apart
    const area = (lower, upper) => pathOf(upper) + lower.map((_, k) => lower.length - 1 - k)
      .map((k) => `L${x(k).toFixed(1)},${y(lower[k]).toFixed(1)}`).join('') + 'Z';
    const drawStacks = (list, edges) => list.forEach((stack, i) => {
      chart.append(svg('path', { d: area(edges[i], edges[i + 1]), fill: stack.color, class: 'time-chart__area' }));
      chart.append(svg('path', { d: pathOf(edges[i + 1]), class: 'time-chart__gap' }));
    });
    drawStacks(stacks, upEdges);
    drawStacks(negative, downEdges);
    if (negative.length || stacks.length) {
      chart.append(svg('line', { x1: margin.left, x2: width - margin.right, y1: y(0), y2: y(0), class: 'time-chart__zero' }));
    }

    // Lines with a dot and the value at the end
    for (const line of lines) {
      chart.append(svg('path', { d: pathOf(line.values), stroke: line.color, class: 'time-chart__line' }));
      const last = line.values.length - 1;
      chart.append(svg('circle', { cx: x(last), cy: y(line.values[last]), r: 4, fill: line.color, class: 'time-chart__dot' }));
      if (line.endLabel) {
        const above = y(line.values[last]) - margin.top > 22;
        const label = svg('text', {
          x: x(last) - 6, y: y(line.values[last]) + (above ? -10 : 18), 'text-anchor': 'end', class: 'time-chart__end-label',
        });
        label.textContent = options.format(line.values[last]);
        chart.append(label);
      }
    }

    // Hover readout: a hairline snaps to the nearest date, the tooltip lists every series
    const crosshair = svg('line', { y1: margin.top, y2: margin.top + plotHeight, class: 'time-chart__crosshair', visibility: 'hidden' });
    const marker = svg('g', { visibility: 'hidden' });
    chart.append(crosshair, marker);
    const hit = svg('rect', { x: margin.left, y: 0, width: plotWidth, height, class: 'time-chart__hit' });
    chart.append(hit);

    const tooltip = document.createElement('div');
    tooltip.className = 'time-chart__tooltip';
    tooltip.hidden = true;
    tooltip.setAttribute('role', 'status');
    let current = null;

    function rows(k) {
      const list = [];
      for (const line of lines) list.push({ label: line.label, color: line.color, value: line.values[k], kind: 'line' });
      if (band) {
        list.push({ label: `${band.label} (high)`, color: band.color, value: band.high[k], kind: 'band' });
        list.push({ label: `${band.label} (low)`, color: band.color, value: band.low[k], kind: 'band' });
      }
      for (const stack of [...stacks].reverse()) list.push({ label: stack.label, color: stack.color, value: stack.values[k], kind: 'area' });
      for (const stack of negative) list.push({ label: stack.label, color: stack.color, value: -stack.values[k], kind: 'area' });
      return list;
    }

    function show(k) {
      current = k;
      const left = x(k);
      crosshair.setAttribute('x1', left);
      crosshair.setAttribute('x2', left);
      crosshair.setAttribute('visibility', 'visible');
      marker.replaceChildren(...lines.map((line) => svg('circle', {
        cx: left, cy: y(line.values[k]), r: 4, fill: line.color, class: 'time-chart__dot',
      })));
      marker.setAttribute('visibility', 'visible');

      const title = document.createElement('div');
      title.className = 'time-chart__tooltip-date';
      title.textContent = options.formatDate(dates[k]);
      const list = document.createElement('ul');
      for (const row of rows(k)) {
        const item = document.createElement('li');
        const key = document.createElement('span');
        key.className = `time-chart__key time-chart__key--${row.kind}`;
        key.style.setProperty('--key-color', row.color);
        const value = document.createElement('strong');
        value.textContent = options.format(row.value);
        const label = document.createElement('span');
        label.textContent = row.label;
        item.append(key, value, label);
        list.append(item);
      }
      tooltip.replaceChildren(title, list);
      tooltip.hidden = false;
      // Next to the crosshair, flipped to the left in the right half of the chart
      const boxWidth = box.clientWidth || width;
      const scale = boxWidth / width;
      const tipWidth = tooltip.offsetWidth;
      let position = left * scale + 12;
      if (position + tipWidth > boxWidth) position = left * scale - tipWidth - 12;
      tooltip.style.left = `${Math.max(0, position)}px`;
    }

    function hide() {
      current = null;
      crosshair.setAttribute('visibility', 'hidden');
      marker.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    }

    function nearest(event) {
      const rect = chart.getBoundingClientRect();
      const px = ((event.clientX - rect.left) / rect.width) * width;
      const time = t0 + ((px - margin.left) / plotWidth) * (t1 - t0);
      let best = 0;
      for (let k = 1; k < times.length; k += 1) {
        if (Math.abs(times[k] - time) < Math.abs(times[best] - time)) best = k;
      }
      return best;
    }

    chart.addEventListener('pointermove', (event) => show(nearest(event)));
    chart.addEventListener('pointerdown', (event) => show(nearest(event)));
    chart.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') hide(); });
    chart.addEventListener('blur', hide);
    chart.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[event.key];
      if (event.key === 'Escape') return hide();
      if (step === undefined) return;
      event.preventDefault();
      const start = current ?? (step > 0 ? -1 : dates.length);
      show(Math.min(dates.length - 1, Math.max(0, start + step)));
    });

    // Legend above the chart: areas as squares, lines as short strokes; links where given
    const legend = document.createElement('ul');
    legend.className = 'time-chart__legend';
    const legendItem = (label, color, kind, href) => {
      const item = document.createElement('li');
      const key = document.createElement('span');
      key.className = `time-chart__key time-chart__key--${kind}`;
      key.style.setProperty('--key-color', color);
      const text = document.createElement(href ? 'a' : 'span');
      text.textContent = label;
      if (href) text.href = href;
      item.append(key, text);
      legend.append(item);
    };
    for (const line of lines) legendItem(line.label, line.color, 'line');
    if (band) legendItem(band.label, band.color, 'band');
    for (const stack of [...stacks].reverse()) legendItem(stack.label, stack.color, 'area', stack.href);
    for (const stack of negative) legendItem(stack.label, stack.color, 'area', stack.href);

    const frame = document.createElement('div');
    frame.className = 'time-chart__frame';
    frame.append(chart, tooltip);
    box.replaceChildren(legend, frame);

    // Draw again when the width changes (phone rotation, sidebar), at most once per frame
    if (!box.timeChartObserver && 'ResizeObserver' in window) {
      let lastWidth = box.clientWidth;
      let pending = false;
      box.timeChartObserver = new ResizeObserver(() => {
        if (pending || Math.abs(box.clientWidth - lastWidth) < 8) return;
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          lastWidth = box.clientWidth;
          if (box.timeChartRedraw) box.timeChartRedraw();
        });
      });
      box.timeChartObserver.observe(box);
    }
    box.timeChartRedraw = () => timeChart(box, data, options);
  }

  window.svgCharts = { donut, sparkline, timeChart };
})();
