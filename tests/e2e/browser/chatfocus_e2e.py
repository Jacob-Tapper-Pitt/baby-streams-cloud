# Typing in chat on a phone (D-127): instant, steady, nothing jumping.
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
RECT = "(() => { const r = (s) => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), getComputedStyle(e).display]; }; return { player: r('#player'), info: r('#details .info-row'), tabs: r('#sideTabs'), form: r('#chatForm'), list: r('#chatScroll') }; })()"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        ctx = await b.new_context(viewport={'width': 390, 'height': 760}, is_mobile=True, has_touch=True, locale='zh-CN')
        g = await ctx.new_page()
        await host.goto(urls['movie']['host']); await g.goto(urls['movie']['guest']); await asyncio.sleep(2)
        for i in range(12):
            await host.fill('#chatInput', f'message {i}'); await host.press('#chatInput', 'Enter'); await asyncio.sleep(0.08)
        await asyncio.sleep(1)
        before = await g.evaluate(RECT)
        await g.tap('#chatInput')
        now = await g.evaluate("[document.body.classList.contains('chat-focus'), " + RECT + "]")
        r = now[1]
        report(now[0] and r['info'][2] == 'none' and r['tabs'][2] == 'none', 'tapping the box: the chat layout at once (details and tabs step aside)', f"{r['info'][2]} {r['tabs'][2]}")
        report(r['player'][0] <= before['player'][0] and r['player'][1] > r['player'][0] + 100, 'the film stays on top (the header steps aside)', f"{before['player']} → {r['player']}")
        # The keyboard comes up: the visible area shrinks to 420 px.
        await g.set_viewport_size({'width': 390, 'height': 420}); await asyncio.sleep(0.4)
        k = await g.evaluate(RECT)
        report(abs(k['form'][1] - 420) <= 2 and k['player'][0] >= 0 and k['list'][1] - k['list'][0] > 60, 'with the keyboard up: the box sits right above it, the film still on top, messages in between', f"form {k['form']} list {k['list']} player {k['player']}")
        last = await g.evaluate("(() => { const s = document.getElementById('chatScroll'); return s.scrollHeight - s.scrollTop - s.clientHeight; })()")
        report(last < 40, 'the newest message is in view', f'{last}px from the bottom')
        await g.type('#chatInput', '你好呀', delay=40)
        t2 = await g.evaluate(RECT)
        report(t2 == k, 'typing moves nothing (not one pixel)', f'{k["form"]} → {t2["form"]}')
        await g.tap('#sendBtn'); await asyncio.sleep(0.5)
        focused = await g.evaluate("document.activeElement === document.getElementById('chatInput')")
        report(focused, 'sending keeps the keyboard up')
        # The keyboard goes away with the box still focused (Android's Back): the layout comes back.
        await g.set_viewport_size({'width': 390, 'height': 760}); await asyncio.sleep(0.6)
        after = await g.evaluate("[document.body.classList.contains('chat-focus'), " + RECT + "]")
        report(not after[0] and after[1]['info'][2] != 'none' and after[1]['player'] == before['player'], 'leaving: everything back as it was')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
