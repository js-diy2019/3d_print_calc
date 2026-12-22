// Filament catalog: search in the local copy of SpoolmanDB (public/vendor/filament-catalog.json,
// updated with "npm run catalog"). Pure functions except loadCatalog(), tested in
// test/catalog.test.js.
import { normalizeHex } from './color.js';

const CATALOG_URL = '/vendor/filament-catalog.json';

// Product names the catalog uses as material
const MATERIAL_ALIASES = { HTPLA: 'PLA', PLAX: 'PLA', EASYASA: 'ASA', PCPBT: 'PC' };
const BASE_MATERIALS = ['PLA', 'PETG', 'ASA', 'ABS', 'TPU', 'PC'];

/**
 * Material of the app for a material name from the catalog or a slicer:
 * "PLA+" → PLA, "PA6-CF" → PA, "PC+ABS" → PC, unknown → other.
 */
export function appMaterial(name) {
  const base = String(name ?? '')
    .trim()
    .toUpperCase()
    .split(/[-+\s]/)[0];
  if (/^PA(\d+|HT)?$/.test(base)) return 'PA';
  if (BASE_MATERIALS.includes(base)) return base;
  return MATERIAL_ALIASES[base] ?? 'other';
}

/** Lower case without accents: "Weiß" → "weiss", "Grün" → "grun". */
function fold(text) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');
}

/** Words of a text; "PLA+" stays one word, "PLA+Wood" also counts as "pla" and "wood". */
function words(text) {
  const parts = fold(text)
    .split(/[^\p{L}\p{N}+]+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  return parts.flatMap((word) =>
    word.includes('+') ? [word, ...word.split('+').filter(Boolean)] : [word],
  );
}

/** One entry per product, color and spool size, with the words to search in. */
export function buildIndex(catalog) {
  return catalog.products.flatMap((product) => {
    const brandWords = words(product.brand);
    return product.colors.flatMap(([color, hex]) => {
      const title = product.name.replace('{color_name}', color);
      const searchWords = new Set([
        ...brandWords,
        brandWords.join(''), // "bambulab"
        ...words(product.material),
        ...words(title),
        ...words(color),
      ]);
      return product.weights.map((weightG) => ({
        brand: product.brand,
        material: product.material,
        title,
        color,
        colorHex: normalizeHex(hex),
        weightG,
        density: product.density,
        words: [...searchWords],
      }));
    });
  });
}

/** "schwarz=black grau=gray/grey" → Map { "schwarz" → ["black"], "grau" → ["gray", "grey"] } */
export function parseSynonyms(text) {
  return new Map(
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((pair) => {
        const [word, meanings] = pair.split('=');
        return [fold(word), meanings.split('/')];
      }),
  );
}

/**
 * Entries in which every word of the query starts a word of the entry, whole-word matches first.
 * Synonyms translate color names, because the catalog is in English.
 * @returns {{ entries: object[], total: number }}  at most `limit` entries
 */
export function searchCatalog(index, query, { synonyms = new Map(), limit = 50 } = {}) {
  const tokens = [...new Set(fold(query).split(/[^\p{L}\p{N}+]+/u))]
    .filter((token) => /[\p{L}\p{N}]/u.test(token))
    .map((token) => {
      const translated =
        token.length < 3
          ? []
          : [...synonyms].flatMap(([word, meanings]) => (word.startsWith(token) ? meanings : []));
      return [token, ...translated];
    });
  if (tokens.length === 0) return { entries: [], total: 0 };

  const matches = [];
  for (const entry of index) {
    let score = 0;
    const found = tokens.every((options) => {
      if (options.some((option) => entry.words.includes(option))) {
        score += 1;
        // "PLA" lists plain PLA before PLA+ and PLA-CF
        if (options[0] === fold(entry.material)) score += 1;
        return true;
      }
      return options.some((option) => entry.words.some((word) => word.startsWith(option)));
    });
    if (found) matches.push({ entry, score });
  }
  // the sort is stable: equal scores keep the catalog order (brand, product, color)
  matches.sort((a, b) => b.score - a.score);
  return { entries: matches.slice(0, limit).map((m) => m.entry), total: matches.length };
}

/** Values for the filament form. The catalog has no prices. */
export function catalogValues(entry) {
  const named = entry.title.toUpperCase().includes(entry.material);
  return {
    name: (named ? entry.title : `${entry.material} ${entry.title}`).slice(0, 100).trim(),
    brand: entry.brand,
    material: appMaterial(entry.material),
    color: entry.color.slice(0, 50).trim(),
    colorHex: entry.colorHex,
    spoolWeightG: entry.weightG,
    densityGCm3: entry.density,
  };
}

let loading = null;

/** Search index of the catalog, loaded once when it is first needed. */
export function loadCatalog() {
  loading ??= fetch(CATALOG_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`Filament catalog: HTTP ${res.status}`);
      return res.json();
    })
    .then(buildIndex)
    .catch((error) => {
      loading = null; // try again next time
      throw error;
    });
  return loading;
}
