// prints the site's lion logo (with its gradient defs) as one standalone SVG — used by the image tools
import { readFileSync } from 'node:fs';
globalThis.window = {};
(0, eval)(readFileSync(new URL('../src/visuals.js', import.meta.url), 'utf8'));
const defs = window.VIS.DEFS.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
process.stdout.write(window.VIS.lionMark('lm-img').replace('<defs>', defs.replace(/<\/?defs>/g, '') ? '<defs>' + defs.replace(/<\/?defs>/g, '') : '<defs>'));
