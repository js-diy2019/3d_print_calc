// The calculation result: price, facts, stacked bar, legend and breakdown table.
// Used by the calculator and the job page.
import { h, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { formatEuro, formatNumber, formatPercent, formatDuration } from '../format.js';
import { SEGMENTS, segmentAmounts } from '../calculator-model.js';

/**
 * @param {object} r result of calculateJob()
 * @param {{ smallBusiness: boolean, quantity: number }} options
 * @returns {Node[]}
 */
export function resultElements(r, { smallBusiness: small, quantity }) {
  const amounts = segmentAmounts(r);
  const total = Object.values(amounts).reduce((a, b) => a + b, 0);
  const shown = SEGMENTS.filter((s) => amounts[s.key] > 0.5);

  const tooltip = h('div', { class: 'bar-tooltip', role: 'status', hidden: true });
  const bar = h(
    'div',
    { class: 'bar', role: 'img', 'aria-label': t('calculator.barLabel') },
    shown.map((s) => {
      const text = `${t(s.label)}: ${formatEuro(amounts[s.key])} (${formatPercent(amounts[s.key] / total, 0)})`;
      const segment = h('span', {
        class: `bar-segment seg-${s.key}`,
        tabindex: 0,
        'aria-label': text,
        dataset: { key: s.key },
      });
      segment.style.flexGrow = String(amounts[s.key]);
      const show = () => {
        tooltip.textContent = text;
        tooltip.hidden = false;
      };
      segment.addEventListener('pointerenter', show);
      segment.addEventListener('focus', show);
      segment.addEventListener('click', show);
      segment.addEventListener('pointerleave', () => (tooltip.hidden = true));
      segment.addEventListener('blur', () => (tooltip.hidden = true));
      return segment;
    }),
  );

  const legend = h(
    'ul',
    { class: 'legend' },
    shown.map((s) =>
      h(
        'li',
        {},
        h('span', { class: `swatch seg-${s.key}`, 'aria-hidden': 'true' }),
        h('span', {}, t(s.label)),
        h('span', { class: 'legend-value' }, formatEuro(amounts[s.key])),
      ),
    ),
  );

  const line = (label, cents, extra = {}) =>
    h(
      'tr',
      { class: extra.class },
      h('th', { scope: 'row' }, label),
      h('td', {}, cents === null ? extra.text : formatEuro(cents)),
    );

  const filamentLines = r.filaments.map((f) =>
    line(
      t('calculator.line.filament', { name: f.name, grams: formatNumber(f.grams, 1) }),
      f.costCt,
      { class: 'sub' },
    ),
  );
  const extraLines = r.extras.map((e) =>
    line(e.label || t('calculator.extraUnnamed'), e.costCt, { class: 'sub' }),
  );

  const table = h(
    'table',
    { class: 'breakdown' },
    h('caption', { class: 'visually-hidden' }, t('calculator.breakdown')),
    h(
      'tbody',
      {},
      line(t('calculator.line.material'), r.materialCt),
      filamentLines.length > 1 ? filamentLines : null,
      line(t('calculator.line.electricity'), r.electricityCt),
      line(t('calculator.line.machine'), r.machineCt),
      line(t('calculator.line.failure'), r.failureCt),
      line(t('calculator.line.labor', { time: formatDuration(r.laborMinutes) }), r.laborCt),
      r.extrasCt > 0 ? line(t('calculator.line.extras'), r.extrasCt) : null,
      extraLines,
      line(t('calculator.line.cost'), r.costCt, { class: 'total' }),
      r.packagingCt > 0 ? line(t('calculator.line.packaging'), r.packagingCt) : null,
      r.marketplaceFeeCt > 0 ? line(t('calculator.line.fee'), r.marketplaceFeeCt) : null,
      line(t('calculator.line.profit'), r.profitCt, { class: r.profitCt < 0 ? 'negative' : '' }),
      r.minPriceApplied
        ? line(t('calculator.line.minPrice'), null, { text: t('common.yes') })
        : null,
      line(t('calculator.line.net'), r.netCt, { class: 'total' }),
      small ? null : line(t('calculator.line.vat', { rate: formatPercent(r.vatRate, 1) }), r.vatCt),
      line(t('calculator.line.gross'), r.grossCt, { class: 'total grand' }),
    ),
  );

  return [
    h(
      'p',
      { class: 'calc-label' },
      small ? t('calculator.priceSmallBusiness') : t('calculator.priceGross'),
    ),
    h('p', { class: 'calc-price' }, formatEuro(r.grossCt)),
    h(
      'p',
      { class: 'calc-per-part' },
      t('calculator.perPartPrice', {
        price: formatEuro(r.grossPerPartCt),
        quantity: formatNumber(quantity, 0),
      }),
    ),
    small ? h('p', { class: 'small muted' }, t('calculator.smallBusinessNote')) : null,
    h(
      'dl',
      { class: 'facts' },
      h(
        'div',
        {},
        h('dt', {}, t('calculator.fact.plates')),
        h('dd', {}, formatNumber(r.plates, 0)),
      ),
      h(
        'div',
        {},
        h('dt', {}, t('calculator.fact.printTime')),
        h('dd', {}, formatDuration(r.printMinutes)),
      ),
      h(
        'div',
        {},
        h('dt', {}, t('calculator.fact.material')),
        h('dd', {}, `${formatNumber(r.materialGrams, 1)} ${t('unit.grams')}`),
      ),
      h(
        'div',
        {},
        h('dt', {}, t('calculator.fact.margin')),
        h('dd', {}, formatPercent(r.profitMargin, 1)),
      ),
    ),
    r.profitCt < 0 ? message(t('calculator.loss'), 'error') : null,
    h('div', { class: 'bar-wrap' }, bar, tooltip),
    legend,
    table,
  ];
}
