// Calculator (home page): inputs on the left, live result on the right.
// The price is recalculated locally with shared/calc.js on every keystroke.
import { h, replace, message } from '../dom.js';
import { t, has } from '../i18n/index.js';
import { api } from '../api.js';
import { errorText } from '../forms.js';
import { calculateJob, CalcError } from '/shared/calc.js';
import { formatEuro, formatNumber, formatPercent, formatDuration } from '../format.js';
import {
  defaultState,
  reconcileState,
  buildCalcInput,
  applyImport,
  filamentRow,
  extraRow,
  rowGrams,
  SEGMENTS,
  segmentAmounts,
} from '../calculator-model.js';
import { importFile, combinePlates } from '../import/index.js';

const storageKey = (user) => `calculator:${user.id}`;

function loadSaved(user) {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey(user)));
  } catch {
    return null;
  }
}

export async function render(container, { user }) {
  let library;
  try {
    const [p, f, s] = await Promise.all([
      api.get('/printers'),
      api.get('/filaments'),
      api.get('/settings'),
    ]);
    library = { printers: p.printers, filaments: f.filaments, settings: s.settings };
  } catch (error) {
    replace(container, message(errorText(error), 'error'));
    return;
  }

  const activePrinters = library.printers.filter((p) => !p.archived);
  const activeFilaments = library.filaments.filter((f) => !f.archived);

  if (activePrinters.length === 0) {
    replace(
      container,
      h('div', { class: 'page-header' }, h('h2', {}, t('calculator.title'))),
      h(
        'div',
        { class: 'empty' },
        h('p', {}, t('calculator.noPrinter')),
        h('a', { href: '#/printers', class: 'btn btn-primary' }, t('calculator.addPrinter')),
      ),
    );
    return;
  }

  let state = reconcileState(loadSaved(user), library);
  let pendingPlates = null; // several plates in a 3MF: the user picks one

  const save = () => sessionStorage.setItem(storageKey(user), JSON.stringify(state));

  // ---------------------------------------------------------------------------
  // Inputs
  // ---------------------------------------------------------------------------

  const fieldErrors = new Map(); // field key → error element

  function errorSlot(key) {
    const el = h('p', { class: 'field-error' });
    fieldErrors.set(key, el);
    return el;
  }

  /** Text input bound to state[key]; `unit` shown next to it. */
  function numberInput(key, { label, unit, hint, inputmode = 'decimal', placeholder }) {
    const id = `calc-${key}`;
    const input = h('input', {
      id,
      type: 'text',
      inputmode,
      autocomplete: 'off',
      value: state[key] ?? '',
      placeholder,
      onInput: (event) => {
        state[key] = event.target.value;
        update();
      },
    });
    return h(
      'div',
      { class: 'field' },
      h('label', { for: id }, label),
      unit ? h('div', { class: 'input-unit' }, input, h('span', { class: 'unit' }, unit)) : input,
      hint ? h('p', { class: 'hint' }, hint) : null,
      errorSlot(key),
    );
  }

  const printerSelect = h(
    'select',
    {
      id: 'calc-printer',
      onChange: (event) => {
        state.printerId = event.target.value;
        update();
      },
    },
    activePrinters.map((p) =>
      h('option', { value: String(p.id), selected: String(p.id) === state.printerId }, p.name),
    ),
  );

  // rebuilt by renderInputs() so imported values show up
  const timeField = () =>
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'calc-printHours' }, t('calculator.printTime')),
      h(
        'div',
        { class: 'time-inputs' },
        h(
          'div',
          { class: 'input-unit' },
          h('input', {
            id: 'calc-printHours',
            type: 'text',
            inputmode: 'numeric',
            autocomplete: 'off',
            value: state.printHours,
            'aria-label': t('calculator.hours'),
            onInput: (event) => {
              state.printHours = event.target.value;
              update();
            },
          }),
          h('span', { class: 'unit' }, t('unit.hours')),
        ),
        h(
          'div',
          { class: 'input-unit' },
          h('input', {
            id: 'calc-printMins',
            type: 'text',
            inputmode: 'numeric',
            autocomplete: 'off',
            value: state.printMins,
            'aria-label': t('calculator.minutes'),
            onInput: (event) => {
              state.printMins = event.target.value;
              update();
            },
          }),
          h('span', { class: 'unit' }, t('unit.minutes')),
        ),
      ),
      h('p', { class: 'hint' }, t('calculator.printTimeHint')),
      errorSlot('printHours'),
      errorSlot('printMins'),
    );

  // Filament rows
  const filamentList = h('div', { class: 'rows' });

  function renderFilaments() {
    replace(
      filamentList,
      activeFilaments.length === 0
        ? h(
            'p',
            { class: 'muted' },
            t('calculator.noFilament'),
            ' ',
            h('a', { href: '#/filaments' }, t('calculator.addFilament')),
          )
        : null,
      state.filaments.map((row, index) => {
        const filament = library.filaments.find((f) => String(f.id) === row.filamentId);
        const fromLength = Boolean(row.meters || row.volumeCm3);
        const gramsInput = h('input', {
          type: 'text',
          inputmode: 'decimal',
          autocomplete: 'off',
          'aria-label': t('calculator.gramsPerPlate'),
          value: fromLength ? formatNumber(rowGrams(row, filament), 2) : row.grams,
          onInput: (event) => {
            // typing replaces a value computed from a Cura length
            row.meters = null;
            row.volumeCm3 = null;
            row.grams = event.target.value;
            update();
          },
        });
        return h(
          'div',
          { class: 'row' },
          h(
            'div',
            { class: 'row-main' },
            h(
              'select',
              {
                'aria-label': t('calculator.filament'),
                onChange: (event) => {
                  row.filamentId = event.target.value;
                  // grams computed from a length depend on the density
                  if (fromLength) renderFilaments();
                  update();
                },
              },
              h('option', { value: '' }, t('calculator.chooseFilament')),
              activeFilaments.map((f) =>
                h(
                  'option',
                  { value: String(f.id), selected: String(f.id) === row.filamentId },
                  `${f.name} (${f.material})`,
                ),
              ),
            ),
            h(
              'div',
              { class: 'input-unit row-grams' },
              gramsInput,
              h('span', { class: 'unit' }, t('unit.gramsPerPlate')),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small btn-icon',
                'aria-label': t('calculator.removeRow'),
                title: t('calculator.removeRow'),
                disabled: state.filaments.length === 1,
                onClick: () => {
                  state.filaments.splice(index, 1);
                  renderFilaments();
                  update();
                },
              },
              '×',
            ),
          ),
          row.slot ? h('p', { class: 'hint' }, t('calculator.fromSlot', { slot: row.slot })) : null,
          fromLength ? h('p', { class: 'hint' }, t('calculator.fromLength')) : null,
          errorSlot(`filament.${row.id}`),
        );
      }),
    );
  }

  // Extra rows
  const extrasList = h('div', { class: 'rows' });

  function renderExtras() {
    replace(
      extrasList,
      state.extras.length === 0 ? h('p', { class: 'muted' }, t('calculator.noExtras')) : null,
      state.extras.map((row, index) => {
        const bind = (key) => (event) => {
          row[key] = event.target.value;
          update();
        };
        return h(
          'div',
          { class: 'row' },
          h(
            'div',
            { class: 'row-extra' },
            h('input', {
              type: 'text',
              class: 'extra-label',
              value: row.label,
              placeholder: t('calculator.extraLabel'),
              'aria-label': t('calculator.extraLabel'),
              maxlength: 100,
              onInput: bind('label'),
            }),
            h('input', {
              type: 'text',
              inputmode: 'decimal',
              class: 'extra-qty',
              value: row.quantity,
              'aria-label': t('calculator.extraQuantity'),
              onInput: bind('quantity'),
            }),
            h(
              'div',
              { class: 'input-unit extra-price' },
              h('input', {
                type: 'text',
                inputmode: 'decimal',
                value: row.unitPrice,
                placeholder: '0,00',
                'aria-label': t('calculator.extraUnitPrice'),
                onInput: bind('unitPrice'),
              }),
              h('span', { class: 'unit' }, t('unit.euro')),
            ),
            h(
              'select',
              { class: 'extra-per', 'aria-label': t('calculator.extraPer'), onChange: bind('per') },
              h('option', { value: 'part', selected: row.per !== 'job' }, t('calculator.perPart')),
              h('option', { value: 'job', selected: row.per === 'job' }, t('calculator.perJob')),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small btn-icon',
                'aria-label': t('calculator.removeRow'),
                title: t('calculator.removeRow'),
                onClick: () => {
                  state.extras.splice(index, 1);
                  renderExtras();
                  update();
                },
              },
              '×',
            ),
          ),
          errorSlot(`extra.${row.id}.quantity`),
          errorSlot(`extra.${row.id}.unitPrice`),
        );
      }),
    );
  }

  // ---------------------------------------------------------------------------
  // File import
  // ---------------------------------------------------------------------------

  const importStatus = h('div', { 'aria-live': 'polite' });
  const fileInput = h('input', {
    type: 'file',
    id: 'calc-file',
    class: 'visually-hidden',
    accept: '.gcode,.gco,.g,.3mf,.bgcode',
    onChange: (event) => {
      const [file] = event.target.files;
      if (file) handleFile(file);
      event.target.value = '';
    },
  });
  const dropZone = h(
    'label',
    { class: 'drop-zone', for: 'calc-file' },
    fileInput,
    h('strong', {}, t('calculator.import.title')),
    h('span', { class: 'muted small' }, t('calculator.import.hint')),
  );
  for (const type of ['dragenter', 'dragover']) {
    dropZone.addEventListener(type, (event) => {
      event.preventDefault();
      dropZone.classList.add('dragging');
    });
  }
  for (const type of ['dragleave', 'drop']) {
    dropZone.addEventListener(type, () => dropZone.classList.remove('dragging'));
  }
  dropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    const [file] = event.dataTransfer.files;
    if (file) handleFile(file);
  });

  async function handleFile(file) {
    replace(importStatus, message(t('calculator.import.reading', { name: file.name }), 'info'));
    let result;
    try {
      result = await importFile(file);
    } catch (error) {
      const key = `calculator.import.error.${error.code}`;
      replace(
        importStatus,
        message(t(has(key) ? key : 'calculator.import.error.generic'), 'error'),
      );
      return;
    }
    if (result.plates.length > 1) {
      pendingPlates = result;
      renderPlateChoice();
      return;
    }
    useImport(result, result.plates[0]);
  }

  function renderPlateChoice() {
    const { plates, fileName } = pendingPlates;
    const select = h(
      'select',
      { id: 'calc-plate' },
      plates.map((plate, index) =>
        h(
          'option',
          { value: String(index) },
          t('calculator.import.plateOption', {
            index: plate.index,
            time: plate.printMinutes ? formatDuration(plate.printMinutes) : '–',
            grams: formatNumber(
              plate.filaments.reduce((sum, f) => sum + (f.grams ?? 0), 0),
              1,
            ),
          }),
        ),
      ),
      h('option', { value: 'all' }, t('calculator.import.allPlates', { count: plates.length })),
    );
    replace(
      importStatus,
      h(
        'div',
        { class: 'message message-info' },
        h('p', {}, t('calculator.import.choosePlate', { name: fileName, count: plates.length })),
        h(
          'div',
          { class: 'copy-row' },
          select,
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-small',
              onClick: () => {
                const plate =
                  select.value === 'all' ? combinePlates(plates) : plates[Number(select.value)];
                const result = pendingPlates;
                pendingPlates = null;
                useImport(result, plate);
              },
            },
            t('calculator.import.usePlate'),
          ),
        ),
      ),
    );
  }

  function useImport(result, plate) {
    const info = {
      fileName: result.fileName,
      slicer: result.slicer,
      plate: result.plates.length > 1 ? plate.index : null,
      printMinutes: plate.printMinutes,
      filaments: plate.filaments.length,
      objects: plate.objects,
    };
    state = applyImport(state, plate, library, info);
    renderInputs();
    update();
    replace(importStatus);
  }

  function importSummary() {
    const info = state.importInfo;
    if (!info) return null;
    const parts = [
      info.printMinutes ? formatDuration(info.printMinutes) : null,
      t('calculator.import.filamentCount', { count: info.filaments }),
      info.objects ? t('calculator.import.objectCount', { count: info.objects }) : null,
    ].filter(Boolean);
    return h(
      'div',
      { class: 'message message-success import-summary' },
      h(
        'p',
        {},
        h('strong', {}, t('calculator.import.applied', { name: info.fileName })),
        info.plate === 0
          ? ` – ${t('calculator.import.allPlatesShort')}`
          : info.plate
            ? ` – ${t('calculator.import.plate', { index: info.plate })}`
            : '',
      ),
      h('p', { class: 'small' }, `${t(`calculator.slicer.${info.slicer}`)} · ${parts.join(' · ')}`),
      h('p', { class: 'small muted' }, t('calculator.import.check')),
    );
  }

  // ---------------------------------------------------------------------------
  // Layout
  // ---------------------------------------------------------------------------

  const inputs = h('div', { class: 'calc-inputs' });
  const result = h('section', {
    class: 'calc-result panel',
    'aria-live': 'polite',
    'aria-label': t('calculator.result'),
  });
  // a button, not an anchor link: the hash is used by the router
  const mobileBar = h('button', {
    type: 'button',
    class: 'calc-mobile-bar',
    onClick: () => {
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
      result.focus({ preventScroll: true });
    },
  });
  result.id = 'calc-result';
  result.tabIndex = -1;

  function section(title, ...children) {
    return h('section', { class: 'panel calc-section' }, h('h3', {}, title), children);
  }

  function renderInputs() {
    fieldErrors.clear();
    printerSelect.value = state.printerId;
    renderFilaments();
    renderExtras();
    replace(
      inputs,
      dropZone,
      importStatus,
      importSummary(),
      section(
        t('calculator.section.print'),
        h(
          'div',
          { class: 'field' },
          h('label', { for: 'calc-printer' }, t('calculator.printer')),
          printerSelect,
        ),
        h(
          'div',
          { class: 'form-grid' },
          numberInput('quantity', {
            label: t('calculator.quantity'),
            unit: t('unit.pieces'),
            inputmode: 'numeric',
          }),
          numberInput('partsPerPlate', {
            label: t('calculator.partsPerPlate'),
            unit: t('unit.pieces'),
            inputmode: 'numeric',
            hint: t('calculator.partsPerPlateHint'),
          }),
        ),
        timeField(),
      ),
      section(
        t('calculator.section.filament'),
        filamentList,
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            onClick: () => {
              state.filaments.push(filamentRow(activeFilaments[0]?.id ?? ''));
              renderFilaments();
              update();
            },
          },
          t('calculator.addFilamentRow'),
        ),
      ),
      section(
        t('calculator.section.labor'),
        h(
          'div',
          { class: 'form-grid' },
          numberInput('prepMinutesPerPlate', {
            label: t('calculator.prep'),
            unit: t('unit.minutes'),
            hint: t('calculator.prepHint'),
          }),
          numberInput('postMinutesPerPart', {
            label: t('calculator.post'),
            unit: t('unit.minutes'),
            hint: t('calculator.postHint'),
          }),
        ),
      ),
      section(
        t('calculator.section.extras'),
        extrasList,
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            onClick: () => {
              state.extras.push(extraRow());
              renderExtras();
              update();
              extrasList.querySelector('.row:last-child input')?.focus();
            },
          },
          t('calculator.addExtra'),
        ),
      ),
      section(
        t('calculator.section.price'),
        h(
          'div',
          { class: 'form-grid' },
          numberInput('markup', { label: t('calculator.markup'), unit: t('unit.percent') }),
          numberInput('marketplaceFee', {
            label: t('calculator.marketplaceFee'),
            unit: t('unit.percent'),
          }),
          numberInput('packaging', {
            label: t('calculator.packaging'),
            unit: t('unit.euroPerPart'),
          }),
          numberInput('discount', { label: t('calculator.discount'), unit: t('unit.percent') }),
        ),
        h(
          'p',
          { class: 'hint' },
          t('calculator.defaultsHint'),
          ' ',
          h('a', { href: '#/settings' }, t('nav.settings')),
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          onClick: () => {
            if (!window.confirm(t('calculator.confirmReset'))) return;
            state = defaultState(library);
            renderInputs();
            update();
          },
        },
        t('calculator.reset'),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Result
  // ---------------------------------------------------------------------------

  function update() {
    save();
    for (const el of fieldErrors.values()) el.textContent = '';
    const { input, errors, missing } = buildCalcInput(state, library);
    for (const [key, messageKey] of Object.entries(errors)) {
      const el = fieldErrors.get(key);
      if (el) el.textContent = t(messageKey);
    }
    if (!input) {
      showPlaceholder(missing ? t(missing) : t('calculator.fixErrors'));
      return;
    }
    try {
      showResult(calculateJob(input));
    } catch (error) {
      if (!(error instanceof CalcError)) throw error;
      showPlaceholder(t('calculator.fixErrors'));
    }
  }

  function showPlaceholder(text) {
    replace(
      result,
      h('p', { class: 'calc-label' }, t('calculator.priceGross')),
      h('p', { class: 'calc-price calc-price-empty' }, '–'),
      h('p', { class: 'muted' }, text),
    );
    replace(mobileBar, h('span', { class: 'muted' }, text));
  }

  function showResult(r) {
    const small = library.settings.smallBusiness;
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
        small
          ? null
          : line(t('calculator.line.vat', { rate: formatPercent(r.vatRate, 1) }), r.vatCt),
        line(t('calculator.line.gross'), r.grossCt, { class: 'total grand' }),
      ),
    );

    replace(
      result,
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
          quantity: formatNumber(r.plates ? Number(state.quantity) : 0, 0),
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
    );

    replace(
      mobileBar,
      h('span', { class: 'calc-mobile-price' }, formatEuro(r.grossCt)),
      h(
        'span',
        { class: 'small' },
        t('calculator.perPartShort', { price: formatEuro(r.grossPerPartCt) }),
      ),
      h('span', { class: 'small calc-mobile-more' }, t('calculator.details')),
    );
  }

  replace(
    container,
    h('div', { class: 'page-header' }, h('h2', {}, t('calculator.title'))),
    h('div', { class: 'calc-layout' }, inputs, h('div', { class: 'calc-aside' }, result)),
    mobileBar,
  );
  renderInputs();
  update();
}
