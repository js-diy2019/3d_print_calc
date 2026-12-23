// Calculator state → input for shared/calc.js, and import results → state.
// Pure functions (no DOM), tested in test/calculator.test.js.
//
// The state keeps the raw text of every input (German number format), so half-typed values
// survive re-rendering. Units as typed: euros, percent, hours/minutes, grams.
import { parseNumber, toInputNumber, centsToInput } from './format.js';
import { appMaterial } from './catalog.js';
import { colorDistance, normalizeHex } from './color.js';
import { metersToGrams } from './import/gcode-parser.js';
import { materialConsumption } from '/shared/calc.js';

export const DEFAULT_DENSITY = 1.24;

let rowCounter = 0;
const rowId = () => `r${Date.now().toString(36)}${(++rowCounter).toString(36)}`;

/** A new filament row; `filamentId` '' means "not chosen". */
export function filamentRow(filamentId = '', grams = '') {
  return {
    id: rowId(),
    filamentId: String(filamentId),
    grams,
    meters: null,
    volumeCm3: null,
    slot: null,
  };
}

export function extraRow() {
  return { id: rowId(), label: '', quantity: '1', unitPrice: '', per: 'part' };
}

function activeOnly(items) {
  return items.filter((item) => !item.archived);
}

/** Initial state from the user's library and settings. */
export function defaultState({ printers, filaments, settings }) {
  const activePrinters = activeOnly(printers);
  const printer = activePrinters.find((p) => p.isDefault) ?? activePrinters[0];
  const firstFilament = activeOnly(filaments)[0];
  return {
    printerId: printer ? String(printer.id) : '',
    quantity: '1',
    partsPerPlate: '1',
    printHours: '',
    printMins: '',
    filaments: [filamentRow(firstFilament?.id ?? '')],
    prepMinutesPerPlate: '',
    postMinutesPerPart: '',
    extras: [],
    markup: toInputNumber(settings.defaultMarkup * 100),
    marketplaceFee: toInputNumber(settings.defaultMarketplaceFee * 100),
    packaging: centsToInput(settings.defaultPackagingCt),
    discount: '0',
    importInfo: null,
    sourceFileName: null,
  };
}

/** Make a stored state usable with the current library (deleted printers/filaments, new fields). */
export function reconcileState(saved, library) {
  const base = defaultState(library);
  if (!saved || typeof saved !== 'object') return base;
  const state = { ...base, ...saved };
  const printerIds = new Set(activeOnly(library.printers).map((p) => String(p.id)));
  if (!printerIds.has(state.printerId)) state.printerId = base.printerId;
  const filamentIds = new Set(activeOnly(library.filaments).map((f) => String(f.id)));
  state.filaments = (Array.isArray(state.filaments) ? state.filaments : base.filaments).map(
    (row) => ({
      ...filamentRow(),
      ...row,
      filamentId: filamentIds.has(String(row.filamentId)) ? String(row.filamentId) : '',
    }),
  );
  state.extras = Array.isArray(state.extras)
    ? state.extras.map((row) => ({ ...extraRow(), ...row }))
    : [];
  return state;
}

/**
 * Grams per plate of a filament row. Rows imported from Cura carry metres or a volume
 * instead; their grams follow the chosen filament's density.
 */
export function rowGrams(row, filament) {
  const density = filament?.densityGCm3 ?? DEFAULT_DENSITY;
  if (row.meters) return metersToGrams(row.meters, density);
  if (row.volumeCm3) return row.volumeCm3 * density;
  return parseNumber(row.grams);
}

/**
 * Build the input for calculateJob().
 * @returns {{ input: object|null, errors: Record<string, string>, missing: string|null }}
 *   errors: field → i18n key for values that are typed but invalid
 *   missing: i18n key for what is still needed before a price can be shown
 */
