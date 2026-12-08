# Draw & Guess and Draw together (D-194).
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
INK = "(() => { const c = document.getElementById('dgCanvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 0) n++; return n; })()"
async def scribble(page, pts):
    box = await page.locator('#dgCanvas').bounding_box()
    await page.mouse.move(box['x'] + box['width'] * pts[0][0], box['y'] + box['height'] * pts[0][1]); await page.mouse.down()
    for x, y in pts[1:]: await page.mouse.move(box['x'] + box['width'] * x, box['y'] + box['height'] * y, steps=6)
    await page.mouse.up()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        hc = await b.new_context(viewport={'width': 1280, 'height': 860}); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        for pg in (host, phone): pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="play"]')
        await wait_for(lambda: phone.evaluate(f"({VIS})('drawCard')"), timeout=8)
        # Our words: the guest adds three.
        for en, zh in [('our cat Mimi', '咪咪'), ('Shanghai', '上海'), ('hot chocolate', '')]:
            await phone.evaluate(f"document.getElementById('owEn').value = {json.dumps(en)}; document.getElementById('owZh').value = {json.dumps(zh)}; document.getElementById('owAdd').click()")
            await asyncio.sleep(0.4)
        ours = await wait_for(lambda: host.evaluate("[...document.querySelectorAll('#drawCats .chip')].map(c => c.textContent).find(x => /3/.test(x))"), timeout=6)
        report(ours, 'our words: the guest adds three; the card offers them', repr(ours))
        # The host starts Draw & Guess.
        await host.click('#drawRounds [data-n="1"]'); await host.click('#drawSecs [data-n="60"]'); await host.click('#drawStart')
        offers = await wait_for(lambda: host.evaluate(f"({VIS})('dgChoose') && document.querySelectorAll('#dgOffer .dg-offer').length"), timeout=8)
        wait = await wait_for(lambda: phone.evaluate(f"({VIS})('dgWait') && document.getElementById('dgWait').textContent"), timeout=6)
        report(offers == 3 and wait, 'the drawer picks from three words; the guesser waits, told who is choosing', f'{offers} {wait!r}')
        await host.click('#dgOffer .dg-offer:nth-child(1)')
        word = await wait_for(lambda: host.evaluate("document.getElementById('dgWord').textContent"), timeout=6)
        zh = await host.evaluate("document.getElementById('dgWordSub').textContent")
        hint = await wait_for(lambda: phone.evaluate("document.getElementById('dgWord').textContent"), timeout=6)
        en = word.split(':', 1)[1].strip() if ':' in word else word
        report(en and hint and en.lower() not in hint.lower() and set(hint.replace(' ', '')) <= {'_'}, 'the drawer sees the word; the guesser only blanks', f'{en!r} / {hint!r}')
        await scribble(host, [(0.2, 0.2), (0.5, 0.6), (0.8, 0.3)]); await scribble(host, [(0.3, 0.8), (0.7, 0.8)])
        ink = await wait_for(lambda: phone.evaluate(INK), timeout=5)
        report(ink > 50, 'the host draws: it appears on the guest’s phone', f'{ink} px')
        await phone.reload(); await asyncio.sleep(3)
        ink2 = await wait_for(lambda: phone.evaluate(f"({VIS})('playDraw') && {INK}"), timeout=8)
        report(ink2 > 50, 'the guest reloads: the whole drawing is back', f'{ink2} px')
        # A near miss, then the answer in Chinese.
        near = en[:-1] if len(en) >= 5 else None
        if near:
            await phone.fill('#dgGuess', near); await phone.tap('#dgSend')
            close = await wait_for(lambda: phone.evaluate("document.getElementById('dgClose').classList.contains('go') && document.getElementById('dgClose').textContent"), timeout=5)
            report(close, 'a near miss: “close!”, for the guesser', repr(close))
        await phone.fill('#dgGuess', zh or en); await phone.tap('#dgSend')
        got = await wait_for(lambda: host.evaluate(f"({VIS})('dgReveal') && document.getElementById('dgRevealWho').textContent"), timeout=6)
        report(got and ('+' in got), 'the answer (in Chinese): revealed for both, with the points', repr(got))
        await host.screenshot(path='/tmp/e2e/draw-reveal-laptop.png')
        # The guest's turn: picks, then gives up.
        await host.click('#dgRevealNext')
        await wait_for(lambda: phone.evaluate(f"({VIS})('dgChoose')"), timeout=8)
        await phone.tap('#dgOffer .dg-offer:nth-child(1)')
        await wait_for(lambda: phone.evaluate(f"({VIS})('dgTools')"), timeout=6)
        await phone.screenshot(path='/tmp/e2e/draw-tools-phone.png')
        wide = await phone.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        report(wide <= 1, 'the phone, drawing: nothing sticks out sideways', f'{wide}px')
        await phone.tap('#dgGiveUp')
        await wait_for(lambda: phone.evaluate(f"({VIS})('dgReveal')"), timeout=6)
        await phone.tap('#dgRevealNext')
        end = await wait_for(lambda: host.evaluate(f"({VIS})('playEndCard') && [document.getElementById('peScore').textContent, document.getElementById('peBadge').textContent]"), timeout=8)
        report(end and 'Guest' in end[1], 'the end: both scores, the guesser of the first turn wins', f'{end}')
        await host.evaluate("document.getElementById('galleryRefresh').click()")
        gal = await wait_for(lambda: host.evaluate("document.querySelectorAll('#galleryList .pp-draw').length"), timeout=6)
        report(gal == 1, 'the gallery has the drawing (the empty one isn’t kept)', f'{gal}')
        # Draw together.
        await host.click('#peBack'); await wait_for(lambda: host.evaluate(f"({VIS})('canvasCard')"), timeout=6)
        await host.click('#canvasStart')
        okc = await wait_for(lambda: phone.evaluate(f"({VIS})('playDraw') && ({VIS})('dgTools')"), timeout=8)
        okh = await wait_for(lambda: host.evaluate(f"({VIS})('playDraw') && ({VIS})('dgTools')"), timeout=4)
        report(okc and okh, 'Draw together opens for both (right after a game)')
        await scribble(host, [(0.1, 0.1), (0.4, 0.4)])
        bp = await phone.locator('#dgCanvas').bounding_box()
        await phone.mouse.move(bp['x'] + bp['width'] * 0.6, bp['y'] + bp['height'] * 0.6); await phone.mouse.down(); await phone.mouse.move(bp['x'] + bp['width'] * 0.9, bp['y'] + bp['height'] * 0.9, steps=6); await phone.mouse.up()
        await asyncio.sleep(1)
        hi = await host.evaluate("(() => { const c = document.getElementById('dgCanvas'); const d = c.getContext('2d').getImageData(Math.round(c.width * 0.75), Math.round(c.height * 0.75), 4, 4).data; return d[3] > 0; })()")
        gi = await phone.evaluate("(() => { const c = document.getElementById('dgCanvas'); const d = c.getContext('2d').getImageData(Math.round(c.width * 0.25), Math.round(c.height * 0.25), 4, 4).data; return d[3] > 0; })()")
        report(hi and gi, 'Draw together: each sees the other’s strokes', f'{hi} {gi}')
        await host.click('#dgSave'); await asyncio.sleep(0.8)
        await host.evaluate("document.getElementById('galleryRefresh').click()")
        gal2 = await wait_for(lambda: host.evaluate("document.querySelectorAll('#galleryList .pp-draw').length === 2"), timeout=6)
        report(gal2, 'saved to the gallery')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
