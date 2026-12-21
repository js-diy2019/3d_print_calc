// Price snapshots for jobs: the printer, filament and settings values a job was calculated with.
// A saved job keeps its snapshot, so later price changes don't change an old quote.
// Every lookup filters by the session user's id (hard rule 1).
import { HttpError } from '../httpError.js';
import { calculateJob, CalcError } from '../../shared/calc.js';

const PRINTER_FIELDS = [
  'purchasePriceCt',
  'upgradesCt',
  'lifetimeHours',
  'avgPowerW',
  'maintenanceCtPerHour',
  'failureRate',
];
const FILAMENT_FIELDS = ['spoolPriceCt', 'spoolWeightG', 'densityGCm3'];
const SETTINGS_FIELDS = [
  'electricityCtPerKwh',
  'laborCtPerHour',
  'vatRate',
  'smallBusiness',
  'minPriceCt',
  'materialWaste',
  'rounding',
];

function invalidReference(field) {
  return new HttpError(400, 'validation_failed', { fields: [{ field, code: 'not_found' }] });
}

function printerPrices(row) {
  return {
    id: row.id,
    name: row.name,
    purchasePriceCt: row.purchase_price_ct,
    upgradesCt: row.upgrades_ct,
    lifetimeHours: row.lifetime_hours,
    avgPowerW: row.avg_power_w,
    maintenanceCtPerHour: row.maintenance_ct_per_hour,
    failureRate: row.failure_rate,
  };
}

function filamentPrices(row) {
  return {
    id: row.id,
    name: row.name,
    material: row.material,
    color: row.color,
    spoolPriceCt: row.spool_price_ct,
    spoolWeightG: row.spool_weight_g,
    densityGCm3: row.density_g_cm3,
  };
}

function settingsPrices(db, userId) {
  db.prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)').run(userId);
  const row = db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId);
  return {
    electricityCtPerKwh: row.electricity_ct_per_kwh,
    laborCtPerHour: row.labor_ct_per_hour,
    vatRate: row.vat_rate,
    smallBusiness: row.small_business === 1,
    minPriceCt: row.min_price_ct,
    materialWaste: row.material_waste,
    rounding: row.rounding,
  };
}

/**
 * Current prices of the printer and filaments a job uses, plus the user's settings.
 * Throws 400 validation_failed if an id is unknown or belongs to another user.
 */
export function currentPrices(db, userId, { printerId, filaments }) {
  const printer = db
    .prepare('SELECT * FROM printers WHERE id = ? AND user_id = ?')
    .get(printerId, userId);
  if (!printer) throw invalidReference('printerId');
  const byId = new Map();
  filaments.forEach((row, index) => {
    if (byId.has(row.filamentId)) return;
    const filament = db
      .prepare('SELECT * FROM filaments WHERE id = ? AND user_id = ?')
      .get(row.filamentId, userId);
    if (!filament) throw invalidReference(`filaments.${index}.filamentId`);
    byId.set(row.filamentId, filamentPrices(filament));
  });
  return {
    takenAt: new Date().toISOString(),
    printer: printerPrices(printer),
    filaments: [...byId.values()],
    settings: settingsPrices(db, userId),
  };
}

/**
 * Prices for an edited job: values already in the old snapshot stay frozen; a printer or
 * filament that is new to the job gets its current prices.
 */
export function mergeSnapshot(old, current) {
  if (!old) return current;
  const oldFilaments = new Map(old.filaments.map((f) => [f.id, f]));
  return {
    takenAt: old.takenAt,
    printer: old.printer.id === current.printer.id ? old.printer : current.printer,
    filaments: current.filaments.map((f) => oldFilaments.get(f.id) ?? f),
    settings: old.settings,
  };
}

/** True if a current price differs from the one frozen in the snapshot. */
export function pricesChanged(snapshot, current) {
  const differs = (a, b, fields) => fields.some((field) => a[field] !== b[field]);
  if (differs(snapshot.printer, current.printer, PRINTER_FIELDS)) return true;
  if (differs(snapshot.settings, current.settings, SETTINGS_FIELDS)) return true;
  const frozen = new Map(snapshot.filaments.map((f) => [f.id, f]));
  return current.filaments.some(
    (f) => !frozen.has(f.id) || differs(frozen.get(f.id), f, FILAMENT_FIELDS),
  );
}

/** Input for calculateJob() from validated job values and a snapshot. */
export function buildInput(job, snapshot) {
  const filaments = new Map(snapshot.filaments.map((f) => [f.id, f]));
  return {
    quantity: job.quantity,
    partsPerPlate: job.partsPerPlate,
    printMinutesPerPlate: job.printMinutesPerPlate,
    prepMinutesPerPlate: job.prepMinutesPerPlate,
    postMinutesPerPart: job.postMinutesPerPart,
    markup: job.markup,
    marketplaceFee: job.marketplaceFee,
    packagingCtPerPart: job.packagingCtPerPart,
    discount: job.discount,
    printer: snapshot.printer,
    filaments: job.filaments.map((row) => {
      const f = filaments.get(row.filamentId);
      return {
        id: f.id,
        name: f.name,
        gramsPerPlate: row.gramsPerPlate,
        spoolPriceCt: f.spoolPriceCt,
        spoolWeightG: f.spoolWeightG,
      };
    }),
    extras: job.extras,
    settings: snapshot.settings,
  };
}

/** calculateJob() with calculation errors turned into 400 validation_failed. */
export function calculate(job, snapshot) {
  try {
    return calculateJob(buildInput(job, snapshot));
  } catch (error) {
    if (!(error instanceof CalcError)) throw error;
    throw new HttpError(400, 'validation_failed', {
      fields: [{ field: error.field, code: error.rule }],
    });
  }
}
