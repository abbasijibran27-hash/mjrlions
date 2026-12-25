// prints the official MJR Lions logo as one self-contained SVG — used by the image tools
// usage: node tools/lion_mark.mjs [lion|word|lockup]   (default: lion)
import { readFileSync } from 'node:fs';
globalThis.window = {};
(0, eval)(readFileSync(new URL('../src/visuals.js', import.meta.url), 'utf8'));
process.stdout.write(window.VIS.logoSVG(process.argv[2] || 'lion'));
