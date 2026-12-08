# The Daily Question, How Well Do You Know Me, board games, setting a game aside (D-195).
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
EMIT = "(([name, msg]) => new Promise((r) => window.__bsSocket.timeout(6000).emit(name, msg, (e, x) => r(x))))"
CELL = lambda x, y: f"#bgBoard .bg-cell[data-x='{x}'][data-y='{y}']"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        hc = await b.new_context(viewport={'width': 1280, 'height': 900}); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        for pg in (host, phone): pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="play"]')
        await wait_for(lambda: phone.evaluate(f"({VIS})('playDaily') && document.getElementById('dqQ').textContent"), timeout=8)
        # The Daily Question.
        await host.fill('#dqInput', 'A long walk by the river'); await host.click('#dqSend')
        seen = await wait_for(lambda: phone.evaluate("document.getElementById('dqState').textContent"), timeout=6)
        leak = await phone.evaluate("document.body.innerText.includes('long walk by the river')")
        report(seen and not leak, 'the Daily Question: the guest sees the host answered, not what', f'{seen!r} leak={leak}')
        await phone.fill('#dqInput', '和你一起看日落'); await phone.tap('#dqSend')
        both = await wait_for(lambda: host.evaluate("[...document.querySelectorAll('#dqLast .dqa-text')].map(e => e.textContent).join(' | ')"), timeout=6)
        report('long walk' in (both or '') and '日落' in (both or ''), 'both answered: both shown to both', repr(both))
        locked = await host.evaluate("document.getElementById('dqForm').hidden && document.getElementById('dqState').textContent")
        report(locked, 'the next question waits for 4 a.m.', repr(locked))
        # How Well Do You Know Me: the guest starts five questions; both play through.
        await phone.tap('#kmRounds [data-n="5"]'); await phone.tap('#kmStart')
        await wait_for(lambda: host.evaluate(f"({VIS})('playKnow')"), timeout=8)
        kinds = set()
        for i in range(5):
            for pg in (host, phone):
                kind = await pg.evaluate("document.querySelector('#kmAnswers .km-free') ? 'free' : 'pick'")
                kinds.add(kind)
                if kind == 'free': await pg.fill('#kmAnswers .km-free', 'noodles'); await pg.click('#kmAnswers .btn')
                else: await pg.click('#kmAnswers .km-opt')
                await asyncio.sleep(0.4)
            await wait_for(lambda: host.evaluate("!document.getElementById('kmReveal').hidden"), timeout=6)
            for pg in (host, phone):
                if await pg.evaluate("!!document.querySelector('#kmReveal .km-judge')"): await pg.click('#kmReveal .km-judge .btn.primary')
            await wait_for(lambda: host.evaluate("!document.getElementById('kmNext').hidden"), timeout=6)
            if i == 0: await host.screenshot(path='/tmp/e2e/knowme-laptop.png'); await phone.screenshot(path='/tmp/e2e/knowme-phone.png')
            await host.click('#kmNext'); await asyncio.sleep(0.6)
        end = await wait_for(lambda: phone.evaluate(f"({VIS})('playEndCard') && [document.getElementById('peScore').textContent, document.querySelectorAll('#peList .pe-row').length]"), timeout=8)
        report(end and end[0].endswith('%') and end[1] == 5, 'Know Me: five questions played through (answers, judging), how in sync', f'{end} kinds={sorted(kinds)}')
        await host.click('#peBack')
        # Gomoku: the host starts and makes five in a row.
        await wait_for(lambda: host.evaluate(f"({VIS})('boardCard')"), timeout=6)
        await host.click('#bgFirst [data-f="me"]'); await host.click('#bgStart')
        await wait_for(lambda: phone.evaluate(f"({VIS})('playBoard')"), timeout=8)
        for i in range(5):
            await host.click(CELL(3 + i, 7))
            if i < 4:
                await wait_for(lambda: phone.evaluate("document.getElementById('bgStatus').dataset.mine === 'true'"), timeout=6)
                await phone.tap(CELL(3 + i, 2))
                await wait_for(lambda: host.evaluate("document.getElementById('bgStatus').dataset.mine === 'true'"), timeout=6)
        stones = await phone.evaluate("document.querySelectorAll('#bgBoard .bg-cell.has').length")
        end = await wait_for(lambda: host.evaluate(f"({VIS})('playEndCard') && document.getElementById('peBadge').textContent"), timeout=6)
        report(stones >= 8 and end and 'Host' in end, 'Gomoku: moves seen by both; five in a row wins', f'{stones} {end!r}')
        await host.click('#peBack')
        # Connect Four: one disc, set aside; another game meanwhile; resumed; an undo by request.
        await host.click('#bgKinds [data-k="connect4"]'); await host.click('#bgFirst [data-f="me"]'); await host.click('#bgStart')
        await wait_for(lambda: host.evaluate(f"({VIS})('playBoard')"), timeout=8)
        await host.click(CELL(3, 0))
        landed = await wait_for(lambda: phone.evaluate("(() => { const c = document.querySelector(\"#bgBoard .bg-cell[data-x='3'][data-y='5']\"); return c && c.classList.contains('has'); })()"), timeout=6)
        report(landed, 'Connect Four: a disc tapped at the top drops to the bottom')
        await host.click('#bgAside')
        parked = await wait_for(lambda: phone.evaluate(f"({VIS})('playParked') && document.querySelector('#playParked .pk-item.yours .pk-name') && document.querySelector('#playParked .pk-item.yours .pk-name').textContent"), timeout=6)
        report(parked, 'set aside: it waits on the shelf, “your move” for the guest', repr(parked))
        await host.evaluate(EMIT, ['play:start', {'kind': 'wyr', 'opts': {'rounds': 5}}]); await asyncio.sleep(0.6)
        await host.evaluate(EMIT, ['play:end', {}]); await asyncio.sleep(0.6)
        await phone.tap('#playParked .pk-item')
        back = await wait_for(lambda: host.evaluate(f"({VIS})('playBoard') && document.querySelectorAll('#bgBoard .bg-cell.has').length"), timeout=6)
        report(back == 1, 'resumed (another game played meanwhile): the disc still there', f'{back}')
        await host.click('#bgUndo')
        await wait_for(lambda: phone.evaluate(f"({VIS})('bgOffer')"), timeout=6)
        await phone.screenshot(path='/tmp/e2e/board-phone.png')
        await phone.tap('#bgYes')
        undone = await wait_for(lambda: host.evaluate("document.querySelectorAll('#bgBoard .bg-cell.has').length === 0 && document.getElementById('bgStatus').dataset.mine === 'true'"), timeout=6)
        report(undone, 'an undo asked and accepted: the disc back, the host to move again')
        wide = await phone.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        report(wide <= 1, 'the phone: nothing sticks out sideways', f'{wide}px')
        await host.click('#bgResign'); await wait_for(lambda: host.evaluate(f"({VIS})('playEndCard')"), timeout=6); await host.click('#peBack')
        # Reversi: legal moves shown; a move flips.
        await host.click('#bgKinds [data-k="reversi"]'); await host.click('#bgFirst [data-f="you"]'); await host.click('#bgStart')
        legal = await wait_for(lambda: phone.evaluate("document.querySelectorAll('#bgBoard .bg-cell.legal').length"), timeout=8)
        await phone.tap('#bgBoard .bg-cell.legal')
        counts = await wait_for(lambda: host.evaluate("(() => { const a = document.querySelector('#bgP_guest .bgp-count').textContent; const b = document.querySelector('#bgP_host .bgp-count').textContent; return a === '4' && b === '1' && [a, b]; })()"), timeout=6)
        report(legal == 4 and counts, 'Reversi: the mover sees their four moves; one flips a piece (4 to 1)', f'{legal} {counts}')
        await host.screenshot(path='/tmp/e2e/reversi-laptop.png')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
