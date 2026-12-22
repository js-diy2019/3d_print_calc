import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm, errorText } from '../forms.js';

const ROUNDING_RULES = ['none', '0.10', '0.50', '1.00', 'x.90', 'x.99'];

/** Labor is entered in €/h but stored in cents per hour. */
const fields = () => [
  { section: t('settings.costs') },
  {
    name: 'electricityCtPerKwh',
    label: t('settings.electricity'),
    kind: 'number',
    required: true,
    max: 10_000,
    unit: t('unit.ctPerKwh'),
  },
  {
    name: 'laborCtPerHour',
    label: t('settings.labor'),
    kind: 'money',
    required: true,
    max: 1_000_000,
    unit: t('unit.euroPerHour'),
  },
  {
    name: 'materialWaste',
    label: t('settings.materialWaste'),
    kind: 'percent',
    required: true,
    max: 100,
    unit: t('unit.percent'),
    hint: t('settings.materialWasteHint'),
  },
  { section: t('settings.stock') },
  {
    name: 'lowStockG',
    label: t('settings.lowStock'),
    kind: 'integer',
    required: true,
    max: 1_000_000,
    unit: t('unit.grams'),
    hint: t('settings.lowStockHint'),
  },
  { section: t('settings.pricing') },
  {
    name: 'defaultMarkup',
    label: t('settings.markup'),
    kind: 'percent',
    required: true,
    max: 10_000,
    unit: t('unit.percent'),
  },
  {
    name: 'defaultMarketplaceFee',
    label: t('settings.marketplaceFee'),
    kind: 'percent',
    required: true,
    below: 100,
    unit: t('unit.percent'),
    hint: t('settings.marketplaceFeeHint'),
  },
  {
    name: 'defaultPackagingCt',
    label: t('settings.packaging'),
    kind: 'money',
    required: true,
    max: 1_000_000,
    unit: t('unit.euro'),
  },
  {
    name: 'minPriceCt',
    label: t('settings.minPrice'),
    kind: 'money',
    required: true,
    max: 1_000_000,
    unit: t('unit.euro'),
  },
  {
    name: 'rounding',
    label: t('settings.rounding'),
    kind: 'select',
    required: true,
    options: ROUNDING_RULES.map((rule) => ({ value: rule, label: t(`settings.rounding.${rule}`) })),
  },
  { section: t('settings.tax') },
  {
    name: 'vatRate',
    label: t('settings.vatRate'),
    kind: 'percent',
    required: true,
    below: 100,
    unit: t('unit.percent'),
  },
  { name: 'smallBusiness', label: t('settings.smallBusiness'), kind: 'checkbox', wide: true },
  { section: t('settings.quote') },
  {
    name: 'companyName',
    label: t('settings.companyName'),
    kind: 'text',
    maxLength: 200,
    wide: true,
  },
  {
    name: 'companyAddress',
    label: t('settings.companyAddress'),
    kind: 'textarea',
    maxLength: 1000,
  },
  { name: 'quoteFooter', label: t('settings.quoteFooter'), kind: 'textarea', maxLength: 2000 },
];

export async function render(container) {
  const slot = h('div');
  replace(container, h('div', { class: 'page-header' }, h('h2', {}, t('settings.title'))), slot);
  try {
    const { settings } = await api.get('/settings');
    const form = createForm({
      fields: fields(),
      values: settings,
      submitLabel: t('action.save'),
      onSubmit: async (values) => {
        await api.put('/settings', values);
        form.showStatus(t('common.saved'), 'success');
      },
    });
    replace(slot, h('section', { class: 'panel' }, form.element));
  } catch (error) {
    replace(slot, message(errorText(error), 'error'));
  }
}
