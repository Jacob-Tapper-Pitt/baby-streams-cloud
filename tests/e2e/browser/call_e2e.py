# Talk while watching (D-111): a real WebRTC call between two pages, with
# Chromium's fake camera and microphone.
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=12.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.25)
    return await fn()
STATE = "document.getElementById('callBar').dataset.state"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
        errs = []
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone', 'camera'])
        gctx = await b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone', 'camera'])
        host = await hctx.new_page(); guest = await gctx.new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        before = await host.evaluate("document.getElementById('video').volume")
        await host.click('#callBtn')
        ring = await wait_for(lambda: guest.evaluate("!document.getElementById('callIncoming').hidden && document.getElementById('callIncomingText').textContent"))
        report(ring, 'the guest sees an incoming call', repr(ring))
        await guest.click('#callAnswer')
        live = await wait_for(lambda: host.evaluate(f"{STATE} === 'live'") and guest.evaluate(f"{STATE} === 'live'"))
        both = await host.evaluate(STATE), await guest.evaluate(STATE)
        report(both == ('live', 'live'), 'the call connects on both sides', f'{both}')
        audio = await guest.evaluate("(() => { const s = document.getElementById('callRemoteAudio').srcObject; return s ? s.getAudioTracks().filter(t => t.readyState === 'live').length : 0; })()")
        report(audio == 1, 'the guest receives the host’s voice', f'{audio} track')
        after = await host.evaluate("document.getElementById('video').volume")
        report(abs(after - before * 0.3) < 0.02, 'the film steps back during the call (to 30%)', f'{before} → {after}')
        # Muted, your film can't echo: it goes back to full volume (D-128).
        await host.click('#callMicBtn'); await asyncio.sleep(0.6)
        v_muted = await host.evaluate("document.getElementById('video').volume")
        tag = await wait_for(lambda: guest.evaluate("document.getElementById('callRemoteTile').classList.contains('peer-muted')"), timeout=4)
        report(abs(v_muted - before) < 0.01 and tag, 'muting yourself: your film back to full volume; the other side sees you muted', f'{v_muted}')
        await host.click('#callMicBtn'); await asyncio.sleep(0.6)
        v_on = await host.evaluate("document.getElementById('video').volume")
        report(abs(v_on - before * 0.3) < 0.02, 'unmuting: it steps back again', f'{v_on}')
        await host.click('#callCamBtn')
        cam = await wait_for(lambda: guest.evaluate("(() => { const v = document.getElementById('callRemoteVideo'); return !v.hidden && v.getBoundingClientRect().height > 30; })()"))
        report(cam, 'turning on the camera mid-call reaches the guest')
        await guest.click('#callHangBtn')
        idle = await wait_for(lambda: host.evaluate(f"{STATE} === 'idle'"))
        restored = await host.evaluate("document.getElementById('video').volume")
        report(idle and abs(restored - before) < 0.01, 'hanging up ends it on both sides; the film’s volume comes back', f'{restored}')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
