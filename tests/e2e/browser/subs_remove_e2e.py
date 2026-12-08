# Removing subtitles: they vanish for the guest at once (reported: they lingered) (D-126).
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
async def wait_for(fn, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.15)
    return await fn()
SRT = '\n\n'.join(f"{i+1}\n00:{i//60:02d}:{i%60:02d},000 --> 00:{(i+1)//60:02d}:{(i+1)%60:02d},900\n你好，这是第{i+1}句" for i in range(0, 290))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(locale='zh-CN')).new_page()
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        r = post('/api/test/add-subtitle', {'video': 'test-movie', 'text': SRT, 'name': 'film.zh.srt', 'language': 'zh'})
        await host.mouse.move(400, 300); await host.click('#playBtn')
        shown = await wait_for(lambda: guest.evaluate("document.getElementById('subPrimary').textContent"))
        report(shown and '你好' in shown, 'the guest sees the Chinese subtitles', repr(shown))
        track_id = r['tracks'][0]['id']
        # The host removes them with the real button in the subtitle menu.
        host.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await host.mouse.move(400, 300); await host.click('#ccBtn'); await asyncio.sleep(0.4)
        await host.click('#trackList .track .icon-btn.small')
        gone = await wait_for(lambda: guest.evaluate("document.getElementById('subPrimary').textContent === '' && document.getElementById('subSecondary').textContent === ''"), timeout=4)
        report(gone, 'the host removes them: gone from the guest’s screen at once')
        await asyncio.sleep(2.5)
        still = await guest.evaluate("document.getElementById('subPrimary').textContent")
        native = await guest.evaluate("Array.from(document.getElementById('video').textTracks).filter(t => t.mode !== 'disabled').length")
        report(still == '' and native == 0, 'and they stay gone (nothing redrawn, no browser subtitles left on)', f'text={still!r} native={native}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
