// German number formatting and parsing. Money is handled in integer cents.

const LOCALE = 'de-DE';

const euroFormat = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR' });

/** 123456 → "1.234,56 €" (rounds to whole cents for display only). */
export function formatEuro(cents) {
  return euroFormat.format(Math.round(cents) / 100);
}

const unitEuroFormat = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

/**
 * Unit price: like formatEuro, but with up to 4 decimals when it is not a whole cent amount,
 * so quantity × unit price matches the line total (24.6 ct → "0,246 €").
 */
export function formatUnitEuro(cents) {
  return unitEuroFormat.format(Math.round(cents * 100) / 10000);
}

/** 1234.5 → "1.234,5" with at most `maxDecimals` decimals. */
export function formatNumber(value, maxDecimals = 2) {
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: maxDecimals }).format(value);
}

/** 0.065 → "6,5 %". */
export function formatPercent(fraction, maxDecimals = 2) {
  return `${formatNumber(fraction * 100, maxDecimals)}\u00a0%`;
}

/** ISO timestamp → "21.12.2026". */
export function formatDate(iso) {
  return new Date(iso).toLocaleDateString(LOCALE, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/** ISO timestamp → "21.12.2026, 14:05". */
export function formatDateTime(iso) {
  return new Date(iso).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * Parse a number typed by a German user: "1.234,56", "1234,56", "12.5" and "12" all work.
 * Returns NaN for anything else (including empty input).
 */
export function parseNumber(text) {
  let s = String(text ?? '')
    .trim()
    .replace(/\s/g, '');
  if (s === '') return NaN;
  if (s.includes(',')) {
    // comma is the decimal separator, dots are thousands separators
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    // "1.234" or "1.234.567": dots as thousands separators
    s = s.replace(/\./g, '');
  }
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

/** Value for an input field: 12.5 → "12,5", without thousands separators. */
export function toInputNumber(value, maxDecimals = 4) {
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  const rounded = Number(value.toFixed(maxDecimals));
  return String(rounded).replace('.', ',');
}

/** Cents → euro input value: 1250 → "12,50". */
export function centsToInput(cents) {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2).replace('.', ',');
}

/** 83.05 → "1 h 23 min", 45 → "45 min", 1563 → "26 h 3 min" (rounded to whole minutes). */
export function formatDuration(minutes) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins}\u00a0min`;
  return `${formatNumber(hours, 0)}\u00a0h ${mins}\u00a0min`;
}
