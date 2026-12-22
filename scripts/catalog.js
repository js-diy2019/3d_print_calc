// Update the local copy of the filament catalog (SpoolmanDB) in public/vendor.
// Usage: npm run catalog              clones SpoolmanDB (needs git and network access)
//        npm run catalog -- <folder>  uses an existing checkout
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = 'https://github.com/Donkie/SpoolmanDB';
const TARGET = 'public/vendor/filament-catalog.json';
const LICENSE = 'public/vendor/filament-catalog.LICENSE';
// The app calculates with 1.75 mm filament only (FILAMENT_DIAMETER_MM in gcode-parser.js)
const DIAMETER = 1.75;

/** Only what the filament form needs; multi-color filaments keep their first color. */
function trim(brand, product) {
  return {
    brand,
    name: product.name,
    material: product.material,
    density: product.density,
    weights: [...new Set(product.weights.map((w) => Math.round(w.weight)))].filter((w) => w > 0),
    colors: product.colors.map((c) => [
      c.name,
      (c.hex ?? c.hexes?.[0])?.slice(0, 6).toUpperCase() ?? null,
    ]),
  };
}

function readProducts(dir) {
  const folder = path.join(dir, 'filaments');
  return fs
    .readdirSync(folder)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')))
    .sort((a, b) => a.manufacturer.localeCompare(b.manufacturer, 'en'))
    .flatMap(({ manufacturer, filaments }) =>
      filaments.filter((f) => f.diameters.includes(DIAMETER)).map((f) => trim(manufacturer, f)),
    )
    .filter((product) => product.weights.length > 0);
}

let dir = process.argv[2];
const temp = dir ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'spoolmandb-'));
try {
  if (temp) {
    dir = temp;
    execFileSync('git', ['clone', '--quiet', '--depth', '1', REPO, dir], { stdio: 'inherit' });
  }
  const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const products = readProducts(dir);
  if (products.length === 0) throw new Error(`No filaments found in ${dir}`);

  // one product per line keeps the diff of an update readable
  const head = JSON.stringify({ source: REPO, license: 'MIT', commit }).slice(1, -1);
  const lines = products.map((product) => JSON.stringify(product)).join(',\n');
  fs.writeFileSync(TARGET, `{${head},"products":[\n${lines}\n]}\n`);
  fs.copyFileSync(path.join(dir, 'LICENSE'), LICENSE);
  console.log(`${TARGET} updated: ${products.length} products from commit ${commit.slice(0, 7)}`);
} finally {
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
}
