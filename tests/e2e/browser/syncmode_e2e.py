# Sync style (D-97, D-98): chosen per device, learned from real hitches,
# overridable in Settings, and remembered.
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
# A browser that hitches on speed changes: after each ratechange, no new
# frame is presented for 400 ms (what the host's iPhone did).
HITCHY = """
(() => {
  const orig = HTMLVideoElement.prototype.requestVideoFrameCallback;
  if (!orig) return;
  let lastRate = 0, frozenPresented = null;
  document.addEventListener('ratechange', () => { lastRate = performance.now(); }, true);
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) {
    return orig.call(this, (now, meta) => {
      const since = performance.now() - lastRate;
      if (since < 400) {
        if (frozenPresented === null) frozenPresented = meta.presentedFrames;
        return setTimeout(() => cb(performance.now(), { ...meta, presentedFrames: frozenPresented, mediaTime: meta.mediaTime }), 400 - since);
      }
      frozenPresented = null;
      cb(now, meta);
    });
  };
})();
"""
async def stats(pg):
    await pg.evaluate("document.activeElement && document.activeElement.blur()")
    await pg.keyboard.press('i'); await asyncio.sleep(0.6)
    txt = await pg.text_content('#statsText'); await pg.keyboard.press('i')
    return [l for l in txt.split('\n') if l.startswith('sync mode')][0]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        host = await (await b.new_context()).new_page()
        await host.goto(urls['movie']['host']); await asyncio.sleep(1.5)
        await host.click('#playBtn'); await asyncio.sleep(1)
        desk = await (await b.new_context(viewport={'width': 1280, 'height': 800})).new_page()
        desk.on('pageerror', lambda e: errs.append(str(e)))
        await desk.goto(urls['movie']['guest']); await asyncio.sleep(3)
        s = await stats(desk)
        report('precise (desktop browser)' in s, 'a desktop browser syncs precisely', s)
        phone = await (await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)).new_page()
        await phone.goto(urls['movie']['guest']); await asyncio.sleep(3)
        s = await stats(phone)
        report('smooth' in s, 'a touch-screen browser syncs smoothly', s)
        await phone.close()
        hw = await (await b.new_context(viewport={'width': 1280, 'height': 800}, user_agent='Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00; HMSCore 6.13.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.5.302 Mobile Safari/537.36')).new_page()
        await hw.goto(urls['movie']['guest']); await asyncio.sleep(3)
        s = await stats(hw)
        report('smooth (phone or tablet browser)' in s, 'the Huawei Browser (the real guest’s) gets smooth sync', s)
        await hw.close()

        # A desktop browser that turns out to hitch: learned, and remembered.
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800})
        await hctx.add_init_script(HITCHY)
        hit = await hctx.new_page()
        hit.on('pageerror', lambda e: errs.append(str(e)))
        await hit.goto(urls['movie']['guest']); await asyncio.sleep(3)
        learned = False
        for _ in range(8):
            # Knock it out of step so the precise engine corrects with a speed change.
            await hit.evaluate("(() => { const v = document.getElementById('video'); v.currentTime = v.currentTime + 0.35; })()")
            await asyncio.sleep(3)
            if 'learned on this device' in await stats(hit): learned = True; break
        report(learned, 'freezes right after speed changes switch this device to smooth sync by itself', await stats(hit))
        # Still freezing after speed changes, now in smooth mode: speed changes stop (D-114).
        nospeed = False
        for _ in range(8):
            await hit.evaluate("(() => { const v = document.getElementById('video'); v.currentTime = v.currentTime - 0.6; })()")
            await asyncio.sleep(4)
            if 'no speed changes on this device' in await stats(hit): nospeed = True; break
        report(nospeed, 'still freezing after speed changes: they stop on this device (the freeze loop is broken)', await stats(hit))
        await hit.evaluate("window.__rc = 0; document.getElementById('video').addEventListener('ratechange', () => window.__rc++)")
        for _ in range(2):
            await hit.evaluate("(() => { const v = document.getElementById('video'); v.currentTime = v.currentTime - 0.7; })()")
            await asyncio.sleep(4)
        rc = await hit.evaluate('window.__rc')
        gap = await hit.evaluate("document.getElementById('video').playbackRate")
        report(rc == 0 and gap == 1, 'out of step again: no speed change; a jump corrects it', f'{rc} speed changes, rate {gap}')
        await hit.reload(); await asyncio.sleep(3)
        s2 = await stats(hit)
        report('learned on this device' in s2 and 'no speed changes on this device' in s2, 'both are remembered for next time', s2)

        # The guest's own choice wins, and is remembered. (The earlier pages
        # used the same guest link, which took this one's seat: rejoin.)
        await desk.reload(); await asyncio.sleep(3)
        await desk.click('#settingsBtn'); await asyncio.sleep(0.3)
        chips = await desk.evaluate("[...document.querySelectorAll('#syncChips .chip span')].map(s => s.textContent)")
        report(len(chips) == 3 and await desk.is_visible('#syncSection'), 'Settings offer Automatic, Smooth and Precise to the guest', f'{chips}')
        await desk.click('#syncChips [data-sync="smooth"]'); await desk.click('#settingsClose')
        s_now = await stats(desk)
        report('smooth (your choice)' in s_now, 'choosing Smooth applies at once', s_now)
        await desk.reload(); await asyncio.sleep(3)
        report('smooth (your choice)' in await stats(desk), 'and stays after a reload')
        await host.click('#settingsBtn'); await asyncio.sleep(0.3)
        report(not await host.is_visible('#syncSection'), 'the host doesn’t get it (the host never follows)')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
