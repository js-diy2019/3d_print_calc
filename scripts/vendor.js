// Copy browser libraries from node_modules to public/vendor (no CDN, see docs/PLAN.md).
// Usage: npm run vendor
import fs from 'node:fs';

const pkg = JSON.parse(fs.readFileSync('node_modules/fflate/package.json', 'utf8'));
const source = fs.readFileSync('node_modules/fflate/esm/browser.js', 'utf8');
const header =
  `/*! fflate ${pkg.version} (MIT) – local copy of node_modules/fflate/esm/browser.js, ` +
  'see public/vendor/fflate.LICENSE.\n    Update with: npm run vendor */\n';

fs.writeFileSync('public/vendor/fflate.js', header + source);
fs.copyFileSync('node_modules/fflate/LICENSE', 'public/vendor/fflate.LICENSE');
console.log(`public/vendor/fflate.js updated to fflate ${pkg.version}`);
