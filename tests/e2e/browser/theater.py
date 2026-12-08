import json, asyncio
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        for w, h, name in [(1440, 900, 'a'), (1920, 1080, 'b'), (1100, 760, 'c')]:
            pg = await (await b.new_context(viewport={'width': w, 'height': h})).new_page()
            await pg.goto(urls['show']['host']); await asyncio.sleep(1.5)
            await pg.locator('body').press('t'); await asyncio.sleep(0.4)
            r = await pg.evaluate("""() => { const p = document.getElementById('player').getBoundingClientRect(); const d = document.getElementById('details').getBoundingClientRect(); const s = document.getElementById('side').getBoundingClientRect(); return {player: [p.top, p.bottom, p.width], details: d.top, side: [s.top, s.height], theater: document.getElementById('watch').classList.contains('theater')}; }""")
            print(w, h, r, 'OVERLAP' if r['details'] < r['player'][1] or r['side'][0] < r['player'][1] else 'ok')
            await pg.screenshot(path=f'/tmp/e2e/19-theater-{name}.png')
        await b.close()
asyncio.run(main())
