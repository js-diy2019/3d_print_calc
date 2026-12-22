import { describe, it, expect } from 'vitest';
import {
  defaultState,
  reconcileState,
  buildCalcInput,
  applyImport,
  rowGrams,
  suggestFilament,
  segmentAmounts,
  SEGMENTS,
  extraRow,
  jobPayload,
  stateFromJob,
  libraryForJob,
} from '../public/js/calculator-model.js';
import { calculateJob } from '../shared/calc.js';
import { formatDuration } from '../public/js/format.js';
import { combinePlates } from '../public/js/import/index.js';
import { PRINTER, FILAMENT } from './data.js';

const SETTINGS = {
  electricityCtPerKwh: 35.5,
  laborCtPerHour: 2000,
  vatRate: 0.19,
  smallBusiness: false,
  defaultMarkup: 0.3,
  defaultMarketplaceFee: 0.065,
  defaultPackagingCt: 50,
  minPriceCt: 0,
  rounding: 'none',
  materialWaste: 0.05,
};

function library(overrides = {}) {
  return {
    printers: [
      { ...PRINTER, id: 1, isDefault: false, archived: false },
      { ...PRINTER, id: 2, name: 'Default', isDefault: true, archived: false },
    ],
    filaments: [
      { ...FILAMENT, id: 10, archived: false },
      { ...FILAMENT, id: 11, name: 'PETG', material: 'PETG', densityGCm3: 1.27, archived: false },
      { ...FILAMENT, id: 12, name: 'Old', archived: true },
    ],
    settings: SETTINGS,
    ...overrides,
  };
}

function filledState(lib = library()) {
  const state = defaultState(lib);
  state.printHours = '2';
  state.printMins = '30';
  state.filaments[0].grams = '45,5';
  return state;
}

describe('defaultState', () => {
  it('uses the default printer, the first active filament and the settings defaults', () => {
    const state = defaultState(library());
    expect(state.printerId).toBe('2');
    expect(state.filaments).toHaveLength(1);
    expect(state.filaments[0].filamentId).toBe('10');
    expect(state.markup).toBe('30');
    expect(state.marketplaceFee).toBe('6,5');
    expect(state.packaging).toBe('0,50');
    expect(state.quantity).toBe('1');
  });
});

describe('buildCalcInput', () => {
  it('reports what is missing before a price can be shown', () => {
    const lib = library();
    const state = defaultState(lib);
    expect(buildCalcInput(state, lib)).toMatchObject({
      input: null,
      missing: 'calculator.missing.printTime',
    });
    expect(buildCalcInput({ ...state, quantity: '' }, lib).missing).toBe(
      'calculator.missing.quantity',
    );
  });

  it('converts German text input into the calculation input', () => {
    const lib = library();
    const state = filledState(lib);
    state.quantity = '4';
    state.partsPerPlate = '2';
    state.discount = '10';
    state.extras = [
      { ...extraRow(), label: 'Magnet', quantity: '2', unitPrice: '0,15', per: 'part' },
      { ...extraRow(), label: '', unitPrice: '' }, // empty row is ignored
    ];
    const { input, errors } = buildCalcInput(state, lib);
    expect(errors).toEqual({});
    expect(input).toMatchObject({
      quantity: 4,
      partsPerPlate: 2,
      printMinutesPerPlate: 150,
      markup: 0.3,
      marketplaceFee: 0.065,
      packagingCtPerPart: 50,
      discount: 0.1,
      printer: { purchasePriceCt: 69900, failureRate: 0.05 },
      filaments: [{ id: 10, gramsPerPlate: 45.5, spoolPriceCt: 1999, spoolWeightG: 1000 }],
      extras: [{ label: 'Magnet', quantity: 2, unitPriceCt: 15, per: 'part' }],
      settings: { electricityCtPerKwh: 35.5, vatRate: 0.19, rounding: 'none' },
    });
    expect(() => calculateJob(input)).not.toThrow();
  });

  it('flags invalid values per field', () => {
    const lib = library();
    const state = filledState(lib);
    state.quantity = '1,5';
    state.marketplaceFee = '100';
    state.markup = 'abc';
    state.filaments[0].filamentId = '';
    const { input, errors } = buildCalcInput(state, lib);
    expect(input).toBeNull();
    expect(errors).toEqual({
      quantity: 'validation.integer',
      marketplaceFee: 'calculator.error.below100',
      markup: 'validation.number',
      [`filament.${state.filaments[0].id}`]: 'calculator.error.chooseFilament',
    });
  });

  it('skips filament rows without an amount', () => {
    const lib = library();
    const state = filledState(lib);
    state.filaments.push({ ...state.filaments[0], id: 'x', grams: '' });
    expect(buildCalcInput(state, lib).input.filaments).toHaveLength(1);
  });
});

