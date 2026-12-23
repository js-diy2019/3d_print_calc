// Calculation logic for 3D print jobs (see docs/PLAN.md, section 5).
//
// Pure functions, no dependencies, no DOM, no database: imported by the backend and served
// to the browser under /shared/calc.js.
//
// Units: money in cents, time in minutes, weight in grams, power in watts, rates as fractions
// (0.10 = 10 %). Intermediate amounts are float cents; only the final price is rounded.

export const ROUNDING_RULES = Object.freeze(['none', '0.10', '0.50', '1.00', 'x.90', 'x.99']);

/** Thrown for invalid input. `field` is the input path, `rule` a short machine-readable reason. */
export class CalcError extends Error {
  constructor(field, rule, message) {
    super(`Invalid input "${field}": ${message}`);
    this.name = 'CalcError';
    this.field = field;
    this.rule = rule;
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function num(
  value,
  field,
  { min = 0, minExclusive = false, maxExclusive, integer = false, fallback } = {},
) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CalcError(field, 'number', 'must be a finite number');
  }
  if (integer && !Number.isInteger(value)) {
    throw new CalcError(field, 'integer', 'must be a whole number');
  }
  if (minExclusive ? value <= min : value < min) {
    throw new CalcError(
      field,
      'min',
      `must be ${minExclusive ? 'greater than' : 'at least'} ${min}`,
    );
  }
  if (maxExclusive !== undefined && value >= maxExclusive) {
    throw new CalcError(field, 'max', `must be less than ${maxExclusive}`);
  }
  return value;
}

function obj(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new CalcError(field, 'object', 'must be an object');
  }
  return value;
}

function list(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new CalcError(field, 'array', 'must be an array');
  return value;
}

function normalize(input) {
  obj(input, 'input');
  const printer = obj(input.printer, 'printer');
  const settings = obj(input.settings, 'settings');

  const rounding = settings.rounding ?? 'none';
  if (!ROUNDING_RULES.includes(rounding)) {
    throw new CalcError('settings.rounding', 'enum', `must be one of ${ROUNDING_RULES.join(', ')}`);
  }
  const smallBusiness = settings.smallBusiness ?? false;
  if (typeof smallBusiness !== 'boolean') {
    throw new CalcError('settings.smallBusiness', 'boolean', 'must be true or false');
  }

  return {
    quantity: num(input.quantity, 'quantity', { min: 1, integer: true }),
    partsPerPlate: num(input.partsPerPlate, 'partsPerPlate', { min: 1, integer: true }),
    printMinutesPerPlate: num(input.printMinutesPerPlate, 'printMinutesPerPlate'),
    prepMinutesPerPlate: num(input.prepMinutesPerPlate, 'prepMinutesPerPlate', { fallback: 0 }),
    postMinutesPerPart: num(input.postMinutesPerPart, 'postMinutesPerPart', { fallback: 0 }),
    markup: num(input.markup, 'markup', { fallback: 0 }),
    marketplaceFee: num(input.marketplaceFee, 'marketplaceFee', { maxExclusive: 1, fallback: 0 }),
    packagingCtPerPart: num(input.packagingCtPerPart, 'packagingCtPerPart', { fallback: 0 }),
    discount: num(input.discount, 'discount', { maxExclusive: 1, fallback: 0 }),
    printer: {
      purchasePriceCt: num(printer.purchasePriceCt, 'printer.purchasePriceCt'),
      upgradesCt: num(printer.upgradesCt, 'printer.upgradesCt', { fallback: 0 }),
      lifetimeHours: num(printer.lifetimeHours, 'printer.lifetimeHours', { minExclusive: true }),
      avgPowerW: num(printer.avgPowerW, 'printer.avgPowerW'),
      maintenanceCtPerHour: num(printer.maintenanceCtPerHour, 'printer.maintenanceCtPerHour', {
        fallback: 0,
      }),
      failureRate: num(printer.failureRate, 'printer.failureRate', {
        maxExclusive: 1,
        fallback: 0,
      }),
    },
    filaments: list(input.filaments, 'filaments').map((f, i) => {
      const field = `filaments[${i}]`;
      obj(f, field);
      return {
        id: f.id,
        name: f.name,
        gramsPerPlate: num(f.gramsPerPlate, `${field}.gramsPerPlate`),
        spoolPriceCt: num(f.spoolPriceCt, `${field}.spoolPriceCt`),
        spoolWeightG: num(f.spoolWeightG, `${field}.spoolWeightG`, { minExclusive: true }),
      };
    }),
    extras: list(input.extras, 'extras').map((e, i) => {
      const field = `extras[${i}]`;
      obj(e, field);
      const per = e.per ?? 'job';
      if (per !== 'part' && per !== 'job') {
        throw new CalcError(`${field}.per`, 'enum', 'must be "part" or "job"');
      }
      return {
        label: e.label,
        quantity: num(e.quantity, `${field}.quantity`),
        unitPriceCt: num(e.unitPriceCt, `${field}.unitPriceCt`),
        per,
      };
    }),
    settings: {
      electricityCtPerKwh: num(settings.electricityCtPerKwh, 'settings.electricityCtPerKwh'),
      laborCtPerHour: num(settings.laborCtPerHour, 'settings.laborCtPerHour'),
      vatRate: num(settings.vatRate, 'settings.vatRate', { maxExclusive: 1 }),
      smallBusiness,
      minPriceCt: num(settings.minPriceCt, 'settings.minPriceCt', { fallback: 0 }),
      materialWaste: num(settings.materialWaste, 'settings.materialWaste', { fallback: 0 }),
      rounding,
    },
  };
}

