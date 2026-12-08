# Audio tracks per person (D-100): the host gets English, the guest Mandarin,
# each can switch, and the choice is part of their own stream only.
# Run with E2E_HLS_STUB=1.
import asyncio, json, urllib.request
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())
H264 = "if (window.MediaSource) { const o = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (t) => /avc1|mp4a/.test(t) || o(t); }"
async def main():
    await asyncio.sleep(1)
    room = post('/api/test/room', {'videoId': 'jf-aaa111'})
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        hctx = await b.new_context(); gctx = await b.new_context(locale='zh-CN')
        for c in (hctx, gctx): await c.add_init_script(H264)
        host = await hctx.new_page(); guest = await gctx.new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(room['host']); await guest.goto(room['guest']); await asyncio.sleep(3)
        gl = await guest.evaluate('window.__hlsLoads || []'); hl = await host.evaluate('window.__hlsLoads || []')
        report(gl and 'audio=3' in gl[-1], 'the guest’s stream carries Mandarin (track 3)', gl[-1][-30:] if gl else gl)
        report(hl and 'audio=2' in hl[-1], 'the host’s stream carries English (track 2)', hl[-1][-30:] if hl else hl)
        await guest.click('#ccBtn'); await asyncio.sleep(0.4)
        chips = await guest.evaluate("[...document.querySelectorAll('#audioChips .chip')].map(c => c.querySelector('span').textContent + (c.getAttribute('aria-checked') === 'true' ? '*' : ''))")
        report(len(chips) == 3 and any(c.endswith('*') and '国语' in c for c in chips), 'the guest sees the audio tracks, Mandarin chosen', f'{chips}')
        await guest.click('#audioChips [data-audio="2"]'); await asyncio.sleep(1.5)
        gl2 = await guest.evaluate('window.__hlsLoads')
        hl2 = await host.evaluate('window.__hlsLoads')
        report('audio=2' in gl2[-1] and len(hl2) == len(hl), 'switching to English reloads only the guest’s own stream', gl2[-1][-20:])
        await guest.reload(); await asyncio.sleep(3)
        gl3 = await guest.evaluate('window.__hlsLoads')
        report('audio=2' in gl3[-1], 'and the choice is remembered for this title', gl3[-1][-20:])
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
