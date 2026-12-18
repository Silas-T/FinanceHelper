/**
 * public/js/svgCharts.js
 * ----------------------
 * Small chart helpers drawn as SVG (no chart library needed).
 * SVG is used instead of <canvas> so that every segment can be a real link
 * (<a>): clickable, reachable with the keyboard and readable by screen readers.
 *
 *   svgCharts.donut(box, slices, options)   ring chart, each slice a link
 *   svgCharts.sparkline(box, points, options) tiny line chart of a value over time
 *
 * Used by the dashboard and the assets page.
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

  window.svgCharts = { donut, sparkline };
})();