// ---------------------------------------------------------------------------
// Rounding
// ---------------------------------------------------------------------------

/**
 * Apply a price rounding rule to an amount in cents.
 * The amount is first rounded to whole cents; the rules then always round **up**, so the price
 * never falls below the calculation (12.34 € with "x.90" → 12.90 €, 12.95 € → 13.90 €).
 */
export function applyRounding(cents, rule) {
  const ct = Math.round(cents);
  switch (rule) {
    case 'none':
      return ct;
    case '0.10':
      return Math.ceil(ct / 10) * 10;
    case '0.50':
      return Math.ceil(ct / 50) * 50;
    case '1.00':
      return Math.ceil(ct / 100) * 100;
    case 'x.90':
    case 'x.99': {
      const ending = rule === 'x.90' ? 90 : 99;
      const candidate = Math.floor(ct / 100) * 100 + ending;
      return candidate >= ct ? candidate : candidate + 100;
    }
    default:
      throw new CalcError('rounding', 'enum', `must be one of ${ROUNDING_RULES.join(', ')}`);
  }
}

// ---------------------------------------------------------------------------
// Main calculation
// ---------------------------------------------------------------------------

/**
 * Calculate the cost and price of a print job.
 *
 * @param {object} input
 * @param {number} input.quantity              number of parts ordered (integer ≥ 1)
 * @param {number} input.partsPerPlate         parts printed per plate (integer ≥ 1)
 * @param {number} input.printMinutesPerPlate  print time of one plate
 * @param {number} [input.prepMinutesPerPlate] labor before each plate (slicing, setup)
 * @param {number} [input.postMinutesPerPart]  labor after printing, per part
 * @param {number} [input.markup]              e.g. 0.3 = 30 % on top of cost
 * @param {number} [input.marketplaceFee]      share of the sale price, 0 ≤ fee < 1
 * @param {number} [input.packagingCtPerPart]
 * @param {number} [input.discount]            0 ≤ discount < 1
 * @param {object} input.printer   { purchasePriceCt, upgradesCt, lifetimeHours, avgPowerW,
 *                                   maintenanceCtPerHour, failureRate }
 * @param {object[]} [input.filaments]  [{ id?, name?, gramsPerPlate, spoolPriceCt, spoolWeightG }]
 * @param {object[]} [input.extras]     [{ label?, quantity, unitPriceCt, per: 'part'|'job' }]
 * @param {object} input.settings  { electricityCtPerKwh, laborCtPerHour, vatRate, smallBusiness,
 *                                   minPriceCt, materialWaste, rounding }
 * @returns {object} amounts in cents (float for items, integer for net/vat/gross)
 * @throws {CalcError} on invalid input
 */
