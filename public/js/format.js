/**
 * format.js
 * ---------
 * Helper functions for displaying amounts and dates.
 * Amounts always come from the server in cents (integer).
 */

const euroFormatter = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const dateFormatter = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });

const format = {
  /** 123456 -> "€1,234.56" */
  euro(cents) {
    return euroFormatter.format((Number(cents) || 0) / 100);
  },

  /** "2026-12-01" -> "01/12/2026" */
  date(isoDate) {
    if (!isoDate) return '';
    const [y, m, d] = isoDate.split('-').map(Number);
    return dateFormatter.format(new Date(y, m - 1, d));
  },

  /**
   * Form input -> cents or NaN.
   * Accepts both "1234.56" and the German style "1.234,56".
   */
  parseEuroToCents(input) {
    let text = String(input).trim().replace(/\s|€/g, '');
    // German style: remove thousands dots, comma -> dot
    if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
    const value = Number(text);
    return text === '' || Number.isNaN(value) ? NaN : Math.round(value * 100);
  },

  /** Today's date as "YYYY-MM-DD" (default value for date inputs) */
  today() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  },
};

window.format = format;
