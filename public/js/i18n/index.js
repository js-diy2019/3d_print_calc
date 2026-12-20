import de from './de.js';

const dictionaries = { de };
let current = dictionaries.de;

/** Translate a key; returns the key itself if it is missing so gaps are visible. */
export function t(key) {
  return current[key] ?? key;
}

export function setLanguage(lang) {
  current = dictionaries[lang] ?? dictionaries.de;
}
