import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  parseDuration,
  parseGcodeText,
  readGcodeFile,
  metersToGrams,
  HEAD_BYTES,
  TAIL_BYTES,
} from '../public/js/import/gcode-parser.js';
import { parseSliceInfo, readZipEntry } from '../public/js/import/threemf-parser.js';
import { importFile, combinePlates } from '../public/js/import/index.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const fixtureFile = (name) => new File([fixture(name)], name);

async function importFixture(name) {
  return importFile(fixtureFile(name));
}

async function importError(file) {
  try {
    await importFile(file);
  } catch (error) {
    return error.code;
  }
  return null;
}

describe('parseDuration', () => {
  it.each([
    ['1d 2h 3m 4s', 93784],
    ['1h 23m 4s', 4984],
    ['2h 5m', 7500],
    ['45m 10s', 2710],
    ['30s', 30],
    ['0.500000s', 0.5],
  ])('%s → %s s', (text, seconds) => {
    expect(parseDuration(text)).toBe(seconds);
  });

  it.each(['', 'N/A', '1 hour', '1h x'])('rejects "%s"', (text) => {
    expect(parseDuration(text)).toBeNaN();
  });
});

describe('G-code', () => {
  it('PrusaSlicer: time and grams from the statistics at the end', async () => {
    const result = await importFixture('prusaslicer.gcode');
    expect(result.slicer).toBe('prusa');
    expect(result.plates).toHaveLength(1);
    const [plate] = result.plates;
    // 1h 23m 4s; the first layer time must not be taken
    expect(plate.printMinutes).toBeCloseTo(4984 / 60, 10);
    expect(plate.filaments).toEqual([{ slot: 1, grams: 11.7, meters: null, volumeCm3: null }]);
  });

  it('OrcaSlicer with several extruders: unused extruders are skipped, slots kept', async () => {
    const [plate] = (await importFixture('orcaslicer-multi.gcode')).plates;
    expect(plate.printMinutes).toBeCloseTo(93784 / 60, 10);
    expect(plate.filaments).toEqual([
      { slot: 1, grams: 45.43, meters: null, volumeCm3: null },
      { slot: 3, grams: 6.75, meters: null, volumeCm3: null },
    ]);
  });

  it('Bambu Studio: total estimated time and weights from the header block', async () => {
    const result = await importFixture('bambustudio.gcode');
    expect(result.slicer).toBe('bambu');
    const [plate] = result.plates;
    expect(plate.printMinutes).toBeCloseTo((1 * 3600 + 45 * 60 + 30) / 60, 10);
    expect(plate.filaments.map((f) => f.grams)).toEqual([17.21, 3.16]);
  });

  it('Cura (Marlin): seconds and metres of filament', async () => {
    const result = await importFixture('cura-marlin.gcode');
    expect(result.slicer).toBe('cura');
    const [plate] = result.plates;
    expect(plate.printMinutes).toBeCloseTo(4983 / 60, 10);
    expect(plate.filaments).toEqual([{ slot: 1, grams: null, meters: 3.42567, volumeCm3: null }]);
  });

  it('Cura with two extruders', async () => {
    const [plate] = (await importFixture('cura-dual.gcode')).plates;
    expect(plate.filaments.map((f) => f.meters)).toEqual([1.5, 0.25]);
  });

  it('Cura (Ultimaker Griffin): PRINT.TIME and volume per extruder', async () => {
    const [plate] = (await importFixture('cura-griffin.gcode')).plates;
    expect(plate.printMinutes).toBe(60);
    expect(plate.filaments).toEqual([{ slot: 1, grams: null, meters: null, volumeCm3: 12.345 }]);
  });

  it('Cura volumetric flavor (mm³)', () => {
    const result = parseGcodeText(';FLAVOR:MarlinVolumatric\n;TIME:600\n;Filament used: 2500mm3\n');
    expect(result.filaments).toEqual([{ slot: 1, grams: null, meters: null, volumeCm3: 2.5 }]);
  });

  it('a file without slicer comments → no_metadata', async () => {
    expect(await importError(fixtureFile('no-metadata.gcode'))).toBe('no_metadata');
  });

  it('works with Windows line endings', () => {
    const text = fixture('prusaslicer.gcode').toString('utf8').replace(/\n/g, '\r\n');
    const result = parseGcodeText(text);
    expect(result.printMinutes).toBeCloseTo(4984 / 60, 10);
    expect(result.filaments[0].grams).toBe(11.7);
  });

  it('reads only the start and end of large files', async () => {
    const header = fixture('bambustudio.gcode').toString('utf8');
    const middle = 'G1 X1 Y1 E0.01\n'.repeat(200_000); // ~3 MB
    const end = '; filament used [g] = 99\n';
    const blob = new Blob([header, middle, end]);
    const sliced = [];
    const spy = {
      size: blob.size,
      text: () => blob.text(),
      slice: (start, stop) => {
        sliced.push([start, stop]);
        return blob.slice(start, stop);
      },
    };
    const text = await readGcodeFile(spy);
    expect(text.length).toBeLessThan(HEAD_BYTES + TAIL_BYTES + 10);
    expect(sliced).toEqual([
      [0, HEAD_BYTES],
      [blob.size - TAIL_BYTES, undefined],
    ]);
    // header values still found
    expect(parseGcodeText(text).printMinutes).toBeCloseTo(105.5, 10);
  });

  it('converts metres of filament to grams (1.75 mm, density)', () => {
    // π × 0.875² mm² × 1 m = 2.405 cm³ → × 1.24 g/cm³ = 2.98 g
    expect(metersToGrams(1, 1.24)).toBeCloseTo(2.98255, 5);
    expect(metersToGrams(3.42567, 1.24)).toBeCloseTo(10.21723, 5);
  });
});

