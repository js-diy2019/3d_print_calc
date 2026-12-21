// Read plates, print time and filament usage from Bambu Studio / OrcaSlicer 3MF projects
// (.gcode.3mf, .3mf). The values are in Metadata/slice_info.config (written by the slicer
// after slicing):
//   <plate>
//     <metadata key="index" value="1"/>
//     <metadata key="prediction" value="5963"/>        (seconds)
//     <metadata key="weight" value="17.00"/>
//     <object identify_id="123" name="Part" skipped="false" />
//     <filament id="1" type="PLA" color="#FFFFFF" used_m="5.68" used_g="17.00" … />
//   </plate>
// Only the ZIP directory and this one entry are read, not the whole (possibly large) file.
import { inflateSync, strFromU8 } from '../../vendor/fflate.js';

export const SLICE_INFO = 'Metadata/slice_info.config';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;

function importError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

async function readBytes(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** Find one entry in a ZIP file and return its uncompressed bytes, or null. */
export async function readZipEntry(blob, name) {
  // End of central directory: 22 bytes + up to 64 KiB comment
  const tailStart = Math.max(0, blob.size - (22 + 65535 + 20));
  const tail = await readBytes(blob, tailStart, blob.size);
  const view = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw importError('not_a_zip');

  let entries = view.getUint16(eocd + 10, true);
  let dirSize = view.getUint32(eocd + 12, true);
  let dirOffset = view.getUint32(eocd + 16, true);

  // ZIP64 (files over 4 GiB or with many entries)
  if (dirOffset === 0xffffffff || dirSize === 0xffffffff || entries === 0xffff) {
    const locator = eocd - 20;
    if (locator < 0 || view.getUint32(locator, true) !== ZIP64_LOCATOR_SIGNATURE) {
      throw importError('not_a_zip');
    }
    const zip64Offset = Number(view.getBigUint64(locator + 8, true));
    const zip64 = new DataView((await readBytes(blob, zip64Offset, zip64Offset + 56)).buffer);
    if (zip64.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) throw importError('not_a_zip');
    entries = Number(zip64.getBigUint64(32, true));
    dirSize = Number(zip64.getBigUint64(40, true));
    dirOffset = Number(zip64.getBigUint64(48, true));
  }

  const dir = await readBytes(blob, dirOffset, dirOffset + dirSize);
  const dirView = new DataView(dir.buffer);
  let pos = 0;
  for (let i = 0; i < entries && pos + 46 <= dir.length; i++) {
    if (dirView.getUint32(pos, true) !== CENTRAL_SIGNATURE) throw importError('not_a_zip');
    const method = dirView.getUint16(pos + 10, true);
    let compressedSize = dirView.getUint32(pos + 20, true);
    const nameLength = dirView.getUint16(pos + 28, true);
    const extraLength = dirView.getUint16(pos + 30, true);
    const commentLength = dirView.getUint16(pos + 32, true);
    let localOffset = dirView.getUint32(pos + 42, true);
    const entryName = strFromU8(dir.subarray(pos + 46, pos + 46 + nameLength));

    if (entryName === name) {
      // ZIP64 extra field holds the real sizes/offset
      if (compressedSize === 0xffffffff || localOffset === 0xffffffff) {
        let extra = pos + 46 + nameLength;
        const extraEnd = extra + extraLength;
        while (extra + 4 <= extraEnd) {
          const id = dirView.getUint16(extra, true);
          const size = dirView.getUint16(extra + 2, true);
          if (id === 0x0001) {
            let field = extra + 4;
            if (dirView.getUint32(pos + 24, true) === 0xffffffff) field += 8; // uncompressed size
            if (compressedSize === 0xffffffff) {
              compressedSize = Number(dirView.getBigUint64(field, true));
              field += 8;
            }
            if (localOffset === 0xffffffff) localOffset = Number(dirView.getBigUint64(field, true));
          }
          extra += 4 + size;
        }
      }

      const local = new DataView((await readBytes(blob, localOffset, localOffset + 30)).buffer);
      if (local.getUint32(0, true) !== LOCAL_SIGNATURE) throw importError('not_a_zip');
      const dataStart = localOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      const data = await readBytes(blob, dataStart, dataStart + compressedSize);
      if (method === 0) return data;
      if (method === 8) return inflateSync(data);
      throw importError('unsupported_compression');
    }
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

function attributes(tag) {
  const result = {};
  for (const [, key, value] of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g))
    result[key] = decodeXml(value);
  return result;
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Parse Metadata/slice_info.config.
 * @returns {{ index: number, printMinutes: number|null, weightG: number|null, objects: number,
 *             filaments: { slot: number, type: string|null, color: string|null, grams: number|null,
 *                          meters: number|null, volumeCm3: null }[] }[]}
 */
export function parseSliceInfo(xml) {
  const plates = [];
  for (const [, body] of xml.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const meta = {};
    for (const [tag] of body.matchAll(/<metadata\b[^>]*>/g)) {
      const { key, value } = attributes(tag);
      if (key) meta[key] = value;
    }
    const objects = [...body.matchAll(/<object\b[^>]*>/g)]
      .map(([tag]) => attributes(tag))
      .filter((object) => object.skipped !== 'true');
    const filaments = [...body.matchAll(/<filament\b[^>]*>/g)]
      .map(([tag]) => attributes(tag))
      .map((f) => ({
        slot: Number(f.id),
        type: f.type || null,
        color: f.color || null,
        grams: Number(f.used_g) > 0 ? Number(f.used_g) : null,
        meters: Number(f.used_m) > 0 ? Number(f.used_m) : null,
        volumeCm3: null,
      }))
      .filter((f) => f.grams !== null || f.meters !== null);

    const prediction = Number(meta.prediction);
    plates.push({
      index: Number(meta.index) || plates.length + 1,
      printMinutes: prediction > 0 ? prediction / 60 : null,
      weightG: Number(meta.weight) > 0 ? Number(meta.weight) : null,
      objects: objects.length,
      filaments,
    });
  }
  return plates;
}

/**
 * Read a 3MF file (File or Blob). Throws an Error with `code`:
 * "not_a_zip", "not_sliced" (no slice_info.config: project was saved without slicing).
 */
export async function readThreemfFile(blob) {
  const bytes = await readZipEntry(blob, SLICE_INFO);
  if (!bytes) throw importError('not_sliced');
  const plates = parseSliceInfo(strFromU8(bytes)).filter(
    (plate) => plate.printMinutes !== null || plate.filaments.length > 0,
  );
  if (plates.length === 0) throw importError('not_sliced');
  return plates;
}