export function buildCalcInput(state, { printers, filaments, settings }) {
  const errors = {};
  const num = (field, text, { optional = true, integer = false, min = 0, below } = {}) => {
    if (String(text ?? '').trim() === '') return optional ? 0 : null;
    const value = parseNumber(text);
    if (Number.isNaN(value)) errors[field] = 'validation.number';
    else if (integer && !Number.isInteger(value)) errors[field] = 'validation.integer';
    else if (value < min) errors[field] = 'calculator.error.min';
    else if (below !== undefined && value >= below) errors[field] = 'calculator.error.below100';
    else return value;
    return null;
  };

  const printer = printers.find((p) => String(p.id) === state.printerId);
  const quantity = num('quantity', state.quantity, { optional: false, integer: true, min: 1 });
  const partsPerPlate = num('partsPerPlate', state.partsPerPlate, {
    optional: false,
    integer: true,
    min: 1,
  });
  const hours = num('printHours', state.printHours);
  const mins = num('printMins', state.printMins);
  const printMinutesPerPlate = (hours ?? 0) * 60 + (mins ?? 0);

  const filamentInputs = [];
  for (const row of state.filaments) {
    const filament = filaments.find((f) => String(f.id) === row.filamentId);
    const hasAmount = row.meters || row.volumeCm3 || String(row.grams ?? '').trim() !== '';
    if (!hasAmount) continue;
    const grams = rowGrams(row, filament);
    if (Number.isNaN(grams)) errors[`filament.${row.id}`] = 'validation.number';
    else if (grams < 0) errors[`filament.${row.id}`] = 'calculator.error.min';
    else if (!filament) errors[`filament.${row.id}`] = 'calculator.error.chooseFilament';
    else {
      filamentInputs.push({
        id: filament.id,
        name: filament.name,
        gramsPerPlate: grams,
        spoolPriceCt: filament.spoolPriceCt,
        spoolWeightG: filament.spoolWeightG,
      });
    }
  }

  const extras = [];
  for (const row of state.extras) {
    if (String(row.unitPrice ?? '').trim() === '' && String(row.label ?? '').trim() === '')
      continue;
    const quantityValue = num(`extra.${row.id}.quantity`, row.quantity);
    const price = num(`extra.${row.id}.unitPrice`, row.unitPrice);
    if (quantityValue !== null && price !== null) {
      extras.push({
        label: row.label,
        quantity: quantityValue,
        unitPriceCt: Math.round(price * 100),
        per: row.per === 'job' ? 'job' : 'part',
      });
    }
  }

  const markup = num('markup', state.markup);
  const marketplaceFee = num('marketplaceFee', state.marketplaceFee, { below: 100 });
  const packaging = num('packaging', state.packaging);
  const discount = num('discount', state.discount, { below: 100 });
  const prep = num('prepMinutesPerPlate', state.prepMinutesPerPlate);
  const post = num('postMinutesPerPart', state.postMinutesPerPart);

  let missing = null;
  if (!printer) missing = 'calculator.missing.printer';
  else if (quantity === null && !errors.quantity) missing = 'calculator.missing.quantity';
  else if (partsPerPlate === null && !errors.partsPerPlate)
    missing = 'calculator.missing.partsPerPlate';
  else if (!(printMinutesPerPlate > 0) && !errors.printHours && !errors.printMins) {
    missing = 'calculator.missing.printTime';
  }

  if (missing || Object.keys(errors).length > 0) return { input: null, errors, missing };

  return {
    errors,
    missing: null,
    input: {
      quantity,
      partsPerPlate,
      printMinutesPerPlate,
      prepMinutesPerPlate: prep,
      postMinutesPerPart: post,
      markup: markup / 100,
      marketplaceFee: marketplaceFee / 100,
      packagingCtPerPart: Math.round(packaging * 100),
      discount: discount / 100,
      printer: {
        purchasePriceCt: printer.purchasePriceCt,
        upgradesCt: printer.upgradesCt,
        lifetimeHours: printer.lifetimeHours,
        avgPowerW: printer.avgPowerW,
        maintenanceCtPerHour: printer.maintenanceCtPerHour,
        failureRate: printer.failureRate,
      },
      filaments: filamentInputs,
      extras,
      settings: {
        electricityCtPerKwh: settings.electricityCtPerKwh,
        laborCtPerHour: settings.laborCtPerHour,
        vatRate: settings.vatRate,
        smallBusiness: settings.smallBusiness,
        minPriceCt: settings.minPriceCt,
        materialWaste: settings.materialWaste,
        rounding: settings.rounding,
      },
    },
  };
}

