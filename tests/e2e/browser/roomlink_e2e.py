# Adding a stream link from inside the room (reported: only the start page could).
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
        await asyncio.sleep(0.2)
    return await fn()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(locale='zh-CN')).new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#tabLibrary'); await asyncio.sleep(0.4)
        report(await host.is_visible('#libAddLink') and not await guest.is_visible('#libAddLink'), 'the host has Add a link in the Library tab; the guest doesn’t')
        await host.click('#libAddLink'); await asyncio.sleep(0.3)
        await host.fill('#link2Url', BASE + '/upstream/page.html')
        await host.click('#link2Play')
        msg = await wait_for(lambda: host.evaluate("(() => { const m = document.getElementById('link2Msg'); return m.classList.contains('err') && m.textContent; })()"))
        report(msg and 'm3u8' in msg, 'a web page instead of a stream gets a clear explanation', repr(msg))
        await host.click('summary:has-text("advanced")')
        report(await host.is_visible('#link2Referer'), 'Referer and User-Agent are available under the advanced headers')
        await host.fill('#link2Url', BASE + '/upstream/movie.mp4'); await host.fill('#link2Title', 'Link movie')
        await host.click('#link2Play')
        ok = await wait_for(lambda: guest.evaluate("document.getElementById('videoTitle').textContent === 'Link movie'"))
        report(ok and await host.is_hidden('#linkSheet'), 'Check and play: the link plays for both, straight from the room')
        playing = await wait_for(lambda: guest.evaluate("!document.getElementById('video').paused"), timeout=12)
        report(playing, 'and starts by itself once both have loaded')
        denied = await guest.evaluate(f"""fetch('/api/links', {{ method: 'POST', headers: {{ 'Content-Type': 'application/json', 'X-Room-Id': '{urls['movie']['id'] if 'id' in urls['movie'] else ''}', 'X-Role': 'guest', 'X-Token': 'x' }}, body: JSON.stringify({{ url: 'http://example.com/a.m3u8' }}) }}).then(r => r.status)""")
        report(denied in (401, 403), 'the guest can’t add links', f'{denied}')
        # Nothing playing: the host can still share its screen, and scan from the room.
        our = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        our.on('pageerror', lambda e: errs.append(str(e)))
        scans = []
        our.on('request', lambda r: scans.append(r.url) if '/api/library/scan' in r.url else None)
        await our.goto(urls['our']['host']); await asyncio.sleep(1.5)
        report(await our.is_visible('#coverShare'), 'with nothing playing, the cover offers Share your screen (reported)')
        await our.click('#coverShare'); await asyncio.sleep(0.3)
        report(await our.is_visible('#shareSheet'), 'and it opens the share sheet straight away')
        await our.click('#shareClose')
        await our.click('#tabLibrary'); await asyncio.sleep(0.3)
        await our.click('#libScan'); await asyncio.sleep(1.0)
        osd = await our.text_content('#osd')
        report(scans and 'new files' in osd, 'Scan for new files works from the room’s library', repr(osd[-60:]))
        # Previous / next episode and Stop, by the title (reported).
        sh = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        sg = await (await b.new_context()).new_page()
        for pg in (sh, sg): pg.on('pageerror', lambda e: errs.append(str(e)))
        await sh.goto(urls['show']['host']); await sg.goto(urls['show']['guest']); await asyncio.sleep(2)
        vis = await sh.evaluate("({ box: !document.getElementById('titleActions').hidden, prev: !document.getElementById('prevEpBtn').hidden, next: !document.getElementById('nextEpBtn').hidden })")
        report(vis == {'box': True, 'prev': False, 'next': True}, 'on episode 1 the host sees Next episode (no Previous) by the title', f'{vis}')
        report(not await sg.is_visible('#titleActions'), 'the guest doesn’t get these controls')
        await sh.click('#nextEpBtn')
        ok = await wait_for(lambda: sg.evaluate("document.getElementById('videoTitle').textContent === 'Episode 2'"))
        await asyncio.sleep(0.5)
        report(ok and await sh.is_visible('#prevEpBtn'), 'Next episode moves both to episode 2; Previous appears')
        await sh.click('#prevEpBtn')
        ok = await wait_for(lambda: sg.evaluate("document.getElementById('videoTitle').textContent === 'Episode 1'"))
        report(ok, 'Previous episode moves both back')
        await sh.click('#stopNowBtn')
        ok = await wait_for(lambda: sg.evaluate("document.getElementById('player').dataset.phase === 'empty'"))
        hok = await wait_for(lambda: sh.evaluate("document.getElementById('player').dataset.phase === 'empty'"))
        report(ok and hok, 'Stop playing leaves the room with nothing playing, on both screens')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
