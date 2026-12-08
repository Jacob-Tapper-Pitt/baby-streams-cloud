# The status page (spec 18.3): cards, the guest's live state, masked problems.
import asyncio, json, urllib.request
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900})
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        guest = await (await b.new_context()).new_page()
        await guest.goto(urls['our']['guest']); await asyncio.sleep(1.5)
        await pg.goto(BASE + '/status.html'); await asyncio.sleep(0.6)
        report(await pg.is_visible('#signedOut'), 'signed out: it asks you to sign in')
        await pg.goto(BASE + '/'); await pg.fill('#hostPassword', 'test'); await pg.click('#signinBtn'); await asyncio.sleep(1)
        await pg.click('#statusLink'); await asyncio.sleep(1.5)
        cards = await pg.evaluate("[...document.querySelectorAll('.status-card')].map(c => c.dataset.card)")
        report(len(cards) == 10 and 'jobs' in cards and 'radio' in cards and 'resources' in cards, 'the status page shows every card (including Jobs, Radio and Resources)', f'{cards}')
        guest_text = await pg.text_content('[data-card="guest"]')
        report('Player: idle' in guest_text or 'Player:' in guest_text, 'the guest card shows the guest’s player live', guest_text[:90])
        addr = await pg.text_content('[data-card="addresses"]')
        report('Guest last connected' in addr, 'it knows when the guest last connected', addr[-60:])
        lib = await pg.text_content('[data-card="library"]')
        report('Online' in lib and 'Hardware conversion' in lib, 'the library card says whether the GPU is converting', lib[:120])
        probs = await pg.text_content('[data-card="problems"]')
        report('sample warning' in probs and 'abcdefghijklmnopqrstuvwxyz0123456789' not in probs, 'recent problems are listed with tokens masked')
        rooms = await pg.text_content('[data-card="rooms"]')
        report('shorter than 10' in rooms, 'a short host password is flagged')
        await pg.click('#copyReport'); await asyncio.sleep(0.3)
        clip = await pg.evaluate('navigator.clipboard.readText()')
        report(clip.startswith('Baby Streams status') and urls['our']['guest'].split('token=')[1] not in clip, 'Copy debug report gives a shareable text without the guest token')
        await pg.screenshot(path='/tmp/e2e/40-status.png', full_page=True)
        print('errors:', errs or 'none'); res_card = await pg.evaluate("(() => { const c = document.querySelector('[data-card=\"resources\"]'); return c && c.textContent; })()")
        report(res_card and 'This app:' in res_card and 'VmmemWSL' in res_card, 'Resources: the app’s memory, its helpers, and what VmmemWSL is', (res_card or '')[:120])
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
