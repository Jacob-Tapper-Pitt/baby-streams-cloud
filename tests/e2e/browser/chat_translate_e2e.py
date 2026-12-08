# Chat translation, WeChat-like (D-174). E2E_FAKE_LLM=1 (and a second run with E2E_FAKE_LLM_BAD=1 too).
import asyncio, json, os, sys, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BAD = os.environ.get('E2E_FAKE_LLM_BAD') == '1'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.2)
    return await fn()
LAST = "(() => { const li = [...document.querySelectorAll('#chatList li.msg')].pop(); if (!li) return null; const b = li.querySelector('.msg-bubble'); return { text: b.textContent, tr: (li.querySelector('.msg-translation') || {}).textContent || null, toggle: [...li.querySelectorAll('button')].some(x => /original|原文/i.test(x.textContent)) }; })()"
async def say(page, text):
    await page.fill('#chatInput', text); await page.press('#chatInput', 'Enter'); await asyncio.sleep(0.3)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        guest = await (await b.new_context(viewport={'width': 1280, 'height': 800}, locale='zh-CN')).new_page()
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2.5)
        for pg in (host, guest):
            await pg.click('#tabChat'); await asyncio.sleep(0.2)
        if BAD:
            await say(guest, '我想你了')
            got = await wait_for(lambda: host.evaluate(f"(() => {{ const m = {LAST}; return m && m.text.includes('[en]') && m; }})()"))
            report(got and 'Sure' not in got['text'], 'a model that chats back is refused: the basic translator steps in', f'{got}')
            print(f'{sum(res)}/{len(res)} passed'); await b.close(); return
        await say(guest, '我想你了')
        got = await wait_for(lambda: host.evaluate(f"(() => {{ const m = {LAST}; return m && m.text.includes('[AI-EN]') && m; }})()"))
        report(got and got['toggle'], 'the guest writes Chinese: the host reads it in English (with “show original”)', f'{got}')
        await say(host, 'Did you see that?!')
        got = await wait_for(lambda: guest.evaluate(f"(() => {{ const m = {LAST}; return m && m.text.includes('（AI译文）') && m; }})()"))
        report(got, 'the host writes English: the guest reads it in Chinese', f'{got}')
        await say(guest, 'lol so cute')
        mine = await wait_for(lambda: guest.evaluate(f"(() => {{ const m = {LAST}; return m && m.tr && m; }})()"))
        report(mine and '（AI译文）' in mine['tr'], 'the guest writes English: their own message shows the Chinese underneath', f'{mine}')
        await asyncio.sleep(1.0)
        h = await host.evaluate(LAST)
        report(h and h['text'].startswith('lol so cute') and 'AI' not in h['text'], 'and the host reads it as written: it’s already their language (it used to be “translated from Chinese”)', f'{h}')
        await say(host, '晚安宝贝')
        mine = await wait_for(lambda: host.evaluate(f"(() => {{ const m = {LAST}; return m && m.tr && m; }})()"))
        report(mine and '[AI-EN]' in mine['tr'], 'the host writes Chinese: their own message shows the English underneath', f'{mine}')
        await asyncio.sleep(1.0)
        g = await guest.evaluate(LAST)
        report(g and g['text'].startswith('晚安宝贝') and 'AI' not in g['text'], 'and the guest reads it as written', f'{g}')
        await say(guest, '😂😂')
        await asyncio.sleep(1.2)
        h = await host.evaluate(LAST)
        report(h and h['text'].startswith('😂😂') and not h['toggle'], 'emoji alone: nothing to translate')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
