// MJR LION AGENCY — Blog / Insights (used by build.mjs)
// Each article is a Markdown file in source-code/blog/<slug>.md with a small front matter block:
//   ---
//   title: How to choose a digital marketing agency in the UK
//   description: 12 questions to ask before you sign ... (max ~155 chars, shown on Google)
//   date: 2026-12-13
//   region: UK            (UK or US — sets British/American audience label)
//   service: social-media-management   (main service this article leads to)
//   keyword: digital marketing agency UK
//   ---
//   Markdown body: ## headings, ### sub-headings, paragraphs, - lists, 1. lists, > quotes, **bold**, *italic*, [links](/services/...)
//   A section titled "## FAQs" with "### Question" + answer becomes FAQ structured data.
// Output: website/blog.html (index), website/blog/<slug>.html, website/blog/rss.xml — fast static pages, no 3D app.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

// the site's real lion logo (from src/visuals.js) for the header of blog and legal pages
function logo(here) {
  const ctx = { window: {} };
  vm.runInNewContext(readFileSync(resolve(here, 'src/visuals.js'), 'utf8'), ctx);
  const V = ctx.window.VIS;
  return V.logoSVG('lockup', 'class="lu" role="img" aria-label="MJR Lions — Your Success Our Pride"');
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ld = o => JSON.stringify(o).replace(/</g, '\\u003c');
const slugify = s => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);

function inline(t) {
  t = esc(t);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) => {
    const h = href.replace(/&amp;/g, '&');
    const ext = /^https?:\/\//.test(h) && !/^https:\/\/mjrlionsagency\.com/.test(h);
    return `<a href="${esc(h)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${txt}</a>`;
  });
  return t;
}

