// Read print time and filament usage from slicer comments in G-code (docs/PLAN.md section 8).
// Pure functions, usable in the browser and in tests. Formats checked against the slicer sources:
//   PrusaSlicer / OrcaSlicer: "; estimated printing time (normal mode) = 1d 2h 3m 4s",
//                             "; filament used [g] = 12.34, 5.67", "; filament used [mm] = …"
//   Bambu Studio / Orca for Bambu printers: header block with
//                             "; model printing time: 1h 2m 3s; total estimated time: 1h 9m 3s",
//                             "; total filament weight [g] : 12.34,5.67"
//   Cura (Marlin, RepRap):    ";TIME:4983", ";Filament used: 1.23456m, 0.5m" (or "…mm3")
//   Cura (Ultimaker Griffin): ";PRINT.TIME:4983", ";EXTRUDER_TRAIN.0.MATERIAL.VOLUME_USED:1234"

/** Bytes read from the start and from the end of a G-code file; the comments are in these parts. */
export const HEAD_BYTES = 512 * 1024;
export const TAIL_BYTES = 512 * 1024;

export const FILAMENT_DIAMETER_MM = 1.75;

/** "1d 2h 3m 4s", "2h 5m", "45m 10s", "30s", "0.500000s" → seconds, or NaN. */
export function parseDuration(text) {
  const parts = String(text)
    .trim()
    .match(/^(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:([\d.]+)s)?$/);
  if (!parts || parts.slice(1).every((p) => p === undefined)) return NaN;
  const [, d = 0, h = 0, m = 0, s = 0] = parts;
  return Number(d) * 86400 + Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/** "12.34, 5.67" or "12.34,5.67" → [12.34, 5.67] (invalid entries become NaN). */
function numberList(text) {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map(Number);
}

/** Last match of `regex` in `text` (statistics at the end win over earlier occurrences). */
function lastMatch(text, regex) {
  let found = null;
  for (const match of text.matchAll(regex)) found = match;
  return found;
}

/** Grams of filament for a length in metres: cross-section (mm²) × length (m) = cm³, × density. */
export function metersToGrams(meters, densityGCm3, diameterMm = FILAMENT_DIAMETER_MM) {
  const radius = diameterMm / 2;
  return Math.PI * radius * radius * meters * densityGCm3;
}

/**
 * Parse the slicer comments of a G-code text (the whole file or its start + end).
 * @returns {{ slicer: string, printMinutes: number,
 *             filaments: { slot: number, grams: number|null, meters: number|null, volumeCm3: number|null }[] }}
 * @throws {Error} with `code` "no_metadata" if neither time nor filament usage is found
 */
export function parseGcodeText(text) {
  let slicer = 'unknown';
  let seconds = NaN;
  let grams = [];
  let meters = [];
  let volumes = [];

  const bambuTime = lastMatch(
    text,
    /^;\s*model printing time:[^;\n]*;\s*total estimated time:\s*([^\r\n]+)/gm,
  );
  const normalTime = lastMatch(
    text,
    /^;\s*estimated printing time \(normal mode\)\s*=\s*([^\r\n]+)/gm,
  );
  const curaTime = lastMatch(text, /^;(?:PRINT\.)?TIME:\s*(\d+(?:\.\d+)?)\s*$/gm);

  if (bambuTime) {
    slicer = 'bambu';
    seconds = parseDuration(bambuTime[1]);
  } else if (normalTime) {
    slicer = 'prusa';
    seconds = parseDuration(normalTime[1]);
  } else if (curaTime) {
    slicer = 'cura';
    seconds = Number(curaTime[1]);
  }

  // Grams per extruder (PrusaSlicer/Orca at the end, Bambu in the header)
  const prusaGrams = lastMatch(text, /^;\s*filament used \[g\]\s*=\s*([^\r\n]+)/gm);
  const bambuGrams = lastMatch(text, /^;\s*total filament weight \[g\]\s*:\s*([^\r\n]+)/gm);
  if (bambuGrams) grams = numberList(bambuGrams[1]);
  else if (prusaGrams) grams = numberList(prusaGrams[1]);

  if (grams.length === 0) {
    const prusaMm = lastMatch(text, /^;\s*filament used \[mm\]\s*=\s*([^\r\n]+)/gm);
    if (prusaMm) meters = numberList(prusaMm[1]).map((mm) => mm / 1000);
  }

  // Cura: lengths in metres or volumes in mm³
  const curaFilament = lastMatch(text, /^;Filament used:\s*([^\r\n]+)/gm);
  if (curaFilament && grams.length === 0 && meters.length === 0) {
    const parts = curaFilament[1].split(',').map((part) => part.trim());
    if (parts.every((part) => /mm3$/.test(part)))
      volumes = parts.map((part) => parseFloat(part) / 1000);
    else meters = parts.map((part) => parseFloat(part));
  }
  const griffinVolumes = [
    ...text.matchAll(/^;EXTRUDER_TRAIN\.(\d+)\.MATERIAL\.VOLUME_USED:\s*(\d+(?:\.\d+)?)/gm),
  ];
  if (
    griffinVolumes.length > 0 &&
    grams.length === 0 &&
    meters.length === 0 &&
    volumes.length === 0
  ) {
    for (const [, index, volume] of griffinVolumes) volumes[Number(index)] = Number(volume) / 1000;
  }

  const count = Math.max(grams.length, meters.length, volumes.length);
  const filaments = [];
  for (let i = 0; i < count; i++) {
    const g = grams[i];
    const m = meters[i];
    const v = volumes[i];
    // unused extruders are written as 0; skip them
    if (!(g > 0) && !(m > 0) && !(v > 0)) continue;
    filaments.push({
      slot: i + 1,
      grams: g > 0 ? g : null,
      meters: m > 0 ? m : null,
      volumeCm3: v > 0 ? v : null,
    });
  }

  if (!Number.isFinite(seconds) && filaments.length === 0) {
    const error = new Error('No slicer metadata found');
    error.code = 'no_metadata';
    throw error;
  }

  return {
    slicer,
    printMinutes: Number.isFinite(seconds) ? seconds / 60 : null,
    filaments,
  };
}

/**
 * Read the start and the end of a G-code file (File or Blob) as text.
 * Large files are not read completely.
 */
export async function readGcodeFile(file) {
  if (file.size <= HEAD_BYTES + TAIL_BYTES) return file.text();
  const head = await file.slice(0, HEAD_BYTES).text();
  const tail = await file.slice(file.size - TAIL_BYTES).text();
  return `${head}\n${tail}`;
}
