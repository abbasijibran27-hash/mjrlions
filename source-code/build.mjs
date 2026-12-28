// MJR LION AGENCY — build
//   node build.mjs [outDir]
// Writes  <outDir>/website/index.html  (public site, no private data)
//         <outDir>/worker/vault.json   (team profiles + projects, AES-256-GCM encrypted)
// The encryption key is read from private/secret.key (base64, 32 bytes) and must be
// added to Cloudflare as the secret MJR_SECRET. private/ is never committed.
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, cpSync } from 'node:fs';
import { webcrypto as wc } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, routes, head, notFoundHead, sitemap, ssr, applySsr, llms } from './seo.mjs';
import { buildBlog, listBlog, buildLegal } from './blog.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] || resolve(here, 'dist'));
const read = f => readFileSync(resolve(here, f), 'utf8');

// ---------- encrypted vault for the Worker (skipped when private/ is not on this machine: the committed vault is kept)
const HAS_PRIVATE = existsSync(resolve(here, 'private/records.mjs'));
let TEAM_RECORDS = [], PROJECT_RECORDS = [], OWNER = null, db = null;
mkdirSync(resolve(out, 'worker'), { recursive: true });
if (!HAS_PRIVATE) {
  if (!existsSync(resolve(out, 'worker/vault.json'))) throw new Error('private/records.mjs is missing and there is no existing worker/vault.json to keep');
  console.log('private/ not found — keeping the existing encrypted vault (team & projects unchanged)');
} else {
const keyFile = resolve(here, 'private/secret.key');
if (!existsSync(keyFile)) {
  writeFileSync(keyFile, Buffer.from(wc.getRandomValues(new Uint8Array(32))).toString('base64') + '\n');
  console.log('created new private/secret.key — add it to Cloudflare as secret MJR_SECRET');
}
const rawKey = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64');
if (rawKey.length !== 32) throw new Error('private/secret.key must be 32 bytes (base64)');
({ TEAM_RECORDS, PROJECT_RECORDS, OWNER } = await import('./private/records.mjs'));
if (!OWNER || !OWNER.password) throw new Error('private/records.mjs needs an OWNER login');
db = { team: {}, projects: {} };
{ // owner login for the Updates page — only a salted PBKDF2 hash is stored (inside the encrypted vault)
  const salt = wc.getRandomValues(new Uint8Array(16));
  const base = await wc.subtle.importKey('raw', new TextEncoder().encode(OWNER.password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' }, base, 256));
  db.owner = { username: OWNER.username, name: OWNER.name, salt: Buffer.from(salt).toString('base64'), hash: Buffer.from(bits).toString('base64') };
}
TEAM_RECORDS.forEach(r => {
  // member photo (private/photos/<key>.webp) travels inside the encrypted vault — never as a public file
  const ph = resolve(here, 'private/photos', r.data.key + '.webp');
  db.team[r.code] = existsSync(ph) ? { ...r.data, photo: 'data:image/webp;base64,' + readFileSync(ph).toString('base64') } : r.data;
});
PROJECT_RECORDS.forEach(r => { db.projects[r.code] = r.data; });
const key = await wc.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
const iv = wc.getRandomValues(new Uint8Array(12));
const ct = new Uint8Array(await wc.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(db))));
writeFileSync(resolve(out, 'worker/vault.json'), JSON.stringify({ v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') }));
}
copyFileSync(resolve(here, 'worker/index.js'), resolve(out, 'worker/index.js'));

// ---------- public website
let html = read('src/index.html');
const js = ['src/data.js', 'src/visuals.js', 'src/gl.js', 'src/app.js'].map(read).join('\n;\n');
html = html.replace('/*__STYLES__*/', () => read('src/styles.css')).replace('/*__SCRIPTS__*/', () => js);
mkdirSync(resolve(out, 'website'), { recursive: true });
cpSync(resolve(here, 'public'), resolve(out, 'website'), { recursive: true }); // robots, _headers, images/, icons/, og/, media/
// one HTML file per page, each with its own SEO head (title, description, canonical, share tags, structured data)
const W = loadData(read('src/data.js'));
W.BLOG = listBlog(here);                                             // published articles (for "Related guides" links on service pages)
const pages = routes(W);
// Each page's HTML holds only its own section, so Google sees different content on every address. The other sections
// travel as data (window.SECTIONS) and src/app.js puts one in place when the visitor moves to that page.
// /services/<id> holds only the service article (in the sheet); the services list is added when the sheet is closed.
function splitSections(src) {
  const a = src.indexOf('<main id="main">') + '<main id="main">'.length, z = src.indexOf('</main>');
  const body = src.slice(a, z), marks = [...body.matchAll(/^<section class="page" id="page-([a-z]+)"/gm)], list = {};
  marks.forEach((m, i) => { list[m[1]] = body.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : body.length).replace(/<!-- =+ [^>]*? =+ -->\s*$/, '').trim(); });
  return { before: src.slice(0, a), after: src.slice(z), list };
}
function pageHtml(parts, own) {
  const rest = Object.fromEntries(Object.entries(parts.list).filter(([n]) => n !== own));
  const data = `<script>window.SECTIONS=${JSON.stringify(rest).replace(/</g, '\\u003c')}</script>\n`;
  return parts.before + '\n' + (own ? parts.list[own] + '\n' : '') + parts.after.replace('<script>/*APP*/', () => data + '<script>');
}
{ const latest = listBlog(here).slice(0, 3), e = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  html = html.replace('<!--HOME_GUIDES-->', () => `<ul>${latest.map(b => `<li><a href="/blog/${b.slug}"><b>${e(b.title)}</b><span>${e(b.description || '')}</span></a></li>`).join('')}</ul>`); }
html = html.replace('</head>', () => `<script>window.BLOG=${JSON.stringify(listBlog(here)).replace(/</g, '\\u003c')}</script>\n</head>`);
if (!html.includes('<!--SEO-->')) throw new Error('src/index.html needs the <!--SEO--> marker in <head>');
const parts = splitSections(html);
for (const r of pages) if (!r.svc && !parts.list[r.name]) throw new Error('src/index.html has no section for ' + r.name);
for (const r of pages) {
  const f = resolve(out, 'website', r.file);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, applySsr(pageHtml(parts, r.svc ? null : r.name), ssr(W, r)).replace('<!--SEO-->', () => head(W, r)));
}
writeFileSync(resolve(out, 'website/404.html'), applySsr(pageHtml(parts, 'home'), ssr(W, { path: '/404' })).replace('<!--SEO-->', () => notFoundHead()));
const today = new Date().toISOString().slice(0, 10);
const blogPages = buildBlog({ here, out, W });                       // /blog + /blog/<article> (static, from source-code/blog/*.md)
const legalPages = buildLegal({ here, out, W });                     // /privacy, /terms (from source-code/legal/*.md)
writeFileSync(resolve(out, 'website/sitemap.xml'), sitemap(W, pages, today, blogPages.concat(legalPages)));
console.log(`blog: ${Math.max(0, blogPages.length - 1)} article(s)`);
writeFileSync(resolve(out, 'website/llms.txt'), llms(W, listBlog(here)));
// every page's HTML is always re-checked (so updates show at once); images, icons and media stay cached
const noCache = ['/404.html'].concat(pages.map(r => r.path), blogPages.length ? ['/blog', '/blog/*'] : [], legalPages.map(l => l.path)).map(p => `${p}\n  Cache-Control: no-cache`).join('\n\n');
writeFileSync(resolve(out, 'website/_headers'), read('public/_headers').replace(/\n*$/, '\n\n') + '# HTML pages (generated by build.mjs)\n' + noCache + '\n');
html = html.replace('<!--SEO-->', () => head(W, pages[0]));

// ---------- safety: nothing private may reach the public files
if (HAS_PRIVATE) {
const pub = html + read('src/data.js');
for (const r of [...TEAM_RECORDS, ...PROJECT_RECORDS]) {
  if (pub.includes(r.code) && !r.code.startsWith('MJR-PRJ-261')) throw new Error('LEAK: code ' + r.code);
}
const strings = []; JSON.stringify(db, (k, v) => { if (typeof v === 'string' && v.length > 30) strings.push(v); return v; });
for (const w of strings) if (pub.includes(w) && !/^(Founder|Web Developer|Graphic Designer)/.test(w)) throw new Error('LEAK: private text found in public files');
if (pub.includes(OWNER.password)) throw new Error('LEAK: owner password');
}
console.log('built →', out, (html.length / 1024).toFixed(1) + ' KB');
