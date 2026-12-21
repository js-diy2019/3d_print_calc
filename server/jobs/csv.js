// CSV export of jobs for Excel with German settings: semicolon, decimal comma, UTF-8 with BOM.
// Column titles and status names come from the UI strings (public/js/i18n/de.js).
import de from '../../public/js/i18n/de.js';

const COLUMNS = [
  ['csv.date', (j) => formatDate(j.createdAt)],
  ['csv.title', (j) => j.title],
  ['csv.status', (j) => de[`jobs.status.${j.status}`] ?? j.status],
  ['csv.customer', (j) => j.customerName ?? ''],
  ['csv.quantity', (j) => j.quantity],
  ['csv.plates', (j) => j.result.plates],
  ['csv.printHours', (j) => decimal(j.result.printMinutes / 60, 2)],
  ['csv.materialGrams', (j) => decimal(j.result.materialGrams, 1)],
  ['csv.cost', (j) => euros(j.result.costCt)],
  ['csv.net', (j) => euros(j.result.netCt)],
  ['csv.vat', (j) => euros(j.result.vatCt)],
  ['csv.gross', (j) => euros(j.result.grossCt)],
  ['csv.perPart', (j) => euros(j.result.grossPerPartCt)],
  ['csv.profit', (j) => euros(j.result.profitCt)],
  ['csv.notes', (j) => j.notes ?? ''],
];

const dateFormat = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

function formatDate(iso) {
  return dateFormat.format(new Date(iso));
}

/** 1234.5 → "1234,50" (no thousands separator, so Excel reads it as a number). */
function decimal(value, digits) {
  return value.toFixed(digits).replace('.', ',');
}

function euros(cents) {
  return decimal(Math.round(cents) / 100, 2);
}

/** Quote a cell; text starting with = + - @ is prefixed so Excel does not run it as a formula. */
function cell(value) {
  let text = String(value ?? '');
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[";\r\n]/.test(text) || text !== text.trim()) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** @param {object[]} jobs summaries with `result` */
export function jobsToCsv(jobs) {
  const lines = [COLUMNS.map(([key]) => cell(de[key]))];
  for (const job of jobs) lines.push(COLUMNS.map(([, get]) => cell(get(job))));
  return `\uFEFF${lines.map((line) => line.join(';')).join('\r\n')}\r\n`;
}
