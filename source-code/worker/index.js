/* =========================================================================
   MJR LION AGENCY — Cloudflare Worker backend
   Static site:  ./website (ASSETS binding)
   Team verify:  POST /api/verify  { code }
   Tracking:     POST /api/track   { id }
   Updates feed: GET  /api/posts            (public)
                 POST /api/posts            (owner/admin)  { type, title, body, image? }
                 DELETE /api/posts/:id      (owner/admin)
                 GET  /api/video/:file      (official post videos, with byte-range support for iPhone/Safari)
                 GET  /api/media/:id        (public images)
   Projects:     GET|POST /api/admin/projects, GET|PUT|DELETE /api/admin/projects/:id  (owner/admin; delete = owner)
   Contact:      POST /api/contact          { type: inquiry|complaint, name, email, ... }  (public, rate-limited)
                 GET  /api/admin/inbox, GET|PUT|DELETE /api/admin/inbox/:id   (owner only; stored encrypted)
                 POST /api/admin/username, POST /api/admin/password          (owner: change login)
   Admin:        POST /api/admin/login      { username, password }
                 GET  /api/admin/me
                 POST /api/admin/password   { current, next }
                 GET|POST /api/admin/users, DELETE /api/admin/users/:u   (owner only)
   Private records (team, projects, owner login) live in vault.json, AES-256-GCM
   encrypted with the Cloudflare secret MJR_SECRET. Posts/admins live in KV (UPDATES).
   ========================================================================= */
import VAULT from './vault.json';

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const tob64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const b64url = u8 => tob64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => b64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const json = (body, status = 200, extra) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(extra || {}) }
});

/* ---------------------------------------------------------------- vault */
let records = null;
async function load(env) {
  if (records) return records;
  if (!env.MJR_SECRET) throw new Error('not_configured');
  const key = await crypto.subtle.importKey('raw', b64(env.MJR_SECRET.trim()), 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(VAULT.iv) }, key, b64(VAULT.ct));
  records = JSON.parse(dec.decode(pt));
  return records;
}

/* ---------------------------------------------------------------- rate limiting (best effort, per isolate) */
const fails = new Map();
const LIMIT = 6, WINDOW = 10 * 60 * 1000;
function blocked(k) { const f = fails.get(k); if (!f) return false; if (Date.now() - f.t > WINDOW) { fails.delete(k); return false; } return f.n >= LIMIT; }
function failed(k) { const f = fails.get(k); if (!f || Date.now() - f.t > WINDOW) fails.set(k, { n: 1, t: Date.now() }); else f.n++; if (fails.size > 5000) fails.clear(); }
const ipOf = r => r.headers.get('cf-connecting-ip') || 'unknown';

/* ---------------------------------------------------------------- team verify + project tracking */
function normalise(raw, prefix) {
  let c = String(raw || '').toUpperCase().replace(/[\s_()[\]{}]+/g, '').replace(/[–—]/g, '-').slice(0, 24);
  const bare = prefix.replace(/-/g, '');
  if (/^\d{5,6}$/.test(c)) c = prefix + c;
  if (c.startsWith(bare) && /^\d{5,6}$/.test(c.slice(bare.length))) c = prefix + c.slice(bare.length);
  return c;
}
async function lookup(request, env, kind) {
  if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  const ip = ipOf(request);
  if (blocked('v:' + ip)) return json({ ok: false, error: 'rate_limited' }, 429);
  let body; try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  let code;
  if (kind === 'team') {
    code = normalise(body.code, 'MJR-TM-');
    if (!/^MJR-TM-\d{5,6}$/.test(code)) return json({ ok: false, error: 'format' }, 400);
  } else {
    code = projId(body.id);
    if (!code) return json({ ok: false, error: 'format' }, 400);
  }
  await sleep(250);
  let rec = null;
  if (kind === 'projects' && kvOK(env)) {
    const p = await env.UPDATES.get('project:' + code, 'json');
    if (p) rec = publicProject(p);
  }
  if (!rec) {
    let db; try { db = await load(env); } catch { return json({ ok: false, error: 'not_configured' }, 503); }
    rec = db[kind][code] || null;
  }
  if (!rec && kind === 'team' && kvOK(env)) rec = await kvMember(env, code);
  if (!rec) { failed('v:' + ip); return json({ ok: false, error: 'not_found' }, 404); }
  return json({ ok: true, data: rec });
}

/* ---------------------------------------------------------------- passwords + sessions */
async function hashPw(pw, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(String(pw)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: b64(salt), iterations: 10000, hash: 'SHA-256' }, base, 256);
  return tob64(new Uint8Array(bits));
}
function same(a, b) { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }
let hmac = null;
async function sessionKey(env) {
  if (hmac) return hmac;
  const material = await crypto.subtle.digest('SHA-256', new Uint8Array([...enc.encode('mjr-session:'), ...b64(env.MJR_SECRET.trim())]));
  hmac = await crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return hmac;
}
async function issue(env, user) {
  const payload = enc.encode(JSON.stringify({ u: user.u, n: user.name, r: user.role, t: user.title || '', exp: Date.now() + 7 * 864e5 }));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await sessionKey(env), payload));
  return b64url(payload) + '.' + b64url(sig);
}
async function auth(request, env) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer ([\w-]+)\.([\w-]+)$/);
  if (!m || !env.MJR_SECRET) return null;
  try {
    const payload = unb64url(m[1]);
    if (!(await crypto.subtle.verify('HMAC', await sessionKey(env), unb64url(m[2]), payload))) return null;
    const s = JSON.parse(dec.decode(payload));
    if (s.exp < Date.now()) return null;
    if (s.r === 'admin') { // admin must still exist (owner can revoke)
      const list = await admins(env);
      const a = list.find(x => x.u === s.u);
      if (!a) return null;
      s.n = a.name; s.t = a.title;
    }
    return s;
  } catch { return null; }
}

