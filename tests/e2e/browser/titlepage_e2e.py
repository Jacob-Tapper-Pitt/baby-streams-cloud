# The title page's extras (spec 13.3, D-141). E2E_HLS_STUB=1 E2E_PREPARE_SOURCE=/tmp/e2e/prep-src.mkv E2E_FAKE_WHISPER=1
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
H264 = "if (window.MediaSource) { const o = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (t) => /avc1|mp4a/.test(t) || o(t); }"
async def wait_for(fn, timeout=10.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.4)
    return await fn()
async def main():
    await asyncio.sleep(1)
    room = post('/api/test/room', {'videoId': 'test-movie'})
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        hc = await b.new_context(viewport={'width': 1280, 'height': 800}); await hc.add_init_script(H264)
        host = await hc.new_page()
        await host.goto(room['host']); await asyncio.sleep(2.5)
        await host.click('#tabLibrary'); await asyncio.sleep(0.6)
        await host.click('#libList .lib-main:has-text("Spirited Away")'); await host.wait_for_selector('#tsActions button')
        meta = await host.text_content('#tsMeta')
        report('Animation' in meta and 'Fantasy' in meta, 'the title page shows its genres', repr(meta))
        acts = await host.evaluate("[...document.querySelectorAll('#tsActions button')].map(b => b.id || b.textContent)")
        report('tsPrepare' in acts, 'a library title offers Prepare for smooth playback', f'{acts}')
        await host.click('#tsPrepare')
        badge = await wait_for(lambda: host.evaluate("(() => { const t = [...document.querySelectorAll('#tsBadges .ts-badge')].map(b => b.textContent).join(' | '); return t.includes('Preparing') && t; })()"), timeout=4)
        report('Preparing' in badge, 'pressing it: a “Preparing” badge', repr(badge))
        await host.click('#tsClose'); await asyncio.sleep(0.3)
        # A title with no Chinese: Make Chinese subtitles.
        await host.click('#libList .lib-main:has-text("Home Alone")'); await host.wait_for_selector('#tsActions button')
        acts2 = await host.evaluate("[...document.querySelectorAll('#tsActions button')].map(b => b.id || b.textContent)")
        report('tsChinese' in acts2 and 'tsPrepare' not in acts2, 'a title without Chinese, with speech-to-text on, offers Make Chinese subtitles (not a library title: no Prepare)', f'{acts2}')
        await host.click('#tsChinese')
        b2 = await wait_for(lambda: host.evaluate("(() => { const t = [...document.querySelectorAll('#tsBadges .ts-badge')].map(b => b.textContent).join(' | '); return t.includes('中字') && t; })()"), timeout=4)
        report('中字' in b2, 'pressing it: the 中字 badge shows they’re being made', repr(b2))
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
