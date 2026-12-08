import json, asyncio, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
results = []

STATE = """() => { const v = document.getElementById('video'); return { t: v.currentTime, now: Date.now(), paused: v.paused, rate: v.playbackRate, phase: document.getElementById('player').dataset.phase, chip: document.getElementById('syncChip').hidden ? '' : document.getElementById('syncChipText').textContent }; }"""

async def gap(host, guest):
    a, b = await asyncio.gather(host.evaluate(STATE), guest.evaluate(STATE))
    # project both onto the same instant
    T = max(a['now'], b['now'])
    ha = a['t'] + (0 if a['paused'] else (T - a['now']) / 1000)
    gb = b['t'] + (0 if b['paused'] else (T - b['now']) / 1000)
    return gb - ha, a, b

async def check(label, host, guest, limit, wait):
    await asyncio.sleep(wait)
    g, a, b = await gap(host, guest)
    ok = abs(g) <= limit
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'} {label:46s} gap={g:+.3f}s host={a['t']:.1f}{' paused' if a['paused'] else ''} guest={b['t']:.1f}{' paused' if b['paused'] else ''} rate={b['rate']} chip='{b['chip']}'")

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        async def open_page(url, name):
            c = await br.new_context(viewport={'width': 1280, 'height': 800})
            pg = await c.new_page()
            pg.on('pageerror', lambda e: errs.append(f'[{name}] {e}'))
            pg.on('console', lambda m: m.type == 'error' and errs.append(f'[{name}] console: {m.text}'))
            await pg.goto(url)
            return pg
        host = await open_page(urls['movie']['host'], 'host')
        guest = await open_page(urls['movie']['guest'], 'guest')
        await asyncio.sleep(2)

        await host.click('#playBtn')
        await check('play (after 6s)', host, guest, 0.25, 6)
        await check('steady playback (after 10 more s)', host, guest, 0.15, 10)

        box = await host.locator('#timeline').bounding_box()
        await host.mouse.move(box['x'] + 20, box['y'] + 30)
        await host.mouse.click(box['x'] + box['width'] * 0.6, box['y'] + box['height'] / 2)
        await check('first seek, before any seek is measured', host, guest, 0.6, 4)
        await check('  settled (after 6 more s)', host, guest, 0.15, 6)

        await host.locator('body').press('j')
        await check('skip back 10s (after 4s)', host, guest, 0.3, 4)

        await host.locator('body').press('k')
        await check('pause (after 2s)', host, guest, 0.3, 2)
        await host.locator('body').press('ArrowRight')
        await check('seek while paused (after 2s)', host, guest, 0.3, 2)
        await host.locator('body').press('k')
        await check('resume (after 5s)', host, guest, 0.25, 5)

        await guest.click('#variantChips .chip:nth-child(2)')  # the subtitle chips (other modes have chips too)
        await check('guest switches subtitles (after 5s)', host, guest, 0.3, 5)

        await guest.hover('#player'); await guest.click('#playBtn')  # pause for me only
        await asyncio.sleep(3)
        g, a, b = await gap(host, guest)
        held_ok = b['paused'] and not a['paused']
        results.append(held_ok)
        print(f"{'PASS' if held_ok else 'FAIL'} guest 'pause for me' keeps host playing         host paused={a['paused']} guest paused={b['paused']} chip='{b['chip']}'")
        await guest.hover('#player'); await guest.click('#syncChip')
        await check('guest back in sync (after 5s)', host, guest, 0.3, 5)

        await guest.reload()
        await check('guest reloads mid-movie (after 6s)', host, guest, 0.3, 6)

        before = await host.evaluate(STATE)
        await host.reload()
        await asyncio.sleep(5)
        after = await host.evaluate(STATE)
        restored = abs(after['t'] - (before['t'] + 5)) < 2.5 and not after['paused']
        results.append(restored)
        print(f"{'PASS' if restored else 'FAIL'} host reload restores position               before={before['t']:.1f} after={after['t']:.1f} paused={after['paused']}")
        await check('  guest still in sync after host reload', host, guest, 0.35, 3)

        print('errors:', errs or 'none')
        print(f'{sum(results)}/{len(results)} passed')
        await br.close()
asyncio.run(main())
