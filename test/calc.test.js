import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { calculateJob, applyRounding, CalcError, ROUNDING_RULES } from '../shared/calc.js';

/**
 * Base job, hand-calculated:
 *   plates = 1, hours = 120 min / 60 = 2
 *   material    = 50 g × 2000 ct / 1000 g              = 100 ct
 *   electricity = 120 W × 2 h / 1000 × 35 ct/kWh        = 8.4 ct
 *   machine     = (80000 ct / 5000 h + 2 ct/h) × 2 h    = 36 ct
 *   failure     = (100 + 8.4 + 36) × 0.05               = 7.22 ct
 *   cost        = 151.62 ct → net 152 ct, VAT 19 % = 28.88 → 29 ct, gross 181 ct
 */
function baseInput(overrides = {}) {
  return {
    quantity: 1,
    partsPerPlate: 1,
    printMinutesPerPlate: 120,
    prepMinutesPerPlate: 0,
    postMinutesPerPart: 0,
    printer: {
      purchasePriceCt: 80000,
      upgradesCt: 0,
      lifetimeHours: 5000,
      avgPowerW: 120,
      maintenanceCtPerHour: 2,
      failureRate: 0.05,
    },
    filaments: [{ gramsPerPlate: 50, spoolPriceCt: 2000, spoolWeightG: 1000 }],
    extras: [],
    settings: {
      electricityCtPerKwh: 35,
      laborCtPerHour: 2000,
      vatRate: 0.19,
      smallBusiness: false,
      minPriceCt: 0,
      materialWaste: 0,
      rounding: 'none',
    },
    ...overrides,
  };
}

function withSettings(settings, overrides = {}) {
  const input = baseInput(overrides);
  return { ...input, settings: { ...input.settings, ...settings } };
}

describe('calculateJob – reference example from raspberry.tips', () => {
  // Worked example from https://raspberry.tips/3d-druck-kostenrechner (section "3D-Druck-Kosten
  // berechnen: Schritt für Schritt", read 2026-12-20): wall mount, 45 g PLA, 3 h 20 min print time,
  // with the calculator's default values:
  //   Filament      45 g ÷ 1000 × 20 €/kg × 1.05 (5 % waste)            = 0.945 €
  //   Electricity   120 W × 3.33 h ÷ 1000 × 0.37 €/kWh                  = 0.148 €
  //   Wear          (300 € ÷ 3000 h + 0.05 €/h) × 3.33 h                = 0.500 €
  //   Failure risk  (0.945 € + 0.148 € + 0.500 €) × 10 %                = 0.159 €
  //   Total                                                             ≈ 1.75 €
  const input = {
    quantity: 1,
    partsPerPlate: 1,
    printMinutesPerPlate: 200,
    printer: {
      purchasePriceCt: 30000,
      upgradesCt: 0,
      lifetimeHours: 3000,
      avgPowerW: 120,
      maintenanceCtPerHour: 5,
      failureRate: 0.1,
    },
    filaments: [{ gramsPerPlate: 45, spoolPriceCt: 2000, spoolWeightG: 1000 }],
    settings: {
      electricityCtPerKwh: 37,
      laborCtPerHour: 2500,
      vatRate: 0.19,
      smallBusiness: true,
      materialWaste: 0.05,
      rounding: 'none',
    },
  };

  it('gives the same partial amounts', () => {
    const r = calculateJob(input);
    expect(r.materialCt).toBeCloseTo(94.5, 10);
    expect(r.electricityCt).toBeCloseTo(14.8, 10);
    expect(r.machineCt).toBeCloseTo(50, 10);
    expect(r.failureCt).toBeCloseTo(15.93, 10);
    expect(r.laborCt).toBe(0);
    expect(r.costCt).toBeCloseTo(175.23, 10);
    expect(r.netCt).toBe(175);
  });

  it('labor matches the formula "minutes ÷ 60 × hourly rate" (default 10 min at 25 €/h)', () => {
    const r = calculateJob({ ...input, postMinutesPerPart: 10 });
    expect(r.laborCt).toBeCloseTo((10 / 60) * 2500, 10);
  });

  it('break-even price matches "(cost + packaging) ÷ (1 − fees)" (10 % fee, 1 € packaging)', () => {
    const r = calculateJob({ ...input, marketplaceFee: 0.1, packagingCtPerPart: 100 });
    expect(r.netBeforeRoundingCt).toBeCloseTo((175.23 + 100) / 0.9, 10);
  });
});

