/**
 * format.js
 * ---------
 * Hilfsfunktionen zur deutschen Darstellung von Beträgen und Datumswerten.
 * Beträge kommen vom Server immer in Cent (Integer).
 */

const euroFormatter = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const dateFormatter = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

const format = {
  /** 123456 -> "1.234,56 €" */
  euro(cents) {
    return euroFormatter.format((Number(cents) || 0) / 100);
  },

  /** "2026-12-01" -> "01.12.2026" */
  date(isoDate) {
    if (!isoDate) return '';
    const [y, m, d] = isoDate.split('-').map(Number);
    return dateFormatter.format(new Date(y, m - 1, d));
  },

  /** Eingabe aus einem Formularfeld ("1.234,56" oder "1234.56") -> Cent oder NaN */
  parseEuroToCents(input) {
    let text = String(input).trim().replace(/\s|€/g, '');
    // Deutsches Format: Tausenderpunkte entfernen, Komma -> Punkt
    if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
    const value = Number(text);
    return text === '' || Number.isNaN(value) ? NaN : Math.round(value * 100);
  },

  /** Heutiges Datum als "YYYY-MM-DD" (für Standardwerte in Datumsfeldern) */
  today() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  },
};

window.format = format;