describe('rowGrams', () => {
  it('uses typed grams, or converts a length with the filament density', () => {
    expect(rowGrams({ grams: '12,5' }, null)).toBe(12.5);
    const fromMeters = rowGrams({ meters: 1, grams: '' }, { densityGCm3: 1.24 });
    expect(fromMeters).toBeCloseTo(2.98255, 4);
    expect(rowGrams({ volumeCm3: 10, grams: '' }, { densityGCm3: 1.27 })).toBeCloseTo(12.7, 6);
    expect(rowGrams({ volumeCm3: 10, grams: '' }, null)).toBeCloseTo(12.4, 6);
  });
});

describe('applyImport', () => {
  it('fills time, filaments and parts per plate', () => {
    const lib = library();
    const state = defaultState(lib);
    const plate = {
      index: 1,
      printMinutes: 125.6,
      objects: 3,
      filaments: [
        { slot: 1, type: 'PETG', grams: 12.345, meters: 4, volumeCm3: null },
        { slot: 3, type: 'TPU', grams: null, meters: 2.5, volumeCm3: null },
      ],
    };
    const next = applyImport(state, plate, lib, { fileName: 'a.3mf' });
    expect(next.printHours).toBe('2');
    expect(next.printMins).toBe('6');
    expect(next.partsPerPlate).toBe('3');
    expect(next.quantity).toBe('3');
    expect(next.importInfo).toEqual({ fileName: 'a.3mf' });
    expect(next.filaments).toMatchObject([
      { slot: 1, filamentId: '11', grams: '12,35', meters: null },
      { slot: 3, filamentId: '10', meters: 2.5 },
    ]);
    // the original state is not changed
    expect(state.printHours).toBe('');
    const { input } = buildCalcInput(next, lib);
    expect(input.filaments[1].gramsPerPlate).toBeCloseTo(2.5 * 2.98255, 3);
  });

  it('keeps a larger quantity and the time when the file has none', () => {
    const lib = library();
    const state = { ...filledState(lib), quantity: '10' };
    const next = applyImport(state, { printMinutes: null, objects: 2, filaments: [] }, lib, {});
    expect(next.quantity).toBe('10');
    expect(next.printHours).toBe('2');
    expect(next.filaments).toBe(state.filaments);
  });

  it('clears the old time and grams for a project without slicing results', () => {
    const lib = library();
    const slot = { slot: 1, type: 'PETG', grams: null, meters: null, volumeCm3: null };
    const plate = { sliced: false, printMinutes: null, objects: 2, filaments: [slot] };
    const next = applyImport(filledState(lib), plate, lib, {});
    expect(next.printHours).toBe('');
    expect(next.printMins).toBe('');
    expect(next.filaments).toMatchObject([{ slot: 1, filamentId: '11', grams: '' }]);
    expect(next.partsPerPlate).toBe('2');
    expect(buildCalcInput(next, lib).missing).toBe('calculator.missing.printTime');
  });

  it('works with combined plates', () => {
    const combined = combinePlates([
      { index: 1, printMinutes: 60, objects: 2, filaments: [{ slot: 1, grams: 10, meters: 3 }] },
      { index: 2, printMinutes: 30, objects: 1, filaments: [{ slot: 1, grams: 5, meters: 1 }] },
    ]);
    const next = applyImport(defaultState(library()), combined, library(), {});
    expect(next.printHours).toBe('1');
    expect(next.printMins).toBe('30');
    expect(next.filaments[0].grams).toBe('15');
  });
});

