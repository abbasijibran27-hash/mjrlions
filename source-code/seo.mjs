// MJR LION AGENCY — SEO for every page (used by build.mjs)
// One HTML file per page: its own <title>, description, canonical URL, social-share tags and structured data.
// Titles and descriptions live in src/data.js (window.SEO) so the site and the build always agree.
import vm from 'node:vm';

export function loadData(src) {
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx);
  return ctx.window;
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ld = o => JSON.stringify(o).replace(/</g, '\\u003c');

export function routes(W) {
  const S = W.SEO, list = [];
  const page = (name, path, crumbs) => list.push({ name, path, file: path === '/' ? 'index.html' : path.slice(1) + '.html', ...S.pages[name], crumbs });
  page('home', '/', []);
  page('services', '/services', [['Services', '/services']]);
  W.SERVICES.forEach(s => list.push({
    name: 'service', svc: s, path: '/services/' + s.id, file: 'services/' + s.id + '.html', ...S.services[s.id],
    crumbs: [['Services', '/services'], [s.name, '/services/' + s.id]], og: s.id
  }));
  page('pricing', '/pricing', [['Pricing', '/pricing']]);
  page('team', '/team', [['Team', '/team']]);
  page('updates', '/updates', [['Updates', '/updates']]);
  page('contact', '/contact', [['Contact Us', '/contact']]);
  page('project', '/project', [['Contact Us', '/contact'], ['Start a Project', '/project']]);
  page('complaint', '/complaint', [['Contact Us', '/contact'], ['Complaints', '/complaint']]);
  page('track', '/track', [['Track Project', '/track']]);
  page('portal', '/portal', [['Admin Portal', '/portal']]);
  return list;
}

