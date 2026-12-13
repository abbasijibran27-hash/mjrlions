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
    '@type': 'Organization', '@id': site + '/#org', name: 'MJR Lion Agency',
    alternateName: ['MJR LION AGENCY', 'MJR Lion’s', 'MJR Lions'], url: site + '/', logo: site + '/icons/icon-512.png',
    slogan: 'Your Success Our Pride', email: em('service'), telephone: (C.helpline || [])[0],
    areaServed: [{ '@type': 'Country', name: 'United Kingdom' }, { '@type': 'Country', name: 'United States' }],
    sameAs: (C.social || []).map(s => s.url).filter(Boolean),
    contactPoint: [
      { '@type': 'ContactPoint', contactType: 'customer service', email: em('service'), telephone: (C.helpline || [])[0], availableLanguage: ['English', 'Urdu'] },
      { '@type': 'ContactPoint', contactType: 'complaints', email: em('complaint'), telephone: (C.complaints || [])[0], availableLanguage: ['English', 'Urdu'] }
    ]
  };
  const g = [org, { '@type': 'WebSite', '@id': site + '/#website', url: site + '/', name: 'MJR Lion Agency', alternateName: ['MJR Lion’s', 'MJR Lions'], publisher: { '@id': site + '/#org' }, inLanguage: 'en' }];
  const pageNode = { '@type': 'WebPage', '@id': url + '#page', url, name: r.title, description: r.desc, isPartOf: { '@id': site + '/#website' }, about: { '@id': site + '/#org' }, inLanguage: 'en' };
  if (r.crumbs.length) {
    pageNode.breadcrumb = { '@id': url + '#crumbs' };
    g.push({ '@type': 'BreadcrumbList', '@id': url + '#crumbs', itemListElement: [['Home', '/']].concat(r.crumbs).map(([n, p], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: site + (p === '/' ? '/' : p) })) });
  }
  g.push(pageNode);
  if (r.name === 'services') {
    g.push({ '@type': 'ItemList', name: 'MJR Lion Agency services', itemListElement: W.SERVICES.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.name, url: site + '/services/' + s.id })) });
  }
  if (r.svc) {
    const s = r.svc, m = /\$(\d[\d,]*)\D+\$?(\d[\d,]*)/.exec(s.price || '');
    const service = { '@type': 'Service', '@id': url + '#service', name: s.name, serviceType: s.name, description: r.desc, url, provider: { '@id': site + '/#org' }, areaServed: org.areaServed };
    if (m) service.offers = { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: m[1].replace(/,/g, ''), highPrice: m[2].replace(/,/g, ''), url: site + '/project' };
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
    `<meta property="og:site_name" content="MJR Lion Agency">`,
    `<meta property="og:locale" content="en_GB">`,
    `<meta property="og:title" content="${esc(r.title)}">`,
    `<meta property="og:description" content="${esc(r.desc)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${img}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(r.svc ? r.svc.name + ' — MJR Lion Agency' : 'MJR Lion Agency — Your Success Our Pride')}">`,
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
    '<title>Page Not Found | MJR Lion Agency</title>',
    '<meta name="description" content="This page does not exist. Visit MJR Lion Agency’s home page to explore our services.">',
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