describe('calculateJob – cost items', () => {
  it('calculates every partial amount of a simple job', () => {
    const r = calculateJob(baseInput());
    expect(r.plates).toBe(1);
    expect(r.printMinutes).toBe(120);
    expect(r.materialGrams).toBe(50);
    expect(r.materialCt).toBeCloseTo(100, 10);
    expect(r.electricityCt).toBeCloseTo(8.4, 10);
    expect(r.machineCt).toBeCloseTo(36, 10);
    expect(r.failureCt).toBeCloseTo(7.22, 10);
    expect(r.laborCt).toBe(0);
    expect(r.extrasCt).toBe(0);
    expect(r.costCt).toBeCloseTo(151.62, 10);
    expect(r.netCt).toBe(152);
    expect(r.vatCt).toBe(29);
    expect(r.grossCt).toBe(181);
    expect(r.netPerPartCt).toBe(152);
    expect(r.grossPerPartCt).toBe(181);
  });

  it('quantity 10 with 4 parts per plate → 3 plates, prep 3×, post-processing 10×', () => {
    const r = calculateJob(
      baseInput({ quantity: 10, partsPerPlate: 4, prepMinutesPerPlate: 5, postMinutesPerPart: 2 }),
    );
    expect(r.plates).toBe(3);
    expect(r.printMinutes).toBe(360);
    expect(r.materialGrams).toBe(150);
    // 5 min × 3 plates + 2 min × 10 parts = 35 min at 20 €/h
    expect(r.laborMinutes).toBe(35);
    expect(r.laborCt).toBeCloseTo((35 / 60) * 2000, 10);
    // machine and material scale with plates, not parts
    expect(r.materialCt).toBeCloseTo(300, 10);
    expect(r.machineCt).toBeCloseTo(108, 10);
    expect(r.netPerPartCt).toBeCloseTo(r.netCt / 10, 10);
  });

  it('calculates two filaments with different prices separately', () => {
    const r = calculateJob(
      baseInput({
        filaments: [
          { id: 1, name: 'PLA black', gramsPerPlate: 30, spoolPriceCt: 2000, spoolWeightG: 1000 },
          { id: 2, name: 'PETG white', gramsPerPlate: 10, spoolPriceCt: 2500, spoolWeightG: 750 },
        ],
      }),
    );
    expect(r.filaments).toHaveLength(2);
    expect(r.filaments[0]).toMatchObject({ id: 1, name: 'PLA black', grams: 30 });
    expect(r.filaments[0].costCt).toBeCloseTo(60, 10);
    expect(r.filaments[1]).toMatchObject({ id: 2, name: 'PETG white', grams: 10 });
    expect(r.filaments[1].costCt).toBeCloseTo(33.3333333, 6);
    expect(r.materialCt).toBeCloseTo(93.3333333, 6);
    expect(r.materialGrams).toBe(40);
  });

  it('adds the material waste factor', () => {
    const r = calculateJob(withSettings({ materialWaste: 0.1 }));
    expect(r.materialCt).toBeCloseTo(110, 10);
  });

  it('includes upgrades in the machine cost', () => {
    const input = baseInput();
    input.printer = { ...input.printer, upgradesCt: 20000 };
    // (100000 / 5000 + 2) × 2 h
    expect(calculateJob(input).machineCt).toBeCloseTo(44, 10);
  });

  it('calculates extras per part and per job', () => {
    const r = calculateJob(
      baseInput({
        quantity: 3,
        partsPerPlate: 3,
        extras: [
          { label: 'Magnet', quantity: 2, unitPriceCt: 10, per: 'part' },
          { label: 'Assembly kit', quantity: 1, unitPriceCt: 150, per: 'job' },
        ],
      }),
    );
    expect(r.extras.map((e) => e.costCt)).toEqual([60, 150]);
    expect(r.extrasCt).toBe(210);
  });

  it('an empty job costs nothing', () => {
    const r = calculateJob(baseInput({ printMinutesPerPlate: 0, filaments: [] }));
    expect(r.costCt).toBe(0);
    expect(r.netCt).toBe(0);
    expect(r.profitMargin).toBe(0);
  });
});

