import json, asyncio
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''):
    res.append(ok); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
V = "() => { const v=document.getElementById('video'); return {t:v.currentTime, paused:v.paused, muted:v.muted, now:Date.now()}; }"

async def main():
    async with async_playwright() as p:
        free = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        strict = await p.chromium.launch(args=['--autoplay-policy=document-user-activation-required'])
        errs = []
        async def open_page(br, url, name, **ctx):
            c = await br.new_context(**ctx)
            pg = await c.new_page()
            pg.on('pageerror', lambda e: errs.append(f'[{name}] {e}'))
            await pg.goto(url)
            return pg
        phone = dict(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)

        # --- 1. Autoplay-blocked phone guest joins a movie already playing
        host = await open_page(free, urls['movie']['host'], 'host', viewport={'width': 1440, 'height': 900})
        await asyncio.sleep(1.5)
        await host.click('#playBtn')
        await host.mouse.move(5, 5)
        await asyncio.sleep(1)
        guest = await open_page(strict, urls['movie']['guest'], 'guest', **phone)
        await asyncio.sleep(6)
        a, b = await host.evaluate(V), await guest.evaluate(V)
        pill = await guest.is_visible('#unmutePill')
        gap = (b['t'] - a['t']) - (b['now'] - a['now']) / 1000
        report(not b['paused'] and b['muted'] and pill and abs(gap) < 0.4, 'blocked-autoplay guest starts muted, in sync, with "Tap for sound"', f"paused={b['paused']} muted={b['muted']} pill={pill} gap={gap:+.2f}s")
        await guest.screenshot(path='/tmp/e2e/10-phone-guest-muted.png')
        await guest.tap('#unmutePill')
        await asyncio.sleep(0.5)
        b = await guest.evaluate(V)
        report(not b['muted'] and not b['paused'], 'tapping "Tap for sound" unmutes without stopping', f"muted={b['muted']} paused={b['paused']}")

        # --- 2. Chat with translation
        await host.fill('#chatInput', 'Did you see that?!')
        await host.press('#chatInput', 'Enter')
        await asyncio.sleep(1.2)
        txt = await guest.locator('.msg-bubble').last.text_content()
        report(txt == '[zh] Did you see that?!', 'host message arrives translated for the guest', repr(txt))
        await guest.fill('#chatInput', '看到了！太好笑了')
        await guest.press('#chatInput', 'Enter')
        await asyncio.sleep(1.2)
        txt = await host.locator('.msg-bubble').last.text_content()
        report(txt == '[en] 看到了！太好笑了', 'guest message arrives translated for the host', repr(txt))
        # Done typing: the keyboard goes away (on a phone the reactions step aside while typing, D-127).
        await guest.evaluate("document.activeElement && document.activeElement.blur()"); await asyncio.sleep(0.35)
        await guest.tap('[data-react="heart"] >> nth=1')
        await asyncio.sleep(0.4)
        hearts = await host.locator('.float-react').count()
        report(hearts >= 1, 'reaction appears on the other screen', f'count={hearts}')
        await guest.screenshot(path='/tmp/e2e/11-phone-guest-chat.png')
        await host.screenshot(path='/tmp/e2e/12-host-chat.png')

        # --- 3. Guest without control: k pauses only for them; with control: pauses both
        await guest.locator('body').press('k')
        await asyncio.sleep(1)
        a, b = await host.evaluate(V), await guest.evaluate(V)
        report(not a['paused'] and b['paused'], 'guest pause without control is local only', f"host paused={a['paused']} guest paused={b['paused']}")
        await guest.locator('body').press('k')
        await asyncio.sleep(2)
        await host.click('#settingsBtn'); await asyncio.sleep(0.3)  # the switch now lives in Settings → Room
        await host.click('#guestControlToggle')
        await host.click('#settingsClose')
        await asyncio.sleep(1)
        await guest.locator('body').press('k')
        await asyncio.sleep(1.5)
        a, b = await host.evaluate(V), await guest.evaluate(V)
        report(a['paused'] and b['paused'] and abs(a['t'] - b['t']) < 0.3, 'with control enabled, guest pause pauses the host too', f"host paused={a['paused']} @{a['t']:.2f} guest @{b['t']:.2f}")
        await guest.locator('body').press('l')
        await asyncio.sleep(1.5)
        a, b = await host.evaluate(V), await guest.evaluate(V)
        report(abs(a['t'] - b['t']) < 0.3, 'guest skip forward moves the host', f"host={a['t']:.2f} guest={b['t']:.2f}")

        # --- 4. Opening the guest link in a second tab takes over the seat
        guest2 = await open_page(strict, urls['movie']['guest'], 'guest2', viewport={'width': 1280, 'height': 800})
        await asyncio.sleep(2.5)
        phase1 = await guest.evaluate("document.getElementById('player').dataset.phase")
        phase2 = await guest2.evaluate("document.getElementById('player').dataset.phase")
        report(phase1 == 'kicked' and phase2 == 'watching', 'second tab takes over; first tab explains why', f'first={phase1} second={phase2}')
        await guest.screenshot(path='/tmp/e2e/13-phone-kicked.png')

        # --- 5. Series: host switches episode, guest follows
        shost = await open_page(free, urls['show']['host'], 'shost', viewport={'width': 1440, 'height': 900})
        sguest = await open_page(free, urls['show']['guest'], 'sguest', **phone)
        await asyncio.sleep(2)
        await shost.click('#tabNext')
        await shost.click('.ep >> nth=1')
        await asyncio.sleep(2.5)
        t1 = await shost.text_content('#videoTitle'); t2 = await sguest.text_content('#videoTitle')
        report(t1 == t2 == 'Episode 2', 'episode switch reaches both', f'{t1!r} / {t2!r}')
        await shost.screenshot(path='/tmp/e2e/14-host-episodes.png')
        await sguest.screenshot(path='/tmp/e2e/15-phone-series.png')

        # --- 6. Phone sideways: immersive player + chat drawer
        land = await open_page(free, urls['show']['host'].replace('role=host', 'role=host'), 'land', viewport={'width': 844, 'height': 390}, is_mobile=True, has_touch=True, device_scale_factor=2)
        await asyncio.sleep(2.5)
        await land.tap('#gestureLayer')
        await asyncio.sleep(0.3)
        await land.screenshot(path='/tmp/e2e/16-landscape-controls.png')
        await land.tap('#chatToggleBtn')
        await asyncio.sleep(0.5)
        await land.screenshot(path='/tmp/e2e/17-landscape-chat.png')
        msgs = await land.locator('#chatDrawer .chat-list').count()
        report(msgs == 1, 'landscape chat drawer contains the chat', f'lists in drawer={msgs}')

        # --- 7. Theater
        await host.click('#videoTitle'); await host.locator('body').press('t')
        await host.mouse.move(700, 300)
        await asyncio.sleep(0.4)
        await host.screenshot(path='/tmp/e2e/18-host-theater.png')

        print('errors:', errs or 'none')
        print(f'{sum(res)}/{len(res)} passed')
        await free.close(); await strict.close()
asyncio.run(main())
