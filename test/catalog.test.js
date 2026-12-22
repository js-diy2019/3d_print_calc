import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  appMaterial,
  buildIndex,
  catalogValues,
  parseSynonyms,
  searchCatalog,
} from '../public/js/catalog.js';
import { colorDistance, normalizeHex } from '../public/js/color.js';
import { t } from '../public/js/i18n/index.js';
import { filamentSchema, MATERIALS } from '../server/routes/filaments.js';

const catalog = JSON.parse(
  fs.readFileSync(new URL('../public/vendor/filament-catalog.json', import.meta.url), 'utf8'),
);
const index = buildIndex(catalog);
const synonyms = parseSynonyms(t('catalog.synonyms'));
const search = (query, options) => searchCatalog(index, query, { synonyms, ...options });

describe('appMaterial', () => {
  it.each([
    ['PLA', 'PLA'],
    ['pla+', 'PLA'],
    ['PLA+WOOD', 'PLA'],
    ['PLA-GF12', 'PLA'],
    ['HTPLA+', 'PLA'],
    ['PETG-CF', 'PETG'],
    ['TPU-95A', 'TPU'],
    ['PA6-CF', 'PA'],
    ['PA612-CF15', 'PA'],
    ['PAHT-CF', 'PA'],
    ['PC+ABS', 'PC'],
    ['ASA-X', 'ASA'],
    ['PPA-CF', 'other'],
    ['PCTG', 'other'],
    ['PET-CF', 'other'],
    ['HIPS', 'other'],
    ['', 'other'],
    [null, 'other'],
  ])('%s → %s', (name, expected) => {
    expect(appMaterial(name)).toBe(expected);
    expect(MATERIALS).toContain(expected);
  });
});

describe('catalog search', () => {
  it('finds a filament by brand, material and color, also with German color names', () => {
    for (const query of ['Bambu PLA Jade White', 'jade bambulab pla', 'bambu pla jade weiß']) {
      expect(search(query).entries[0], query).toMatchObject({
        brand: 'Bambu Lab',
        material: 'PLA',
        color: 'Jade White',
        colorHex: '#FFFFFF',
        weightG: 1000,
      });
    }
    const { entries } = search('prusament petg schwarz');
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) expect(entry.brand).toBe('Prusament');
  });

  it('needs every word, ignores accents and limits the result', () => {
    expect(search('bambu gibtsnicht')).toEqual({ entries: [], total: 0 });
    expect(search('  ')).toEqual({ entries: [], total: 0 });
    expect(search('- +')).toEqual({ entries: [], total: 0 });
    expect(search('grün').total).toBe(search('GRUN').total);
    const many = search('pla', { limit: 5 });
    expect(many.entries).toHaveLength(5);
    expect(many.total).toBeGreaterThan(1000);
  });

  it('lists the exact material first', () => {
    const { entries } = search('bambu pla schwarz');
    expect(entries[0]).toMatchObject({ brand: 'Bambu Lab', material: 'PLA', color: 'Black' });
  });

  it('has one entry per spool size', () => {
    const small = buildIndex({
      products: [
        {
          brand: 'X',
          name: '{color_name}',
          material: 'PLA',
          density: 1.24,
          weights: [250, 1000],
          colors: [['Red', null]],
        },
      ],
    });
    const { entries } = searchCatalog(small, 'x red');
    expect(entries.map((e) => e.weightG)).toEqual([250, 1000]);
    expect(entries[0].colorHex).toBeNull();
  });
});

describe('catalogValues', () => {
  it('fills everything but the price', () => {
    expect(catalogValues(search('bambu pla jade white').entries[0])).toEqual({
      name: 'PLA Jade White',
      brand: 'Bambu Lab',
      material: 'PLA',
      color: 'Jade White',
      colorHex: '#FFFFFF',
      spoolWeightG: 1000,
      densityGCm3: 1.24,
    });
  });

  it('every entry of the bundled catalog is accepted by the API', () => {
    const invalid = index
      .map(catalogValues)
      .filter((values) => !filamentSchema.safeParse({ ...values, spoolPriceCt: 1999 }).success);
    expect(index.length).toBeGreaterThan(5000);
    expect(invalid).toEqual([]);
  });

  it('the bundled catalog names its source and comes with its licence', () => {
    expect(catalog).toMatchObject({
      source: expect.stringContaining('SpoolmanDB'),
      license: 'MIT',
    });
    const licence = new URL('../public/vendor/filament-catalog.LICENSE', import.meta.url);
    expect(fs.readFileSync(licence, 'utf8')).toContain('MIT License');
  });
});

describe('colors', () => {
  it('normalizes color values', () => {
    expect(normalizeHex(' 1a2b3c ')).toBe('#1A2B3C');
    expect(normalizeHex('#1A2B3CFF')).toBe('#1A2B3C');
    for (const text of ['', null, 'red', '#FFF', '#12345']) expect(normalizeHex(text)).toBeNull();
  });

  it('measures how similar two colors are', () => {
    expect(colorDistance('#123456', '#123456')).toBe(0);
    expect(colorDistance('#FF0000', '#C12E1F')).toBeLessThan(colorDistance('#FF0000', '#000000'));
  });
});
