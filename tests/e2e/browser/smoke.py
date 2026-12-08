import json, asyncio, sys
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        logs = []
        async def page_for(url, name, **ctx):
            c = await b.new_context(viewport={'width': 1440, 'height': 900}, **ctx)
            pg = await c.new_page()
            pg.on('console', lambda m: logs.append(f'[{name}] {m.type}: {m.text}'))
            pg.on('pageerror', lambda e: logs.append(f'[{name}] PAGEERROR: {e}'))
            await pg.goto(url)
            return pg
        host = await page_for(urls['movie']['host'], 'host')
        guest = await page_for(urls['movie']['guest'], 'guest')
        await asyncio.sleep(2.5)
        await host.screenshot(path='/tmp/e2e/01-host-desktop.png')
        await guest.screenshot(path='/tmp/e2e/02-guest-desktop.png')
        st = await host.evaluate("({phase: document.getElementById('player').dataset.phase, src: document.getElementById('video').currentSrc, rs: document.getElementById('video').readyState, dur: document.getElementById('video').duration})")
        print('host', st)
        st = await guest.evaluate("({phase: document.getElementById('player').dataset.phase, rs: document.getElementById('video').readyState, who: document.getElementById('togetherWho').textContent})")
        print('guest', st)
        print('\n'.join(logs) or 'no console output')
        await b.close()
asyncio.run(main())
