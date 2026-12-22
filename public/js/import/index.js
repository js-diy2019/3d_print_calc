// File import: detect the type and return one normalized result for the calculator.
import { parseGcodeText, readGcodeFile } from './gcode-parser.js';
import { readThreemfFile } from './threemf-parser.js';

function importError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

/**
 * @param {File|Blob & { name: string }} file
 * @returns {Promise<{ fileName: string, slicer: string, plates: {
 *   index: number, sliced?: false, printMinutes: number|null, objects: number|null,
 *   filaments: { slot: number, type?: string|null, color?: string|null,
 *                grams: number|null, meters: number|null, volumeCm3: number|null }[] }[] }>}
 *   `sliced: false`: a project saved without slicing results, print time and weights are missing
 * @throws {Error} with `code`: "bgcode", "unsupported", "no_metadata", "not_a_zip", "not_sliced"
 */
export async function importFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.bgcode')) throw importError('bgcode');
  if (name.endsWith('.3mf')) {
    const plates = await readThreemfFile(file);
    return { fileName: file.name, slicer: '3mf', plates };
  }
  if (name.endsWith('.gcode') || name.endsWith('.gco') || name.endsWith('.g')) {
    const result = parseGcodeText(await readGcodeFile(file));
    return {
      fileName: file.name,
      slicer: result.slicer,
      plates: [
        { index: 1, printMinutes: result.printMinutes, objects: null, filaments: result.filaments },
      ],
    };
  }
  throw importError('unsupported');
}

/** Several plates of a 3MF combined into one (times and grams per filament slot added up). */
export function combinePlates(plates) {
  const bySlot = new Map();
  for (const plate of plates) {
    for (const f of plate.filaments) {
      const sum = bySlot.get(f.slot) ?? { ...f, grams: 0, meters: 0 };
      sum.grams += f.grams ?? 0;
      sum.meters += f.meters ?? 0;
      bySlot.set(f.slot, sum);
    }
  }
  return {
    index: 0,
    ...(plates.some((p) => p.sliced === false) && { sliced: false }),
    printMinutes: plates.reduce((total, p) => total + (p.printMinutes ?? 0), 0),
    objects: plates.reduce((total, p) => total + (p.objects ?? 0), 0),
    filaments: [...bySlot.values()]
      .sort((a, b) => a.slot - b.slot)
      .map((f) => ({ ...f, grams: f.grams || null, meters: f.meters || null })),
  };
}