describe('calculateJob – price', () => {
  it('applies markup, packaging, marketplace fee and discount in the plan order', () => {
    const r = calculateJob(
      baseInput({ markup: 0.5, packagingCtPerPart: 50, marketplaceFee: 0.1, discount: 0.1 }),
    );
    // (151.62 × 1.5 + 50) / 0.9 × 0.9 = 277.43
    expect(r.packagingCt).toBe(50);
    expect(r.netBeforeRoundingCt).toBeCloseTo(277.43, 10);
    expect(r.netCt).toBe(277);
    expect(r.marketplaceFeeCt).toBeCloseTo(27.7, 10);
    // profit = net − cost − packaging − fee
    expect(r.profitCt).toBeCloseTo(277 - 151.62 - 50 - 27.7, 10);
    expect(r.profitMargin).toBeCloseTo(r.profitCt / 277, 10);
  });

  it('marketplace fee is covered: net minus fee equals the price without fee', () => {
    const r = calculateJob(baseInput({ markup: 1, marketplaceFee: 0.15 }));
    expect(r.netBeforeRoundingCt * (1 - 0.15)).toBeCloseTo(151.62 * 2, 10);
  });

  it('small business → VAT = 0', () => {
    const r = calculateJob(withSettings({ smallBusiness: true }));
    expect(r.vatRate).toBe(0);
    expect(r.vatCt).toBe(0);
    expect(r.grossCt).toBe(r.netCt);
  });

  it('applies the minimum price when net is below it', () => {
    const r = calculateJob(withSettings({ minPriceCt: 500 }));
    expect(r.minPriceApplied).toBe(true);
    expect(r.netCt).toBe(500);
    expect(r.vatCt).toBe(95);
    expect(r.grossCt).toBe(595);
  });

  it('ignores the minimum price when net is above it', () => {
    const r = calculateJob(withSettings({ minPriceCt: 100 }));
    expect(r.minPriceApplied).toBe(false);
    expect(r.netCt).toBe(152);
  });

  it('applies the rounding rule to the net price', () => {
    // net 152 ct → x.90 → 190 ct
    const r = calculateJob(withSettings({ rounding: 'x.90' }));
    expect(r.netBeforeRoundingCt).toBeCloseTo(151.62, 10);
    expect(r.netCt).toBe(190);
    expect(r.grossCt).toBe(190 + Math.round(190 * 0.19));
  });

  it('applies the minimum price after rounding', () => {
    const r = calculateJob(withSettings({ rounding: 'x.99', minPriceCt: 250 }));
    expect(r.netCt).toBe(250);
    expect(r.minPriceApplied).toBe(true);
  });
});

