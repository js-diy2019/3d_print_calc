// Setup wizard on first login: 1. costs → 2. first printer → 3. first filament.
// Suggested values are a starting point the user adjusts.
import { h, replace, message } from '../dom.js';
import { t } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm, errorText } from '../forms.js';
import { printerFields } from './printers.js';
import { filamentFields } from './filaments.js';
import { catalogPicker } from './catalog-picker.js';

export const SUGGESTED_PRINTER = {
  name: 'Bambu Lab P1S',
  purchasePriceCt: 69900,
  upgradesCt: 0,
  lifetimeHours: 5000,
  avgPowerW: 110,
  maintenanceCtPerHour: 0,
  failureRate: 0.05,
};

export const SUGGESTED_FILAMENT = {
  name: 'PLA',
  material: 'PLA',
  spoolPriceCt: 2000,
  spoolWeightG: 1000,
  densityGCm3: 1.24,
};

const STEPS = ['setup.step.costs', 'setup.step.printer', 'setup.step.filament'];

const costFields = () => [
  {
    name: 'electricityCtPerKwh',
    label: t('settings.electricity'),
    kind: 'number',
    required: true,
    max: 10_000,
    unit: t('unit.ctPerKwh'),
    hint: t('setup.electricityHint'),
  },
  {
    name: 'laborCtPerHour',
    label: t('settings.labor'),
    kind: 'money',
    required: true,
    max: 1_000_000,
    unit: t('unit.euroPerHour'),
    hint: t('setup.laborHint'),
  },
  {
    name: 'defaultMarkup',
    label: t('settings.markup'),
    kind: 'percent',
    required: true,
    max: 10_000,
    unit: t('unit.percent'),
    hint: t('setup.markupHint'),
  },
  { name: 'smallBusiness', label: t('settings.smallBusiness'), kind: 'checkbox', wide: true },
];

const withoutNotes = (fields) => fields.filter((f) => !['notes', 'isDefault'].includes(f.name));

export async function render(container, { navigate }) {
  let settings;
  let printers;
  let filaments;
  try {
    [{ settings }, { printers }, { filaments }] = await Promise.all([
      api.get('/settings'),
      api.get('/printers'),
      api.get('/filaments'),
    ]);
  } catch (error) {
    replace(container, message(errorText(error), 'error'));
    return;
  }
  const hasPrinter = () => printers.some((p) => !p.archived);
  const hasFilament = () => filaments.some((f) => !f.archived);
  // continue where the user left off
  let step = hasPrinter() ? (hasFilament() ? 0 : 2) : 0;

  function progress() {
    return h(
      'ol',
      { class: 'steps', 'aria-label': t('setup.progress') },
      STEPS.map((key, index) =>
        h(
          'li',
          {
            class: index < step ? 'done' : index === step ? 'current' : null,
            'aria-current': index === step ? 'step' : null,
          },
          h('span', { class: 'step-number', 'aria-hidden': 'true' }, String(index + 1)),
          h('span', {}, t(key)),
        ),
      ),
    );
  }

  function panel(title, intro, form, header = null) {
    replace(
      container,
      h('div', { class: 'page-header' }, h('h2', {}, t('setup.title'))),
      h('p', { class: 'muted' }, t('setup.intro')),
      progress(),
      h(
        'section',
        { class: 'panel setup-panel' },
        h('h3', {}, title),
        h('p', { class: 'setup-intro' }, intro),
        header,
        form.element,
      ),
    );
    container.querySelector('.setup-panel input')?.focus();
  }

  function next() {
    step += 1;
    draw();
    window.scrollTo(0, 0);
  }

  function draw() {
    if (step === 0) {
      const form = createForm({
        fields: costFields(),
        values: settings,
        submitLabel: t('setup.next'),
        onSubmit: async (values) => {
          settings = (await api.put('/settings', { ...settings, ...values })).settings;
          next();
        },
      });
      panel(t('setup.step.costs'), t('setup.costsIntro'), form);
    } else if (step === 1) {
      const form = createForm({
        fields: withoutNotes(printerFields()),
        values: SUGGESTED_PRINTER,
        submitLabel: t('setup.next'),
        onCancel: hasPrinter() ? next : null,
        cancelLabel: t('setup.skip'),
        onSubmit: async (values) => {
          const { printer } = await api.post('/printers', { ...values, isDefault: true });
          printers.push(printer);
          next();
        },
      });
      panel(t('setup.step.printer'), t('setup.printerIntro'), form);
    } else if (step === 2) {
      const form = createForm({
        fields: withoutNotes(filamentFields()),
        values: SUGGESTED_FILAMENT,
        submitLabel: t('setup.finish'),
        onCancel: next,
        cancelLabel: t('setup.skip'),
        onSubmit: async (values) => {
          const { filament } = await api.post('/filaments', values);
          filaments.push(filament);
          next();
        },
      });
      panel(t('setup.step.filament'), t('setup.filamentIntro'), form, catalogPicker(form));
    } else {
      replace(
        container,
        h('div', { class: 'page-header' }, h('h2', {}, t('setup.doneTitle'))),
        h(
          'section',
          { class: 'panel setup-panel' },
          h('p', {}, t('setup.doneIntro')),
          h(
            'ol',
            { class: 'setup-next' },
            h('li', {}, t('setup.doneStep1')),
            h('li', {}, t('setup.doneStep2')),
            h('li', {}, t('setup.doneStep3')),
          ),
          settings.companyName
            ? null
            : h(
                'p',
                { class: 'hint' },
                t('setup.companyHint'),
                ' ',
                h('a', { href: '#/settings' }, t('nav.settings')),
              ),
          h(
            'button',
            { type: 'button', class: 'btn btn-primary', onClick: () => navigate('/') },
            t('setup.toCalculator'),
          ),
        ),
      );
      container.querySelector('.setup-panel .btn')?.focus();
    }
  }

  draw();
}
