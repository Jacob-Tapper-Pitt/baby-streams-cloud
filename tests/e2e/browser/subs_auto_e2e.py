# Subtitles (D-100–D-102): links given with a stream, the per-person
# defaults, machine-translated Chinese, Netflix-style size.
# Run with E2E_ALLOW_PRIVATE_SUBS=1.
import asyncio, json, os, urllib.request
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def call(path, body=None, headers=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json', **(headers or {})})
    return json.loads(urllib.request.urlopen(req).read())
async def wait_for(fn, timeout=10):
    import time
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.2)
    return await fn()
async def main():
    os.makedirs('/tmp/e2e/videos/upstream', exist_ok=True)
    cues = ''.join(f"\n\n{i+1}\n00:00:{i*3:02d}.000 --> 00:00:{i*3+2:02d}.500\nHello number {i+1}" for i in range(18))
    open('/tmp/e2e/videos/upstream/english.vtt', 'w').write('WEBVTT' + cues + '\n')
    token = call('/api/auth/login', {'password': 'test'})['token']
    link = call('/api/links', {'url': BASE + '/upstream/movie.mp4', 'title': 'Linked film', 'subtitles': [BASE + '/upstream/english.vtt', BASE + '/upstream/missing.vtt']}, {'X-Host-Session': token})
    report(link['ok'] and [s['ok'] for s in link['subtitles']] == [True, False], 'subtitle links given with a stream are fetched; a bad one is reported', f"{link.get('subtitles')}")
    room = call('/api/test/room', {'videoId': link['link']['id']})
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context()).new_page(); guest = await (await b.new_context(locale='zh-CN')).new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(room['host']); await asyncio.sleep(1.5)
        # The manual button is tested with the automatic search off (Settings → Room).
        await host.click('#settingsBtn'); await asyncio.sleep(0.3)
        if await host.is_checked('#setAutoSubs'): await host.click('#setAutoSubs')
        await host.click('#settingsClose'); await asyncio.sleep(0.5)
        await guest.goto(room['guest']); await asyncio.sleep(2.5)
        await host.click('#playBtn'); await asyncio.sleep(2)
        g = await wait_for(lambda: guest.evaluate("document.getElementById('subPrimary').textContent"))
        h = await host.evaluate("document.getElementById('subPrimary').textContent")
        report(g and 'Hello' in g, 'the guest gets English subtitles when there are no Chinese ones', repr(g))
        report(not h, 'the host gets none (one audio track, most likely English)', repr(h))
        await guest.mouse.move(300, 200); await guest.mouse.move(320, 220); await asyncio.sleep(0.3)  # controls come back
        await guest.click('#ccBtn'); await asyncio.sleep(0.4)
        report(await guest.is_visible('#subsTranslate'), 'with English but no Chinese subtitles, the guest is offered a machine translation')
        await guest.click('#subsTranslate')
        ai = os.environ.get('E2E_FAKE_LLM') == '1'
        mark = '[AI]' if ai else '[zh'
        zh = await wait_for(lambda: guest.evaluate(f"(document.getElementById('subPrimary').textContent || '').includes({json.dumps(mark)})"), timeout=20)
        report(zh, f"the Chinese track appears{' (AI-translated)' if ai else ''}, and the guest switches to it by themselves", repr(await guest.evaluate("document.getElementById('subPrimary').textContent")))
        if ai:
            lbl = await guest.evaluate("[...document.querySelectorAll('#trackList .track')].map(li => li.textContent).join(' | ')")
            report('AI 翻译' in lbl, 'labelled as AI-translated', lbl[:80])
        await guest.click('#subsClose')
        fs = await guest.evaluate("(() => { const l = document.getElementById('subLayer'); const v = document.getElementById('video'); return [parseFloat(getComputedStyle(l).fontSize), v.getBoundingClientRect().height]; })()")
        report(abs(fs[0] - min(46, max(14, fs[1] * 0.05))) < 2, 'Netflix-style size: about 5% of the picture’s height', f'font {fs[0]:.1f}px for a {fs[1]:.0f}px picture')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
