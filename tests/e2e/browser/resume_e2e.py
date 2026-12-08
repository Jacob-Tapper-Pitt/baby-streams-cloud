# Back from the background to a new episode (reported: buffered forever) (D-129).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=15.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.3)
    return await fn()
HIDE = "(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => %s }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => %s }); document.dispatchEvent(new Event('visibilitychange')); })()"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        gctx = await b.new_context(viewport={'width': 390, 'height': 760}, is_mobile=True, has_touch=True)
        guest = await gctx.new_page()
        # A phone's dead-but-open connection: while "minimised", the
        # connection's requests (WebSocket or long-polling) never get an
        # answer and never fail. After coming back, new requests work, but
        # the old connection stays dead, as on a phone.
        state = {'dead': False, 'held': []}
        async def relay(ws):
            c = {'dead': False}
            state.setdefault('ws', []).append(c)
            server = ws.connect_to_server()
            ws.on_message(lambda m: None if c['dead'] else server.send(m))
            server.on_message(lambda m: None if c['dead'] else ws.send(m))
        await guest.route_web_socket(lambda url: '/fake-ws' in url, relay)
        sid_dead = set()
        async def poll(route):
            u = route.request.url
            sid = u.split('sid=')[1].split('&')[0] if 'sid=' in u else None
            if state['dead'] and sid: sid_dead.add(sid)
            if sid in sid_dead: state['held'].append(route); return  # never answered
            await route.continue_()
        await guest.route('**/socket.io/**', poll)
        await host.goto(urls['show']['host']); await guest.goto(urls['show']['guest']); await asyncio.sleep(2)
        await host.mouse.move(400, 300); await host.click('#playBtn'); await asyncio.sleep(3)
        report(await guest.evaluate("!document.getElementById('video').paused"), 'the guest is watching episode 1')
        # Minimised: hidden, and the phone drops the network.
        await guest.evaluate(HIDE % ('true', "'hidden'"))
        state['dead'] = True
        for c in state.get('ws', []): c['dead'] = True
        await asyncio.sleep(2)
        # Meanwhile the host moves on to episode 2, and it plays.
        await host.mouse.move(400, 300); await host.click('#nextEpBtn')
        await wait_for(lambda: host.evaluate("document.getElementById('videoTitle').textContent === 'Episode 2' && !document.getElementById('video').paused"), timeout=15)
        await asyncio.sleep(6)
        report(await guest.evaluate("document.getElementById('videoTitle').textContent") == 'Episode 1', 'while minimised, nothing reaches the guest (the connection is dead)')
        # Back to the app.
        state['dead'] = False  # new connections work again; the old one stays dead
        t0 = time.time()
        await guest.evaluate(HIDE % ('false', "'visible'"))
        ok = await wait_for(lambda: guest.evaluate("document.getElementById('videoTitle').textContent === 'Episode 2' && !document.getElementById('video').paused && document.getElementById('video').currentTime > 0.5"), timeout=20)
        took = time.time() - t0
        report(ok, 'back in the app: on episode 2 and playing, without a refresh', f'{took:.1f} s')
        await asyncio.sleep(3)
        hp = await host.evaluate("document.getElementById('video').currentTime"); gp = await guest.evaluate("document.getElementById('video').currentTime")
        report(abs(hp - gp) < 1.5, 'and in sync with the host', f'host {hp:.1f} guest {gp:.1f}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