describe('applyRounding', () => {
  it.each([
    ['none', 1234, 1234],
    ['0.10', 1234, 1240],
    ['0.50', 1234, 1250],
    ['1.00', 1234, 1300],
    ['x.90', 1234, 1290],
    ['x.99', 1234, 1299],
  ])('rule %s: 12.34 € → %s', (rule, input, expected) => {
    expect(applyRounding(input, rule)).toBe(expected);
  });

  it('covers every rule', () => {
    expect(ROUNDING_RULES).toEqual(['none', '0.10', '0.50', '1.00', 'x.90', 'x.99']);
  });

  it('keeps prices that already match the rule', () => {
    expect(applyRounding(1230, '0.10')).toBe(1230);
    expect(applyRounding(1250, '0.50')).toBe(1250);
    expect(applyRounding(1300, '1.00')).toBe(1300);
    expect(applyRounding(1290, 'x.90')).toBe(1290);
    expect(applyRounding(1299, 'x.99')).toBe(1299);
  });

  it('x.90 / x.99 go to the next euro when the cents are above the ending', () => {
    expect(applyRounding(1295, 'x.90')).toBe(1390);
    expect(applyRounding(1200, 'x.99')).toBe(1299);
    expect(applyRounding(50, 'x.90')).toBe(90);
  });

  it('rounds fractional cents to whole cents first', () => {
    expect(applyRounding(1234.4, 'none')).toBe(1234);
    expect(applyRounding(1234.5, 'none')).toBe(1235);
    // 1230.4 → 1230 ct, already a multiple of 10 ct
    expect(applyRounding(1230.4, '0.10')).toBe(1230);
  });
});

describe('calculateJob – invalid input', () => {
  function expectError(input, field) {
    let error;
    try {
      calculateJob(input);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CalcError);
    expect(error.field).toBe(field);
    expect(error.message).toContain(field);
  }

  it('rejects negative values', () => {
    expectError(baseInput({ printMinutesPerPlate: -1 }), 'printMinutesPerPlate');
    expectError(baseInput({ markup: -0.1 }), 'markup');
    expectError(
      baseInput({ filaments: [{ gramsPerPlate: -5, spoolPriceCt: 2000, spoolWeightG: 1000 }] }),
      'filaments[0].gramsPerPlate',
    );
    expectError(withSettings({ electricityCtPerKwh: -1 }), 'settings.electricityCtPerKwh');
  });

  it('rejects parts_per_plate = 0 and non-integer counts', () => {
    expectError(baseInput({ partsPerPlate: 0 }), 'partsPerPlate');
    expectError(baseInput({ quantity: 0 }), 'quantity');
    expectError(baseInput({ quantity: 2.5 }), 'quantity');
  });

  it('rejects a marketplace fee of 100 % or more', () => {
    expectError(baseInput({ marketplaceFee: 1 }), 'marketplaceFee');
    expectError(baseInput({ marketplaceFee: 1.5 }), 'marketplaceFee');
  });

  it('rejects a discount of 100 % or more', () => {
    expectError(baseInput({ discount: 1 }), 'discount');
  });

  it('rejects zero lifetime hours and zero spool weight (division by zero)', () => {
    const input = baseInput();
    input.printer = { ...input.printer, lifetimeHours: 0 };
    expectError(input, 'printer.lifetimeHours');
    expectError(
      baseInput({ filaments: [{ gramsPerPlate: 5, spoolPriceCt: 2000, spoolWeightG: 0 }] }),
      'filaments[0].spoolWeightG',
    );
  });

  it('rejects missing or non-numeric values', () => {
    expectError(baseInput({ quantity: undefined }), 'quantity');
    expectError(baseInput({ printMinutesPerPlate: '120' }), 'printMinutesPerPlate');
    expectError(baseInput({ printMinutesPerPlate: NaN }), 'printMinutesPerPlate');
    expectError(baseInput({ printer: undefined }), 'printer');
    expectError(withSettings({ vatRate: undefined }), 'settings.vatRate');
  });

  it('rejects unknown enum values', () => {
    expectError(withSettings({ rounding: 'x.95' }), 'settings.rounding');
    expectError(withSettings({ smallBusiness: 'yes' }), 'settings.smallBusiness');
    expectError(
      baseInput({ extras: [{ quantity: 1, unitPriceCt: 1, per: 'plate' }] }),
      'extras[0].per',
    );
  });
});

describe('shared/calc.js', () => {
  it('has no imports (no dependency on server or browser)', () => {
    const source = fs.readFileSync(new URL('../shared/calc.js', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
    expect(source).not.toMatch(/\b(window|document|process)\./);
  });
});
