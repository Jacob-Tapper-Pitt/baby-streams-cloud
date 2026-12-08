# A pasted link that stops working: the host pastes a fresh one, both carry on (D-134).
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body=None, headers=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json', **(headers or {})})
    return json.loads(urllib.request.urlopen(req).read())
async def wait_for(fn, timeout=12.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.3)
    return await fn()
async def main():
    await asyncio.sleep(1)
    S = {'X-Host-Session': post('/api/auth/login', {'password': 'test'})['token']}
    link = post('/api/links', {'url': BASE + '/upstream/movie.mp4', 'title': 'Test film'}, S)
    lid = link.get('link', link).get('id') or link.get('id')
    room = post('/api/test/room', {'videoId': lid})
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(locale='zh-CN')).new_page()
        osds = []
        await guest.expose_function('__osd', lambda t: osds.append(t))
        await guest.add_init_script("new MutationObserver(() => { const o = document.getElementById('osd'); if (o) window.__osd(o.textContent); }).observe(document, { subtree: true, childList: true, characterData: true })")
        await host.goto(room['host']); await guest.goto(room['guest']); await asyncio.sleep(2.5)
        await wait_for(lambda: host.evaluate("document.getElementById('video').readyState >= 1"), timeout=15)
        await host.evaluate("document.getElementById('playBtn').click()"); await asyncio.sleep(3)
        post('/api/test/upstream-refuse')  # the stream's server starts refusing
        # Jump ahead, so new pieces must be fetched.
        await host.evaluate("(() => { const v = document.getElementById('video'); v.currentTime = Math.min(v.duration - 3, v.currentTime + 120); })()")
        shown = await wait_for(lambda: host.evaluate("!document.getElementById('linkExpired').hidden"), timeout=15)
        report(shown, 'the host is told the link stopped working, with a box for a fresh one')
        report(any('过期' in o for o in osds), 'the guest is told the host is fixing it', f'{[o for o in osds if "过期" in o][:1]}')
        before = await host.evaluate("document.getElementById('video').currentTime")
        await host.fill('#linkExpiredUrl', BASE + '/upstream-fresh/movie.mp4'); await host.click('#linkExpiredForm button')
        gone = await wait_for(lambda: host.evaluate("document.getElementById('linkExpired').hidden"), timeout=10)
        await asyncio.sleep(1.5)
        if await host.evaluate("document.getElementById('video').paused"): await host.evaluate("document.getElementById('playBtn').click()")
        ok = await wait_for(lambda: guest.evaluate(f"(() => {{ const v = document.getElementById('video'); return !v.paused && Math.abs(v.currentTime - {before}) < 6; }})()"), timeout=15)
        hp = await host.evaluate("document.getElementById('video').currentTime"); gp = await guest.evaluate("document.getElementById('video').currentTime")
        report(gone and ok, 'with the fresh address, both carry on from the same spot', f'before {before:.1f} → host {hp:.1f}, guest {gp:.1f}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
