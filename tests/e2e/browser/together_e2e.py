# Plan a time, Watched together, generated artwork (D-107).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=10.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.25)
    return await fn()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800}, timezone_id='America/New_York')
        gctx = await b.new_context(timezone_id='Asia/Shanghai', locale='zh-CN')
        host = await hctx.new_page(); guest = await gctx.new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['our']['host']); await guest.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        # Plan a time: three hours from now, in the host's own time.
        at = await host.evaluate("(() => { const d = new Date(Date.now() + 3 * 3600e3 + 120e3); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); })()")
        await host.click('#settingsBtn'); await asyncio.sleep(0.3)
        await host.fill('#planAt', at); await host.click('#planSave'); await asyncio.sleep(0.4)
        await host.click('#settingsClose')
        g = await wait_for(lambda: guest.evaluate("(() => { const b = document.getElementById('planBanner'); return !b.hidden && b.textContent; })()"))
        await asyncio.sleep(2.5)  # each page has reported its time zone; the banner refreshes on the next tick
        await guest.evaluate("void 0")
        g = await guest.text_content('#planBanner')
        h = await host.text_content('#planBanner')
        report(g and '下次一起看' in g and '还有 3 小时' in g, 'the guest sees the plan in their own time, with a countdown', repr(g))
        report(h and 'Next together' in h and 'in 3 h' in h, 'so does the host', repr(h))
        # Artwork: titles without posters get generated tiles.
        await host.click('#tabLibrary'); await asyncio.sleep(0.6)
        tiles = await host.evaluate("[...document.querySelectorAll('#libList .lib-poster.gen-art')].map(e => e.textContent)")
        report(len(tiles) >= 2 and all(1 <= len(t) <= 2 for t in tiles), 'titles without a poster get generated tiles with initials', f'{tiles[:5]}')
        # Watch something together, then the start page lists it.
        await host.click('#libList .lib-main:has-text("Home Alone")'); await host.wait_for_selector('#tsPlay')
        await host.click('#tsPlay')
        await wait_for(lambda: host.evaluate("!document.getElementById('video').paused"), timeout=12)
        await asyncio.sleep(3)
        await host.mouse.move(400, 300); await asyncio.sleep(0.2)
        await host.click('#playBtn'); await asyncio.sleep(1)
        home = await hctx.new_page()
        await home.goto(BASE + '/'); await home.fill('#hostPassword', 'test'); await home.click('#signinBtn'); await asyncio.sleep(1.2)
        together = await home.evaluate("(() => { const p = document.getElementById('togetherPanel'); return !p.hidden && p.textContent; })()")
        report(together and 'Home Alone' in together, 'the start page lists what you watched together, by month', repr((together or '')[:80]))
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
