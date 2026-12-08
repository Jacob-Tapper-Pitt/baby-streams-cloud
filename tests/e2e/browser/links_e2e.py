import json, asyncio
from playwright.async_api import async_playwright
res = []
def report(ok, label, extra=''): res.append(ok); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
BASE = 'http://127.0.0.1:4100'
V = "() => { const v=document.getElementById('video'); return {t:v.currentTime, paused:v.paused, now:Date.now(), src:v.currentSrc}; }"

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        ctx = await br.new_context(viewport={'width': 1280, 'height': 900})
        home = await ctx.new_page(); home.on('pageerror', lambda e: errs.append(str(e)))
        await home.goto(BASE + '/'); await asyncio.sleep(0.8)
        await home.fill('#hostPassword', 'test'); await home.click('#signinBtn'); await asyncio.sleep(1.0)
        await home.click('#addLink summary')

        async def add(url, title=''):
            await home.fill('#linkUrl', url); await home.fill('#linkTitle', title)
            await home.click('#linkAdd'); await asyncio.sleep(1.5)
            return await home.text_content('#linkMsg')

        m = await add(BASE + '/upstream/page.html')
        report('isn’t an HLS playlist' in m, 'a web page is refused with an explanation', m[:50])
        m = await add('http://10.0.0.1/stream.m3u8')
        report('private network' in m, 'a private address is refused', m[:50])
        m = await add(BASE + '/upstream/master.m3u8', 'Test HLS')
        report('HLS stream' in m, 'an HLS link is probed and added', m[:60])
        m = await add(BASE + '/upstream/movie.mp4', 'Link movie')
        report('MP4 video' in m, 'an MP4 link is probed and added', m[:60])
        await home.screenshot(path='/tmp/e2e/50-home-links.png')
        n = await home.locator('.item:has-text("Link movie")').count()
        sel = await home.get_attribute('.item:has-text("Link movie")', 'aria-checked')
        report(n == 1 and sel == 'true', 'the new link appears in the library, selected')

        # Create a room from the MP4 link and watch it together through the relay.
        await home.click('#tempRoomBtn'); await asyncio.sleep(0.8)
        guest_url = await home.input_value('#tempGuestLink')
        await home.click('#openTemp'); await asyncio.sleep(2)
        host = home
        g = await (await br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)).new_page()
        g.on('pageerror', lambda e: errs.append(str(e)))
        await g.goto(guest_url); await asyncio.sleep(2.5)
        await host.click('#playBtn'); await asyncio.sleep(6)
        a, b = await host.evaluate(V), await g.evaluate(V)
        T = max(a['now'], b['now']); gap = (b['t'] + (T - b['now'])/1000) - (a['t'] + (T - a['now'])/1000)
        report('/link/' in a['src'] and '/link/' in b['src'] and not a['paused'] and abs(gap) < 0.3, 'both watch the MP4 link through the relay, in sync', f'gap={gap:+.3f}s')
        title = await g.text_content('#videoTitle')
        report(title == 'Link movie', 'the guest sees the link title', repr(title))

        # HLS relay chain from inside a browser (playback itself needs hls.js on the host's build).
        chain = await g.evaluate("""async () => {
          const room = new URLSearchParams(location.search);
          const lib = await (await fetch('/api/videos', { headers: { 'X-Host-Password': 'test' } })).json();
          const hlsId = lib.links.find((l) => l.kind === 'hls').id;
          // Use this room's media token; it authorises relay requests for room members.
          const st = await (await fetch('/api/check/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: room.get('room'), role: 'guest', token: room.get('token') }) })).json();
          const t = encodeURIComponent(st.media.token);
          const master = await (await fetch(`/link/${hlsId}/index.m3u8?t=${t}`)).text();
          const media = master.split('\\n').find((l) => l.startsWith('/link/'));
          const list = await (await fetch(media)).text();
          const seg = list.split('\\n').find((l) => l.startsWith('/link/'));
          const r = await fetch(seg);
          const bytes = (await r.arrayBuffer()).byteLength;
          const noToken = (await fetch(`/link/${hlsId}/index.m3u8`)).status;
          return { mediaOk: !!media, segType: r.headers.get('content-type'), bytes, noToken, leaks: master.includes('upstream') };
        }""")
        report(chain['mediaOk'] and chain['bytes'] > 1000 and chain['segType'] == 'video/mp2t', 'HLS relay chain works from the browser', str(chain))
        report(chain['noToken'] == 403 and not chain['leaks'], 'relay needs a token and never reveals the source address')
        # Replace the link while both are watching: both reload where they were, still together.
        before = await host.evaluate(V)
        bad = await host.evaluate("""async () => { const id = (await (await fetch('/api/videos', { headers: { 'X-Host-Password': 'test' } })).json()).links.find((l) => l.title === 'Link movie').id;
          const r = await fetch(`/api/links/${id}/replace`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostPassword: 'test', url: location.origin + '/upstream/page.html' }) });
          return (await r.json()).error; }""")
        await asyncio.sleep(1)
        still = await host.evaluate(V)
        report(bad == 'not_media' and not still['paused'] and still['t'] > before['t'], 'a bad replacement is refused and playback carries on', bad)
        await host.evaluate("""async () => { const id = (await (await fetch('/api/videos', { headers: { 'X-Host-Password': 'test' } })).json()).links.find((l) => l.title === 'Link movie').id;
          await fetch(`/api/links/${id}/replace`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostPassword: 'test', url: location.origin + '/upstream/movie.mp4?fresh=1' }) }); }""")
        await asyncio.sleep(0.8)
        osd_h = await host.text_content('#osd'); osd_g = await g.text_content('#osd')
        await asyncio.sleep(5)
        a, b = await host.evaluate(V), await g.evaluate(V)
        T = max(a['now'], b['now']); gap = (b['t'] + (T - b['now'])/1000) - (a['t'] + (T - a['now'])/1000)
        report('updated' in osd_h and '已更新' in osd_g, 'both are told the stream was updated', f'{osd_h!r} / {osd_g!r}')
        report(a['t'] > before['t'] and not a['paused'] and abs(gap) < 0.3, 'after the replacement both continue from where they were, together', f"before={before['t']:.1f} after={a['t']:.1f} gap={gap:+.3f}s")

        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await br.close()
asyncio.run(main())