/* ---------------------------------------------------------------- KV helpers */
const kvOK = env => !!(env.UPDATES && env.UPDATES.get);

/* Prices are set in US$. For visitors in the UK (£) the site converts them at the day's rate.
   Rates come from ExchangeRate-API's free open endpoint (updated daily; attribution shown on the Pricing page),
   cached in KV for 12 hours, with safe fallbacks if the service is unreachable. */
const FX_FALLBACK = { USD: 1, GBP: 0.745 };
const FX_SANE = { GBP: [0.5, 1.2] };
async function fxRates(env) {
  const cached = kvOK(env) ? await env.UPDATES.get('fx', 'json') : null;
  if (cached && Date.now() - cached.at < 12 * 3600e3) return cached;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(3500), cf: { cacheTtl: 3600 } });
    const j = await r.json();
    if (j && j.result === 'success' && j.rates) {
      const rates = { USD: 1 };
      for (const [k, [lo, hi]] of Object.entries(FX_SANE)) { const v = +j.rates[k]; rates[k] = v >= lo && v <= hi ? v : (cached ? cached.rates[k] : FX_FALLBACK[k]); }
      const out = { rates, at: Date.now(), source: 'exchangerate-api' };
      if (kvOK(env)) await env.UPDATES.put('fx', JSON.stringify(out));
      return out;
    }
  } catch (e) { /* keep the last good rates */ }
  return cached || { rates: FX_FALLBACK, at: 0, source: 'fallback' };
}
async function fx(request, env) {
  const f = await fxRates(env);
  return json({ ok: true, country: (request.cf && request.cf.country) || '', rates: f.rates, updated: f.at ? new Date(f.at).toISOString() : null });
}
async function admins(env) { return (await env.UPDATES.get('admins', 'json')) || []; }
async function feed(env) { return (await env.UPDATES.get('feed', 'json')) || []; }
/* official posts that ship with the site (video files live in ./website/media). Owner/admins can delete them like any post. */
const SEED_POSTS = [{
  id: 'official-reel-01-2026', type: 'news', title: 'Your Business Is Visible. But Is Your Marketing Working?',
  body: 'Every day, good businesses lose customers they never knew they had. Not because the work is poor, but because the marketing around it is disconnected.\n\nPosts without a strategy. Ads that reach the wrong audience. A website that leaves people unsure what to do next.\n\nYou have already done the hard part. You built something worth finding. Now it deserves marketing that works as hard as you do.\n\nAt MJR Lion\u2019s, we bring your social media, ads, website and video together under one clear plan, shaped around your goals and your audience.\n\nWatch the film, then tell us where you want your business to go. The next step is a simple conversation.\n\nYour Success, Our Pride.',
  video: '/api/video/mjr-lions-reel-01-addf4000.mp4', poster: '/media/mjr-lions-reel-01-1e2856fa.webp', w: 2160, h: 3840,
  cta: 'Start Your Project', author: 'MJR (Mr. Jibran)', atitle: 'Founder', role: 'owner', at: Date.UTC(2026, 11, 24, 18, 30)
}, {
  id: 'official-launch-2026', type: 'news', title: 'We\u2019re Officially Live \u2014 MJR Lion\u2019s Is Now Open for Business',
  body: 'Today is a proud day for us. MJR Lion\u2019s is officially launched, and our team is ready to take on your projects.\n\nWe help startups, e-commerce brands and small-to-mid businesses in the United Kingdom, the United States and beyond grow online \u2014 with websites, social media management, paid ads on Meta, TikTok and Google, video editing, UGC and AI videos, graphic design, content writing and lead generation.\n\nHow to get started:\n1. Visit our Pricing page and choose the service \u2014 or the All-in-One program \u2014 that fits your goals.\n2. Tap \u201cStart Project\u201d, pick one or more services and tell us about your business.\n3. Our team replies within 24 hours with a clear plan and quote.\n\nEvery member of our team carries an official employee code, so you can verify who you are speaking to on our Team page before you share any details or make a payment.\n\nThank you to everyone who has supported us on the way here. Your success is our pride \u2014 let\u2019s build something worth remembering.',
  photo: '/media/mjr-lions-launch-f6404153.jpg', w: 1200, h: 675,
  cta: 'See Pricing & Book', ctaHref: '/pricing', author: 'MJR (Mr. Jibran)', atitle: 'Founder', role: 'owner', at: Date.UTC(2026, 11, 13, 10, 20)
}, {
  id: 'official-portfolio-2026', type: 'news', title: 'MJR Lion\u2019s Official Portfolio \u2014 Edition 2026',
  body: 'Our official portfolio is here. Watch it to see who we are, the five ways we move brands forward, the five steps every project follows, and the team behind MJR Lion\u2019s.\n\nWe work with startups, e-commerce brands and small-to-mid businesses across the United Kingdom, the United States and beyond. Have a project in mind? Tap \u201cStart Your Project\u201d and our team will reply within 24 hours.',
  quotes: [
    'A business doesn\u2019t grow by chance. It grows when a clear plan meets consistent action, every single day.',
    'Your brand is a promise. Every post, every frame and every reply is your chance to keep it.',
    'Every big brand was once a small business that refused to stay small. Your next chapter starts with one bold step.'
  ],
  video: '/api/video/mjr-lions-portfolio-149f4efa.mp4', poster: '/media/mjr-lions-portfolio-a820d27d.webp', w: 1440, h: 810,
  cta: 'Start Your Project', author: 'MJR (Mr. Jibran)', atitle: 'Founder', role: 'owner', at: Date.UTC(2026, 10, 18, 9, 45)
}];
async function allPosts(env) {
  const list = kvOK(env) ? await feed(env) : [];
  const hidden = kvOK(env) ? ((await env.UPDATES.get('seed_hidden', 'json')) || []) : [];
  return list.concat(SEED_POSTS.filter(s => !hidden.includes(s.id) && !list.some(x => x.id === s.id))).sort((a, b) => b.at - a.at);
}
async function video(request, env, name) {
  if (!/^[\w-]+\.mp4$/.test(name)) return new Response('Not found', { status: 404 });
  const src = await env.ASSETS.fetch(new Request(new URL('/media/' + name, request.url)));
  if (!src.ok) return new Response('Not found', { status: 404 });
  const buf = await src.arrayBuffer(), size = buf.byteLength;
  const h = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable', etag: '"' + name + '"', 'x-content-type-options': 'nosniff' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!m || (!m[1] && !m[2])) return new Response(request.method === 'HEAD' ? null : buf, { status: 200, headers: { ...h, 'content-length': String(size) } });
  let start, end;
  if (!m[1]) { start = Math.max(0, size - +m[2]); end = size - 1; } else { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; }
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...h, 'content-range': 'bytes */' + size } });
  return new Response(request.method === 'HEAD' ? null : buf.slice(start, end + 1), { status: 206, headers: { ...h, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } });
}
const TYPES = ['offer', 'merger', 'news', 'update', 'alert'];
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 14) || 'admin';
function genPassword() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r = rand(16); let p = '';
  for (let i = 0; i < 16; i++) { p += A[r[i] % A.length]; if (i === 3 || i === 7 || i === 11) p += '-'; }
  return p;
}

