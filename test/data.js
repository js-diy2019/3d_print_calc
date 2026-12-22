// Sample request bodies shared by several test files.

export const PRINTER = {
  name: 'Bambu Lab P1S',
  purchasePriceCt: 69900,
  upgradesCt: 5000,
  lifetimeHours: 5000,
  avgPowerW: 110,
  maintenanceCtPerHour: 0.5,
  failureRate: 0.05,
  notes: 'AMS',
  isDefault: true,
};

export const FILAMENT = {
  name: 'PLA Basic schwarz',
  brand: 'Bambu',
  material: 'PLA',
  color: 'Schwarz',
  colorHex: '#000000',
  spoolPriceCt: 1999,
  spoolWeightG: 1000,
  densityGCm3: 1.24,
};

export const CUSTOMER = {
  name: 'Max Mustermann',
  email: 'max@example.com',
  address: 'Musterstraße 1\n12345 Musterstadt',
  notes: null,
};

/** A job body; printerId and filament ids are filled in by the test. */
export function jobBody(printerId, filamentIds, overrides = {}) {
  return {
    title: 'Halterung',
    printerId,
    quantity: 10,
    partsPerPlate: 4,
    printMinutesPerPlate: 120,
    prepMinutesPerPlate: 5,
    postMinutesPerPart: 2,
    markup: 0.3,
    marketplaceFee: 0,
    packagingCtPerPart: 20,
    discount: 0,
    filaments: filamentIds.map((filamentId, i) => ({ filamentId, gramsPerPlate: 40 + i * 10 })),
    extras: [{ label: 'Magnet', quantity: 2, unitPriceCt: 15, per: 'part' }],
    ...overrides,
  };
}
