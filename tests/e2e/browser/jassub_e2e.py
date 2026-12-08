# Full ASS through JASSUB (libass), with the built-in renderer as fallback (D-135).
import asyncio, json, time, urllib.request, io
from playwright.async_api import async_playwright
from PIL import Image
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
ASS = r"""[Script Info]
PlayResX: 1920
PlayResY: 1080
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,方正准圆_GBK,80,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,0,2,20,20,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:01:00.00,Default,,0,0,0,,{\k50}我们{\k50}一起{\k50}看吧
Dialogue: 1,0:00:00.00,0:01:00.00,Default,,0,0,0,,{\an7\pos(80,80)\c&H0000FF&\bord0\p1}m 0 0 l 300 0 300 200 0 200{\p0}
Dialogue: 0,0:00:00.00,0:01:00.00,Default,,0,0,0,,{\an8\move(960,150,1400,150,0,5000)\c&H00FFFF&\fs60}标牌移动
"""
async def shot(page):
    return Image.open(io.BytesIO(await page.screenshot(clip={'x': 0, 'y': 0, 'width': 1280, 'height': 800}))).convert('RGB')
def frac(img, box, test):
    x0, y0, x1, y1 = box; n = hit = 0
    for x in range(x0, x1, 3):
        for y in range(y0, y1, 3):
            n += 1; hit += 1 if test(img.getpixel((x, y))) else 0
    return hit / max(1, n)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--use-gl=swiftshader'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        logs = []
        host.on('console', lambda m: logs.append(m.text))
        host.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
        await host.goto(urls['movie']['host']); await asyncio.sleep(2)
        post('/api/test/add-subtitle', {'video': 'test-movie', 'text': ASS, 'name': 'film.zh.ass', 'language': 'zh'})
        await asyncio.sleep(0.8)
        await host.mouse.move(400, 300); await host.click('#ccBtn'); await asyncio.sleep(0.3)
        await host.click('#trackList .track:nth-child(2) .track-main'); await host.keyboard.press('Escape')
        await host.evaluate("document.getElementById('video').currentTime = 3")
        on = False
        for _ in range(60):
            on = await host.evaluate("!!document.querySelector('canvas.JASSUB') && document.getElementById('subAss').childElementCount === 0")
            if on: break
            await asyncio.sleep(0.25)
        report(on, 'JASSUB takes over the styled track (its canvas over the picture; the built-in renderer steps aside)')
        await host.evaluate("document.getElementById('playBtn').click()"); await host.mouse.move(5, 5)
        await asyncio.sleep(2.5)
        # Only JASSUB's canvas: the video hidden, so its test pattern can't fool the check.
        await host.evaluate("document.getElementById('video').style.visibility = 'hidden'"); await asyncio.sleep(0.8)
        img = await shot(host)
        rect = await host.evaluate("(() => { const r = document.getElementById('video').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()")
        L, T, W, H = rect
        vw, vh = await host.evaluate("[document.getElementById('video').videoWidth, document.getElementById('video').videoHeight]")
        k = min(W / vw, H / vh); cw, ch = vw * k, vh * k; ox, oy = L + (W - cw) / 2, T + (H - ch) / 2
        sx, sy = cw / 1920, ch / 1080
        box = (int(ox + 100 * sx), int(oy + 100 * sy), int(ox + 360 * sx), int(oy + 260 * sy))
        red = frac(img, box, lambda px: px[0] > 180 and px[1] < 70 and px[2] < 70)
        report(red > 0.85, 'a drawing (\\p1 shape) is rendered where the file puts it: only libass can do that', f'{red:.0%} red')
        bottom = (int(ox + cw * 0.3), int(oy + ch * 0.78), int(ox + cw * 0.7), int(oy + ch * 0.96))
        lit = frac(img, bottom, lambda px: (px[0] > 200 and px[1] > 200))
        report(lit > 0.04, 'the Chinese dialogue is drawn with the bundled font (karaoke-coloured)', f'{lit:.1%} of the area')
        sign = frac(img, (int(ox + cw * 0.45), int(oy + ch * 0.1), int(ox + cw * 0.8), int(oy + ch * 0.22)), lambda px: px[0] > 200 and px[1] > 200 and px[2] < 90)
        report(sign > 0.02, 'the moving yellow sign is drawn', f'{sign:.1%}')
        await host.evaluate("document.getElementById('video').style.visibility = ''"); await asyncio.sleep(0.4)
        (await shot(host)).crop((int(L), int(T), int(L + W), int(T + H))).save('/tmp/e2e/jassub.png')
        errs = [l for l in logs if 'ERR' in l or 'JASSUB unavailable' in l]
        report(not errs, 'no errors', f'{errs[:2]}')
        # Fallback: a browser without OffscreenCanvas uses the built-in renderer.
        ctx2 = await b.new_context(viewport={'width': 1280, 'height': 800})
        await ctx2.add_init_script("delete window.OffscreenCanvas;")
        h2 = await ctx2.new_page()
        await h2.goto(urls['movie']['host']); await asyncio.sleep(2)
        await h2.mouse.move(400, 300); await h2.click('#ccBtn'); await asyncio.sleep(0.3)
        await h2.click('#trackList .track:nth-child(2) .track-main'); await h2.keyboard.press('Escape')
        await h2.evaluate("document.getElementById('video').currentTime = 3"); await asyncio.sleep(0.5)
        await h2.evaluate("document.getElementById('playBtn').click()"); await asyncio.sleep(1.5)
        fb = await h2.evaluate("[!!document.querySelector('canvas.JASSUB'), document.getElementById('subAss').textContent]")
        report(not fb[0] and '我们' in fb[1], 'without OffscreenCanvas (older iPhones): the built-in renderer shows it', f'{fb}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
