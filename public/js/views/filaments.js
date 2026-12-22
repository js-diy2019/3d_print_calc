import { t } from '../i18n/index.js';
import { formatEuro, formatNumber } from '../format.js';
import { colorSwatch } from '../dom.js';
import { catalogPicker } from './catalog-picker.js';
import { renderLibrary } from './library.js';

export const MATERIALS = ['PLA', 'PETG', 'ASA', 'ABS', 'TPU', 'PA', 'PC', 'other'];

const materialLabel = (material) => (material === 'other' ? t('material.other') : material);

export const filamentFields = () => [
  {
    name: 'name',
    label: t('filaments.name'),
    kind: 'text',
    required: true,
    maxLength: 100,
    placeholder: t('filaments.namePlaceholder'),
    wide: true,
  },
  {
    name: 'material',
    label: t('filaments.material'),
    kind: 'select',
    required: true,
    options: MATERIALS.map((m) => ({ value: m, label: materialLabel(m) })),
  },
  { name: 'brand', label: t('filaments.brand'), kind: 'text', maxLength: 100 },
  { name: 'color', label: t('filaments.color'), kind: 'text', maxLength: 50 },
  {
    name: 'colorHex',
    label: t('filaments.colorHex'),
    kind: 'color',
    placeholder: '#1A2B3C',
    hint: t('filaments.colorHexHint'),
  },
  {
    name: 'spoolPriceCt',
    label: t('filaments.spoolPrice'),
    kind: 'money',
    required: true,
    unit: t('unit.euro'),
    max: 100_000,
  },
  {
    name: 'spoolWeightG',
    label: t('filaments.spoolWeight'),
    kind: 'integer',
    required: true,
    min: 1,
    max: 100_000,
    unit: t('unit.grams'),
    hint: t('filaments.spoolWeightHint'),
  },
  {
    name: 'densityGCm3',
    label: t('filaments.density'),
    kind: 'number',
    min: 0.01,
    max: 30,
    unit: t('unit.gPerCm3'),
    hint: t('filaments.densityHint'),
  },
  { name: 'notes', label: t('filaments.notes'), kind: 'textarea', maxLength: 2000 },
];

/** Swatch, brand and color name; null when nothing is known. */
function colorLine(f) {
  const text = [f.brand, f.color ?? f.colorHex].filter(Boolean).join(' · ');
  if (!text) return null;
  return f.colorHex ? [colorSwatch(f.colorHex), ' ', text] : text;
}

export function render(container) {
  return renderLibrary(container, {
    path: '/filaments',
    listKey: 'filaments',
    itemKey: 'filament',
    title: t('filaments.title'),
    newTitle: t('filaments.newTitle'),
    empty: t('filaments.empty'),
    fields: filamentFields(),
    defaults: { material: 'PLA', spoolWeightG: 1000, densityGCm3: 1.24 },
    newFormHeader: catalogPicker,
    badges: (f) => [materialLabel(f.material)],
    details: (f) =>
      [
        colorLine(f),
        `${formatEuro(f.spoolPriceCt)} / ${formatNumber(f.spoolWeightG, 0)} ${t('unit.grams')} · ${t(
          'filaments.pricePerKg',
          {
            price: formatEuro((f.spoolPriceCt * 1000) / f.spoolWeightG),
          },
        )}`,
      ].filter(Boolean),
  });
}