async function login(request, env) {
  const ip = ipOf(request);
  if (blocked('l:' + ip)) return json({ ok: false, error: 'rate_limited' }, 429);
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const u = String(b.username || '').trim().toLowerCase(), pw = String(b.password || '');
  if (!u || !pw || pw.length > 200) return json({ ok: false, error: 'bad_request' }, 400);
  let db; try { db = await load(env); } catch { return json({ ok: false, error: 'not_configured' }, 503); }
  await sleep(300);
  let user = null;
  if (u === await ownerUser(env, db)) {
    const override = kvOK(env) ? await env.UPDATES.get('owner_pw', 'json') : null;
    const rec = override || db.owner;
    if (same(await hashPw(pw, rec.salt), rec.hash)) user = { u, name: db.owner.name, role: 'owner', title: 'Owner' };
  } else if (kvOK(env)) {
    const a = (await admins(env)).find(x => x.u === u);
    if (a && same(await hashPw(pw, a.salt), a.hash)) user = { u, name: a.name, role: 'admin', title: a.title };
  }
  if (!user) { failed('l:' + ip); return json({ ok: false, error: 'invalid' }, 401); }
  return json({ ok: true, token: await issue(env, user), me: { u: user.u, name: user.name, role: user.role, title: user.title } });
}

// the owner can change their login username from the Admin Panel (stored in KV; the default comes from the vault)
async function ownerUser(env, db) { return (kvOK(env) && await env.UPDATES.get('owner_user')) || db.owner.username; }
async function changeUsername(request, env, me) {
  if (me.r !== 'owner') return json({ ok: false, error: 'forbidden' }, 403);
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const next = String(b.next || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(next)) return json({ ok: false, error: 'username_format' }, 400);
  const db = await load(env);
  const rec = (await env.UPDATES.get('owner_pw', 'json')) || db.owner;
  if (!same(await hashPw(String(b.current || ''), rec.salt), rec.hash)) { await sleep(300); return json({ ok: false, error: 'invalid' }, 401); }
  if ((await admins(env)).some(a => a.u === next)) return json({ ok: false, error: 'username_taken' }, 400);
  await env.UPDATES.put('owner_user', next);
  return json({ ok: true, username: next });
}

async function changePassword(request, env, me) {
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const next = String(b.next || '');
  if (next.length < 10 || next.length > 120) return json({ ok: false, error: 'weak' }, 400);
  const db = await load(env);
  const salt = tob64(rand(16));
  if (me.r === 'owner') {
    const rec = (await env.UPDATES.get('owner_pw', 'json')) || db.owner;
    if (!same(await hashPw(b.current, rec.salt), rec.hash)) return json({ ok: false, error: 'invalid' }, 401);
    await env.UPDATES.put('owner_pw', JSON.stringify({ salt, hash: await hashPw(next, salt) }));
  } else {
    const list = await admins(env), a = list.find(x => x.u === me.u);
    if (!a || !same(await hashPw(b.current, a.salt), a.hash)) return json({ ok: false, error: 'invalid' }, 401);
    a.salt = salt; a.hash = await hashPw(next, salt);
    await env.UPDATES.put('admins', JSON.stringify(list));
  }
  return json({ ok: true });
}

