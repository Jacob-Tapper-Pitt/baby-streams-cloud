# OpenSubtitles and automatic Chinese for the guest (spec 9.10, D-103).
# Run with E2E_FAKE_OS=1 (a stand-in OpenSubtitles on port 4107).
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=10.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.25)
    return await fn()
TRACKS = "[...document.querySelectorAll('#trackList .track')].map(li => li.textContent.trim().slice(0, 40) + (li.querySelector('input:checked') ? '*' : ''))"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(locale='zh-CN')).new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        osds = []
        await guest.expose_function('__osd', lambda t: osds.append(t))
        await guest.add_init_script("new MutationObserver(() => { const o = document.getElementById('osd'); if (o) window.__osd(o.textContent); }).observe(document, { subtree: true, childList: true, characterData: true })")
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await guest.click('#ccBtn'); await asyncio.sleep(0.3)
        got = await wait_for(lambda: guest.evaluate(f"(() => {{ const t = {TRACKS}; return t.some(x => (x.includes('机器翻译') || x.includes('AI 翻译')) && x.endsWith('*')) && t; }})()"), timeout=20)
        report(got, 'no subtitles at all → found English on OpenSubtitles, translated it, and the guest is on the Chinese', f'{got}')
        report(any('查找中文字幕' in o for o in osds) and any(('机器翻译' in o) or ('AI' in o) for o in osds), 'the guest is told what’s happening', f'{[o[-30:] for o in osds][-3:]}')
        # The host searches by hand.
        await host.mouse.move(400, 300); await asyncio.sleep(0.2)
        await host.click('#ccBtn'); await asyncio.sleep(0.3)
        await host.click('#osForm button'); 
        rows = await wait_for(lambda: host.evaluate("[...document.querySelectorAll('#osResults .os-result')].map(li => li.textContent.trim().slice(0, 60))"))
        report(rows and len(rows) == 2 and 'machine-translated' in ' '.join(rows), 'the host’s search lists the results, flagging machine-translated ones', f'{rows}')
        await host.click('#osResults .os-result:first-child button')
        added = await wait_for(lambda: host.evaluate("document.querySelector('#osResults .os-result:first-child button').textContent === 'Added'"))
        report(added, 'Add downloads it into the title’s subtitles')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
