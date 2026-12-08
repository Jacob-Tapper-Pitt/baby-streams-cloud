# The room's modes (spec 22.3, D-154).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
MODE = "document.body.dataset.mode"
ACCENT = "getComputedStyle(document.body).getPropertyValue('--accent').trim()"
async def wait_for(fn, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.2)
    return await fn()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        gctx = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, locale='zh-CN')
        guest = await gctx.new_page()
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2.5)
        report(await host.evaluate(MODE) == 'cinema' and await guest.evaluate(MODE) == 'cinema', 'both start in Cinema')
        # Play the way a person does (through the room: a synchronised start with the guest),
        # not video.play() (that ran ahead of the room's own clock, which is what a mode keeps).
        await host.mouse.move(400, 300); await host.click('#playBtn')
        await wait_for(lambda: guest.evaluate("!document.getElementById('video').paused"), timeout=10)
        await asyncio.sleep(2.0)
        pos_before = await host.evaluate("document.getElementById('video').currentTime")  # Music unloads the film (D-170): its spot first
        await host.click('#modePill [data-mode="music"]')
        both = await wait_for(lambda: guest.evaluate(f"{MODE} === 'music'"))
        report(both and await host.evaluate(MODE) == 'music', 'the host switches to Music: both screens change')
        await asyncio.sleep(0.6)
        report(await host.evaluate("document.getElementById('video').paused") and await guest.evaluate("document.getElementById('video').paused"), 'the film pauses on both')
        pos = pos_before
        report(await host.evaluate(ACCENT) == '#6FB8FF', 'Music tints the accent blue', await host.evaluate(ACCENT))
        vis = await host.evaluate("[!document.getElementById('modeStage').hidden, getComputedStyle(document.getElementById('player')).display, getComputedStyle(document.getElementById('tabLibrary')).display, !document.getElementById('tabMode').hidden]")
        report(vis == [True, 'none', 'none', True], 'its stage replaces the film; the cinema tabs give way to Music’s', f'{vis}')
        osd0 = await guest.evaluate("document.getElementById('osd').textContent || ''")
        report('暂停' not in osd0, 'a mode switch isn’t announced as “the host paused”', repr(osd0))
        await host.screenshot(path='/tmp/e2e/90-mode-music.png'); await guest.screenshot(path='/tmp/e2e/91-mode-music-phone.png')
        # The guest asks; the host says not now.
        await guest.click('#modePill [data-mode="karaoke"]')
        card = await wait_for(lambda: host.evaluate("!document.getElementById('modeRequest').hidden && document.getElementById('modeRequestText').textContent"))
        report(card and 'Karaoke' in card, 'the guest’s tap asks the host', repr(card))
        report(await wait_for(lambda: guest.evaluate("document.querySelector('#modePill [data-mode=\"karaoke\"]').classList.contains('asked')"), timeout=3), 'the guest sees it’s asked')
        await host.click('#modeRequestNo')
        osd = await wait_for(lambda: guest.evaluate("(document.getElementById('osd').textContent || '').includes('暂时不') && document.getElementById('osd').textContent"))
        report(osd and await guest.evaluate(MODE) == 'music', 'Not now: the guest is told, nothing changes', repr(osd))
        await guest.click('#modePill [data-mode="karaoke"]'); await asyncio.sleep(0.5)
        report(await host.evaluate("document.getElementById('modeRequest').hidden"), 'asking again at once: held back (one ask every 15 s)')
        await asyncio.sleep(15.2)
        await guest.click('#modePill [data-mode="karaoke"]')
        await wait_for(lambda: host.evaluate("!document.getElementById('modeRequest').hidden"))
        await host.click('#modeRequestYes')
        ok = await wait_for(lambda: guest.evaluate(f"{MODE} === 'karaoke'"))
        # The host's tint changes with a short fade: waited for, not read the same instant (it missed under load).
        tint = await wait_for(lambda: host.evaluate(f"{ACCENT} === '#F2CF5B'"), timeout=4)
        report(ok and tint, 'Switch: both go to Karaoke, tinted yellow')
        await asyncio.sleep(0.6); await host.screenshot(path='/tmp/e2e/92-mode-karaoke.png')
        # Back to Cinema: the film where it was, paused.
        await host.click('#modePill [data-mode="cinema"]')
        await wait_for(lambda: guest.evaluate(f"{MODE} === 'cinema'"))
        await asyncio.sleep(1.5)
        hp = await host.evaluate("[document.getElementById('video').paused, document.getElementById('video').currentTime]")
        report(hp[0] and abs(hp[1] - pos) < 1.0, 'back in Cinema: the film is paused where it was left', f'{hp[1]:.1f} vs {pos:.1f}')
        # The setting lets the guest switch directly.
        await host.click('#settingsBtn'); await asyncio.sleep(0.3); await host.click('#setGuestModes'); await asyncio.sleep(0.4); await host.click('#settingsClose')
        await asyncio.sleep(0.5)
        await guest.click('#modePill [data-mode="music"]')
        direct = await wait_for(lambda: host.evaluate(f"{MODE} === 'music'"))
        report(direct, 'with “Guest can switch modes”, the guest switches directly')
        await host.reload(); await asyncio.sleep(2.5)
        report(await host.evaluate(MODE) == 'music', 'the mode is remembered (after a reload)')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