async function users(request, env, me, id) {
  if (me.r !== 'owner') return json({ ok: false, error: 'forbidden' }, 403);
  const list = await admins(env);
  if (request.method === 'GET') return json({ ok: true, admins: list.map(a => ({ u: a.u, name: a.name, title: a.title, at: a.at })) });
  if (request.method === 'DELETE' && id) {
    const next = list.filter(a => a.u !== id);
    await env.UPDATES.put('admins', JSON.stringify(next));
    return json({ ok: true });
  }
  if (request.method === 'POST') {
    let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
    const name = String(b.name || '').trim().slice(0, 60), title = String(b.title || 'Admin').trim().slice(0, 60);
    if (name.length < 2) return json({ ok: false, error: 'name' }, 400);
    if (list.length >= 25) return json({ ok: false, error: 'limit' }, 400);
    let u = slug(name), n = 1;
    const ownerU = await ownerUser(env, await load(env));
    while (u === 'owner' || u === ownerU || list.some(a => a.u === u)) u = slug(name) + (++n);
    const password = genPassword(), salt = tob64(rand(16));
    list.push({ u, name, title, salt, hash: await hashPw(password, salt), at: Date.now() });
    await env.UPDATES.put('admins', JSON.stringify(list));
    return json({ ok: true, admin: { u, name, title }, password });
  }
  return json({ ok: false, error: 'method' }, 405);
}

