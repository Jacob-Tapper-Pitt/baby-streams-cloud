# The cast on the idle screens (spec 22.4.7–22.4.8, D-155).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
CTX = {'mochi-popcorn': 'cinema', 'blanket-screen': 'cinema', 'boba-headphones': 'music', 'mochi-note': 'music', 'sesame-mic': 'karaoke', 'glowsticks': 'karaoke', 'boba-box': 'any', 'mochi-stretch': 'any', 'trio-scarf': 'any'}
async def scene(page, el): return await page.evaluate(f"document.getElementById('{el}').dataset.scene || ''")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['our']['host'] if 'our' in urls else urls['movie']['host']); await asyncio.sleep(2.5)
        phase = await host.evaluate("document.getElementById('player').dataset.phase")
        s0 = await scene(host, 'coverCats')
        report(phase != 'empty' or CTX.get(s0) in ('cinema', 'any'), 'nothing playing in Cinema: a cinema (or any-mode) scene of the cast', f'{phase} {s0}')
        if phase == 'empty': await host.screenshot(path='/tmp/e2e/95-cinema-idle.png')
        await host.click('#modePill [data-mode="music"]'); await asyncio.sleep(0.8)
        s1 = await scene(host, 'modeCats')
        report(CTX.get(s1) in ('music', 'any'), 'Music’s stage: a music (or any-mode) scene', s1)
        n = await host.evaluate("document.querySelectorAll('#modeCats .cat').length")
        report(n >= 1, 'with the cast drawn in it', f'{n} cat(s)')
        await host.screenshot(path='/tmp/e2e/96-music-idle.png')
        await host.click('#modePill [data-mode="karaoke"]'); await asyncio.sleep(0.8)
        s2 = await scene(host, 'modeCats')
        report(CTX.get(s2) in ('karaoke', 'any'), 'Karaoke’s stage: a karaoke (or any-mode) scene', s2)
        await host.screenshot(path='/tmp/e2e/97-karaoke-idle.png')
        picks = []
        for _ in range(4):
            await host.click('#modePill [data-mode="music"]'); await asyncio.sleep(0.5); picks.append(await scene(host, 'modeCats'))
            await host.click('#modePill [data-mode="karaoke"]'); await asyncio.sleep(0.5)
        report(all(a != b for a, b in zip(picks, picks[1:])), 'never the same scene twice in a row', f'{picks}')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
