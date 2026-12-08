# Chat (spec 12.1–12.2, 12.5): moment links, replies, "Seen", voice messages
# (recorded with Chromium's fake microphone), ducking, and nothing left on
# disk after both people leave. Run with E2E_VOICE_GRACE_MS=500.
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def get(path): return json.loads(urllib.request.urlopen(BASE + path).read())
async def wait_for(fn, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.1)
    return await fn()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
        errs = []
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone'])
        gctx = await b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone'], locale='zh-CN')
        host = await hctx.new_page(); guest = await gctx.new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#playBtn'); await asyncio.sleep(5)

        # 1. Moment links.
        await host.fill('#chatInput', 'look at this'); await host.press('#chatInput', 'Enter')
        chip = await wait_for(lambda: guest.evaluate("(() => { const b = document.querySelector('#chatList .msg:not(.mine) .msg-moment'); return b && { text: b.textContent, disabled: b.disabled }; })()"))
        report(chip and chip['text'].startswith('0:0'), 'a message carries the moment it was sent', f'{chip}')
        report(chip and chip['disabled'], 'the guest without control sees it but can’t jump')
        await asyncio.sleep(4)
        await host.click('#chatList .msg.mine .msg-moment'); await asyncio.sleep(5)  # spec 8.15: settled 5 s after a seek
        # Both readings projected onto the same instant, as in sync_e2e.py.
        S = "() => { const v = document.getElementById('video'); return { t: v.currentTime, now: Date.now(), paused: v.paused }; }"
        a, g = await asyncio.gather(host.evaluate(S), guest.evaluate(S))
        T = max(a['now'], g['now'])
        hpos = a['t'] + (0 if a['paused'] else (T - a['now']) / 1000)
        gpos = g['t'] + (0 if g['paused'] else (T - g['now']) / 1000)
        report(abs(hpos - gpos) < 0.15 and hpos < 12, 'the host jumps back to the moment, and the guest follows', f'host={hpos:.2f} guest={gpos:.2f}')

        # 2. Reply with a quote.
        await guest.hover('#chatList .msg:not(.mine) .msg-bubble'); await guest.click('#chatList .msg:not(.mine) .msg-reply-btn')
        bar = await guest.is_visible('#replyBar')
        await guest.fill('#chatInput', '真的！'); await guest.press('#chatInput', 'Enter')
        quote = await wait_for(lambda: host.evaluate("(() => { const q = document.querySelector('#chatList .msg:not(.mine) .msg-quote'); return q && q.textContent; })()"))
        report(bar and quote and 'look at this' in quote, 'a reply shows the quoted message', repr(quote))
        report(not await guest.is_visible('#replyBar'), 'the reply bar closes after sending')

        # 3. Seen: the host's chat is on screen, so the guest's message is seen.
        seen = await wait_for(lambda: guest.evaluate("(() => { const s = document.querySelector('#chatList .msg.mine .msg-seen'); return s && s.textContent; })()"), timeout=4)
        report(seen == '已读', 'the guest sees “Seen” once the host’s chat showed the message', repr(seen))

        # 4. Voice message: click to record (desktop), Send.
        await guest.click('#micBtn'); await asyncio.sleep(0.4)
        recording = await guest.is_visible('#recBar')
        await asyncio.sleep(1.8)
        await guest.click('#recSend')
        voice = await wait_for(lambda: host.evaluate("(() => { const v = document.querySelector('#chatList .msg:not(.mine) .voice-msg'); return v && v.querySelector('.voice-len').textContent; })()"), timeout=8)
        report(recording and voice in ('0:01', '0:02', '0:03'), 'a voice message arrives with its length', repr(voice))
        files = get('/api/test/voice-files')['files']
        report(files == 1, 'the clip is stored once on the server', f'files={files}')
        vol0 = await host.evaluate("document.getElementById('video').volume")
        await host.click('#chatList .msg:not(.mine) .voice-play')
        ducked = await wait_for(lambda: host.evaluate("document.getElementById('video').volume < 0.5"), timeout=4)
        await asyncio.sleep(3)
        restored = await host.evaluate("document.getElementById('video').volume")
        report(ducked and abs(restored - vol0) < 0.01, 'the movie dips while it plays and comes back after', f'before={vol0} after={restored}')
        bad = await host.evaluate("fetch('/api/voice/AAAAAAAAAAAAAAAA').then(r => r.status)")
        report(bad == 404, 'voice clips need the room’s signed token')

        # 5. A photo: shrunk in the browser to ≤ 1600 px and ≤ 500 KB, re-encoded as JPEG.
        import subprocess
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=2400x1800', '-frames:v', '1', '/tmp/e2e/big.png'], check=True)
        await guest.set_input_files('#photoInput', '/tmp/e2e/big.png')
        pic = await wait_for(lambda: host.evaluate("(() => { const i = document.querySelector('#chatList .msg:not(.mine) .msg-photo'); return i && i.complete && i.naturalWidth > 0 && { w: i.naturalWidth, h: i.naturalHeight, src: i.src }; })()"), timeout=8)
        report(pic and pic['w'] == 1600 and pic['h'] == 1200, 'a photo arrives, resized to 1600 px', f'{pic and (pic["w"], pic["h"])}')
        if pic:
            meta = await host.evaluate(f"fetch({json.dumps(pic['src'])}).then(async r => [r.headers.get('content-type'), (await r.arrayBuffer()).byteLength])")
            report(meta[0] == 'image/jpeg' and meta[1] <= 500 * 1024, 'as a JPEG of at most 500 KB', f'{meta}')
            await host.click('#chatList .msg:not(.mine) .msg-photo'); await asyncio.sleep(0.3)
            report(await host.is_visible('#lightbox'), 'tapping it opens it full screen')
            await host.click('#lightbox')
        files = get('/api/test/voice-files')
        report(files['photos'] == 1, 'the photo is stored once', f'{files}')

        # 6. Everyone leaves: nothing left on disk.
        await host.close(); await guest.close(); await asyncio.sleep(2.0)
        files = get('/api/test/voice-files')
        report(files['files'] == 0 and files['photos'] == 0, 'after both leave, no voice message or photo remains on disk', f'{files}')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