/* ---------------------------------------------------------------- posts */
async function createPost(request, env, me) {
  if (Number(request.headers.get('content-length') || 0) > 4e6) return json({ ok: false, error: 'too_large' }, 413);
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const type = TYPES.includes(b.type) ? b.type : 'update';
  const title = String(b.title || '').trim().slice(0, 140);
  const body = String(b.body || '').trim().slice(0, 5000);
  if (!title && !body && !b.image) return json({ ok: false, error: 'empty' }, 400);
  const id = Date.now().toString(36) + b64url(rand(5));
  let img = null;
  if (b.image) {
    const m = String(b.image).match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json({ ok: false, error: 'image' }, 400);
    const bytes = b64(m[2]);
    if (bytes.length > 2.5e6) return json({ ok: false, error: 'image_too_large' }, 413);
    await env.UPDATES.put('img:' + id, bytes, { metadata: { type: m[1] } });
    img = id;
  }
  const post = { id, type, title, body, img, w: +b.w || 0, h: +b.h || 0, author: me.n, atitle: me.t || '', role: me.r, at: Date.now() };
  const list = await feed(env);
  list.unshift(post);
  const drop = list.splice(300);
  await env.UPDATES.put('feed', JSON.stringify(list));
  for (const p of drop) if (p.img) await env.UPDATES.delete('img:' + p.img);
  return json({ ok: true, post });
}
async function deletePost(env, id) {
  if (SEED_POSTS.some(s => s.id === id)) {
    const hidden = (await env.UPDATES.get('seed_hidden', 'json')) || [];
    if (!hidden.includes(id)) { hidden.push(id); await env.UPDATES.put('seed_hidden', JSON.stringify(hidden)); }
    return json({ ok: true });
  }
  const list = await feed(env), p = list.find(x => x.id === id);
  if (!p) return json({ ok: false, error: 'not_found' }, 404);
  await env.UPDATES.put('feed', JSON.stringify(list.filter(x => x.id !== id)));
  if (p.img) await env.UPDATES.delete('img:' + p.img);
  return json({ ok: true });
}
async function media(request, env, id, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) { const hit = await cache.match(request); if (hit) return hit; }
  const { value, metadata } = await env.UPDATES.getWithMetadata('img:' + id, 'arrayBuffer');
  if (!value) return new Response('Not found', { status: 404 });
  const res = new Response(value, { headers: { 'content-type': (metadata && metadata.type) || 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
  if (cache && ctx) ctx.waitUntil(cache.put(request, res.clone()));
  return res;
}

/* ---------------------------------------------------------------- client projects (tracking portal) */
const STATUSES = ['Booked', 'In Progress', 'Review', 'Revision', 'Finalization', 'Completed'];
const ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Tracking IDs are numbers only: 12 random digits (shown to clients as 4821 7730 1956). Random, never in
// sequence, so one client's ID can't be used to guess another's. The owner may also set his own 10–12 digits.
function newProjectId() {
  let s = '';
  while (s.length < 12) for (const b of rand(16)) {
    if (b >= 250 || s.length >= 12) continue;                              // 250+ skipped: keeps every digit equally likely
    if (s === '' && b % 10 === 0) continue;                                // never starts with 0
    s += b % 10;
  }
  return s;
}
const weakId = id => /^(\d)\1+$/.test(id) || '01234567890123456789'.includes(id) || '98765432109876543210'.includes(id);
function projId(raw) {
  const digits = String(raw || '').replace(/[\s\-.]/g, '');
  if (/^\d{10,12}$/.test(digits)) return digits;
  let c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
  if (c.startsWith('MJRPRJ')) c = c.slice(6);
  if (/^\d{5}$/.test(c)) return 'MJR-PRJ-' + c;                         // demo IDs (demo mode only)
  if (/^[A-Z0-9]{8}$/.test(c)) return 'MJR-PRJ-' + c.slice(0, 4) + '-' + c.slice(4);   // earlier letter format, still readable
  return null;
}
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
function today() { try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }); } catch { return new Date().toISOString().slice(0, 10); } }
function cleanProject(b) {
  return {
    client: str(b.client, 120), bookedBy: str(b.bookedBy, 80), service: str(b.service, 90),
    start: day(b.start), expiry: day(b.expiry), country: str(b.country, 60),
    bookingType: b.bookingType === 'Contract-based' ? 'Contract-based' : 'Project-wise',
    payment: b.payment === 'PAID' ? 'PAID' : 'PENDING',
    status: STATUSES.includes(b.status) ? b.status : 'Booked',
    progress: Math.max(0, Math.min(100, Math.round(Number(b.progress) || 0))),
    assigned: str(b.assigned, 80), stage: str(b.stage, 120), notes: str(b.notes, 2000),
    milestones: (Array.isArray(b.milestones) ? b.milestones : []).slice(0, 20)
      .map(m => ({ t: str(m && m.t, 120), d: day(m && m.d), done: !!(m && m.done) })).filter(m => m.t)
  };
}
function publicProject(p) {
  const { updatedBy, createdAt, updatedAt, createdBy, ...pub } = p;
  return pub;
}
const projSummary = p => ({ id: p.id, client: p.client, service: p.service, status: p.status, progress: p.progress, payment: p.payment, country: p.country, expiry: p.expiry, lastUpdate: p.lastUpdate, at: p.updatedAt, stage: p.stage || '', assigned: p.assigned || '' });
async function projIndex(env) { return (await env.UPDATES.get('projects', 'json')) || []; }
async function saveProject(env, p) {
  await env.UPDATES.put('project:' + p.id, JSON.stringify(p));
  const idx = (await projIndex(env)).filter(x => x.id !== p.id);
  idx.unshift(projSummary(p));
  await env.UPDATES.put('projects', JSON.stringify(idx.slice(0, 3000)));
}
async function projects(request, env, me, id) {
  const M = request.method;
  if (!id && M === 'GET') return json({ ok: true, projects: await projIndex(env) });
  if (id && M === 'GET') {
    const p = await env.UPDATES.get('project:' + id, 'json');
    return p ? json({ ok: true, project: p }) : json({ ok: false, error: 'not_found' }, 404);
  }
  if (id && M === 'DELETE') {
    if (me.r !== 'owner') return json({ ok: false, error: 'forbidden' }, 403);
    await env.UPDATES.delete('project:' + id);
    await env.UPDATES.put('projects', JSON.stringify((await projIndex(env)).filter(x => x.id !== id)));
    return json({ ok: true });
  }
  if (M !== 'POST' && M !== 'PUT') return json({ ok: false, error: 'method' }, 405);
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const now = Date.now(), note = str(b.logNote, 300);
  if (M === 'PUT' && id && b.quick) {                                     // Tracking tab: change only status / progress / stage (+ client update message)
    const old = await env.UPDATES.get('project:' + id, 'json');
    if (!old) return json({ ok: false, error: 'not_found' }, 404);
    const p = { ...old, lastUpdate: today(), updatedAt: now, updatedBy: me.n };
    if (STATUSES.includes(b.status)) p.status = b.status;
    if (b.progress != null && b.progress !== '') p.progress = Math.max(0, Math.min(100, Math.round(Number(b.progress) || 0)));
    if (p.status === 'Completed') p.progress = 100;
    if (typeof b.stage === 'string') p.stage = str(b.stage, 120);
    if (old.status !== p.status || old.progress !== p.progress || old.stage !== p.stage || note)
      p.log = [{ at: now, status: p.status, progress: p.progress, stage: p.stage, note }].concat(old.log || []).slice(0, 40);
    await saveProject(env, p);
    return json({ ok: true, project: p });
  }
  const c = cleanProject(b);
  if (c.client.length < 2) return json({ ok: false, error: 'client' }, 400);
  if (M === 'POST' && !id) {
    let nid;
    if (str(b.trackId, 40)) {                                              // the owner typed their own tracking ID
      nid = projId(b.trackId);
      if (!nid || !/^\d{10,12}$/.test(nid) || weakId(nid)) return json({ ok: false, error: 'id_format' }, 400);
      if (await env.UPDATES.get('project:' + nid)) return json({ ok: false, error: 'id_taken' }, 409);
    } else {
      nid = newProjectId();
      while (await env.UPDATES.get('project:' + nid)) nid = newProjectId();
    }
    const p = { id: nid, ...c, lastUpdate: today(), createdAt: now, updatedAt: now, createdBy: me.n, updatedBy: me.n,
      log: [{ at: now, status: c.status, progress: c.progress, stage: c.stage, note: note || 'Project booked' }] };
    await saveProject(env, p);
    return json({ ok: true, project: p });
  }
  if (M === 'PUT' && id) {
    const old = await env.UPDATES.get('project:' + id, 'json');
    if (!old) return json({ ok: false, error: 'not_found' }, 404);
    const p = { ...old, ...c, id, lastUpdate: today(), updatedAt: now, updatedBy: me.n };
    const changed = old.status !== c.status || old.progress !== c.progress || old.stage !== c.stage;
    if (changed || note) p.log = [{ at: now, status: c.status, progress: c.progress, stage: c.stage, note }].concat(old.log || []).slice(0, 40);
    await saveProject(env, p);
    return json({ ok: true, project: p });
  }
  return json({ ok: false, error: 'method' }, 405);
}