/**
 * Best library filament for an imported slot: same material type and the most similar color,
 * else the filament chosen before (`currentId`), else the first active one.
 */
export function suggestFilament(slot, filaments, currentId = '') {
  const active = activeOnly(filaments);
  const material = appMaterial(slot.type);
  // "other" covers unrelated materials, so it is no match
  const sameMaterial = material === 'other' ? [] : active.filter((f) => f.material === material);
  const color = normalizeHex(slot.color);
  const byColor = color
    ? sameMaterial
        .filter((f) => f.colorHex)
        .map((f) => ({ f, distance: colorDistance(color, f.colorHex) }))
        .sort((a, b) => a.distance - b.distance)[0]?.f
    : null;
  const current = active.find((f) => String(f.id) === String(currentId));
  return byColor ?? sameMaterial[0] ?? current ?? active[0] ?? null;
}

/** Fill time, filaments and parts per plate from an imported plate. */
export function applyImport(state, plate, { filaments }, info) {
  const next = { ...state, importInfo: info };
  if (plate.printMinutes) {
    const total = Math.round(plate.printMinutes);
    next.printHours = String(Math.floor(total / 60));
    next.printMins = String(total % 60);
  } else if (plate.sliced === false) {
    // the time typed before belongs to another print
    next.printHours = '';
    next.printMins = '';
  }
  if (plate.filaments.length > 0) {
    next.filaments = plate.filaments.map((slot, index) => {
      const currentId = state.filaments[index]?.filamentId;
      const row = filamentRow(suggestFilament(slot, filaments, currentId)?.id ?? '');
      row.slot = slot.slot;
      if (slot.grams) row.grams = toInputNumber(slot.grams, 2);
      else if (slot.meters) row.meters = slot.meters;
      else if (slot.volumeCm3) row.volumeCm3 = slot.volumeCm3;
      return row;
    });
  }
  if (plate.objects > 0) {
    next.partsPerPlate = String(plate.objects);
    if ((parseNumber(state.quantity) || 1) < plate.objects) next.quantity = String(plate.objects);
  }
  return next;
}

/**
 * Segments of the stacked bar, in a fixed order (colors follow the category, never its rank).
 * At most 8 categories: electricity is shown with the machine, packaging with the extras.
 */
export const SEGMENTS = [
  { key: 'material', label: 'calculator.segment.material' },
  { key: 'machine', label: 'calculator.segment.machine' },
  { key: 'failure', label: 'calculator.segment.failure' },
  { key: 'labor', label: 'calculator.segment.labor' },
  { key: 'extras', label: 'calculator.segment.extras' },
  { key: 'fee', label: 'calculator.segment.fee' },
  { key: 'profit', label: 'calculator.segment.profit' },
  { key: 'vat', label: 'calculator.segment.vat' },
];

/** Amounts per segment in cents; the sum equals the gross price when the profit is not negative. */
export function segmentAmounts(result) {
  return {
    material: result.materialCt,
    machine: result.machineCt + result.electricityCt,
    failure: result.failureCt,
    labor: result.laborCt,
    extras: result.extrasCt + result.packagingCt,
    fee: result.marketplaceFeeCt,
    profit: Math.max(0, result.profitCt),
    vat: result.vatCt,
  };
}

/**
 * Filaments whose stock does not cover the calculated print (incl. waste). Filaments without
 * recorded spools are skipped. For an edited job that is already done, its own consumption is
 * part of what is available.
 * @returns {{ name: string, needed: number, available: number }[]}
 */
