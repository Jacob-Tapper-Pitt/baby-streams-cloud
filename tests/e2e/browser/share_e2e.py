# Screen sharing (spec 11.2, 11.5) with a synthetic capture (an animated
# canvas and a tone): the host shares, the server makes live HLS, the guest
# is switched to it, and Stop returns both to the film where it was.
# Run with E2E_HLS_STUB=1 (the sandbox's Chromium can't decode H.264).
import asyncio, json, os, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
FAKE_CAPTURE = """
navigator.mediaDevices.getDisplayMedia = async () => {
  const c = document.createElement('canvas'); c.width = 640; c.height = 360;
  const g = c.getContext('2d'); let n = 0;
  setInterval(() => { g.fillStyle = `hsl(${(n++ * 7) % 360},70%,50%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '48px sans-serif'; g.fillText(String(n), 40, 200); }, 33);
  const stream = c.captureStream(30);
  const ac = new AudioContext(); const o = ac.createOscillator(); const d = ac.createMediaStreamDestination(); o.connect(d); o.start();
  stream.addTrack(d.stream.getAudioTracks()[0]);
  return stream;
};
"""
H264 = "if (window.MediaSource) { const o = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (t) => /avc1|mp4a/.test(t) || o(t); }"
async def wait_for(fn, timeout=10.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.2)
    return await fn()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        await host.add_init_script(FAKE_CAPTURE)
        await guest.add_init_script(H264)
        no_rtc = os.environ.get('SHARE_NO_RTC') == '1'
        if no_rtc: await guest.add_init_script("delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection;")
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#playBtn'); await asyncio.sleep(4)
        await host.click('#playBtn'); await asyncio.sleep(1)  # paused at ~4 s: where Stop should return
        before = await host.evaluate("document.getElementById('video').currentTime")
        report(await host.is_visible('#shareBtn'), 'the host has a Share screen button')
        report(not await guest.is_visible('#shareBtn'), 'the guest doesn’t')
        await host.click('#shareBtn'); await host.click('[data-preset="movie"]')
        title = await wait_for(lambda: guest.evaluate("document.getElementById('videoTitle').textContent === '对方的屏幕'"))
        report(title, 'the guest is switched to the host’s screen')
        own = await wait_for(lambda: host.evaluate("!!document.getElementById('video').srcObject && !document.getElementById('shareBar').hidden"), timeout=4)
        report(own, 'the host sees its own screen live, with the sharing bar')
        url = await wait_for(lambda: guest.evaluate("(window.__hlsLoads || []).find(u => u.includes('/live/'))"))
        report(url and '?t=' in url, 'the guest asks for the live stream with its signed token', (url or '')[-30:])
        master = await guest.evaluate(f"fetch({json.dumps(url)}).then(r => r.text())")
        report('CODECS="avc1.' in master and 'mp4a.40.2' in master, 'the guest gets a master playlist with the real codecs', master.split('STREAM-INF:')[-1][:70] if master else '')
        url = url.replace('master.m3u8', 'index.m3u8')
        info = await wait_for(lambda: guest.evaluate("""(async () => { const r = await fetch(%s); const t = await r.text(); const n = (t.match(/#EXTINF/g) || []).length; return n >= 2 && { n, pdt: /PROGRAM-DATE-TIME/.test(t), seg: t.split('\\n').find(l => l.startsWith('seg-')) }; })()""" % json.dumps(url)), timeout=20)
        report(info and info['pdt'], 'the server turns the capture into live HLS with date stamps', f'{info}')
        if info:
            base = url.split('index.m3u8')[0]
            seg = await guest.evaluate(f"fetch({json.dumps(base + info['seg'])}).then(async r => [r.status, r.headers.get('content-type'), (await r.arrayBuffer()).byteLength])")
            report(seg[0] == 200 and seg[1] == 'video/mp2t' and seg[2] > 1000, 'segments download', f'{seg}')
            denied = await guest.evaluate(f"fetch({json.dumps(base + 'index.m3u8')}).then(r => r.status)")
            report(denied == 403, 'and need the room’s token', f'{denied}')
        direct = await wait_for(lambda: guest.evaluate("(() => { const v = document.getElementById('video'); const s = v.srcObject; return !!(s && s.getVideoTracks().some(t => t.readyState === 'live')) && !v.paused; })()"), timeout=4 if no_rtc else 10)
        if no_rtc:
            report(not direct and await guest.evaluate("!document.getElementById('video').srcObject"), 'no direct connection possible: the guest stays on the HLS stream (the fallback)')
        else:
            report(direct, 'the guest switches to the direct (WebRTC) picture, well under a second behind (D-113)')
            t1 = await guest.evaluate("document.getElementById('video').currentTime"); await asyncio.sleep(1.5)
            t2 = await guest.evaluate("document.getElementById('video').currentTime")
            report(t2 > t1 + 1, 'and it plays', f'{t1:.1f} → {t2:.1f}')
            # The backup stream rests while the direct picture works (D-140).
            chunks = []
            host.on('request', lambda r: chunks.append(time.time()) if '/chunk?' in r.url else None)
            rest = await wait_for(lambda: host.evaluate("(document.getElementById('shareText').textContent || '').includes('resting')"), timeout=12)
            report(rest, 'after a few seconds of the direct picture, the backup stream rests', await host.text_content('#shareText'))
            n0 = len(chunks); await asyncio.sleep(3); n1 = len(chunks)
            report(n1 == n0, 'and nothing is sent for it meanwhile (the computer saves the work)', f'{n1 - n0} pieces in 3 s')
            gctx_old = guest.context
            await guest.close()
            back = await wait_for(lambda: host.evaluate("!(document.getElementById('shareText').textContent || '').includes('resting')"), timeout=8)
            await asyncio.sleep(2.5)
            report(back and len(chunks) > n1, 'the guest goes: the backup is back at once (ready for their return)', f'{len(chunks) - n1} pieces since')
            # They come back (the rest of the test goes on with them).
            gctx2 = await b.new_context(viewport={'width': 1280, 'height': 800})
            await gctx2.add_init_script(H264)
            guest = await gctx2.new_page()
            await guest.goto(urls['movie']['guest']); await asyncio.sleep(4)
        hidden_tl = await guest.evaluate("getComputedStyle(document.getElementById('timeline')).display === 'none'")
        report(hidden_tl, 'there is no timeline to scrub on a live screen')
        await host.click('#shareStop')
        back = await wait_for(lambda: guest.evaluate("document.getElementById('videoTitle').textContent === 'Home Alone'"))
        await asyncio.sleep(2)
        st = await asyncio.gather(host.evaluate("({t: document.getElementById('video').currentTime, p: document.getElementById('video').paused, so: !!document.getElementById('video').srcObject})"),
                                  guest.evaluate("({t: document.getElementById('video').currentTime, p: document.getElementById('video').paused})"))
        report(back and st[0]['p'] and st[1]['p'] and abs(st[0]['t'] - before) < 1 and abs(st[1]['t'] - before) < 1 and not st[0]['so'],
               'Stop sharing returns both to the film, paused where it was', f'before={before:.1f} host={st[0]} guest={st[1]}')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