describe('suggestFilament', () => {
  const colored = [
    { id: 1, material: 'PLA', colorHex: null },
    { id: 2, material: 'PLA', colorHex: '#000000' },
    { id: 3, material: 'PLA', colorHex: '#C12E1F' },
    { id: 4, material: 'PETG', colorHex: '#FF0000' },
    { id: 5, material: 'PLA', colorHex: '#FF0000', archived: true },
    { id: 6, material: 'other', colorHex: '#FF0000' },
  ];

  it('prefers the most similar color within the same material', () => {
    expect(suggestFilament({ type: 'PLA', color: '#FF0000' }, colored).id).toBe(3);
    expect(suggestFilament({ type: 'PLA', color: '#101010FF' }, colored).id).toBe(2);
    expect(suggestFilament({ type: 'PETG', color: '#000000' }, colored).id).toBe(4);
    // without a usable color: the first one of the material
    expect(suggestFilament({ type: 'PLA', color: null }, colored).id).toBe(1);
  });

  it('maps slicer materials; an unknown one keeps the filament chosen before', () => {
    expect(suggestFilament({ type: 'PLA-CF', color: '#000000' }, colored).id).toBe(2);
    expect(suggestFilament({ type: 'PVA', color: '#FF0000' }, colored, '4').id).toBe(4);
  });

  it('prefers the same material and ignores archived filaments', () => {
    const { filaments } = library();
    expect(suggestFilament({ type: 'petg' }, filaments).id).toBe(11);
    expect(suggestFilament({ type: null }, filaments).id).toBe(10);
    expect(suggestFilament({}, [])).toBeNull();
    // without a type the filament chosen before stays
    expect(suggestFilament({ type: null }, filaments, '11').id).toBe(11);
    expect(suggestFilament({ type: 'PLA' }, filaments, '11').id).toBe(10);
    expect(suggestFilament({ type: null }, filaments, '12').id).toBe(10);
  });
});

describe('reconcileState', () => {
  it('drops printers and filaments that no longer exist', () => {
    const lib = library();
    const saved = { ...filledState(lib), printerId: '99' };
    saved.filaments[0].filamentId = '12'; // archived
    const state = reconcileState(saved, lib);
    expect(state.printerId).toBe('2');
    expect(state.filaments[0].filamentId).toBe('');
    expect(state.filaments[0].grams).toBe('45,5');
  });

  it('falls back to the default state for broken data', () => {
    expect(reconcileState('nope', library()).printerId).toBe('2');
    expect(reconcileState(null, library()).quantity).toBe('1');
  });
});

describe('segmentAmounts', () => {
  it('has 8 segments that add up to the gross price', () => {
    const lib = library();
    const state = filledState(lib);
    state.extras = [{ ...extraRow(), label: 'Box', unitPrice: '1,00', per: 'job' }];
    const result = calculateJob(buildCalcInput(state, lib).input);
    const amounts = segmentAmounts(result);
    expect(Object.keys(amounts)).toEqual(SEGMENTS.map((s) => s.key));
    const sum = Object.values(amounts).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(result.grossCt, 6);
  });

  it('never shows a negative profit segment', () => {
    const amounts = segmentAmounts({
      materialCt: 100,
      machineCt: 10,
      electricityCt: 5,
      failureCt: 5,
      laborCt: 0,
      extrasCt: 0,
      packagingCt: 0,
      marketplaceFeeCt: 0,
      profitCt: -20,
      vatCt: 19,
    });
    expect(amounts.profit).toBe(0);
  });
});

