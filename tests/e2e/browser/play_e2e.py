# Play's foundations and Would You Rather (D-193).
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
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        hc = await b.new_context(viewport={'width': 1280, 'height': 800}); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="play"]')
        both = await wait_for(lambda: phone.evaluate(f"document.body.dataset.mode === 'play' && ({VIS})('playShelf')"), timeout=8)
        report(both and await host.evaluate(f"({VIS})('playShelf')"), 'Play: both see the shelf of games')
        # The guest starts one (an equal in Play).
        await phone.tap('#wyrCats .chip:nth-child(3)')  # Food
        await phone.tap('#wyrRounds [data-n="5"]')
        await phone.tap('#wyrStart')
        on = await wait_for(lambda: host.evaluate(f"({VIS})('playWyr') && document.getElementById('wyrRound').textContent"), timeout=8)
        report(on and '5' in on, 'the guest starts Would You Rather: it’s on for both', repr(on))
        langs = await host.evaluate("[document.querySelector('#wyr_a .wc-main').textContent, document.querySelector('#wyr_a .wc-sub').textContent]")
        report(all(langs) and langs[0] != langs[1], 'each choice in the reader’s language, the other language under it', f'{langs}')
        await host.click('#wyr_a')
        seen = await wait_for(lambda: phone.evaluate("document.getElementById('wyrStatus').dataset.kind === 'nudge'"), timeout=6)
        leak = await phone.evaluate("document.querySelectorAll('.wc-dot').length + (document.getElementById('wyr_a').classList.contains('mine') ? 1 : 0)")
        report(seen and leak == 0, 'the host picks: the guest sees that, not what', f'leak={leak}')
        await phone.tap('#wyr_a')
        rev = await wait_for(lambda: host.evaluate("document.querySelectorAll('#wyr_a .wc-dot').length === 2 && document.getElementById('wyrStatus').dataset.kind"), timeout=6)
        report(rev == 'match', 'both picked: both shown together, in sync', repr(rev))
        # A double tap on Next: one step.
        await phone.evaluate("document.getElementById('wyrNext').click(); document.getElementById('wyrNext').click()")
        await asyncio.sleep(0.8)
        r2 = await host.evaluate("document.getElementById('wyrRound').textContent")
        report('2' in r2 and '3' not in r2.split('/')[0] if '/' in r2 else '2' in r2.split(' ')[0] or r2.startswith('2'), 'a double tap on Next moves one question', repr(r2))
        # The host reloads mid-game: back in the same place.
        await host.reload(); await asyncio.sleep(3)
        back = await wait_for(lambda: host.evaluate(f"({VIS})('playWyr') && document.getElementById('wyrRound').textContent"), timeout=8)
        report(back == r2, 'a reload mid-game comes back to the same question', f'{back!r}')
        panel = await host.evaluate("[!document.getElementById('modePanel').hidden, document.getElementById('libraryPanel').hidden, document.getElementById('tabMode').getAttribute('aria-selected')]")
        report(panel == [True, True, 'true'], 'opened in Play: Play’s own side panel (not the film library)', f'{panel}')
        # The rest: different picks once, then the same.
        picks = [('a', 'b'), ('b', 'b'), ('a', 'a'), ('b', 'a')]
        for hp, gp in picks:
            await host.click(f'#wyr_{hp}'); await asyncio.sleep(0.3); await phone.tap(f'#wyr_{gp}')
            await wait_for(lambda: host.evaluate("!document.getElementById('wyrNext').hidden"), timeout=6)
            await host.click('#wyrNext'); await asyncio.sleep(0.5)
        end = await wait_for(lambda: phone.evaluate(f"({VIS})('playEndCard') && document.getElementById('peScore').textContent"), timeout=8)
        rows = await phone.evaluate("document.querySelectorAll('#peList .pe-row').length")
        report(end == '60%' and rows == 5, 'the end: how in sync (3 of 5 = 60%), every question with both picks', f'{end!r} rows={rows}')
        await phone.screenshot(path='/tmp/e2e/play-end-phone.png')
        wide = await phone.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        report(wide <= 1, 'the phone: nothing sticks out sideways', f'{wide}px')
        await host.click('#peBack')
        stats = await wait_for(lambda: host.evaluate(f"({VIS})('playShelf') && document.querySelector('#playRivalry .pr-chip b').textContent"), timeout=6)
        report(stats == '1', 'back on the shelf: the game counted', repr(stats))
        await host.screenshot(path='/tmp/e2e/play-shelf-laptop.png')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
