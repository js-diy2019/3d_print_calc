// Generates the 3MF fixtures (run: node test/fixtures/make-3mf.js).
// The slice_info.config content follows the format written by Bambu Studio (bbs_3mf.cpp).
import fs from 'node:fs';
import { zipSync, strToU8 } from 'fflate';

const dir = new URL('.', import.meta.url);

const sliceInfo = `<?xml version="1.0" encoding="UTF-8"?>
<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="01.09.05.51"/>
  </header>
  <plate>
    <metadata key="index" value="1"/>
    <metadata key="extruder_type" value="0"/>
    <metadata key="printer_model_id" value="C12"/>
    <metadata key="nozzle_diameters" value="0.4"/>
    <metadata key="timelapse_type" value="0"/>
    <metadata key="prediction" value="5963"/>
    <metadata key="weight" value="20.37"/>
    <metadata key="outside" value="false"/>
    <metadata key="support_used" value="false"/>
    <metadata key="label_object_enabled" value="true"/>
    <object identify_id="161" name="Halter &amp; Clip" skipped="false" />
    <object identify_id="185" name="Halter &amp; Clip" skipped="false" />
    <object identify_id="209" name="Halter &amp; Clip" skipped="false" />
    <object identify_id="233" name="Halter &amp; Clip" skipped="false" />
    <filament id="1" tray_info_idx="GFA00" type="PLA" color="#000000" used_m="5.71" used_g="17.21" />
    <filament id="3" tray_info_idx="GFG00" type="PETG" color="#FFFFFF" used_m="1.06" used_g="3.16" />
  </plate>
  <plate>
    <metadata key="index" value="2"/>
    <metadata key="prediction" value="1800"/>
    <metadata key="weight" value="8.00"/>
    <object identify_id="301" name="Deckel" skipped="false" />
    <object identify_id="325" name="Deckel" skipped="true" />
    <filament id="1" tray_info_idx="GFA00" type="PLA" color="#000000" used_m="2.65" used_g="8.00" />
  </plate>
</config>
`;

const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
</Types>
`;

// stands in for the sliced G-code inside the archive (real files are much larger)
const plateGcode = '; HEADER_BLOCK_START\n; (trimmed)\n' + 'G1 X1 Y1 E0.1\n'.repeat(2000);

const fixed = { mtime: new Date('2026-12-20T12:00:00Z') };

fs.writeFileSync(
  new URL('bambu-two-plates.gcode.3mf', dir),
  zipSync(
    {
      '[Content_Types].xml': [strToU8(contentTypes), fixed],
      'Metadata/plate_1.gcode': [strToU8(plateGcode), fixed],
      'Metadata/slice_info.config': [strToU8(sliceInfo), fixed],
      '3D/3dmodel.model': [strToU8('<model unit="millimeter"/>'), fixed],
    },
    { level: 6 },
  ),
);

// a project saved without slicing: no slice_info.config
fs.writeFileSync(
  new URL('unsliced.3mf', dir),
  zipSync({
    '[Content_Types].xml': [strToU8(contentTypes), fixed],
    '3D/3dmodel.model': [strToU8('<model unit="millimeter"/>'), fixed],
  }),
);

console.log('3MF fixtures written');