export function calculateJob(input) {
  const job = normalize(input);
  const { printer, settings } = job;

  const plates = Math.ceil(job.quantity / job.partsPerPlate);
  const printMinutes = plates * job.printMinutesPerPlate;
  const hours = printMinutes / 60;

  // Material, each filament separately
  const filaments = job.filaments.map((f) => {
    const grams = f.gramsPerPlate * plates;
    const costCt = ((grams * f.spoolPriceCt) / f.spoolWeightG) * (1 + settings.materialWaste);
    return { id: f.id, name: f.name, grams, costCt };
  });
  const materialCt = sum(filaments.map((f) => f.costCt));
  const materialGrams = sum(filaments.map((f) => f.grams));

  const electricityCt = ((printer.avgPowerW * hours) / 1000) * settings.electricityCtPerKwh;
  const machineCt =
    ((printer.purchasePriceCt + printer.upgradesCt) / printer.lifetimeHours +
      printer.maintenanceCtPerHour) *
    hours;
  const failureCt = (materialCt + electricityCt + machineCt) * printer.failureRate;

  const laborMinutes = job.prepMinutesPerPlate * plates + job.postMinutesPerPart * job.quantity;
  const laborCt = (laborMinutes / 60) * settings.laborCtPerHour;

  const extras = job.extras.map((e) => ({
    label: e.label,
    per: e.per,
    costCt: e.quantity * e.unitPriceCt * (e.per === 'part' ? job.quantity : 1),
  }));
  const extrasCt = sum(extras.map((e) => e.costCt));

  const costCt = materialCt + electricityCt + machineCt + failureCt + laborCt + extrasCt;

  const packagingCt = job.packagingCtPerPart * job.quantity;
  const netBeforeRoundingCt =
    ((costCt * (1 + job.markup) + packagingCt) / (1 - job.marketplaceFee)) * (1 - job.discount);

  const roundedCt = applyRounding(netBeforeRoundingCt, settings.rounding);
  const minPriceApplied = roundedCt < settings.minPriceCt;
  const netCt = minPriceApplied ? Math.round(settings.minPriceCt) : roundedCt;

  const vatRate = settings.smallBusiness ? 0 : settings.vatRate;
  const vatCt = Math.round(netCt * vatRate);
  const grossCt = netCt + vatCt;

  const marketplaceFeeCt = netCt * job.marketplaceFee;
  const profitCt = netCt - costCt - packagingCt - marketplaceFeeCt;

  return {
    plates,
    printMinutes,
    laborMinutes,
    materialGrams,
    filaments,
    extras,
    materialCt,
    electricityCt,
    machineCt,
    failureCt,
    laborCt,
    extrasCt,
    costCt,
    packagingCt,
    netBeforeRoundingCt,
    minPriceApplied,
    netCt,
    vatRate,
    vatCt,
    grossCt,
    netPerPartCt: netCt / job.quantity,
    grossPerPartCt: grossCt / job.quantity,
    marketplaceFeeCt,
    profitCt,
    profitMargin: netCt > 0 ? profitCt / netCt : 0,
  };
}

// ---------------------------------------------------------------------------
// Filament stock
// ---------------------------------------------------------------------------

/** Weights in the stock are kept to 0.01 g, so sums don't collect float noise. */
export const roundGrams = (grams) => Math.round(grams * 100) / 100;

/**
 * Filament a job takes from the stock, incl. material waste: one entry per filament, even if
 * the job uses it in several rows.
 * @param {{ filaments: { id: number, grams: number }[] }} result  from calculateJob()
 * @param {number} materialWaste
 * @returns {{ filamentId: number, grams: number }[]}
 */
export function materialConsumption(result, materialWaste) {
  const totals = new Map();
  for (const { id, grams } of result.filaments) {
    totals.set(id, (totals.get(id) ?? 0) + grams * (1 + materialWaste));
  }
  return [...totals]
    .map(([filamentId, grams]) => ({ filamentId, grams: roundGrams(grams) }))
    .filter((item) => item.grams > 0);
}

/**
 * Split `grams` over spools in the given order: the first spool is used up before the next one.
 * A spool never goes below zero; what the spools can't cover is returned as `missing`.
 * @param {number} grams
 * @param {{ id: number, remainingG: number }[]} spools
 * @returns {{ items: { spoolId: number, grams: number }[], missing: number }}
 */
export function planConsumption(grams, spools) {
  const items = [];
  let missing = roundGrams(grams);
  for (const spool of spools) {
    const taken = roundGrams(Math.min(missing, spool.remainingG));
    if (taken <= 0) continue;
    items.push({ spoolId: spool.id, grams: taken });
    missing = roundGrams(missing - taken);
  }
  return { items, missing };
}

function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}
