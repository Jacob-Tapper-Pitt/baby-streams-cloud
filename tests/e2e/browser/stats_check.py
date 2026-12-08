import json, asyncio
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
HUAWEI = 'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0.3.351'
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        g = await (await br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, user_agent=HUAWEI)).new_page()
        g.on('pageerror', lambda e: errs.append(str(e)))
        await g.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await g.click('#settingsBtn'); await g.click('#openStats'); await asyncio.sleep(0.8)
        txt = await g.text_content('#statsText')
        inst = await g.is_hidden('#openInstall')
        print('stats shown:', await g.is_visible('#stats'))
        print('\n'.join(txt.split('\n')[:5]))
        ok = 'Huawei Browser / HarmonyOS NEXT' in txt and 'seek cost' in txt
        print('PASS' if ok else 'FAIL', 'stats overlay on a Huawei HarmonyOS NEXT phone', '| errors:', errs or 'none')
        await g.screenshot(path='/tmp/e2e/60-huawei-stats.png')
        await br.close()
asyncio.run(main())
