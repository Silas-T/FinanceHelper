/**
 * format.js
 * ---------
 * Helper functions for displaying amounts and dates.
 * Amounts always come from the server in cents (integer).
 */

const euroFormatter = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const inputFormatter = new Intl.NumberFormat('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
   * Form input -> cents, or NaN if it is not a valid amount.
   * Understands the usual ways of writing an amount:
   *   "1234.56", "1234,56", "1.234,56", "1,234.56", "1 234,56", "€ 12", "-50"
   *   "250.000" and "1.500" -> 250,000 € and 1,500 € (not 250 € / 1.50 €)
   * Rules: if both "." and "," appear, the last one is the decimal separator.
   * If only one of them appears and exactly three digits follow it (or it
   * appears several times), it separates thousands – an amount of money
   * never has three decimals. Otherwise it is the decimal separator.
   * More than two decimals or wrongly placed separators give NaN.
   */
  parseEuroToCents(input) {
    let text = String(input).trim().replace(/[\s\u00a0\u202f'€]/g, '');
    let sign = 1;
    if (/^[-−+]/.test(text)) {
      sign = text[0] === '+' ? 1 : -1;
      text = text.slice(1);
    }
    if (!/^[\d.,]*\d[\d.,]*$/.test(text)) return NaN;

    // Find the decimal separator (null = the amount has no decimals)
    const lastDot = text.lastIndexOf('.');
    const lastComma = text.lastIndexOf(',');
    let decimal = null;
    if (lastDot >= 0 && lastComma >= 0) {
      decimal = lastDot > lastComma ? '.' : ',';
    } else if (lastDot >= 0 || lastComma >= 0) {
      const separator = lastDot >= 0 ? '.' : ',';
      const count = text.split(separator).length - 1;
      const digitsAfter = text.length - text.lastIndexOf(separator) - 1;
      const looksLikeThousands = count > 1 || (digitsAfter === 3 && /^[1-9]\d{0,2}$/.test(text.split(separator)[0]));
      if (!looksLikeThousands) decimal = separator;
    }

    let whole = text;
    let fraction = '';
    if (decimal) {
      const index = text.lastIndexOf(decimal);
      whole = text.slice(0, index);
      fraction = text.slice(index + 1);
      if (!/^\d{0,2}$/.test(fraction)) return NaN; // e.g. "12.345,678" or "0,505"
    }
    // Thousands separators (the other sign) must sit between groups of three digits
    if (/[.,]/.test(whole)) {
      if (!/^\d{1,3}([.,])\d{3}(\1\d{3})*$/.test(whole)) return NaN;
      whole = whole.replace(/[.,]/g, '');
    }
    if (whole === '' && fraction === '') return NaN;
    const cents = Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0'));
    return cents === 0 ? 0 : sign * cents;
  },

  /** 25000000 -> "250,000.00" – how an amount is written back into an input field */
  euroInput(cents) {
    return inputFormatter.format(cents / 100);
  },

  /** Today's date as "YYYY-MM-DD" (default value for date inputs) */
  today() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  },
};

window.format = format;

/*
 * Amount fields marked with data-euro show the understood amount as soon as
 * the user leaves the field, e.g. "250.000" -> "250,000.00" or "12,5" -> "12.50".
 * So nobody is surprised by how an input was read; invalid text stays as typed
 * and the form's validation explains the problem.
 */
document.addEventListener('change', (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.matches('[data-euro]') || input.value.trim() === '') return;
  const cents = format.parseEuroToCents(input.value);
  if (Number.isFinite(cents)) input.value = format.euroInput(cents);
});
