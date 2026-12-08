# Audio settings (22.4.5, D-156) and lock-screen controls (22.4.6, D-157).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
SPY = "(() => { const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__gum = []; navigator.mediaDevices.getUserMedia = (c) => { window.__gum.push(JSON.parse(JSON.stringify(c))); return g(c); }; })()"
async def wait_for(fn, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.2)
    return await fn()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}, permissions=['microphone'])
        await ctx.add_init_script(SPY)
        host = await ctx.new_page()
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await asyncio.sleep(2.5)
        await host.click('#settingsBtn')
        await asyncio.sleep(1.2)
        await host.evaluate("document.getElementById('audioInput').scrollIntoView({block: 'center'})"); await asyncio.sleep(0.3)
        await host.screenshot(path='/tmp/e2e/98-audio-settings.png')
        opts = await wait_for(lambda: host.evaluate("document.getElementById('audioInput').options.length > 1 && [...document.getElementById('audioInput').options].map(o => o.textContent)"))
        report(opts, 'the microphones are listed by name', f'{opts}')
        lvl = await wait_for(lambda: host.evaluate("Number(document.getElementById('audioLevel').dataset.level || 0) > 0.05 && document.getElementById('audioLevel').dataset.level"), timeout=5)
        report(lvl, 'its level meter moves', f'level {lvl}')
        report(await host.evaluate("!document.getElementById('audioOutRow').hidden"), 'this browser can choose the output: its list is shown')
        await host.click('#audioTestMic')
        rec = await wait_for(lambda: host.evaluate("document.getElementById('audioTestStatus').dataset.state === 'recording'"), timeout=3)
        done = await wait_for(lambda: host.evaluate("document.getElementById('audioTestStatus').dataset.state === 'done'"), timeout=10)
        report(rec and done, 'Test my mic: records 3 s, plays it back')
        await host.click('#audioTestOut')
        seen = set()
        for _ in range(20):
            seen.add(await host.evaluate("document.getElementById('audioOutStatus').dataset.state || ''")); await asyncio.sleep(0.2)
        report({'audioLeft', 'audioRight', 'done'} <= seen, 'the headphone test: left, then right, then both', f'{sorted(seen)}')
        # The switches change what the microphone is asked for.
        await host.click('#audioNoise'); await host.click('#audioHeadphones'); await asyncio.sleep(0.8)
        call = await host.evaluate("window.AudioPrefs.constraints('call')")
        sing = await host.evaluate("window.AudioPrefs.constraints('sing')")
        last = await host.evaluate("window.__gum[window.__gum.length - 1].audio")
        report(call['noiseSuppression'] is False and last.get('noiseSuppression') is False, 'noise suppression off: calls ask for none (and the meter reopened with it)', f'{last}')
        report(sing['echoCancellation'] is False and sing['noiseSuppression'] is False and sing['autoGainControl'] is False, 'with headphones, singing is unprocessed (a natural voice)')
        await host.click('#settingsClose'); await asyncio.sleep(0.5)
        report(await host.evaluate("getComputedStyle(document.getElementById('audioLevel')).getPropertyValue('--level').trim() === '0'"), 'closing Settings releases the microphone (the meter stops)')
        await host.reload(); await asyncio.sleep(2.5)
        await host.click('#settingsBtn'); await asyncio.sleep(0.5)
        kept = await host.evaluate("[document.getElementById('audioNoise').checked, document.getElementById('audioHeadphones').checked]")
        report(kept == [False, True], 'remembered on this device (after a reload)', f'{kept}')
        await host.click('#settingsClose')
        # Lock-screen controls.
        title = await host.evaluate("navigator.mediaSession.metadata && navigator.mediaSession.metadata.title")
        shown = await host.evaluate("document.title")
        report(title and title in shown, 'the lock screen shows the film’s title', f'{title!r} / {shown!r}')
        await host.click('#modePill [data-mode="music"]'); await asyncio.sleep(0.8)
        report(await host.evaluate("navigator.mediaSession.metadata && navigator.mediaSession.metadata.title") == 'Music', 'and the mode’s name in Music')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
