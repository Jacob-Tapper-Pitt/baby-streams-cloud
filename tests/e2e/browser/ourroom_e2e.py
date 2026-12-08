# Our room on the watch page (spec 13.2–13.6): opens with nothing playing,
# the host picks from the in-room library, the guest follows; watchlist and
# requests both ways (13.7: a request reaches the host within 1 s); what the
# guest may browse; the next-episode countdown; stopping; replacing the link.
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
async def phase(pg): return await pg.get_attribute('#player', 'data-phase')
async def wait_for(fn, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.1)
    return await fn()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800})
        host = await hctx.new_page()
        gctx = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, locale='zh-CN')
        guest = await gctx.new_page()
        for pg in (host, guest):
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        session = post('/api/auth/login', {'password': 'test'})['token']
        await host.goto(BASE + '/')
        await host.evaluate(f"localStorage.setItem('bs.hostSession', JSON.stringify('{session}'))")

        # 1. Nothing playing.
        await host.goto(urls['our']['host']); await guest.goto(urls['our']['guest'])
        await asyncio.sleep(1.5)
        hp, gp = await phase(host), await phase(guest)
        htitle, gtitle = await host.text_content('#coverTitle'), await guest.text_content('#coverTitle')
        lib_selected = await host.get_attribute('#tabLibrary', 'aria-selected')
        report(hp == gp == 'empty' and 'Pick something' in htitle and '还没有开始播放' in gtitle, 'Our room opens with nothing playing, explained to each in their language', f'{hp}/{gp} {htitle!r} {gtitle!r}')
        report(lib_selected == 'true', 'the host lands on the library tab')
        await host.screenshot(path='/tmp/e2e/30-our-empty-host.png'); await guest.screenshot(path='/tmp/e2e/31-our-empty-guest.png')

        # 2. Host picks from the in-room library; both load it.
        await wait_for(lambda: host.locator('#libList .lib-title').count())
        names = await host.locator('#libList .lib-title').all_text_contents()
        report('Home Alone' in names and 'Spirited Away' in names, 'the in-room library lists the titles', f'{len(names)} {names[:4]}')
        await host.click('#libList .lib-main:has-text("Home Alone")')
        await host.wait_for_selector('#titleSheet:not([hidden])', timeout=3000)
        sheet_title = await host.text_content('#tsTitle')
        report(sheet_title == 'Home Alone' and await host.is_visible('#tsPlay') and await host.is_visible('#tsHide'), 'tapping a title opens its page with the host’s actions', repr(sheet_title))
        await host.click('#tsPlay')
        ok = await wait_for(lambda: guest.evaluate("document.getElementById('player').dataset.phase === 'watching' && document.getElementById('videoTitle').textContent === 'Home Alone'"))
        report(ok, 'Watch together now loads it for both')
        started = await wait_for(lambda: host.evaluate("!document.getElementById('video').paused"), timeout=12)
        report(started, 'and starts by itself once both have loaded')
        await asyncio.sleep(3)
        gap = await guest.evaluate("document.getElementById('video').currentTime") - await host.evaluate("document.getElementById('video').currentTime")
        report(abs(gap) < 0.3, 'and they play in sync', f'gap={gap:.3f}s')

        # 3. Watchlist: a guest request reaches the host within a second.
        await guest.click('#tabNext')
        await guest.fill('#requestInput', '想看：千与千寻')
        t0 = time.time()
        await guest.press('#requestInput', 'Enter')
        await host.wait_for_selector('#watchList .watch-title:has-text("千与千寻")', state='attached', timeout=3000)
        dt = time.time() - t0
        badge = await host.is_visible('#tabNextBadge')
        report(dt < 1.0, 'a guest request appears on the host’s watchlist within 1 s', f'{dt:.2f}s')
        report(badge, 'with a badge on the host’s Up next tab')
        await host.click('#libList .lib-item:has-text("Spirited Away") .lib-add')
        await guest.wait_for_selector('#watchList .watch-title:has-text("Spirited Away")', timeout=3000)
        report(True, 'a title the host adds shows up for the guest')
        await host.click('#tabNext'); await asyncio.sleep(0.3)
        await host.click('#watchList .watch-item:has-text("Spirited Away") [aria-label="Move up"]'); await asyncio.sleep(0.5)
        order = await guest.locator('#watchList .watch-title').all_text_contents()
        report(order[0] == 'Spirited Away', 'the host can reorder; the guest sees the new order', f'{order}')
        can_remove_host_item = await guest.locator('#watchList .watch-item:has-text("Spirited Away") [aria-label="移除"]').count()
        report(can_remove_host_item == 0, 'the guest can’t remove what the host added')

        # 4. What the guest may browse.
        await guest.click('#tabLibrary'); await asyncio.sleep(0.8)
        heading = await guest.text_content('#libAllHeading')
        gnames = await guest.locator('#libList .lib-title').all_text_contents()
        report(heading == '一起看过的' and gnames == ['Home Alone'], 'by default the guest sees only what you watched together', f'{heading} {gnames}')
        await host.click('#settingsBtn'); await host.click('#setGuestBrowse'); await asyncio.sleep(0.6)
        await host.click('#settingsClose')
        gnames2 = await wait_for(lambda: guest.evaluate("[...document.querySelectorAll('#libList .lib-title')].length > 2 && [...document.querySelectorAll('#libList .lib-title')].map(e => e.textContent)"))
        report(gnames2 and 'Spirited Away' in gnames2, 'with browsing allowed, the guest sees everything', f'{gnames2}')
        await host.click('#tabLibrary'); await asyncio.sleep(0.5)
        await host.click('#libList .lib-main:has-text("Spirited Away")')
        await host.wait_for_selector('#tsHide', timeout=3000)
        await host.click('#tsHide'); await asyncio.sleep(0.6)
        badge = await host.evaluate("[...document.querySelectorAll('#tsBadges .ts-badge')].map(b => b.textContent)")
        await host.click('#tsClose')
        gone = await wait_for(lambda: guest.evaluate("![...document.querySelectorAll('#libList .lib-title')].some(e => e.textContent === 'Spirited Away')"))
        report(gone and 'Hidden from guest' in badge, 'Hide from guest removes it from the guest’s library right away', f'{badge}')
        await guest.click('#libList .lib-main:has-text("Some Show")')
        await guest.wait_for_selector('#tsRequest', timeout=3000)
        report(not await guest.is_visible('#tsHide') and not await guest.is_visible('#tsPlay'), 'the guest’s title page offers Request, not host actions')
        await guest.click('#tsRequest'); await asyncio.sleep(0.6)
        reqs = await host.locator('#watchList .watch-title').all_text_contents()
        report(any('Some Show' in r for r in reqs), 'tapping a title as guest requests it', f'{reqs}')

        # 5. Next episode countdown, on both screens; then autoplay.
        await host.click('#tabNext')
        await host.click('#tabLibrary'); await asyncio.sleep(0.3)
        await host.fill('#libSearch', 'The Show'); await asyncio.sleep(0.2)
        rows = await host.locator('#libList .lib-title').all_text_contents()
        report(rows == ['The Show'], 'a show is one entry in the library, not one per episode', f'{rows}')
        await host.click('#libList .lib-main:has-text("The Show")')
        await host.wait_for_selector('#tsPlay', timeout=3000)
        eps = await host.locator('#tsEpisodes .ep').count()
        report(eps == 3, 'a show’s title page lists its episodes', f'{eps}')
        await host.click('#tsPlay')
        await wait_for(lambda: guest.evaluate("document.getElementById('videoTitle').textContent === 'Episode 1'"))
        # Wait for the NEW episode to be playing on the host: the previous film
        # is still playing for a moment after the switch, and a jump made then
        # lands on the wrong video (this race made the test fail intermittently).
        await wait_for(lambda: host.evaluate("(() => { const v = document.getElementById('video'); return document.getElementById('videoTitle').textContent === 'Episode 1' && /show-ep01/.test(v.currentSrc) && !v.paused && v.currentTime < 30; })()"), timeout=12)
        await host.evaluate("document.getElementById('video').currentTime = 296"); await asyncio.sleep(0.5)
        both = await wait_for(lambda: guest.evaluate("!document.getElementById('upnextCard').hidden") , timeout=10)
        htext = await host.text_content('#upnextText'); gtext = await guest.text_content('#upnextText')
        report(both and await host.is_visible('#upnextCard'), 'at the end, the next-episode countdown shows on both screens', f'{htext!r} / {gtext!r}')
        await host.screenshot(path='/tmp/e2e/32-upnext-host.png')
        nxt = await wait_for(lambda: guest.evaluate("document.getElementById('videoTitle').textContent === 'Episode 2' && !document.getElementById('video').paused"), timeout=16)
        report(nxt, 'after 10 s the next episode starts for both')
        await asyncio.sleep(2)
        gap = await guest.evaluate("document.getElementById('video').currentTime") - await host.evaluate("document.getElementById('video').currentTime")
        report(abs(gap) < 0.3, 'in sync', f'gap={gap:.3f}s')

        # 6. Stop playing: back to nothing for both.
        await host.click('#settingsBtn'); await host.click('#stopTitleBtn')
        ok = await wait_for(lambda: guest.evaluate("document.getElementById('player').dataset.phase === 'empty'"), timeout=15)
        ok = ok and await wait_for(lambda: host.evaluate("document.getElementById('player').dataset.phase === 'empty'"), timeout=6)
        report(ok, 'Stop playing returns both to nothing playing', f"host={await phase(host)} guest={await phase(guest)} title={await host.text_content('#videoTitle')!r}")

        # 7. Replace the guest link: the old one is told, and stays refused.
        old_guest = urls['our']['guest']
        await host.click('#settingsBtn'); await host.click('#resetGuestBtn'); await asyncio.sleep(1.0)
        gp = await phase(guest)
        msg = await guest.text_content('#coverTitle')
        report(gp == 'kicked' and '已被更换' in msg, 'the guest on the old link is told it was replaced', f'{gp} {msg!r}')
        await guest.goto(old_guest); await asyncio.sleep(1.5)
        sub = await guest.text_content('#coverSub')
        report('已被更换' in sub, 'opening the old link again says so (not a generic error)', repr(sub))
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