describe('formatDuration', () => {
  it('formats minutes as hours and minutes', () => {
    expect(formatDuration(45)).toBe('45\u00a0min');
    expect(formatDuration(83.4)).toBe('1\u00a0h 23\u00a0min');
    expect(formatDuration(1563)).toBe('26\u00a0h 3\u00a0min');
    expect(formatDuration(60)).toBe('1\u00a0h 0\u00a0min');
  });
});

describe('saved jobs', () => {
  const job = {
    printerId: 1,
    quantity: 10,
    partsPerPlate: 4,
    printMinutesPerPlate: 150.5,
    prepMinutesPerPlate: 5,
    postMinutesPerPart: 0,
    markup: 0.3,
    marketplaceFee: 0.065,
    packagingCtPerPart: 20,
    discount: 0.1,
    filaments: [
      { filamentId: 10, gramsPerPlate: 40.25 },
      { filamentId: 12, gramsPerPlate: 5 },
    ],
    extras: [{ label: 'Magnet', quantity: 2, unitPriceCt: 15, per: 'part' }],
    sourceFileName: 'teil.gcode',
    snapshot: {
      takenAt: '2026-12-01T10:00:00.000Z',
      printer: { ...PRINTER, id: 1, name: 'Alt', purchasePriceCt: 50000 },
      filaments: [
        { id: 10, name: 'PLA alt', spoolPriceCt: 1500, spoolWeightG: 1000, densityGCm3: 1.24 },
        { id: 12, name: 'Old', spoolPriceCt: 1000, spoolWeightG: 1000, densityGCm3: 1.24 },
      ],
      settings: {
        electricityCtPerKwh: 30,
        laborCtPerHour: 2000,
        vatRate: 0.19,
        smallBusiness: false,
        minPriceCt: 0,
        materialWaste: 0.05,
        rounding: 'none',
      },
    },
  };

  it('stateFromJob and jobPayload round-trip the job values', () => {
    const lib = libraryForJob(library(), job);
    const state = stateFromJob(job);
    expect(state).toMatchObject({
      printerId: '1',
      printHours: '2',
      printMins: '30,5',
      postMinutesPerPart: '',
      markup: '30',
      marketplaceFee: '6,5',
      packaging: '0,20',
      discount: '10',
    });
    const { input, errors } = buildCalcInput(state, lib);
    expect(errors).toEqual({});
    const payload = jobPayload(state, input);
    const values = { ...job };
    delete values.snapshot;
    expect(payload).toEqual(values);
  });

  it('libraryForJob uses the frozen prices for the job and current prices for the rest', () => {
    const lib = libraryForJob(library(), job);
    const printer = lib.printers.find((p) => p.id === 1);
    expect(printer).toMatchObject({ name: PRINTER.name, purchasePriceCt: 50000 });
    expect(lib.printers.find((p) => p.id === 2).purchasePriceCt).toBe(PRINTER.purchasePriceCt);
    // archived filament 12 is usable again for this job, with its frozen price
    expect(lib.filaments.find((f) => f.id === 12)).toMatchObject({
      archived: false,
      spoolPriceCt: 1000,
    });
    expect(lib.filaments.find((f) => f.id === 11).spoolPriceCt).toBe(FILAMENT.spoolPriceCt);
    expect(lib.settings.electricityCtPerKwh).toBe(30);
    expect(lib.settings.defaultPackagingCt).toBe(50);
  });

  it('adds a frozen printer or filament that is missing from the library', () => {
    const lib = libraryForJob({ ...library(), printers: [], filaments: [] }, job);
    expect(lib.printers).toEqual([
      expect.objectContaining({ id: 1, name: 'Alt', archived: false }),
    ]);
    expect(lib.filaments.map((f) => f.id)).toEqual([10, 12]);
  });

  it('a new job without imported file has no source file name', () => {
    const lib = library();
    const state = filledState(lib);
    expect(jobPayload(state, buildCalcInput(state, lib).input).sourceFileName).toBeNull();
    state.importInfo = { fileName: 'x.3mf' };
    expect(jobPayload(state, buildCalcInput(state, lib).input).sourceFileName).toBe('x.3mf');
  });
});
