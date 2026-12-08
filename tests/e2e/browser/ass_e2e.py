# Styled subtitles (ASS): the file's own look (D-131).
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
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

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,72,&H00FFFFFF,&H000000FF,&H00402A1E,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,20,20,40,1
Style: Sign,Arial,54,&H0000FFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,8,10,10,30,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:30.00,Default,,0,0,0,,我们走吧\NLet's go
Dialogue: 1,0:00:01.00,0:00:30.00,Sign,,0,0,0,,{\an8}东京站
Dialogue: 0,0:00:40.00,0:00:60.00,Default,,0,0,0,,{\pos(1500,300)\c&H0000FF&\fs90\bord5}警告
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 1280, 'height': 800})
        # The built-in renderer (JASSUB is tested in jassub_e2e.py; here as on a browser without it).
        await ctx.add_init_script("delete window.OffscreenCanvas;")
        host = await ctx.new_page()
        await host.goto(urls['movie']['host']); await asyncio.sleep(2)
        r = post('/api/test/add-subtitle', {'video': 'test-movie', 'text': ASS, 'name': 'film.zh.ass', 'language': 'zh'})
        await asyncio.sleep(0.8)
        await host.mouse.move(400, 300); await host.click('#ccBtn'); await asyncio.sleep(0.3)
        await host.click('#trackList .track:nth-child(2) .track-main'); await host.keyboard.press('Escape'); await asyncio.sleep(0.3)
        await host.evaluate("document.getElementById('video').currentTime = 5"); await asyncio.sleep(0.5)
        await host.click('#playBtn'); await host.mouse.move(5, 5)  # playing: the controls hide after a moment
        for _ in range(40):
            if await host.evaluate("document.getElementById('player').classList.contains('idle')"): break
            await asyncio.sleep(0.25)
        await asyncio.sleep(0.3)
        info = await host.evaluate("""(() => { const box = document.getElementById('subAss').getBoundingClientRect(); return [...document.querySelectorAll('#subAss .ass-line')].map(e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { text: e.textContent, top: Math.round(r.top - box.top), bottom: Math.round(box.bottom - r.bottom), color: cs.color, size: Math.round(parseFloat(cs.fontSize)) }; }); })()""")
        print(info)
        dlg = next((x for x in info if '我们走吧' in x['text']), None); sign = next((x for x in info if '东京站' in x['text']), None)
        report(dlg and sign and dlg['bottom'] < 60 and sign['top'] < 40, 'dialogue sits at the bottom and the sign at the top, both at once')
        report(sign and sign['color'] == 'rgb(255, 255, 0)' and dlg and dlg['color'] == 'rgb(255, 255, 255)', 'each in its style’s colour (yellow sign, white dialogue)')
        report(await host.evaluate("document.getElementById('subPrimary').textContent === ''"), 'the plain renderer stays out of it')
        await host.mouse.move(400, 300); await asyncio.sleep(0.4)
        clear = await host.evaluate("(() => { const l = [...document.querySelectorAll('#subAss .ass-bottom .ass-line')].pop(); const c = document.getElementById('timeline'); if (!l || !c) return null; return l.getBoundingClientRect().bottom <= c.getBoundingClientRect().top + 2; })()")
        report(clear, 'with the controls showing, the bottom line steps up above them')
        await host.screenshot(path='/tmp/e2e/ass1.png')
        await host.evaluate("document.getElementById('video').currentTime = 45"); await asyncio.sleep(1.2)
        pos = await host.evaluate("""(() => { const box = document.getElementById('subAss').getBoundingClientRect(); const e = document.querySelector('#subAss .ass-pos'); if (!e) return null; const r = e.getBoundingClientRect(); return { cx: (r.left + r.width / 2 - box.left) / box.width, by: (r.bottom - box.top) / box.height, color: getComputedStyle(e).color }; })()""")
        report(pos and abs(pos['cx'] - 1500 / 1920) < 0.03 and abs(pos['by'] - 300 / 1080) < 0.03 and pos['color'] == 'rgb(255, 0, 0)', 'a positioned line lands where the file says (its style is bottom-centre, so that point is at the position), in its own colour', f'{pos}')
        await host.screenshot(path='/tmp/e2e/ass2.png')
        await host.evaluate("document.getElementById('subsAssOwn').click()")
        await host.evaluate("document.getElementById('video').currentTime = 5"); await asyncio.sleep(1.2)
        plain = await host.evaluate("[document.getElementById('subAss').textContent, document.getElementById('subPrimary').textContent]")
        report(plain[0] == '' and '我们走吧' in plain[1], 'with “own look” off, it shows in your own style instead', f'{plain}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
