// Search field above the filament form: choosing a catalog entry fills the form.
import { h, replace, colorSwatch } from '../dom.js';
import { t } from '../i18n/index.js';
import { formatNumber } from '../format.js';
import { catalogValues, loadCatalog, parseSynonyms, searchCatalog } from '../catalog.js';

/** @param {ReturnType<typeof import('../forms.js').createForm>} form  a filament form */
export function catalogPicker(form) {
  const synonyms = parseSynonyms(t('catalog.synonyms'));
  const status = h('p', { class: 'hint', role: 'status' }, t('catalog.hint'));
  const results = h('ul', { class: 'catalog-results', hidden: true });
  const input = h('input', {
    type: 'search',
    id: 'catalog-search',
    autocomplete: 'off',
    placeholder: t('catalog.placeholder'),
    onInput: search,
  });

  async function search() {
    const query = input.value;
    let index;
    try {
      index = await loadCatalog();
    } catch {
      showResults([]);
      status.textContent = t('catalog.loadError');
      return;
    }
    if (query !== input.value) return; // typed on while the catalog was loading
    const { entries, total } = searchCatalog(index, query, { synonyms });
    showResults(entries);
    if (query.trim() === '') status.textContent = t('catalog.hint');
    else if (total === 0) status.textContent = t('catalog.noResults');
    else if (total > entries.length) {
      status.textContent = t('catalog.moreResults', {
        shown: entries.length,
        total: formatNumber(total, 0),
      });
    } else status.textContent = t('catalog.results', { count: total });
  }

  function showResults(entries) {
    replace(results, entries.map(resultItem));
    results.scrollTop = 0;
    results.hidden = entries.length === 0;
  }

  function resultItem(entry) {
    const values = catalogValues(entry);
    return h(
      'li',
      {},
      h(
        'button',
        { type: 'button', class: 'catalog-result', onClick: () => choose(values) },
        colorSwatch(entry.colorHex),
        h(
          'span',
          { class: 'catalog-result-main' },
          h('span', {}, values.name),
          h('span', { class: 'muted small' }, entry.brand),
        ),
        h('span', { class: 'muted small' }, `${formatNumber(entry.weightG, 0)} ${t('unit.grams')}`),
      ),
    );
  }

  function choose(values) {
    // a suggested price doesn't belong to the chosen filament, a typed one stays
    form.setValues(form.isChanged('spoolPriceCt') ? values : { ...values, spoolPriceCt: null });
    input.value = '';
    showResults([]);
    status.textContent = t('catalog.chosen', { name: `${values.brand} ${values.name}` });
    form.focus('spoolPriceCt');
  }

  return h(
    'div',
    { class: 'catalog-picker field' },
    h('label', { for: 'catalog-search' }, t('catalog.label')),
    input,
    status,
    results,
  );
}
