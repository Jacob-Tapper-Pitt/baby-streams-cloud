# Wait for each other (spec 8.12.1) in real browsers: the guest's video is
# held up after the host jumps ahead; the host waits, then both continue together.
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
S = "() => { const v = document.getElementById('video'); return { t: v.currentTime, now: Date.now(), paused: v.paused }; }"
async def gap(h, g):
    a, b = await asyncio.gather(h.evaluate(S), g.evaluate(S))
    T = max(a['now'], b['now'])
    return (b['t'] + (0 if b['paused'] else (T - b['now']) / 1000)) - (a['t'] + (0 if a['paused'] else (T - a['now']) / 1000)), a, b
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await br.new_context()).new_page()
        gctx = await br.new_context()
        guest = await gctx.new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        slow = {'on': False}
        async def maybe_slow(route):
            if slow['on']: await asyncio.sleep(7)
            await route.continue_()
        await gctx.route('**/api/video/**', maybe_slow)
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#settingsBtn'); await host.click('#setWait'); await asyncio.sleep(0.4); await host.click('#settingsClose')
        await host.click('#playBtn'); await asyncio.sleep(3)
        slow['on'] = True
        # A jump far ahead, past anything the guest has downloaded, so it
        # really has to wait for the (held up) network.
        gbuf = await guest.evaluate("(() => { const b = document.getElementById('video').buffered; return b.length ? b.end(b.length - 1) : 0; })()")
        target = min(280, max(gbuf + 30, 200))
        await host.evaluate(f"document.getElementById('video').currentTime = {target}")
        t0 = time.time(); held = False
        while time.time() - t0 < 9:
            held = await host.evaluate("!!document.querySelector('.hold-note') && document.getElementById('video').paused")
            if held: break
            await asyncio.sleep(0.2)
        report(held, 'when the guest’s video stalls for over 3 s, the host pauses and says so', f'after {time.time() - t0:.1f}s (guest had {gbuf:.0f}s, jump to {target:.0f}s)')
        gnote = await guest.evaluate("(document.querySelector('.hold-note') || {}).textContent || ''")
        report('在等你' in gnote, 'the guest is told the host is waiting', repr(gnote))
        slow['on'] = False
        t1 = time.time(); resumed = False
        while time.time() - t1 < 15:
            resumed = await host.evaluate("!document.getElementById('video').paused && !document.querySelector('.hold-note')")
            if resumed: break
            await asyncio.sleep(0.2)
        report(resumed, 'once the guest has loaded enough, both continue', f'after {time.time() - t1:.1f}s')
        await asyncio.sleep(2.5)
        d, a, b = await gap(host, guest)
        report(abs(d) < 0.2 and not b['paused'], 'together, on the same frame', f'gap={d:.3f}s host={a["t"]:.1f}')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await br.close()
asyncio.run(main())