export function stockShortages(result, { filaments, settings }, job = null) {
  const consumed = job?.stock.consumed ?? [];
  // done without a deduction: its filament is gone, but was never taken from the stock
  if (job?.status === 'done' && consumed.length === 0) return [];
  return materialConsumption(result, settings.materialWaste).flatMap(({ filamentId, grams }) => {
    const filament = filaments.find((f) => f.id === filamentId);
    if (typeof filament?.stockG !== 'number') return [];
    const own = consumed.filter((c) => c.filamentId === filamentId);
    const available = own.reduce((sum, c) => sum + c.grams, filament.stockG);
    return grams > available ? [{ name: filament.name, needed: grams, available }] : [];
  });
}

// ---------------------------------------------------------------------------
// Saved jobs
// ---------------------------------------------------------------------------

export const JOB_STATUSES = ['draft', 'quote', 'order', 'done', 'cancelled'];

/** The calculation part of a job body for the API, from the state and its calculation input. */
export function jobPayload(state, input) {
  return {
    printerId: Number(state.printerId),
    quantity: input.quantity,
    partsPerPlate: input.partsPerPlate,
    printMinutesPerPlate: input.printMinutesPerPlate,
    prepMinutesPerPlate: input.prepMinutesPerPlate,
    postMinutesPerPart: input.postMinutesPerPart,
    markup: input.markup,
    marketplaceFee: input.marketplaceFee,
    packagingCtPerPart: input.packagingCtPerPart,
    discount: input.discount,
    filaments: input.filaments.map((f) => ({ filamentId: f.id, gramsPerPlate: f.gramsPerPlate })),
    extras: input.extras.map((e) => ({ ...e, label: e.label.trim() })),
    sourceFileName: state.importInfo?.fileName ?? state.sourceFileName ?? null,
  };
}

const optionalNumber = (value) => (value ? toInputNumber(value) : '');

/** Calculator state for editing a saved job. */
export function stateFromJob(job) {
  const total = job.printMinutesPerPlate;
  const hours = Math.floor(total / 60);
  return {
    printerId: String(job.printerId),
    quantity: String(job.quantity),
    partsPerPlate: String(job.partsPerPlate),
    printHours: total > 0 ? String(hours) : '',
    printMins: total > 0 ? toInputNumber(total - hours * 60, 2) : '',
    filaments:
      job.filaments.length > 0
        ? job.filaments.map((f) => filamentRow(f.filamentId, toInputNumber(f.gramsPerPlate, 2)))
        : [filamentRow()],
    prepMinutesPerPlate: optionalNumber(job.prepMinutesPerPlate),
    postMinutesPerPart: optionalNumber(job.postMinutesPerPart),
    extras: job.extras.map((e) => ({
      ...extraRow(),
      label: e.label,
      quantity: toInputNumber(e.quantity),
      unitPrice: centsToInput(e.unitPriceCt),
      per: e.per,
    })),
    markup: toInputNumber(job.markup * 100),
    marketplaceFee: toInputNumber(job.marketplaceFee * 100),
    packaging: centsToInput(job.packagingCtPerPart),
    discount: toInputNumber(job.discount * 100),
    importInfo: null,
    sourceFileName: job.sourceFileName,
  };
}

/**
 * The library as the server calculates an edited job: the job's printer, filaments and
 * settings with their frozen snapshot prices (usable even when archived), everything else
 * with current prices.
 */
export function libraryForJob(library, job) {
  const { snapshot } = job;
  const withSnapshot = (items, frozen) => {
    const result = items.map((item) => {
      const match = frozen.find((f) => f.id === item.id);
      return match ? { ...item, ...match, name: item.name, archived: false } : item;
    });
    for (const f of frozen) {
      if (!items.some((item) => item.id === f.id)) result.push({ ...f, archived: false });
    }
    return result;
  };
  return {
    printers: withSnapshot(library.printers, [snapshot.printer]),
    filaments: withSnapshot(library.filaments, snapshot.filaments),
    settings: { ...library.settings, ...snapshot.settings },
  };
}
