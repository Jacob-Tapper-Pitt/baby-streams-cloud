# Audio (reported: "starts as muted but the audio is still playing"):
# videos start with sound; a forced muted start is honest and ends on the
# first tap anywhere; the icon always matches the player.
import asyncio, json
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
STATE = "() => { const v = document.getElementById('video'); return { muted: v.muted, icon: document.querySelector('#muteBtn use').getAttribute('href'), pill: !document.getElementById('unmutePill').hidden, paused: v.paused }; }"
async def main():
    async with async_playwright() as p:
        free = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        strict = await p.chromium.launch(args=['--autoplay-policy=document-user-activation-required'])
        errs = []
        host = await (await free.new_context()).new_page()
        await host.goto(urls['movie']['host']); await asyncio.sleep(1.5)
        # A mute remembered by an older version is ignored.
        await host.evaluate("localStorage.setItem('bs.muted', 'true')")
        await host.reload(); await asyncio.sleep(1.5)
        await host.click('#playBtn'); await asyncio.sleep(1.5)
        s = await host.evaluate(STATE)
        report(not s['muted'] and s['icon'] == '#i-vol' and not s['paused'], 'with sound allowed, it starts with sound and the icon agrees', f'{s}')
        # The browser insists on a muted start.
        guest = await (await strict.new_context()).new_page()
        guest.on('pageerror', lambda e: errs.append(str(e)))
        await guest.goto(urls['movie']['guest']); await asyncio.sleep(3)
        g = await guest.evaluate(STATE)
        report(g['muted'] and g['icon'] == '#i-vol-off' and g['pill'] and not g['paused'], 'a forced muted start is honest: muted icon, “Tap for sound”, playing in sync', f'{g}')
        await guest.click('#tabLibrary'); await asyncio.sleep(0.5)  # any tap, not the pill
        g2 = await guest.evaluate(STATE)
        report(not g2['muted'] and g2['icon'] == '#i-vol' and not g2['pill'], 'the first tap anywhere turns the sound on, and the icon follows', f'{g2}')
        await guest.click('#muteBtn') if await guest.is_visible('#muteBtn') else None
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await free.close(); await strict.close()
asyncio.run(main())