function graph(W, r) {
  const site = W.SEO.site, C = W.CONTACT, url = site + (r.path === '/' ? '/' : r.path);
  const emails = (C.emails || []).map(e => typeof e === 'string' ? { l: '', v: e } : e).filter(e => e.v.includes('@'));
  const em = k => (emails.find(e => e.l.toLowerCase().includes(k)) || emails[0] || {}).v;
  const org = {
    '@type': 'Organization', '@id': site + '/#org', name: 'MJR Lion’s',
    alternateName: ['MJR Lions', 'MJR Lion Agency'], url: site + '/', logo: site + '/icons/icon-512.png',
    slogan: 'Your Success Our Pride', email: em('service'), telephone: (C.helpline || [])[0],
    areaServed: [{ '@type': 'Country', name: 'United Kingdom' }, { '@type': 'Country', name: 'United States' }],
    sameAs: (C.social || []).map(s => s.url).filter(Boolean),
    contactPoint: [
      { '@type': 'ContactPoint', contactType: 'customer service', email: em('service'), telephone: (C.helpline || [])[0], availableLanguage: ['English', 'Urdu'] },
      { '@type': 'ContactPoint', contactType: 'complaints', email: em('complaint'), telephone: (C.complaints || [])[0], availableLanguage: ['English', 'Urdu'] }
    ]
  };
  const g = [org, { '@type': 'WebSite', '@id': site + '/#website', url: site + '/', name: 'MJR Lion’s', alternateName: ['MJR Lions', 'MJR Lion Agency'], publisher: { '@id': site + '/#org' }, inLanguage: 'en' }];
  const pageNode = { '@type': 'WebPage', '@id': url + '#page', url, name: r.title, description: r.desc, isPartOf: { '@id': site + '/#website' }, about: { '@id': site + '/#org' }, inLanguage: 'en' };
  if (r.crumbs.length) {
    pageNode.breadcrumb = { '@id': url + '#crumbs' };
    g.push({ '@type': 'BreadcrumbList', '@id': url + '#crumbs', itemListElement: [['Home', '/']].concat(r.crumbs).map(([n, p], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: site + (p === '/' ? '/' : p) })) });
  }
  g.push(pageNode);
  if (r.name === 'services') {
    g.push({ '@type': 'ItemList', name: 'MJR Lion’s services', itemListElement: W.SERVICES.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.name, url: site + '/services/' + s.id })) });
  }
  if (r.name === 'pricing') {                                         // each published price as an Offer (min–max in USD)
    const offers = (W.PRICING || []).map(p => {
      const n = (p.p || '').match(/\d[\d,]*/g) || []; if (!n.length) return null;
      const lo = n[0].replace(/,/g, ''), hi = (n[1] || n[0]).replace(/,/g, '');
      return { '@type': 'Offer', '@id': url + '#offer-' + (p.svc || p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')), seller: { '@id': site + '/#org' }, name: p.name, description: [p.d, p.note].filter(Boolean).join(' '), url: site + '/pricing', availability: 'https://schema.org/InStock',
        priceSpecification: { '@type': 'PriceSpecification', priceCurrency: 'USD', minPrice: lo, maxPrice: hi, ...(p.unit ? { description: p.unit.replace(/^\/\s*/, 'per ') } : {}) },
        itemOffered: { '@type': 'Service', name: p.name, provider: { '@id': site + '/#org' }, ...(p.svc ? { url: site + '/services/' + p.svc } : {}) } };
    }).filter(Boolean);
    // Offers sit at the top level of the graph (checkers that read only top-level types see them),
    // and the catalog lists them by reference.
    if (offers.length) g.push(...offers, { '@type': 'OfferCatalog', '@id': url + '#prices', name: 'MJR Lion’s services and prices', itemListElement: offers.map(o => ({ '@id': o['@id'] })) });
  }
  if (r.svc) {
    const s = r.svc, m = /\$(\d[\d,]*)\D+\$?(\d[\d,]*)/.exec(s.price || '');
    const service = { '@type': 'Service', '@id': url + '#service', name: s.name, serviceType: s.name, description: r.desc, url, provider: { '@id': site + '/#org' }, areaServed: org.areaServed };
    const one = !m && /\$(\d[\d,]*)/.exec(s.price || '');
    if (m) service.offers = { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: m[1].replace(/,/g, ''), highPrice: m[2].replace(/,/g, ''), url: site + '/project' };
    else if (one) service.offers = { '@type': 'Offer', priceCurrency: 'USD', price: one[1].replace(/,/g, ''), url: site + '/project' };
    g.push(service);
    if ((s.faqs || []).length) g.push({ '@type': 'FAQPage', '@id': url + '#faq', mainEntity: s.faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  }
  return { '@context': 'https://schema.org', '@graph': g };
}

export function head(W, r) {
  const site = W.SEO.site, url = site + (r.path === '/' ? '/' : r.path);
  const img = site + '/og/' + (r.og || 'mjr-lion-agency') + '.jpg';
  const robots = r.noindex ? 'noindex,nofollow' : 'index,follow,max-image-preview:large,max-snippet:-1';
  return [
    `<title>${esc(r.title)}</title>`,
    `<meta name="description" content="${esc(r.desc)}">`,
    r.noindex ? '' : `<link rel="canonical" href="${url}">`,
    `<meta name="robots" content="${robots}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="MJR Lion’s">`,
    `<meta property="og:locale" content="en_GB">`,
    `<meta property="og:title" content="${esc(r.title)}">`,
    `<meta property="og:description" content="${esc(r.desc)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${img}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(r.svc ? r.svc.name + ' — MJR Lion’s' : 'MJR Lion’s — Your Success Our Pride')}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(r.title)}">`,
    `<meta name="twitter:description" content="${esc(r.desc)}">`,
    `<meta name="twitter:image" content="${img}">`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="/icons/favicon-48.png" sizes="48x48" type="image/png">`,
    `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`,
    `<link rel="manifest" href="/site.webmanifest">`,
    `<script type="application/ld+json">${ld(graph(W, r))}</script>`
  ].filter(Boolean).join('\n');
}

export function notFoundHead() {
  return [
    '<title>Page Not Found | MJR Lion’s</title>',
    '<meta name="description" content="This page does not exist. Visit the MJR Lion’s home page to explore our services.">',
    '<meta name="robots" content="noindex,nofollow">',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '<link rel="icon" href="/icons/favicon-48.png" sizes="48x48" type="image/png">',
    '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">'
  ].join('\n');
}

export function sitemap(W, list, today, extra = []) {
  const site = W.SEO.site, updated = W.SEO.updated || today;
  const pri = r => r.path === '/' ? '1.0' : r.svc ? '0.8' : ['services', 'pricing', 'project'].includes(r.name) ? '0.9' : '0.6';
  const rows = list.filter(r => !r.noindex).map(r => `  <url><loc>${site}${r.path === '/' ? '/' : r.path}</loc><lastmod>${updated}</lastmod><priority>${pri(r)}</priority></url>`)
    .concat(extra.map(e => `  <url><loc>${site}${e.path}</loc><lastmod>${e.lastmod || updated}</lastmod><priority>${e.path === '/blog' ? '0.7' : '0.6'}</priority></url>`));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows.join('\n') + '\n</urlset>\n';
}

// ---------- server-rendered content for crawlers that don't run JavaScript (Bing, AI search engines, link previews).
// The app replaces these containers with the full interactive version on load (same content), so visitors see no change.
export function ssr(W, r) {
  const site = W.SEO.site, C = W.CONTACT;
  const tel = n => `<a href="tel:${n.replace(/\s/g, '')}">${esc(n)}</a>`;
  const emails = (C.emails || []).map(e => typeof e === 'string' ? { l: 'Email', v: e } : e).filter(e => e.v.includes('@'));
  const out = {};
  out.orbit = W.SERVICES.map(s => `<a class="o-panel" href="/services/${s.id}">${esc(s.name)}</a>`).join('');
  out.svcGrid = W.SERVICES.map(s => `<article class="svc-card"><h3><a href="/services/${s.id}">${esc(s.name)}</a></h3><p>${esc(s.desc)}</p>` +
    `<ul>${(s.features || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul><p>${esc(s.price || '')}</p><a href="/services/${s.id}">Explore ${esc(s.name)}</a></article>`).join('');
  out.priceGrid = (W.PRICING || []).map(p => `<article class="price-card"><h3>${esc(p.name)}</h3><p>${esc(p.d)}</p><p><strong>${esc(p.p)}</strong></p>` +
    (p.svc ? `<a href="/services/${p.svc}">About ${esc(p.name)}</a> · ` : '') + `<a href="/project">Start a project</a></article>`).join('');
  const contact = `<div><span>Helpline</span>${(C.helpline || []).map(tel).join('<br>')}</div><div><span>Complaints</span>${(C.complaints || []).map(tel).join('<br>')}</div>` +
    `<div><span>Email</span>${emails.map(e => `${esc(e.l)}: <a href="mailto:${esc(e.v)}">${esc(e.v)}</a>`).join('<br>')}</div>`;
  out.ftrContact = contact;
  out.cGrid = contact + `<div><span>Start a project</span><a href="/project">Send us your brief</a></div><div><span>Complaints</span><a href="/complaint">File a complaint</a></div>`;
  if (r.svc) {
    const s = r.svc;
    const md = t => esc(t).replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
    const g = s.guide, related = (W.BLOG || []).filter(b => b.service === s.id);
    out.sheetPanel = `<article class="ssr-svc"><h1>${esc(s.name)}</h1><p>${esc(s.desc)}</p>` +
      (g ? g.intro.map(p => `<p>${md(p)}</p>`).join('') + g.sections.map(x => `<h2>${esc(x.h)}</h2>` + (x.p || []).map(p => `<p>${md(p)}</p>`).join('') + (x.list ? `<ul>${x.list.map(l => `<li>${md(l)}</li>`).join('')}</ul>` : '')).join('') : '') +
      `<h3>What's included</h3><ul>${(s.features || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>` +
      ((s.benefits || []).length ? `<h3>Why it matters</h3><ul>${s.benefits.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : '') +
      ((s.process || []).length ? `<h3>How we work</h3><ol>${s.process.map(f => `<li>${esc(f)}</li>`).join('')}</ol>` : '') +
      ((s.tech || []).length ? `<h3>Tools</h3><p>${s.tech.map(esc).join(', ')}</p>` : '') +
      `<h3>Pricing</h3><p>${esc(s.price || 'Custom quote')}. ${esc(s.timeline || '')}</p>` +
      ((s.faqs || []).length ? `<h3>Frequently asked questions</h3>${s.faqs.map(f => `<h4>${esc(f.q)}</h4><p>${esc(f.a)}</p>`).join('')}` : '') +
      (related.length ? `<h3>Related guides</h3><ul>${related.map(b => `<li><a href="/blog/${esc(b.slug)}">${esc(b.title)}</a></li>`).join('')}</ul>` : '') +
      `<p><a href="/project">Start a ${esc(s.name.toLowerCase())} project</a> · <a href="/pricing">See all prices</a> · <a href="/services">All services</a></p></article>`;
  }
  return out;
}

export function applySsr(html, parts) {
  for (const [id, inner] of Object.entries(parts)) {
    const re = new RegExp(`(id="${id}"[^>]*>)(</div>)`);
    if (!html.includes(`id="${id}"`)) continue;                        // that section is not part of this page
    if (!re.test(html)) throw new Error(`SSR: container #${id} is not empty in src/index.html`);
    html = html.replace(re, (m, a, b) => a + inner + b);
  }
  return html;
}

// ---------- /llms.txt: a plain summary for AI assistants and AI search (ChatGPT, Perplexity, Gemini …)
export function llms(W, posts) {
  const site = W.SEO.site, C = W.CONTACT;
  const emails = (C.emails || []).map(e => typeof e === 'string' ? { l: 'Email', v: e } : e).filter(e => e.v.includes('@'));
  return `# MJR Lion’s

> MJR Lion’s is a digital marketing agency for startups, e-commerce brands and small-to-mid businesses in the United Kingdom and the United States. Tagline: "Your Success Our Pride".

## Services
${W.SERVICES.map(s => `- [${s.name}](${site}/services/${s.id}): ${s.desc} ${s.price ? '(' + s.price + ')' : ''}`).join('\n')}

## Key pages
- [Home](${site}/)
- [All services](${site}/services)
- [Pricing](${site}/pricing)
- [Start a project / get a quote](${site}/project)
- [Team and team-member verification](${site}/team)
- [Contact](${site}/contact)
- [Complaints](${site}/complaint)
- [Insights (blog)](${site}/blog)

## Contact
- Helpline: ${(C.helpline || []).join(', ')}
${emails.map(e => `- ${e.l}: ${e.v}`).join('\n')}
${(C.social || []).map(s => `- ${s.name}: ${s.url}`).join('\n')}

## Insights
${posts.map(p => `- [${p.title}](${site}/blog/${p.slug})`).join('\n')}
`;
}
