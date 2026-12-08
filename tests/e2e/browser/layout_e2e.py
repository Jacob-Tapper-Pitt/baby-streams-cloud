# Layout across the six modes (D-204): no mode's stage covers the chat — on a phone the
# stage ends above it (and a tap there lands in the chat); on a laptop they sit side by side.
# E2E_FAKE_YT=1
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
MODES = ['cinema', 'music', 'karaoke', 'play', 'explore', 'learn']
PHONE = """(() => {
  // The stage: a mode's, or Cinema's video area. A long one (Play's shelf) scrolls the page:
  // the chat is then brought into view before its taps are tried.
  const vidBox = document.getElementById('video') && document.getElementById('video').closest('.video-wrap, .player, .stage-wrap, figure, div');
  const st = [...document.querySelectorAll('.mode-stage'), vidBox].filter((e) => e && e.offsetParent !== null).map((e) => e.getBoundingClientRect()).sort((a, b) => b.bottom - a.bottom)[0];
  const side = document.querySelector('aside.side, .side');
  const stageBottom = st ? Math.round(st.bottom + scrollY) : null; const sideTopDoc = Math.round(side.getBoundingClientRect().top + scrollY);
  side.scrollIntoView({ block: 'start' }); const sr = side.getBoundingClientRect();
  // Points across the chat's top part: each should land inside the side panel.
  const y = sr.top + 24; const pts = [0.2, 0.5, 0.8].map((f) => { const e = document.elementFromPoint(sr.left + sr.width * f, Math.min(innerHeight - 4, y)); return !!(e && e.closest('aside.side, .side')); });
  const sideH = Math.round(side.getBoundingClientRect().height);
  scrollTo(0, 0);
  const box = document.getElementById('chatInput').getBoundingClientRect();
  return { stageBottom, sideTop: sideTopDoc, sideH, hits: pts, inputOnScreen: box.bottom <= innerHeight && box.top >= 0, wide: document.documentElement.scrollWidth - innerWidth };
})()"""
LAPTOP = """(() => {
  const sec = document.querySelector('section.primary').getBoundingClientRect(); const side = document.querySelector('aside.side, .side').getBoundingClientRect();
  const e = document.elementFromPoint(side.left + side.width / 2, side.top + 60);
  return { primaryRight: Math.round(sec.right), sideLeft: Math.round(side.left), inSide: !!(e && e.closest('aside.side, .side')), wide: document.documentElement.scrollWidth - innerWidth };
})()"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        hc = await b.new_context(viewport={'width': 1280, 'height': 900}); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        # Learn set up for both (its dashboard is the tallest stage).
        await host.click('#modePill [data-mode="learn"]'); await asyncio.sleep(1.5)
        if await host.evaluate("!document.getElementById('lnBegin').closest('[hidden]')"): await host.click('#lnBegin')
        if await phone.evaluate("!document.getElementById('lnBegin').closest('[hidden]')"): await phone.tap('#lnBegin')
        await asyncio.sleep(1)
        for m in MODES:
            await host.click(f'#modePill [data-mode="{m}"]'); await asyncio.sleep(1.6)
            ph = await phone.evaluate(PHONE); lp = await host.evaluate(LAPTOP)
            ok_phone = ph['stageBottom'] is not None and ph['stageBottom'] <= ph['sideTop'] + 1 and all(ph['hits']) and ph['wide'] <= 1 and ph['sideH'] >= 240
            report(ok_phone, f'{m}, phone: the stage ends above the chat (never squeezed); taps there land in the chat; nothing sideways', f'{ph}')
            if m != 'play': report(ph['inputOnScreen'], f'{m}, phone: the message box on the screen without scrolling', f"{ph['inputOnScreen']}")
            report(lp['primaryRight'] <= lp['sideLeft'] + 1 and lp['inSide'] and lp['wide'] <= 1, f'{m}, laptop: the stage and the side panel side by side', f'{lp}')
            await phone.screenshot(path=f'/tmp/e2e/layout-{m}-phone.png'); await host.screenshot(path=f'/tmp/e2e/layout-{m}-laptop.png')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
