// Calculator (home page): inputs on the left, live result on the right.
// The price is recalculated locally with shared/calc.js on every keystroke.
import { h, replace, message } from '../dom.js';
import { t, has } from '../i18n/index.js';
import { api } from '../api.js';
import { createForm, errorText } from '../forms.js';
import { resultElements } from './result.js';
import { calculateJob, CalcError } from '/shared/calc.js';
import { formatEuro, formatNumber, formatDuration, parseNumber } from '../format.js';
import {
  defaultState,
  reconcileState,
  buildCalcInput,
  applyImport,
  filamentRow,
  extraRow,
  rowGrams,
  jobPayload,
  stateFromJob,
  libraryForJob,
  JOB_STATUSES,
  stockShortages,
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

/** Fields for saving the calculation as a job. */
function jobFields(customers) {
  return [
    {
      name: 'title',
      label: t('jobs.titleField'),
      kind: 'text',
      required: true,
      maxLength: 200,
      placeholder: t('jobs.titlePlaceholder'),
      wide: true,
    },
    {
      name: 'customerId',
      label: t('jobs.customer'),
      kind: 'select',
      options: [
        { value: '', label: t('jobs.noCustomer') },
        ...customers.map((c) => ({ value: String(c.id), label: c.name })),
      ],
      hint: customers.length === 0 ? t('jobs.customerHint') : null,
    },
    {
      name: 'status',
      label: t('jobs.status'),
      kind: 'select',
      required: true,
      options: JOB_STATUSES.map((status) => ({ value: status, label: t(`jobs.status.${status}`) })),
    },
    { name: 'notes', label: t('jobs.notes'), kind: 'textarea', maxLength: 5000 },
  ];
}

/**
 * The calculator. Without `id` it is the home page (state kept in sessionStorage);
 * with `id` it edits a saved job, calculated with the job's frozen prices.
 */
export async function render(container, { user, id, navigate }) {
  let library;
  let customers;
  let job = null;
  try {
    const [p, f, s, c, j] = await Promise.all([
      api.get('/printers'),
      api.get('/filaments'),
      api.get('/settings'),
      api.get('/customers'),
      id ? api.get(`/jobs/${id}`) : null,
    ]);
    library = { printers: p.printers, filaments: f.filaments, settings: s.settings };
    customers = c.customers;
    if (j) {
      job = j.job;
      library = libraryForJob(library, job);
    }
  } catch (error) {
    replace(container, message(errorText(error), 'error'));
    return;
  }

  const activePrinters = library.printers.filter((p) => !p.archived);
  const activeFilaments = library.filaments.filter((f) => !f.archived);

  // first login: no printer at all yet → setup wizard
  if (library.printers.length === 0) {
    navigate('/setup');
    return;
  }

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

  const initialState = () => (job ? stateFromJob(job) : defaultState(library));
  let state = job ? stateFromJob(job) : reconcileState(loadSaved(user), library);
  let pendingPlates = null; // several plates in a 3MF: the user picks one
  let currentInput = null; // valid calculation input, or null

  // an edited job is not kept: it starts from the saved job each time
  const save = () => {
    if (!job) sessionStorage.setItem(storageKey(user), JSON.stringify(state));
  };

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
  const stockHint = h('div', { 'aria-live': 'polite' });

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
          plate.sliced === false
            ? t('calculator.import.plateOptionUnsliced', {
                index: plate.index,
                count: plate.objects,
              })
            : t('calculator.import.plateOption', {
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
      sliced: plate.sliced !== false,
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
    const unsliced = info.sliced === false;
    const parts = [
      info.printMinutes ? formatDuration(info.printMinutes) : null,
      t('calculator.import.filamentCount', { count: info.filaments }),
      info.objects ? t('calculator.import.objectCount', { count: info.objects }) : null,
    ].filter(Boolean);
    return h(
      'div',
      { class: `message message-${unsliced ? 'warn' : 'success'} import-summary` },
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
      unsliced
        ? [
            h('p', {}, t('calculator.import.unsliced')),
            h('p', { class: 'small' }, t('calculator.import.unslicedHelp')),
          ]
        : h('p', { class: 'small muted' }, t('calculator.import.check')),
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
        stockHint,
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
            if (!window.confirm(t(job ? 'calculator.confirmDiscard' : 'calculator.confirmReset'))) {
              return;
            }
            state = initialState();
            renderInputs();
            update();
          },
        },
        t(job ? 'calculator.discard' : 'calculator.reset'),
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
    currentInput = null;
    let shortages = [];
    if (!input) {
      showPlaceholder(missing ? t(missing) : t('calculator.fixErrors'));
    } else {
      try {
        const calculated = calculateJob(input);
        showResult(calculated);
        currentInput = input;
        shortages = stockShortages(calculated, library, job);
      } catch (error) {
        if (!(error instanceof CalcError)) throw error;
        showPlaceholder(t('calculator.fixErrors'));
      }
    }
    replace(
      stockHint,
      shortages.map((s) =>
        message(
          t('calculator.stockShort', {
            name: s.name,
            needed: formatNumber(s.needed, 0),
            available: formatNumber(s.available, 0),
          }),
          'warn',
        ),
      ),
    );
    if (saveButton) saveButton.disabled = !currentInput;
  }

  // ---------------------------------------------------------------------------
  // Save as job
  // ---------------------------------------------------------------------------

  const saveBox = h('section', { class: 'panel calc-save' });
  let saveButton = null;

  function renderSaveBox(open) {
    if (!job && !open) {
      saveButton = h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary btn-block',
          disabled: !currentInput,
          onClick: () => renderSaveBox(true),
        },
        t('calculator.saveAsJob'),
      );
      replace(saveBox, saveButton);
      return;
    }
    saveButton = null;
    const form = createForm({
      fields: jobFields(customers),
      values: job
        ? {
            title: job.title,
            customerId: String(job.customerId ?? ''),
            status: job.status,
            notes: job.notes ?? '',
          }
        : { status: 'draft', customerId: '' },
      submitLabel: job ? t('calculator.saveChanges') : t('action.save'),
      onCancel: job ? () => navigate(`/jobs/${job.id}`) : () => renderSaveBox(false),
      onSubmit: async (values) => {
        if (!currentInput) {
          form.showStatus(t('calculator.fixBeforeSave'), 'error');
          return;
        }
        const body = {
          ...jobPayload(state, currentInput),
          title: values.title,
          status: values.status,
          customerId: values.customerId ? Number(values.customerId) : null,
          notes: values.notes,
        };
        const saved = job
          ? (await api.put(`/jobs/${job.id}`, body)).job
          : (await api.post('/jobs', body)).job;
        navigate(`/jobs/${saved.id}`);
      },
    });
    replace(
      saveBox,
      h('h3', {}, job ? t('calculator.jobDetails') : t('calculator.saveAsJob')),
      form.element,
    );
    if (!job) saveBox.querySelector('input')?.focus();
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
    replace(
      result,
      resultElements(r, {
        smallBusiness: library.settings.smallBusiness,
        quantity: parseNumber(state.quantity),
      }),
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
    h(
      'div',
      { class: 'page-header' },
      h('h2', {}, job ? t('calculator.editTitle', { title: job.title }) : t('calculator.title')),
      job ? h('a', { href: `#/jobs/${job.id}`, class: 'btn btn-small' }, t('jobs.back')) : null,
    ),
    job ? message(t('calculator.editHint'), 'info') : null,
    h('div', { class: 'calc-layout' }, inputs, h('div', { class: 'calc-aside' }, result, saveBox)),
    mobileBar,
  );
  renderInputs();
  update();
  renderSaveBox(false);
}
