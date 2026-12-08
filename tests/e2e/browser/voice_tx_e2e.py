# Voice messages get their words, translated for the other person (D-133). E2E_FAKE_WHISPER=1.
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
        await asyncio.sleep(0.3)
    return await fn()
TX = "(() => { const t = document.querySelector('#chatList .msg%s .voice-transcript'); return t && !t.hidden && [...t.children].map(p => p.className + ':' + p.textContent); })()"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone'])).new_page()
        guest = await (await b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone'], locale='zh-CN')).new_page()
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#micBtn'); await asyncio.sleep(1.8); await host.click('#recSend')
        g = await wait_for(lambda: guest.evaluate(TX % ':not(.mine)'))
        report(g and g[0].startswith('vt-main:[zh]') and any(x.startswith('vt-orig:Hello from the speech') for x in g), 'the guest reads it in Chinese, with the original underneath', f'{g}')
        h = await wait_for(lambda: host.evaluate(TX % '.mine'))
        report(h and len(h) == 1 and 'Hello from the speech' in h[0], 'the host sees the words they said', f'{h}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
