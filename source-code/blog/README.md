# MJR Lion’s — Insights (blog) & daily SEO rules

Articles live here as `<slug>.md` (lowercase, hyphens). `node source-code/build.mjs .` (run from the repo root) turns them into
`website/blog/<slug>.html`, updates `website/blog.html`, `website/blog/rss.xml` and `website/sitemap.xml`.
The build works without `private/` (the encrypted team/project vault in `worker/vault.json` is kept as it is).

## Front matter (required)
```
---
title: …            (the H1 on the page; can be long)
seo_title: …        (optional, max 60 chars: the title Google shows; use it when the title is longer than 60)
description: …      (under 160 chars; shown on Google)
date: YYYY-MM-DD    (publish date; future dates stay hidden until that day)
region: UK | US
service: <one of: web-development, social-media-management, performance-marketing, graphic-design, video-editing, ai-videos, ugc-production, content-writing, lead-generation, ai-content-creation, influencer-marketing>
keyword: <main search phrase>
---
```

## Writing rules (people-first content — Google rewards helpful pages, not mass-produced ones)
- The brand name is always written **MJR Lion’s** (never “MJR Lion”, “MJR Lions” or “MJR Lion Agency”).
- 900–1,500 words, one clear search intent, practical steps a business owner can use today.
- UK posts in British English (colour, organise, enquiry); US posts in American English.
- Never invent statistics, studies, client results, reviews or case studies. MJR Lion’s is new: no "we helped 100 brands" claims.
  Only state facts you are sure of; if a number is needed, cite a reputable source with a link.
- Prices mentioned for MJR services must match `src/data.js` (SERVICES[].price). Prefer linking to /pricing.
- Link naturally to the matching `/services/<id>` page, to `/project` (call to action) and, where relevant, `/team` (team verification) or `/complaint`.
- Structure: short intro, `##` sections, lists where helpful, and a final `## FAQs` section with 3 `###` questions (becomes FAQ structured data).
- No team member verification codes, no private details, no "Abbasi Jibran" on the site.
- Do not mention competitors by name negatively.
