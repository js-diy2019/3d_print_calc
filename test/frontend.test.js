import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  formatEuro,
  formatUnitEuro,
  formatNumber,
  formatPercent,
  parseNumber,
  toInputNumber,
  centsToInput,
} from '../public/js/format.js';
import { t } from '../public/js/i18n/index.js';
import de from '../public/js/i18n/de.js';

// Intl uses a no-break space before the unit
const nbsp = (s) => s.replace(/ /g, '\u00a0');

describe('format.js', () => {
  it('formats cents as German euros', () => {
    expect(formatEuro(123456)).toBe(nbsp('1.234,56 €'));
    expect(formatEuro(5)).toBe(nbsp('0,05 €'));
    expect(formatEuro(1999.6)).toBe(nbsp('20,00 €'));
  });

  it('formats unit prices with up to 4 decimals', () => {
    expect(formatUnitEuro(25)).toBe(nbsp('0,25 €'));
    expect(formatUnitEuro(24.6)).toBe(nbsp('0,246 €'));
    expect(formatUnitEuro(1000 / 3)).toBe(nbsp('3,3333 €'));
    expect(formatUnitEuro(123456)).toBe(nbsp('1.234,56 €'));
  });

  it('formats numbers and percentages', () => {
    expect(formatNumber(5000, 0)).toBe('5.000');
    expect(formatNumber(1.2345)).toBe('1,23');
    expect(formatPercent(0.065)).toBe(nbsp('6,5 %'));
    expect(formatPercent(0.19)).toBe(nbsp('19 %'));
  });

  it.each([
    ['12,50', 12.5],
    ['1.234,56', 1234.56],
    ['1234,56', 1234.56],
    ['12.5', 12.5],
    ['1.234', 1234],
    ['1.234.567', 1234567],
    [' 7 ', 7],
    ['0,5', 0.5],
    [',5', 0.5],
    ['-3', -3],
  ])('parses "%s" as %s', (input, expected) => {
    expect(parseNumber(input)).toBe(expected);
  });

  it.each(['', '  ', 'abc', '12a', '1,2,3', '€5'])('rejects "%s"', (input) => {
    expect(parseNumber(input)).toBeNaN();
  });

  it('prepares values for input fields', () => {
    expect(toInputNumber(32.47)).toBe('32,47');
    expect(toInputNumber(0.07 * 100)).toBe('7');
    expect(toInputNumber(null)).toBe('');
    expect(centsToInput(1250)).toBe('12,50');
    expect(centsToInput(5)).toBe('0,05');
    expect(centsToInput(null)).toBe('');
  });
});

describe('i18n', () => {
  it('replaces placeholders', () => {
    expect(t('nav.loggedInAs', { name: 'Anna' })).toBe('Angemeldet als Anna');
    expect(t('missing.key')).toBe('missing.key');
  });

  it('every key used with t("…") in the frontend exists in de.js', () => {
    const root = new URL('../public/js', import.meta.url).pathname;
    const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js'));
    const missing = [];
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      for (const [, key] of source.matchAll(/\bt\(\s*'([^'$]+)'/g)) {
        if (!(key in de)) missing.push(`${file}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('has a German text for every server error code the API can return', () => {
    const codes = new Set();
    const serverRoot = new URL('../server', import.meta.url).pathname;
    for (const file of fs.readdirSync(serverRoot, { recursive: true })) {
      if (!file.endsWith('.js')) continue;
      const source = fs.readFileSync(path.join(serverRoot, file), 'utf8');
      for (const [, code] of source.matchAll(/HttpError\(\d+, '([a-z_]+)'/g)) codes.add(code);
      // codes set by the error handler itself
      for (const [, code] of source.matchAll(/code = '([a-z_]+)'/g)) codes.add(code);
    }
    const missing = [...codes].filter((code) => !(`error.${code}` in de));
    expect(codes.size).toBeGreaterThan(5);
    expect(missing).toEqual([]);
    expect(codes).toContain('internal_error');
  });

  it('has a German text for every server field error code', async () => {
    const { serverFieldError } = await import('../public/js/forms.js');
    for (const code of ['too_small', 'too_big', 'invalid_type', 'invalid_format', 'not_found']) {
      expect(de[serverFieldError(code)]).toBeTruthy();
      expect(serverFieldError(code)).not.toBe('validation.invalid');
    }
    expect(serverFieldError('something_else')).toBe('validation.invalid');
  });
});
