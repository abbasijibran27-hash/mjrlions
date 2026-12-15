"""Launch announcement image for the Updates feed (1200x675). Run from source-code/: python3 tools/make_launch.py"""
import asyncio, pathlib, hashlib, random
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
import subprocess
fav = subprocess.run(['node', str(ROOT / 'tools/lion_mark.mjs')], capture_output=True, text=True, check=True).stdout.replace('<svg ', '<svg width="170" height="177" ')
random.seed(7)
dots = ''.join(f'<i style="left:{random.uniform(2,98):.1f}%;top:{random.uniform(2,98):.1f}%;width:{s}px;height:{s}px;opacity:{random.uniform(.15,.6):.2f}"></i>' for s in [random.choice([2,2,3,3,4,5]) for _ in range(70)])
HTML = f"""<!doctype html><html><head><meta charset="utf-8"><style>
*{{margin:0;box-sizing:border-box}} html,body{{width:1200px;height:675px;overflow:hidden;background:#050506;font-family:Poppins,sans-serif;color:#f4efe4}}
.bg{{position:absolute;inset:0;background:radial-gradient(700px 420px at 50% 40%,rgba(214,178,110,.22),transparent 65%),radial-gradient(900px 500px at 50% 120%,rgba(214,178,110,.12),transparent 60%),#050506}}
.dots i{{position:absolute;border-radius:50%;background:#f1d9a0;box-shadow:0 0 8px rgba(241,217,160,.8)}}
.frame{{position:absolute;inset:24px;border:1px solid rgba(214,178,110,.32);border-radius:28px}}
.rays{{position:absolute;left:50%;top:40%;width:1400px;height:1400px;margin:-700px 0 0 -700px;background:repeating-conic-gradient(from 0deg,rgba(214,178,110,.06) 0 4deg,transparent 4deg 14deg);mask:radial-gradient(circle,#000 0,transparent 55%);-webkit-mask:radial-gradient(circle,#000 0,transparent 55%)}}
.in{{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 90px}}
.k{{margin-top:18px;font-weight:600;font-size:15px;letter-spacing:.5em;color:#d6b26e}}
h1{{margin-top:14px;font-weight:700;font-size:86px;line-height:1;letter-spacing:-.03em}}
h1 em{{font-style:normal;background:linear-gradient(90deg,#b8914d,#f6e2ad 50%,#c9a45c);-webkit-background-clip:text;color:transparent}}
p{{margin-top:22px;font-size:22px;color:#cfc8ba}}
.row{{margin-top:30px;display:flex;gap:16px;align-items:center}}
.pill{{padding:12px 24px;border-radius:999px;background:linear-gradient(90deg,#b8914d,#f1d9a0);color:#141210;font-weight:700;font-size:15px;letter-spacing:.16em;text-transform:uppercase}}
.d{{font-size:18px;color:#a6a199;letter-spacing:.04em}}
</style></head><body><div class="bg"></div><div class="rays"></div><div class="dots">{dots}</div><div class="frame"></div>
<div class="in">{fav}<div class="k">MJR LION AGENCY</div><h1>We’re officially <em>live.</em></h1>
<p>Websites · Social Media · Paid Ads · Video · AI Content · Lead Generation</p>
<div class="row"><span class="pill">Now taking projects</span><span class="d">mjrlionsagency.com</span></div></div></body></html>"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        pg = await b.new_page(viewport={'width': 1200, 'height': 675})
        await pg.set_content(HTML, wait_until='load'); await pg.wait_for_timeout(200)
        tmp = ROOT / 'public/media/_launch.jpg'
        await pg.screenshot(path=str(tmp), type='jpeg', quality=88)
        await b.close()
    h = hashlib.md5(tmp.read_bytes()).hexdigest()[:8]
    out = ROOT / f'public/media/mjr-lions-launch-{h}.jpg'
    tmp.rename(out); print(out.name, out.stat().st_size)
asyncio.run(main())
