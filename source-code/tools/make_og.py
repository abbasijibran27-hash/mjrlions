"""Share images (1200x630) and app icons for MJR LION AGENCY.
   python3 tools/make_og.py        (run from source-code/; needs playwright + chrome)
   writes public/og/*.jpg and public/icons/*.png"""
import asyncio, json, re, sys, pathlib, base64
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
data_js = (ROOT / 'src/data.js').read_text()
vis_js = (ROOT / 'src/visuals.js').read_text()
CHROME = '/usr/bin/google-chrome'

CARD = r"""<!doctype html><html><head><meta charset="utf-8"><style>
*{margin:0;box-sizing:border-box} html,body{width:1200px;height:630px;overflow:hidden;background:#050506;font-family:Poppins,sans-serif;color:#f4efe4}
.bg{position:absolute;inset:0;background:radial-gradient(900px 520px at 18% 30%,rgba(214,178,110,.16),transparent 60%),radial-gradient(700px 500px at 100% 100%,rgba(214,178,110,.08),transparent 60%),#050506}
.photo{position:absolute;top:0;right:0;width:560px;height:630px;background-size:cover;background-position:var(--pos,50% 50%)}
.photo::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#050506 0%,rgba(5,5,6,.55) 28%,rgba(5,5,6,.05) 70%),linear-gradient(0deg,rgba(5,5,6,.55),transparent 40%)}
.frame{position:absolute;inset:26px;border:1px solid rgba(214,178,110,.28);border-radius:26px}
.in{position:absolute;left:78px;top:70px;bottom:70px;width:var(--w,1040px);display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:16px}
.brand .lu{height:118px;width:auto}
.brand b{display:block;font-weight:700;font-size:23px;letter-spacing:.06em}
.brand small{display:block;font-weight:600;font-size:12px;letter-spacing:.42em;color:#d6b26e;margin-top:2px}
.kick{margin-top:auto;font-weight:600;font-size:15px;letter-spacing:.32em;text-transform:uppercase;color:#d6b26e}
h1{margin-top:16px;font-weight:700;font-size:var(--fs,66px);line-height:1.04;letter-spacing:-.02em}
h1 em{font-style:normal;background:linear-gradient(90deg,#b8914d,#f1d9a0 55%,#c9a45c);-webkit-background-clip:text;color:transparent}
p{margin-top:20px;font-size:23px;line-height:1.45;color:#c9c2b4;max-width:var(--pw,760px)}
.foot{margin-top:30px;display:flex;align-items:center;gap:18px;font-size:17px;color:#9a9385}
.pill{padding:10px 20px;border-radius:999px;background:linear-gradient(90deg,#b8914d,#f1d9a0);color:#141210;font-weight:700;font-size:15px;letter-spacing:.14em;text-transform:uppercase}
</style></head><body><div class="bg"></div>__PHOTO__<div class="frame"></div>
<div class="in" style="__STYLE__"><div class="brand">__MARK__</div>
<div class="kick">__KICK__</div><h1>__H1__</h1><p>__P__</p>
<div class="foot"><span class="pill">__PILL__</span><span>mjrlionsagency.com</span></div></div></body></html>"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME)
        pg = await b.new_page(viewport={'width': 1200, 'height': 630})
        await pg.set_content('<html><body></body></html>')
        await pg.add_script_tag(content=data_js)
        await pg.add_script_tag(content=vis_js)
        info = await pg.evaluate("""() => ({ mark: VIS.lionMark('ogm'), services: SERVICES.map(s => ({ id: s.id, name: s.name, price: s.price || '' })), img: SITE_CONFIG.IMAGES, pos: SITE_CONFIG.IMAGE_POS || {} })""")
        import subprocess
        logo = lambda kind, cls: subprocess.run(['node', str(ROOT / 'tools/lion_mark.mjs'), kind], capture_output=True, text=True, check=True).stdout.replace('<svg ', f'<svg class="{cls}" ', 1)
        mark = logo('lockup', 'lu')
        out = ROOT / 'public/og'
        async def shot(name, html):
            await pg.set_content(html, wait_until='load')
            await pg.wait_for_timeout(150)
            await pg.screenshot(path=str(out / f'{name}.jpg'), type='jpeg', quality=86)
        home = (CARD.replace('__PHOTO__', '').replace('__STYLE__', '').replace('__MARK__', mark)
                .replace('__KICK__', 'Digital marketing agency · UK &amp; US')
                .replace('__H1__', 'Ideas that move brands.<br><em>Your Success Our Pride.</em>')
                .replace('__P__', 'Social media, paid ads, websites, video editing, AI content and lead generation for startups, e-commerce and small businesses.')
                .replace('__PILL__', 'Start a project'))
        await shot('mjr-lion-agency', home)
        for s in info['services']:
            src = info['img'].get('svc-' + s['id'])
            photo = ''
            if src:
                f = ROOT / 'public' / (src.lstrip('/') + '-1600.webp')
                if f.exists():
                    uri = 'data:image/webp;base64,' + base64.b64encode(f.read_bytes()).decode()
                    pv = info['pos'].get('svc-' + s['id']) or '50% 50%'
                    pos = pv.get('card', '50% 50%') if isinstance(pv, dict) else pv
                    photo = f'<div class="photo" style="background-image:url({uri});--pos:{pos}"></div>'
            m = re.search(r'\$(\d[\d,]*)', s['price'])
            pill = f"From ${m.group(1)}" if m else 'Get a quote'
            words = s['name'].split()
            h1 = ' '.join(words[:-1]) + (' ' if len(words) > 1 else '') + f"<em>{words[-1]}</em>"
            fs = '64px' if len(s['name']) <= 16 else ('54px' if len(s['name']) <= 18 else '50px')
            html = (CARD.replace('__PHOTO__', photo).replace('__STYLE__', f'--w:640px;--pw:560px;--fs:{fs}').replace('__MARK__', mark)
                    .replace('__KICK__', 'Service · MJR Lion Agency').replace('__H1__', h1)
                    .replace('__P__', 'For startups, e-commerce brands and small businesses in the UK &amp; US.')
                    .replace('__PILL__', pill))
            await shot(s['id'], html)
        # icons from the favicon
        svg = (ROOT / 'public/favicon.svg').read_text()
        icons = ROOT / 'public/icons'
        for size, name, pad in [(48, 'favicon-48', 0), (192, 'icon-192', 0), (512, 'icon-512', 0), (180, 'apple-touch-icon', 0), (512, 'icon-512-maskable', .14)]:
            await pg.set_viewport_size({'width': size, 'height': size})
            inner = int(size * (1 - 2 * pad))
            bg = '#050506' if pad else 'transparent'
            svg_full = svg.replace('<svg ', '<svg width="100%" height="100%" ', 1)   # outer element only (the favicon nests an <svg>)
            await pg.set_content(f'<html><body style="margin:0;width:{size}px;height:{size}px;display:grid;place-items:center;background:{bg}">'
                                 f'<div style="width:{inner}px;height:{inner}px">{svg_full}</div></body></html>')
            await pg.screenshot(path=str(icons / f'{name}.png'), omit_background=not pad)
        await b.close()
    print('ok')

asyncio.run(main())
