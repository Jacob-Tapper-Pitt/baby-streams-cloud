import json, asyncio
from playwright.async_api import async_playwright
res = []
def report(ok, label, extra=''): res.append(ok); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
BASE = 'http://127.0.0.1:4100'
V = "() => { const v=document.getElementById('video'); return {t:v.currentTime, paused:v.paused, now:Date.now()}; }"
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        # Both browsers report the same stream start date, as a date-stamped
        # live stream does (Safari exposes it as getStartDate()).
        START = "HTMLMediaElement.prototype.getStartDate = function () { return new Date(1790000000000); };"
        hctx = await br.new_context(viewport={'width': 1280, 'height': 900}); await hctx.add_init_script(START)
        home = await hctx.new_page()
        home.on('pageerror', lambda e: errs.append(str(e)))
        await home.goto(BASE + '/'); await asyncio.sleep(0.6)
        made = await home.evaluate("""async () => {
          const a = await (await fetch('/api/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostPassword: 'test', url: location.origin + '/upstream/movie.mp4?live', title: 'Live test' }) })).json();
          await fetch('/api/test/mark-live/' + a.link.id);
          const r = await (await fetch('/api/room/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostPassword: 'test', videoId: a.link.id }) })).json();
          return r; }""")
        await home.goto(made['hostUrl']); host = home
        gctx = await br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True); await gctx.add_init_script(START)
        g = await gctx.new_page()
        g.on('pageerror', lambda e: errs.append(str(e)))
        await g.goto(made['guestUrl']); await asyncio.sleep(2.5)
        await host.click('#playBtn'); await asyncio.sleep(7)
        a, b = await host.evaluate(V), await g.evaluate(V)
        T = max(a['now'], b['now']); gap = (b['t'] + (T - b['now'])/1000) - (a['t'] + (T - a['now'])/1000)
        label_h = await host.text_content('#timeCur'); label_g = await g.text_content('#timeCur')
        live_attr = await g.get_attribute('#player', 'data-live')
        await host.locator('body').press('i'); await asyncio.sleep(0.6)
        stats = await host.text_content('#statsText')
        canon = float(stats.split('(')[2].split(' canonical')[0]) if 'canonical' in stats else 0
        report(label_h == 'LIVE' and label_g == '直播' and live_attr == 'true', 'live streams show LIVE instead of a duration', f'{label_h} / {label_g}')
        report(abs(canon - (1790000000 + a['t'])) < 1, 'the shared timeline is the stream\'s own wall-clock time', f'canonical={canon:.1f}')
        report(not a['paused'] and not b['paused'] and abs(gap) < 0.35, 'both play the live stream together', f'gap={gap:+.3f}s')
        await host.locator('body').press('k'); await asyncio.sleep(2)
        a, b = await host.evaluate(V), await g.evaluate(V)
        report(a['paused'] and b['paused'] and abs(a['t'] - b['t']) < 0.25, 'pausing a live stream pauses both on the same frame', f"{a['t']:.2f} / {b['t']:.2f}")
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await br.close()
asyncio.run(main())