export function md(src) {
  const lines = src.replace(/\r/g, '').split('\n'), out = [], toc = [], faqs = [];
  let i = 0, inFaq = false, q = null;
  const para = [];
  const flush = () => { if (para.length) { const h = inline(para.join(' ')); out.push(`<p>${h}</p>`); if (q) q.a.push(para.join(' ')); para.length = 0; } };
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if (!l.trim()) { flush(); i++; continue; }
    if ((m = /^(#{2,3})\s+(.+)$/.exec(l))) {
      flush();
      const lvl = m[1].length, text = m[2].trim(), id = slugify(text);
      if (lvl === 2) { inFaq = /^faqs?$|frequently asked/i.test(text); q = null; toc.push({ id, text }); }
      if (lvl === 3 && inFaq) { q = { q: text, a: [] }; faqs.push(q); } else if (lvl === 3) q = null;
      out.push(`<h${lvl} id="${id}">${inline(text)}</h${lvl}>`);
      i++; continue;
    }
    if (/^>\s?/.test(l)) {
      flush(); const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote><p>${inline(buf.join(' '))}</p></blockquote>`); continue;
    }
    if (/^\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {   // markdown table
      flush();
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      const headRow = cells(l); i += 2; const body = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
      out.push(`<div class="tbl"><table><thead><tr>${headRow.map(c => `<th>${c}</th>`).join('')}</tr></thead>` +
        (body.length ? `<tbody>${body.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>` : '') + `</table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      flush(); const ordered = /^\s*\d+\./.test(l), items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        let it = lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, '');
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) it += ' ' + lines[i++].trim();
        items.push(it);
      }
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      if (q) q.a.push(items.join('; '));
      continue;
    }
    para.push(l.trim()); i++;
  }
  flush();
  return { html: out.join('\n'), toc, faqs: faqs.filter(f => f.a.length).map(f => ({ q: f.q, a: f.a.join(' ').replace(/\*\*|\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') })) };
}

function front(src, file) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src.replace(/\r/g, ''));
  if (!m) throw new Error(`blog/${file}: missing --- front matter ---`);
  const fm = {};
  m[1].split('\n').forEach(l => { const k = /^(\w+):\s*(.*)$/.exec(l); if (k) fm[k[1]] = k[2].trim().replace(/^["']|["']$/g, ''); });
  for (const k of ['title', 'description', 'date']) if (!fm[k]) throw new Error(`blog/${file}: front matter needs "${k}"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fm.date)) throw new Error(`blog/${file}: date must be YYYY-MM-DD`);
  return { fm, body: m[2] };
}

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&family=Sora:wght@600;700&display=swap" media="print" onload="this.media='all'">`;

const CSS = `*{box-sizing:border-box}html{color-scheme:dark;-webkit-text-size-adjust:100%}
body{margin:0;background:#050506;color:#f4f1ea;font:400 17px/1.75 Poppins,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:#f1d9a0}a:hover{color:#fff}
.wrap{max-width:1180px;margin:0 auto;padding:0 clamp(18px,4vw,40px)}
.bar{position:sticky;top:0;z-index:5;background:rgba(5,5,6,.86);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border-bottom:1px solid rgba(214,178,110,.16)}
.bar .wrap{display:flex;align-items:center;gap:22px;height:68px}
.logo{display:flex;align-items:center;gap:10px;color:#f4f1ea;text-decoration:none;font:700 15px/1.1 Sora,Poppins,sans-serif;letter-spacing:.06em}
.tbl{overflow-x:auto;margin:18px 0}.tbl table{border-collapse:collapse;width:100%;font-size:14px}.tbl th,.tbl td{border:1px solid rgba(214,178,110,.28);padding:9px 12px;text-align:left}.tbl th{color:#f1d9a0;background:rgba(214,178,110,.08);font-weight:600}
.logo .lu{height:56px;width:auto;aspect-ratio:835/620;display:block}.logo small{display:block;font:600 9px/1.2 Poppins,sans-serif;letter-spacing:.4em;color:#d6b26e}
.nav{display:flex;gap:20px;margin-left:auto}.nav a{color:#a6a199;text-decoration:none;font-size:14px;font-weight:500}.nav a:hover,.nav a.on{color:#f4f1ea}
.cta{display:inline-flex;align-items:center;gap:8px;padding:10px 18px;border-radius:999px;background:linear-gradient(100deg,#b08a45,#f1d9a0 55%,#c9a45c);color:#141210!important;font:600 13.5px/1 Poppins,sans-serif;text-decoration:none;white-space:nowrap}
.ghost{display:inline-flex;align-items:center;gap:8px;padding:10px 18px;border-radius:999px;border:1px solid rgba(214,178,110,.45);color:#f4f1ea;font:600 13.5px/1 Poppins,sans-serif;text-decoration:none}
@media(max-width:760px){.nav{display:none}.bar .cta{margin-left:auto}}
.crumbs{font-size:13px;color:#6f6b65;margin:34px 0 0}.crumbs a{color:#a6a199;text-decoration:none}
.hero{padding:22px 0 10px}.kicker{font:600 12px/1 Poppins,sans-serif;letter-spacing:.28em;text-transform:uppercase;color:#d6b26e}
h1{font:700 clamp(32px,5vw,52px)/1.1 Sora,Poppins,sans-serif;letter-spacing:-.02em;margin:14px 0 16px;max-width:22ch}
.lede{font-size:clamp(17px,1.6vw,20px);color:#c9c2b4;max-width:62ch;margin:0}
.meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:20px;color:#6f6b65;font-size:13.5px}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:56px;margin:38px 0 70px}
@media(max-width:980px){.grid{grid-template-columns:1fr;gap:30px}}
article h2{font:700 clamp(23px,2.6vw,30px)/1.25 Sora,Poppins,sans-serif;margin:48px 0 14px;scroll-margin-top:90px}
article h3{font:600 19px/1.4 Sora,Poppins,sans-serif;margin:30px 0 8px;color:#f1ead9;scroll-margin-top:90px}
article p,article li{color:#d5cfc3}article ul,article ol{padding-left:22px}article li{margin:6px 0}
article strong{color:#f4f1ea}article code{background:#17171c;padding:2px 6px;border-radius:6px;font-size:.9em}
article blockquote{margin:26px 0;padding:18px 22px;border-left:3px solid #d6b26e;background:linear-gradient(90deg,rgba(214,178,110,.08),transparent);border-radius:0 14px 14px 0}
article blockquote p{margin:0;color:#f1ead9;font-style:italic}
.side{position:sticky;top:96px;align-self:start;display:grid;gap:16px}
@media(max-width:980px){.side{position:static}}
.box{padding:22px;border-radius:18px;border:1px solid rgba(255,255,255,.08);background:linear-gradient(180deg,#111115,#09090c)}
.box .t{font:600 11px/1 Poppins,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#d6b26e;margin-bottom:12px}
.box ol{margin:0;padding-left:18px;font-size:14px;line-height:1.6}.box ol a{color:#c9c2b4;text-decoration:none}.box ol a:hover{color:#f1d9a0}
.box p{font-size:14.5px;color:#a6a199;margin:0 0 14px;line-height:1.6}
.endcta{margin:50px 0 0;padding:clamp(24px,4vw,38px);border-radius:22px;border:1px solid rgba(214,178,110,.3);background:radial-gradient(600px 300px at 0 0,rgba(214,178,110,.14),transparent 70%),#0b0b0e}
.endcta h2{margin:0 0 10px}.endcta p{margin:0 0 20px;color:#c9c2b4}.endcta .row{display:flex;gap:12px;flex-wrap:wrap}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:18px;margin:34px 0 80px}
.card{display:grid;align-content:start;gap:10px;padding:24px;border-radius:20px;border:1px solid rgba(255,255,255,.08);background:linear-gradient(180deg,#111115,#09090c);text-decoration:none;color:inherit;transition:border-color .3s,transform .3s}
.card:hover{border-color:rgba(214,178,110,.5);transform:translateY(-3px)}
.card h2{font:600 20px/1.35 Sora,Poppins,sans-serif;margin:0;color:#f4f1ea}.card p{margin:0;color:#a6a199;font-size:15px;line-height:1.6}
.card .k{font:600 11px/1 Poppins,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#d6b26e}.card .d{font-size:13px;color:#6f6b65}
.foot{border-top:1px solid rgba(255,255,255,.08);padding:34px 0 46px;color:#6f6b65;font-size:14px}
.legal{max-width:780px;margin:0 auto 80px}.legal h1{max-width:none}
.foot .wrap{display:flex;flex-wrap:wrap;gap:14px 28px;justify-content:space-between}.foot a{color:#a6a199;text-decoration:none}.foot nav{display:flex;flex-wrap:wrap;gap:12px 20px}`;

function page({ site, title, desc, path, og, jsonld, body, fav, robots, on = 'blog', type = 'article' }) {
  const url = site + path;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#050506">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta name="robots" content="${robots || 'index,follow,max-image-preview:large,max-snippet:-1'}">
<meta property="og:type" content="${type}"><meta property="og:site_name" content="MJR Lion Agency"><meta property="og:locale" content="en_GB">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}">
<meta property="og:image" content="${site}/og/${og}.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${site}/og/${og}.jpg">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/icons/favicon-48.png" sizes="48x48" type="image/png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="MJR Lion Agency — Insights" href="/blog/rss.xml">
${FONTS}
<style>${CSS}</style>
<script type="application/ld+json">${ld(jsonld)}</script>
</head>
<body>
<header class="bar"><div class="wrap">
  <a class="logo" href="/" aria-label="MJR Lions — Home">${fav}</a>
  <nav class="nav" aria-label="Main"><a href="/services">Services</a><a href="/pricing">Pricing</a><a href="/blog"${on === 'blog' ? ' class="on"' : ''}>Insights</a><a href="/team">Team</a><a href="/contact">Contact</a></nav>
  <a class="cta" href="/project">Start a Project →</a>
</div></header>
${body}
<footer class="foot"><div class="wrap">
  <span>© ${new Date().getFullYear()} MJR Lion Agency · Your Success Our Pride</span>
  <nav aria-label="Footer"><a href="/">Home</a><a href="/services">Services</a><a href="/pricing">Pricing</a><a href="/blog">Insights</a><a href="/project">Start a Project</a><a href="/complaint">Complaints</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
</div></footer>
</body>
</html>
`;
}

// small list for the main app (related insights inside service pages)
export function listBlog(here) {
  const dir = resolve(here, 'blog'), today = new Date().toISOString().slice(0, 10);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => /^[a-z0-9-]+\.md$/.test(f)).map(f => {
    const { fm } = front(readFileSync(resolve(dir, f), 'utf8'), f);
    return { slug: f.replace(/\.md$/, ''), title: fm.title, service: fm.service || '', date: fm.date, description: fm.description || '' };
  }).filter(b => b.date <= today).sort((a, b) => b.date.localeCompare(a.date));
}

export function buildBlog({ here, out, W }) {
  const dir = resolve(here, 'blog');
  if (!existsSync(dir)) return [];
  const site = W.SEO.site, SVC = Object.fromEntries(W.SERVICES.map(s => [s.id, s]));
  const fav = logo(here);
  const org = { '@type': 'Organization', '@id': site + '/#org', name: 'MJR Lion Agency', url: site + '/', logo: site + '/icons/icon-512.png' };
  const posts = readdirSync(dir).filter(f => /^[a-z0-9-]+\.md$/.test(f)).map(f => {
    const { fm, body } = front(readFileSync(resolve(dir, f), 'utf8'), f);
    const slug = f.replace(/\.md$/, ''), r = md(body);
    const words = body.split(/\s+/).filter(Boolean).length;
    if (fm.service && !SVC[fm.service]) throw new Error(`blog/${f}: unknown service "${fm.service}"`);
    if (fm.description.length > 170) throw new Error(`blog/${f}: description is ${fm.description.length} chars (keep it under ~160)`);
    return { slug, fm, ...r, words, mins: Math.max(3, Math.round(words / 220)), path: '/blog/' + slug };
  }).filter(p => p.fm.date <= new Date().toISOString().slice(0, 10))     // future-dated posts wait for their day
    .sort((a, b) => b.fm.date.localeCompare(a.fm.date) || a.slug.localeCompare(b.slug));
  mkdirSync(resolve(out, 'website/blog'), { recursive: true });
  const fmt = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  for (const p of posts) {
    const s = p.fm.service ? SVC[p.fm.service] : null, og = s ? s.id : 'mjr-lion-agency';
    const base = p.fm.seo_title || p.fm.title;                       // seo_title = shorter <title> for Google (≤60 chars); title stays the H1
    const url = site + p.path, title = base.length > 42 ? base : base + ' | MJR Lion Agency';
    // most relevant first: same service, then same country, then newest
    const score = x => (x.fm.service && x.fm.service === p.fm.service ? 4 : 0) + (x.fm.region === p.fm.region ? 1 : 0);
    const related = posts.filter(x => x !== p).map((x, i) => [x, score(x), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).slice(0, 3).map(r => r[0]);
    const g = [org,
      { '@type': 'BlogPosting', '@id': url + '#post', headline: p.fm.title, description: p.fm.description, datePublished: p.fm.date, dateModified: p.fm.updated || p.fm.date,
        author: { '@type': 'Organization', name: 'MJR Lion Agency Team', url: site + '/team' }, publisher: { '@id': site + '/#org' }, image: site + '/og/' + og + '.jpg',
        mainEntityOfPage: url, inLanguage: p.fm.region === 'US' ? 'en-US' : 'en-GB', keywords: p.fm.keyword || undefined, wordCount: p.words,
        about: s ? { '@type': 'Service', name: s.name, url: site + '/services/' + s.id } : undefined },
      { '@type': 'BreadcrumbList', itemListElement: [['Home', site + '/'], ['Insights', site + '/blog'], [p.fm.title, url]].map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: u })) }];
    if (p.faqs.length) g.push({ '@type': 'FAQPage', '@id': url + '#faq', mainEntity: p.faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
    const body = `<main class="wrap">
  <div class="crumbs"><a href="/">Home</a> / <a href="/blog">Insights</a></div>
  <div class="hero">
    <div class="kicker">${p.fm.region === 'US' ? 'For US businesses' : p.fm.region === 'UK' ? 'For UK businesses' : 'Insights'}${s ? ' · ' + esc(s.name) : ''}</div>
    <h1>${esc(p.fm.title)}</h1>
    <p class="lede">${esc(p.fm.description)}</p>
    <div class="meta"><span>By MJR Lion Agency Team</span><time datetime="${p.fm.date}">${fmt(p.fm.date)}</time><span>${p.mins} min read</span></div>
  </div>
  <div class="grid">
    <article>
${p.html}
      <section class="endcta">
        <h2>Want help with this?</h2>
        <p>Tell us about your business and goals. Our team replies within 24 hours with a clear plan and quote${s ? ` for ${esc(s.name.toLowerCase())}` : ''}.</p>
        <div class="row"><a class="cta" href="/project">Start a Project →</a>${s ? `<a class="ghost" href="/services/${s.id}">See ${esc(s.name)}</a>` : `<a class="ghost" href="/services">See our services</a>`}</div>
      </section>
    </article>
    <aside class="side">
      ${p.toc.length > 2 ? `<div class="box"><div class="t">In this article</div><ol>${p.toc.map(t => `<li><a href="#${t.id}">${inlineText(t.text)}</a></li>`).join('')}</ol></div>` : ''}
      <div class="box"><div class="t">Work with us</div><p>Social media, paid ads, websites, video and AI content for brands in the UK and US.</p><a class="cta" href="/project">Get a quote →</a></div>
      ${related.length ? `<div class="box"><div class="t">More insights</div><ol>${related.map(x => `<li><a href="${x.path}">${esc(x.fm.title)}</a></li>`).join('')}</ol></div>` : ''}
    </aside>
  </div>
</main>`;
    writeFileSync(resolve(out, 'website/blog/' + p.slug + '.html'), page({ site, title, desc: p.fm.description, path: p.path, og, jsonld: { '@context': 'https://schema.org', '@graph': g }, body, fav }));
  }

  // index
  const idxBody = `<main class="wrap">
  <div class="crumbs"><a href="/">Home</a> / Insights</div>
  <div class="hero"><div class="kicker">Insights</div><h1>Marketing insights for UK &amp; US businesses</h1>
  <p class="lede">Practical guides on social media, paid ads, websites, video and AI content — written for startups, e-commerce brands and small businesses.</p></div>
  <div class="cards">${posts.map(p => `<a class="card" href="${p.path}"><span class="k">${p.fm.region === 'US' ? 'US' : p.fm.region === 'UK' ? 'UK' : 'Guide'}${p.fm.service && SVC[p.fm.service] ? ' · ' + esc(SVC[p.fm.service].name) : ''}</span><h2>${esc(p.fm.title)}</h2><p>${esc(p.fm.description)}</p><span class="d">${fmt(p.fm.date)} · ${p.mins} min read</span></a>`).join('') || '<p>New articles are on the way.</p>'}</div>
</main>`;
  const idxLd = { '@context': 'https://schema.org', '@graph': [org,
    { '@type': 'Blog', '@id': site + '/blog#blog', name: 'MJR Lion Agency — Insights', url: site + '/blog', publisher: { '@id': site + '/#org' },
      blogPost: posts.slice(0, 30).map(p => ({ '@type': 'BlogPosting', headline: p.fm.title, url: site + p.path, datePublished: p.fm.date })) },
    { '@type': 'BreadcrumbList', itemListElement: [['Home', site + '/'], ['Insights', site + '/blog']].map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: u })) }] };
  writeFileSync(resolve(out, 'website/blog.html'), page({ site, title: 'Marketing Guides for UK & US Businesses | MJR Lion Agency', desc: 'Practical guides on social media, paid ads, websites, video and AI content for startups, e-commerce brands and small businesses in the UK and US.', path: '/blog', og: 'mjr-lion-agency', jsonld: idxLd, body: idxBody, fav }));

  // RSS
  const rfc = d => new Date(d + 'T09:00:00Z').toUTCString();
  writeFileSync(resolve(out, 'website/blog/rss.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>MJR Lion Agency — Insights</title><link>${site}/blog</link><description>Marketing guides for UK &amp; US businesses</description><language>en</language>
${posts.slice(0, 30).map(p => `<item><title>${esc(p.fm.title)}</title><link>${site}${p.path}</link><guid>${site}${p.path}</guid><pubDate>${rfc(p.fm.date)}</pubDate><description>${esc(p.fm.description)}</description></item>`).join('\n')}
</channel></rss>
`);
  return [{ path: '/blog', lastmod: posts[0] ? posts[0].fm.date : null }].concat(posts.map(p => ({ path: p.path, lastmod: p.fm.updated || p.fm.date })));
}

// Privacy Policy and Terms of Use (source-code/legal/*.md) → website/privacy.html, website/terms.html
export function buildLegal({ here, out, W }) {
  const dir = resolve(here, 'legal');
  if (!existsSync(dir)) return [];
  const site = W.SEO.site;
  const fav = logo(here);
  return readdirSync(dir).filter(f => /^[a-z-]+\.md$/.test(f)).map(f => {
    const { fm, body } = front(readFileSync(resolve(dir, f), 'utf8'), f);
    const slug = f.replace(/\.md$/, ''), r = md(body), path = '/' + slug;
    const jsonld = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': site + path + '#page', url: site + path, name: fm.title, description: fm.description, dateModified: fm.date, publisher: { '@type': 'Organization', '@id': site + '/#org', name: 'MJR Lion Agency', url: site + '/' } },
      { '@type': 'BreadcrumbList', itemListElement: [['Home', site + '/'], [fm.title, site + path]].map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: u })) }] };
    const html = `<main class="wrap"><div class="legal">
  <div class="crumbs"><a href="/">Home</a> / ${esc(fm.title)}</div>
  <div class="hero"><div class="kicker">MJR Lion Agency</div><h1>${esc(fm.title)}</h1></div>
  <article>
${r.html}
  </article>
</div></main>`;
    writeFileSync(resolve(out, 'website', slug + '.html'), page({ site, title: fm.title + ' | MJR Lion Agency', desc: fm.description, path, og: 'mjr-lion-agency', jsonld, body: html, fav, on: '', type: 'website' }));
    return { path, lastmod: fm.date };
  });
}

function inlineText(t) { return esc(t.replace(/\*\*|\*|`/g, '').replace(/^\d+\.\s+/, '')); }