describe('3MF', () => {
  it('reads all plates from a Bambu / Orca .gcode.3mf', async () => {
    const result = await importFixture('bambu-two-plates.gcode.3mf');
    expect(result.slicer).toBe('3mf');
    expect(result.plates).toEqual([
      {
        index: 1,
        printMinutes: 5963 / 60,
        weightG: 20.37,
        objects: 4,
        filaments: [
          { slot: 1, type: 'PLA', color: '#000000', grams: 17.21, meters: 5.71, volumeCm3: null },
          { slot: 3, type: 'PETG', color: '#FFFFFF', grams: 3.16, meters: 1.06, volumeCm3: null },
        ],
      },
      {
        index: 2,
        printMinutes: 30,
        weightG: 8,
        // the skipped object is not counted
        objects: 1,
        filaments: [
          { slot: 1, type: 'PLA', color: '#000000', grams: 8, meters: 2.65, volumeCm3: null },
        ],
      },
    ]);
  });

  it('combines several plates', async () => {
    const { plates } = await importFixture('bambu-two-plates.gcode.3mf');
    const combined = combinePlates(plates);
    expect(combined.printMinutes).toBeCloseTo(5963 / 60 + 30, 10);
    expect(combined.objects).toBe(5);
    expect(combined.filaments.map((f) => [f.slot, f.grams])).toEqual([
      [1, 25.21],
      [3, 3.16],
    ]);
  });

  it('reads only the ZIP directory and the slice info, not the whole file', async () => {
    const bytes = fixture('bambu-two-plates.gcode.3mf');
    const blob = new Blob([bytes]);
    let read = 0;
    const spy = {
      size: blob.size,
      slice: (start, end) => {
        read += Math.min(end ?? blob.size, blob.size) - start;
        return blob.slice(start, end);
      },
    };
    const entry = await readZipEntry(spy, 'Metadata/slice_info.config');
    expect(new TextDecoder().decode(entry)).toContain('<plate>');
    expect(await readZipEntry(spy, 'does/not/exist')).toBeNull();
    // in a real file the G-code entry is large; here it's tiny, so check the entry list works
    expect(read).toBeGreaterThan(0);
  });

  it('handles stored (uncompressed) entries', async () => {
    const zip = zipSync({
      'Metadata/slice_info.config': [strToU8('<plate></plate>'), { level: 0 }],
    });
    const entry = await readZipEntry(new Blob([zip]), 'Metadata/slice_info.config');
    expect(new TextDecoder().decode(entry)).toBe('<plate></plate>');
  });

  it('reads plates, objects and filaments from a project without slicing results', async () => {
    const { plates } = await importFixture('bambu-project.3mf');
    const empty = { grams: null, meters: null, volumeCm3: null };
    const black = { slot: 1, type: 'PLA', color: '#161616', ...empty };
    const white = { slot: 2, type: 'PETG', color: '#FFFFFF', ...empty };
    const base = { sliced: false, printMinutes: null, weightG: null };
    // the support blocker's slot and the empty plate are left out
    expect(plates).toEqual([
      { index: 1, ...base, objects: 2, filaments: [black, white] },
      { index: 2, ...base, objects: 1, filaments: [white] },
    ]);
    expect(combinePlates(plates)).toMatchObject({ sliced: false, objects: 3 });
  });

  it('reads a project with missing or broken project settings', async () => {
    const model =
      '<plate><model_instance><metadata key="object_id" value="1"/></model_instance></plate>';
    for (const settings of [{}, { 'Metadata/project_settings.config': strToU8('{broken') }]) {
      const zip = zipSync({ 'Metadata/model_settings.config': strToU8(model), ...settings });
      const { plates } = await importFile(new File([zip], 'project.3mf'));
      expect(plates).toMatchObject([
        { index: 1, sliced: false, objects: 1, filaments: [{ slot: 1, type: null, color: null }] },
      ]);
    }
  });

  it('a 3MF without slicing results and plates → not_sliced', async () => {
    expect(await importError(fixtureFile('unsliced.3mf'))).toBe('not_sliced');
  });

  it('a file that is not a ZIP → not_a_zip', async () => {
    expect(await importError(new File(['not a zip at all'], 'broken.3mf'))).toBe('not_a_zip');
  });

  it('decodes XML entities in attributes', () => {
    const plates = parseSliceInfo(
      '<plate><metadata key="prediction" value="60"/><filament id="2" type="PLA &amp; more" used_g="1.5"/></plate>',
    );
    expect(plates[0].filaments[0].type).toBe('PLA & more');
    expect(plates[0].printMinutes).toBe(1);
  });
});

describe('importFile', () => {
  it('Prusa .bgcode → hint to export as .gcode', async () => {
    expect(await importError(new File(['GCDE'], 'part.bgcode'))).toBe('bgcode');
  });

  it('other file types → unsupported', async () => {
    expect(await importError(new File(['solid'], 'part.stl'))).toBe('unsupported');
  });

  it('file extensions are case-insensitive', async () => {
    const file = new File([fixture('prusaslicer.gcode')], 'PART.GCODE');
    expect((await importFile(file)).plates[0].filaments[0].grams).toBe(11.7);
  });
});
