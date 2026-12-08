# Chess and Chinese chess on the page (D-196).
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
        await asyncio.sleep(0.2)
    return await fn()
VIS = "(id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.offsetParent !== null; }"
SQ = lambda s: ('abcdefgh'.index(s[0])) + (int(s[1]) - 1) * 8
CELL = lambda i: f"#bgBoard .bg-cell[data-i='{i}']"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        hc = await b.new_context(viewport={'width': 1280, 'height': 900}); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        for pg in (host, phone): pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="play"]')
        await wait_for(lambda: host.evaluate(f"({VIS})('boardCard')"), timeout=8)
        await host.click('#bgKinds [data-k="chess"]'); await host.click('#bgFirst [data-f="me"]'); await host.click('#bgStart')
        await wait_for(lambda: phone.evaluate(f"({VIS})('playBoard') && document.querySelectorAll('#bgBoard .cp').length === 32"), timeout=8)
        # Each sees their own side at the bottom: the guest (black) has h1 at the top left.
        corners = await phone.evaluate("[document.querySelector('#bgBoard .bg-cell').dataset.i, [...document.querySelectorAll('#bgBoard .bg-cell')].slice(-1)[0].dataset.i]")
        hcorners = await host.evaluate("[document.querySelector('#bgBoard .bg-cell').dataset.i, [...document.querySelectorAll('#bgBoard .bg-cell')].slice(-1)[0].dataset.i]")
        report(corners == ['7', '56'] and hcorners == ['56', '7'], 'each sees their own side at the bottom (black’s board turned round)', f'{hcorners} / {corners}')
        await host.click(CELL(SQ('e2')))
        targets = await host.evaluate("[...document.querySelectorAll('#bgBoard .bg-cell.target')].map(c => c.dataset.i).sort()")
        report(sorted(targets) == sorted([str(SQ('e3')), str(SQ('e4'))]), 'tap a pawn: its two moves shown', f'{targets}')
        async def move(page, a, z, tap=False):
            for s_ in (a, z):
                if tap: await page.tap(CELL(SQ(s_)))
                else: await page.click(CELL(SQ(s_)))
                await asyncio.sleep(0.15)
            other = phone if page is host else host
            await wait_for(lambda: other.evaluate("document.getElementById('bgStatus').dataset.mine === 'true'") if True else None, timeout=6)
        await host.click(CELL(SQ('e4'))); await wait_for(lambda: phone.evaluate("document.getElementById('bgStatus').dataset.mine === 'true'"), timeout=6)
        await move(phone, 'e7', 'e5', True); await move(host, 'f1', 'c4'); await move(phone, 'b8', 'c6', True); await move(host, 'd1', 'h5'); await move(phone, 'g8', 'f6', True)
        await host.click(CELL(SQ('h5'))); await host.click(CELL(SQ('f7')))
        end = await wait_for(lambda: phone.evaluate(f"({VIS})('playEndCard') && document.getElementById('peBadge').textContent"), timeout=8)
        report(end and ('Host' in end or '主持人' in end) and ('Checkmate' in end or '将死' in end), 'a scholar’s mate by taps on both pages: checkmate, the host wins', repr(end))
        await host.click('#peBack')
        # Chinese chess: the guest plays Red, at the bottom of their board; the cannon to the centre.
        await phone.tap('#bgKinds [data-k="xiangqi"]'); await phone.tap('#bgFirst [data-f="me"]'); await phone.tap('#bgStart')
        await wait_for(lambda: host.evaluate(f"({VIS})('playBoard') && document.querySelectorAll('#bgBoard .cp.xq').length === 32"), timeout=8)
        bottom = await phone.evaluate("[...document.querySelectorAll('#bgBoard .bg-cell')].slice(-9).map(c => (c.querySelector('.cp') || {}).textContent).join('')")
        hbottom = await host.evaluate("[...document.querySelectorAll('#bgBoard .bg-cell')].slice(-9).map(c => (c.querySelector('.cp') || {}).textContent).join('')")
        report(bottom == '车马相仕帅仕相马车' and hbottom == '车马象士将士象马车', 'Chinese chess: each sees their own pieces along the bottom', f'{bottom} / {hbottom}')
        await phone.tap(CELL(2 * 9 + 1)); await phone.tap(CELL(2 * 9 + 4))
        moved = await wait_for(lambda: host.evaluate("(() => { const c = document.querySelector(\"#bgBoard .bg-cell[data-i='22'] .cp\"); return c && c.textContent; })()"), timeout=6)
        report(moved == '炮', 'the cannon to the centre (炮二平五): seen on the other board', repr(moved))
        await phone.screenshot(path='/tmp/e2e/xiangqi-phone.png'); await host.screenshot(path='/tmp/e2e/xiangqi-laptop.png')
        wide = await phone.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        report(wide <= 1, 'the phone: nothing sticks out sideways', f'{wide}px')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
