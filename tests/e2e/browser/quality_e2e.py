# Run with E2E_HLS_STUB=1. Adaptive quality wiring (spec 7.8): the guest's
# library stream asks for a quality level; the host on the server's own
# machine gets full quality; choosing a level reloads the guest's stream at
# the same spot, keeps sync, and the host can see it.
import asyncio, json, urllib.request
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
async def pos(pg): return await pg.evaluate("document.getElementById('video').currentTime")
async def main():
    await asyncio.sleep(1.0)
    room = post('/api/test/room', {'videoId': 'jf-aaa111'})
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context()).new_page()
        guest = await (await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)).new_page()
        for pg in (host, guest):
            pg.on('pageerror', lambda e: errs.append(str(e)))
            # The sandbox's Chromium has no H.264, so it would (rightly) skip
            # hls.js; pretend it can, so the stand-in is used.
            await pg.add_init_script("if (window.MediaSource) { const o = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (t) => /avc1|mp4a/.test(t) || o(t); }")
        await host.goto(room['host']); await guest.goto(room['guest']); await asyncio.sleep(5)  # the join probe has run
        gl = await guest.evaluate('window.__hlsLoads || []')
        report(gl and len(gl) == 1 and 'q=L4' in gl[0], 'first visit on a fast connection: measured before the first load, so it starts at 1080p with nothing to switch (D-123)', f'{[l[-12:] for l in gl]}')
        hl = await host.evaluate('window.__hlsLoads || []')
        report(gl and '&warm=' not in gl[0] and 'commit=1' not in gl[0], 'the first load is a plain start (no switch during the first start)', gl[0][-40:] if gl else gl)
        report(hl and 'q=' not in hl[-1], 'the host on the server’s own machine gets full quality', hl[-1][-30:] if hl else hl)
        badge = await guest.text_content('#qualityBtn')
        report(await guest.is_visible('#qualityBtn') and badge == '720p', 'the guest sees a quality badge', repr(badge))
        report(not await host.is_visible('#qualityBtn'), 'the local host has no badge')
        await host.evaluate("document.getElementById('playBtn').click()"); await asyncio.sleep(4)
        before = await pos(guest) - await pos(host)
        await guest.tap('#gestureLayer'); await asyncio.sleep(0.4)  # phone controls auto-hide; a tap shows them
        await guest.click('#qualityBtn'); await asyncio.sleep(0.3)
        await guest.evaluate("window.__frozen = 0; new MutationObserver(() => { if (!document.getElementById('freezeFrame').hidden) window.__frozen++; }).observe(document.getElementById('freezeFrame'), { attributes: true })")
        chips = await guest.evaluate("[...document.querySelectorAll('#qualityChips .chip span')].map(s => s.textContent)")
        report(chips[1:] == ['1080p', '720p', '480p', '360p'] and chips[0].startswith(('Auto', '自动')), 'the menu lists Auto and every quality up to the source, like YouTube', f'{chips}')
        await guest.click('#qualityChips [data-quality="L2"]'); await asyncio.sleep(0.3)
        await guest.click('#settingsClose')
        await asyncio.sleep(4)
        gl2 = await guest.evaluate('window.__hlsLoads')
        after = await pos(guest) - await pos(host)
        report('commit=1' in gl2[-1], 'the switch loads the warmed stream (warm first, then commit: seamless)', gl2[-1][-30:])
        report('q=L2' in gl2[-1] and len(gl2) == len(gl) + 1, 'choosing 480p reloads the guest’s stream at that level', gl2[-1][-20:])
        report(abs(after) < 0.3 and not await host.evaluate("document.getElementById('video').paused"), 'the guest lands back in sync; the host never stopped', f'gap before={before:.3f}s after={after:.3f}s')
        report(len(await host.evaluate('window.__hlsLoads')) == len(hl), 'the host’s stream was not touched')
        frozen = await guest.evaluate('window.__frozen')
        still = await guest.evaluate("document.getElementById('freezeFrame').hidden")
        report(frozen >= 1 and still, 'the last picture was held during the switch, then released', f'held {frozen}x, released={still}')
        await host.keyboard.press('i'); await asyncio.sleep(1.2)
        stats = await host.text_content('#statsText')
        report('guest 480p' in stats, 'the host’s stats show the guest’s quality', [l for l in stats.split('\n') if 'quality' in l])
        await guest.reload(); await asyncio.sleep(2.5)
        gl3 = await guest.evaluate('window.__hlsLoads')
        report('q=L2' in gl3[-1], 'a chosen quality is remembered after a reload', gl3[-1][-20:])
        # Connection probe: a slow link (the probe download takes ~4.5 s for
        # 1.5 MB, about 2.7 Mbps) makes Auto step down from 720p straight away.
        sctx = await b.new_context()
        slow = await sctx.new_page()
        await slow.add_init_script("if (window.MediaSource) { const o = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (t) => /avc1|mp4a/.test(t) || o(t); }")
        async def slow_blob(route):
            await asyncio.sleep(4.5); await route.continue_()
        await sctx.route('**/api/check/blob**', slow_blob)
        room2 = post('/api/test/room', {'videoId': 'jf-aaa111'})
        await slow.goto(room2['guest']); await asyncio.sleep(9)
        loads = await slow.evaluate('window.__hlsLoads || []')
        report(len(loads) >= 2 and 'q=L3' in loads[0] and 'q=L2' in loads[-1], 'a slow connection, found by the join probe, steps Auto down at once', f'{[l[-5:] for l in loads]}')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
