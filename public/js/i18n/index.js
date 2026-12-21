import de from './de.js';

const dictionaries = { de };
let current = dictionaries.de;

/**
 * Translate a key. `{name}` placeholders are replaced from `params`.
 * Returns the key itself if it is missing, so gaps are visible.
 */
export function t(key, params) {
  const text = current[key] ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) =>
    name in params ? String(params[name]) : match,
  );
}

/** True if the key exists (used to fall back to generic messages). */
export function has(key) {
  return key in current;
}

export function setLanguage(lang) {
  current = dictionaries[lang] ?? dictionaries.de;
}
