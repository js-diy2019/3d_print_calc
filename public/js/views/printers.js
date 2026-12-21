import { t } from '../i18n/index.js';
import { formatEuro, formatNumber, formatPercent } from '../format.js';
import { renderLibrary } from './library.js';

export const printerFields = () => [
  {
    name: 'name',
    label: t('printers.name'),
    kind: 'text',
    required: true,
    maxLength: 100,
    placeholder: t('printers.namePlaceholder'),
    wide: true,
  },
  {
    name: 'purchasePriceCt',
    label: t('printers.purchasePrice'),
    kind: 'money',
    required: true,
    unit: t('unit.euro'),
    max: 1_000_000,
  },
  {
    name: 'upgradesCt',
    label: t('printers.upgrades'),
    kind: 'money',
    unit: t('unit.euro'),
    max: 1_000_000,
  },
  {
    name: 'lifetimeHours',
    label: t('printers.lifetimeHours'),
    kind: 'integer',
    required: true,
    min: 1,
    max: 1_000_000,
    unit: t('unit.hours'),
    hint: t('printers.lifetimeHint'),
  },
  {
    name: 'avgPowerW',
    label: t('printers.avgPower'),
    kind: 'integer',
    required: true,
    max: 100_000,
    unit: t('unit.watts'),
    hint: t('printers.avgPowerHint'),
  },
  {
    name: 'maintenanceCtPerHour',
    label: t('printers.maintenance'),
    kind: 'number',
    unit: t('unit.ctPerHour'),
    max: 100_000,
    hint: t('printers.maintenanceHint'),
  },
  {
    name: 'failureRate',
    label: t('printers.failureRate'),
    kind: 'percent',
    unit: t('unit.percent'),
    below: 100,
    hint: t('printers.failureRateHint'),
  },
  { name: 'notes', label: t('printers.notes'), kind: 'textarea', maxLength: 2000 },
  { name: 'isDefault', label: t('printers.isDefault'), kind: 'checkbox', wide: true },
];

/** Machine cost per print hour in cents: depreciation + maintenance. */
export function machineCtPerHour(printer) {
  return (
    (printer.purchasePriceCt + printer.upgradesCt) / printer.lifetimeHours +
    printer.maintenanceCtPerHour
  );
}

export function render(container) {
  return renderLibrary(container, {
    path: '/printers',
    listKey: 'printers',
    itemKey: 'printer',
    title: t('printers.title'),
    newTitle: t('printers.newTitle'),
    empty: t('printers.empty'),
    fields: printerFields(),
    defaults: { lifetimeHours: 5000, failureRate: 0.05, upgradesCt: 0, maintenanceCtPerHour: 0 },
    badges: (p) => [p.isDefault ? t('common.default') : null].filter(Boolean),
    details: (p) => [
      t('printers.summary', {
        price: formatEuro(p.purchasePriceCt + p.upgradesCt),
        hours: `${formatNumber(p.lifetimeHours, 0)} ${t('unit.hours')}`,
        power: `${formatNumber(p.avgPowerW, 0)} ${t('unit.watts')}`,
      }),
      `${t('printers.costPerHour', { cost: formatEuro(machineCtPerHour(p)) })} · ${t('printers.failureRate')} ${formatPercent(p.failureRate)}`,
    ],
  });
}
