# Each person's colour (spec 13.2, D-142).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
VAR = "getComputedStyle(document.documentElement).getPropertyValue('--c-guest').trim()"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(viewport={'width': 1280, 'height': 800}, locale='zh-CN')).new_page()
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        report(await host.evaluate(VAR) == '#b9a2ff', 'by default the guest is lilac')
        await guest.click('#settingsBtn'); await asyncio.sleep(0.3)
        n = await guest.evaluate("document.querySelectorAll('#colourSwatches .swatch').length")
        report(n == 8, 'the guest picks from eight colours', f'{n}')
        await guest.click('#colourSwatches .swatch[aria-label="薄荷绿"]'); await asyncio.sleep(0.8)
        h = await host.evaluate(VAR); g = await guest.evaluate(VAR)
        report(h == '#5fd8b0' and g == '#5fd8b0', 'mint: on both screens at once', f'host {h} guest {g}')
        orb = await host.evaluate("getComputedStyle(document.querySelector('.orb-guest')).backgroundImage")
        report('95, 216, 176' in orb, 'the guest’s bubble in “who’s here” turns mint', orb[:80])
        await host.reload(); await asyncio.sleep(2.5)
        report(await host.evaluate(VAR) == '#5fd8b0', 'and it’s remembered (after a reload)')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
