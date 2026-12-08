# Smooth rendering (D-95): while a film plays, nothing animates or blurs over
# it, and the page itself barely changes (reported: stutter with plenty of buffer).
import asyncio, json
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
PROBE = """() => new Promise((resolve) => {
  let muts = 0;
  const mo = new MutationObserver((l) => { muts += l.length; });
  mo.observe(document.getElementById('player'), { subtree: true, childList: true, attributes: true, characterData: true });
  setTimeout(() => {
    mo.disconnect();
    const running = document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a.effect && a.effect.target && (a.effect.target.className && a.effect.target.className.baseVal !== undefined ? a.effect.target.className.baseVal : a.effect.target.className || a.effect.target.tagName)) + ':' + (a.animationName || ''));
    resolve({ mutationsPerSec: Math.round(muts / 3), running });
  }, 3000);
})"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        host = await (await b.new_context()).new_page()
        guest = await (await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)).new_page()
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#playBtn'); await asyncio.sleep(3)
        await guest.tap('#gestureLayer'); await asyncio.sleep(0.3)  # controls showing
        shown = await guest.evaluate(PROBE)
        await asyncio.sleep(4)  # controls hide
        hidden = await guest.evaluate(PROBE)
        print('CONTROLS SHOWN :', shown); print('CONTROLS HIDDEN:', hidden)
        res = []
        def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
        report(shown['mutationsPerSec'] <= 40, 'with the controls up, the page barely changes while the film plays (was 379 a second)', f"{shown['mutationsPerSec']}/s")
        report(not shown['running'] and not hidden['running'], 'nothing animates over or around a playing film', f"{shown['running'] or hidden['running']}")
        blur = await guest.evaluate("[...document.querySelectorAll('#player *')].filter(e => { const s = getComputedStyle(e); return (s.backdropFilter && s.backdropFilter !== 'none') || (s.webkitBackdropFilter && s.webkitBackdropFilter !== 'none'); }).length")
        report(blur == 0, 'no backdrop blur over the video', f'{blur}')
        stats = None
        await guest.keyboard.press('i'); await asyncio.sleep(0.6)
        stats = await guest.text_content('#statsText')
        import re as _re
        def freezes(text):
            m = _re.search(r'freezes (\d+)/min', text or '')
            return int(m.group(1)) if m else None
        f0 = freezes(stats)
        # A busy page (600 ms) must not count as a video freeze: the video
        # keeps playing; only the callback is late.
        await guest.evaluate("(() => { const t = performance.now(); while (performance.now() - t < 600) {} })()")
        await asyncio.sleep(1.5)
        f1 = freezes(await guest.text_content('#statsText'))
        report(f0 is not None and f1 is not None and f1 == f0, 'the freeze detector reports, and a busy page is not counted as a video freeze', f'before={f0} after={f1}')
        report('sync jumps' in stats, 'the stats count the sync engine’s own jumps too', [l for l in stats.split('\n') if 'sync gap' in l][0][:120] if stats else '')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