/* ---------------------------------------------------------------- contact form → inbox (+ email delivery) */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/* Website messages (names, emails, phones, messages) are stored ENCRYPTED (AES-256-GCM).
   The key is derived from the Cloudflare secret MJR_SECRET, which can't be read back from the dashboard,
   so a copy of the storage alone shows only unreadable text. Old plain records are still read and get sealed on write. */
let INBOX_KEY = null;
async function inboxKey(env) {
  if (!INBOX_KEY) {
    const base = await crypto.subtle.importKey('raw', b64(env.MJR_SECRET.trim()), 'HKDF', false, ['deriveKey']);
    INBOX_KEY = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('mjr-inbox'), info: enc.encode('inbox-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  return INBOX_KEY;
}
async function seal(env, obj) {
  if (!env.MJR_SECRET) return JSON.stringify(obj);
  const iv = rand(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await inboxKey(env), enc.encode(JSON.stringify(obj))));
  return 'e1.' + b64url(iv) + '.' + b64url(ct);
}
async function unseal(env, s) {
  if (s == null) return null;
  if (!s.startsWith('e1.')) { try { return JSON.parse(s); } catch { return null; } }
  const [, iv, ct] = s.split('.');
  try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64url(iv) }, await inboxKey(env), unb64url(ct)))); } catch { return null; }
}
const getSealed = async (env, k) => unseal(env, await env.UPDATES.get(k));
const putSealed = async (env, k, v) => env.UPDATES.put(k, await seal(env, v));
async function inboxIndex(env) { return (await getSealed(env, 'inbox')) || []; }
const msgSummary = m => ({ id: m.id, ref: m.ref, type: m.type, name: m.name, email: m.email, phone: m.phone, service: m.service, preview: m.message.slice(0, 160), at: m.at, read: !!m.read });
function refCode(type) { const r = rand(6); let s = ''; for (let i = 0; i < 6; i++) s += ID_CHARS[r[i] % ID_CHARS.length]; return 'MJR-' + (type === 'complaint' ? 'C' : 'Q') + '-' + s; }
async function contact(request, env) {
  const ip = ipOf(request);
  if (blocked('c:' + ip)) return json({ ok: false, error: 'rate_limited' }, 429);
  let b; try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const type = b.type === 'complaint' ? 'complaint' : 'inquiry';
  if (b.website) return json({ ok: true, ref: refCode(type) });          // honeypot filled → bot: pretend success, store nothing
  const m = {
    name: str(b.name, 100), email: str(b.email, 160).toLowerCase(), phone: str(b.phone, 40), whatsapp: str(b.whatsapp, 40), company: str(b.company, 120), brand: str(b.brand, 120), address: str(b.address, 200),
    service: Array.isArray(b.services) && b.services.length ? b.services.slice(0, 15).map(x => str(x, 120)).filter(Boolean).join(', ').slice(0, 600) : str(b.service, 120), project: str(b.project, 40), message: str(b.message, 4000), page: str(b.page, 40)
  };
  if (m.name.length < 2) return json({ ok: false, error: 'name' }, 400);
  if (type === 'complaint') {                                            // complaint form: name, WhatsApp, address, service taken, problem
    if (m.phone.replace(/\D/g, '').length < 7) return json({ ok: false, error: 'phone' }, 400);
    if (m.address.length < 3) return json({ ok: false, error: 'address' }, 400);
    if (m.email && !EMAIL_RE.test(m.email)) return json({ ok: false, error: 'email' }, 400);
  } else {                                                               // project form: full name, email, phone, WhatsApp, at least one service
    if (!EMAIL_RE.test(m.email)) return json({ ok: false, error: 'email' }, 400);
    if (m.phone.replace(/\D/g, '').length < 7) return json({ ok: false, error: 'phone' }, 400);
    if (m.whatsapp.replace(/\D/g, '').length < 7) return json({ ok: false, error: 'whatsapp' }, 400);
    if (!m.service) return json({ ok: false, error: 'service' }, 400);
  }
  if (m.message.length < 10) return json({ ok: false, error: 'message' }, 400);
  failed('c:' + ip);                                                     // max 6 messages per 10 minutes per connection
  const id = Date.now().toString(36) + b64url(rand(4));
  const rec = { id, ref: refCode(type), type, ...m, country: (request.cf && request.cf.country) || '', at: Date.now(), read: false };
  if (kvOK(env)) {
    await putSealed(env, 'msg:' + id, rec);
    const idx = await inboxIndex(env);
    idx.unshift(msgSummary(rec));
    const drop = idx.splice(2000);
    await putSealed(env, 'inbox', idx);
    for (const d of drop) await env.UPDATES.delete('msg:' + d.id);
  }
  return json({ ok: true, ref: rec.ref, stored: kvOK(env) });
}
async function inbox(request, env, me, id) {
  if (me.r !== 'owner') return json({ ok: false, error: 'forbidden' }, 403);   // customer messages: owner only
  const M = request.method;
  if (!id && M === 'GET') {
    const idx = await inboxIndex(env);
    if (env.MJR_SECRET && !(await env.UPDATES.get('inbox:sealed'))) {     // once, after this update: encrypt older plain records
      for (const x of idx) { const r = await env.UPDATES.get('msg:' + x.id); if (r && !r.startsWith('e1.')) { try { await putSealed(env, 'msg:' + x.id, JSON.parse(r)); } catch { } } }
      await putSealed(env, 'inbox', idx);
      await env.UPDATES.put('inbox:sealed', '1');
    }
    return json({ ok: true, messages: idx });
  }
  if (!id) return json({ ok: false, error: 'method' }, 405);
  const rec = await getSealed(env, 'msg:' + id);
  if (!rec) return json({ ok: false, error: 'not_found' }, 404);
  if (M === 'GET') { delete rec.mailToken; delete rec.mail; return json({ ok: true, message: rec }); }
  const idx = await inboxIndex(env);
  if (M === 'DELETE') {
    await env.UPDATES.delete('msg:' + id);
    await putSealed(env, 'inbox', idx.filter(x => x.id !== id));
    return json({ ok: true });
  }
  if (M === 'PUT') {
    let b; try { b = await request.json(); } catch { b = {}; }
    rec.read = b.read !== false;
    await putSealed(env, 'msg:' + id, rec);
    const i = idx.findIndex(x => x.id === id); if (i >= 0) { idx[i].read = rec.read; await putSealed(env, 'inbox', idx); }
    return json({ ok: true });
  }
  return json({ ok: false, error: 'method' }, 405);
}
/* ---------------------------------------------------------------- IndexNow
   Once a day (cron in wrangler.jsonc) the Worker reads the public sitemap and, when it has changed
   since the last run, sends its page addresses to IndexNow (Bing, Yandex, Seznam, Naver and the
   services built on them). Only public page URLs leave the site — never form or customer data.
   The key is public by design and is also served as /<key>.txt. Google does not use IndexNow. */
