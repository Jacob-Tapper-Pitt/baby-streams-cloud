# Run with E2E_LIBRARY_OFFLINE=1. After a restart Jellyfin takes a while to
# start: a room on a library title must wait with an explanation and then
# play by itself, never claim the video was removed.
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
H264 = "if (window.MediaSource) { const o = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (t) => /avc1|mp4a/.test(t) || o(t); }"
async def main():
    await asyncio.sleep(1.0)  # let the harness finish attaching the (held back) library
    post('/api/test/remember-title', {'id': 'jf-aaa111', 'title': 'Spirited Away'})
    room = post('/api/test/room', {'videoId': 'jf-aaa111'})
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context()).new_page()
        guest = await (await b.new_context(locale='zh-CN')).new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(room['host']); await guest.goto(room['guest']); await asyncio.sleep(1.5)
        hp = await host.get_attribute('#player', 'data-phase'); gp = await guest.get_attribute('#player', 'data-phase')
        ht = await host.text_content('#coverTitle'); gs = await guest.text_content('#coverSub')
        title = await guest.text_content('#videoTitle')
        report(hp == gp == 'pending' and 'library ready' in ht and 'Spirited Away' in gs, 'while the library starts, both wait with an explanation', f'{hp}/{gp} {ht!r} {gs!r}')
        report(title == 'Spirited Away', 'the title is already known (from the cache)', repr(title))
        await guest.screenshot(path='/tmp/e2e/33-pending-guest.png')
        post('/api/test/library-online')
        t0 = time.time()
        # The sandbox's Chromium has no hls.js (it's installed with the Docker
        # image), so "started the HLS engine" is the furthest it can get: the
        # player leaves the waiting state and reaches the engine, whose
        # can't-play message proves it tried. On the host's machine it plays.
        async def started(pg):
            ph = await pg.get_attribute('#player', 'data-phase')
            return ph == 'watching' or (ph == 'error' and await pg.evaluate("document.getElementById('coverSub').textContent === I18N.t('err_hls_unsupported')"))
        ok = False
        while time.time() - t0 < 8:
            ok = await started(guest) and await started(host)
            if ok: break
            await asyncio.sleep(0.1)
        report(ok, 'when it comes online, both start the library stream by themselves (HLS engine reached)', f'{time.time() - t0:.1f}s')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
