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
  color: '#000000',
  spoolPriceCt: 1999,
  spoolWeightG: 1000,
  densityGCm3: 1.24,
};