const DAILY_CRON = '23 4 * * *';
const INDEXNOW_KEY = '82383d327fa410b9c5493a648e82c19e';
async function indexNow(env) {
  if (!kvOK(env)) return { ok: false, error: 'storage_not_configured' };
  const site = 'https://mjrlionsagency.com';
  const res = await env.ASSETS.fetch(new Request(site + '/sitemap.xml'));
  if (!res.ok) return { ok: false, error: 'sitemap_' + res.status };
  const xml = await res.text();
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]).filter(u => u.startsWith(site + '/')).slice(0, 10000);
  if (!urls.length) return { ok: false, error: 'no_urls' };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(xml));
  const hash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  const last = await env.UPDATES.get('indexnow', 'json').catch(() => null);
  if (last && last.hash === hash && last.status >= 200 && last.status < 300) return { ok: true, skipped: true };
  const r = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: 'mjrlionsagency.com', key: INDEXNOW_KEY, keyLocation: site + '/' + INDEXNOW_KEY + '.txt', urlList: urls }),
    signal: AbortSignal.timeout(10000),
  });
  const rec = { hash, status: r.status, urls: urls.length, at: new Date().toISOString() };
  await env.UPDATES.put('indexnow', JSON.stringify(rec));
  return { ok: r.ok, ...rec };
}
/* ---------------------------------------------------------------- team members added after the vault
   Stored in KV as  team:<code>. A record written in plain JSON (from the Cloudflare dashboard/API) is
   sealed with the MJR_SECRET-derived key the first time the Worker sees it, so at rest it is unreadable. */
async function kvMember(env, code) {
  const raw = await env.UPDATES.get('team:' + code);
  if (!raw) return null;
  const rec = await unseal(env, raw);
  if (!rec || !rec.name) return null;
  if (!raw.startsWith('e1.') && env.MJR_SECRET) await putSealed(env, 'team:' + code, rec);
  return rec;
}
async function sealTeam(env) {
  let cursor;
  do {
    const page = await env.UPDATES.list({ prefix: 'team:', cursor });
    for (const k of page.keys) { if (/^team:MJR-TM-\d{5,6}$/.test(k.name)) await kvMember(env, k.name.slice(5)); }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}
// width/height of a data-URL image (webp/png/jpeg), for the layout summary below
function imgInfo(src) {
  const m = /^data:image\/(\w+);base64,(.*)$/.exec(src || ''); if (!m) return null;
  const b = b64(m[2]), u16 = i => b[i] | b[i + 1] << 8, be16 = i => b[i] << 8 | b[i + 1];
  let w = 0, h = 0;
  if (m[1] === 'webp') {
    const t = String.fromCharCode(...b.slice(12, 16));
    if (t === 'VP8 ') { w = u16(26) & 0x3fff; h = u16(28) & 0x3fff; }
    else if (t === 'VP8L') { const v = b[21] | b[22] << 8 | b[23] << 16 | b[24] << 24; w = (v & 0x3fff) + 1; h = (v >> 14 & 0x3fff) + 1; }
    else if (t === 'VP8X') { w = 1 + (b[24] | b[25] << 8 | b[26] << 16); h = 1 + (b[27] | b[28] << 8 | b[29] << 16); }
  } else if (m[1] === 'png') { w = (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0; h = (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0; }
  else if (m[1] === 'jpeg' || m[1] === 'jpg') { for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } const t = b[i + 1]; if (t >= 0xc0 && t <= 0xc3) { h = be16(i + 5); w = be16(i + 7); break; } i += 2 + be16(i + 2); } }
  return { type: m[1], bytes: b.length, w, h };
}
/* Owner tool: when KV holds "team-layout:request", the next cron run writes "team-layout" — the order and
   kind of each member's profile sections and photo size, so new members can follow the same layout.
   It holds no codes and no profile text, and it deletes itself after one hour. */
async function teamLayout(env) {
  if (!(await env.UPDATES.get('team-layout:request'))) return;
  const db = await load(env);
  const shape = it => typeof it === 'string' ? 's' : { sub: (it.sub || []).length };
  const out = Object.values(db.team || {}).map(p => ({
    key: p.key, mono: p.mono, name: String(p.name || '').split(' ')[0], dept: p.dept, role: p.role,
    fields: Object.keys(p), intro: (p.intro || []).map(x => String(x).split(/\s+/).length),
    sections: (p.sections || []).map(x => ({ t: x.t, list: x.list ? x.list.map(shape) : undefined, paras: x.paras ? x.paras.length : undefined, chips: x.chips ? x.chips.length : undefined, other: Object.keys(x).filter(k => !['t', 'list', 'paras', 'chips'].includes(k)) })),
    reel: (p.reel || []).length, photo: imgInfo(p.photo),
  }));
  await env.UPDATES.put('team-layout', JSON.stringify(out), { expirationTtl: 3600 });
  await env.UPDATES.delete('team-layout:request');
}
/* Owner tool: import a new member without putting their data in the public repo. The record is shipped as an
   AES-GCM encrypted asset; KV "team-import" holds {code, file, key} for one cron run. The Worker decrypts it,
   seals it into team:<code> with the MJR_SECRET-derived key, and deletes the import entry (and with it the key). */
async function teamImport(env) {
  const job = await env.UPDATES.get('team-import', 'json');
  if (!job || !/^MJR-TM-\d{5,6}$/.test(job.code || '') || !/^m\/[a-f0-9]{32}\.bin$/.test(job.file || '')) return;
  const res = await env.ASSETS.fetch(new Request('https://mjrlionsagency.com/' + job.file));
  if (!res.ok) return;
  const buf = new Uint8Array(await res.arrayBuffer());
  const key = await crypto.subtle.importKey('raw', b64(job.key), 'AES-GCM', false, ['decrypt']);
  const rec = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12))));
  if (!rec || !rec.name) return;
  await putSealed(env, 'team:' + job.code, rec);
  await env.UPDATES.delete('team-import');
}
/* ---------------------------------------------------------------- router */
export default {
  async scheduled(event, env, ctx) {
    if (!kvOK(env)) return;
    ctx.waitUntil(Promise.all([
      event.cron === DAILY_CRON ? indexNow(env).catch(e => console.log('indexnow', String(e))) : null,
      teamImport(env).then(() => sealTeam(env)).catch(e => console.log('team-import/seal', String(e))),
      teamLayout(env).catch(e => console.log('team-layout', String(e))),
    ]));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname, M = request.method;
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (p === '/api/verify') return await lookup(request, env, 'team');
      if (p === '/api/track') return await lookup(request, env, 'projects');

      if (p.startsWith('/api/media/') && M === 'GET') {
        if (!kvOK(env)) return new Response('Not found', { status: 404 });
        return await media(request, env, p.slice(11).replace(/[^\w-]/g, ''), ctx);
      }
      if (p === '/api/posts' && M === 'GET') {
        return json({ ok: true, posts: await allPosts(env) });
      }
      if (p.startsWith('/api/video/') && (M === 'GET' || M === 'HEAD')) return await video(request, env, p.slice(11));
      if (p === '/api/admin/login' && M === 'POST') return await login(request, env);
      if (p === '/api/fx' && M === 'GET') return await fx(request, env);
      if (p === '/api/contact' && M === 'POST') return await contact(request, env);

      // everything below needs a valid owner/admin session
      if (!kvOK(env)) return json({ ok: false, error: 'storage_not_configured' }, 503);
      const me = await auth(request, env);
      if (!me) return json({ ok: false, error: 'unauthorized' }, 401);
      if (p === '/api/admin/indexnow' && M === 'GET') return json({ ok: true, last: await env.UPDATES.get('indexnow', 'json') });
      if (p === '/api/admin/me') return json({ ok: true, me: { u: me.u, name: me.n, role: me.r, title: me.t } });
      if (p === '/api/admin/password' && M === 'POST') return await changePassword(request, env, me);
      if (p === '/api/admin/username' && M === 'POST') return await changeUsername(request, env, me);
      if (p === '/api/admin/users') return await users(request, env, me);
      if (p.startsWith('/api/admin/users/') && M === 'DELETE') return await users(request, env, me, decodeURIComponent(p.slice(17)));
      if (p === '/api/admin/inbox') return await inbox(request, env, me);
      if (p.startsWith('/api/admin/inbox/')) return await inbox(request, env, me, p.slice(17).replace(/[^\w-]/g, ''));
      if (p === '/api/admin/projects') return await projects(request, env, me);
      if (p.startsWith('/api/admin/projects/')) { const pid = projId(decodeURIComponent(p.slice(20))); if (!pid) return json({ ok: false, error: 'not_found' }, 404); return await projects(request, env, me, pid); }
      if (p === '/api/posts' && M === 'POST') return await createPost(request, env, me);
      if (p.startsWith('/api/posts/') && M === 'DELETE') return await deletePost(env, p.slice(11));
      return json({ ok: false, error: 'not_found' }, 404);
    } catch (e) {
      return json({ ok: false, error: 'server_error' }, 500);
    }
  }
};
