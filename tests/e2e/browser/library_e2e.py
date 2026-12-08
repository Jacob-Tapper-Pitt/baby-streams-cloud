import asyncio
from playwright.async_api import async_playwright
res = []
def report(ok, label, extra=''): res.append(ok); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
BASE = 'http://127.0.0.1:4100'
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        home = await (await br.new_context(viewport={'width': 1280, 'height': 900})).new_page()
        await home.goto(BASE + '/'); await home.fill('#hostPassword', 'test'); await home.click('#signinBtn'); await asyncio.sleep(1.2)
        await home.click('.item:has-text("Spirited Away")')
        await home.click('#watchBtn'); await asyncio.sleep(1.5)
        guest_url = (await home.evaluate("fetch('/api/home', { headers: { 'X-Host-Session': JSON.parse(localStorage.getItem('bs.hostSession')) } }).then(r => r.json())"))['ourRoom']['guestUrl']
        report('role=guest' in guest_url and 'room=' in home.url, 'Our room is set to a library title from the start page')
        g = await (await br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)).new_page()
        await g.goto(guest_url); await asyncio.sleep(2.5)
        title = await g.text_content('#videoTitle')
        report(title == 'Spirited Away', 'the guest joins the library title', repr(title))
        out = await g.evaluate("""async () => {
          const q = new URLSearchParams(location.search);
          const st = await (await fetch('/api/check/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: q.get('room'), role: 'guest', token: q.get('token') }) })).json();
          const t = encodeURIComponent(st.media.token);
          const master = await (await fetch(`/media/jf/jf-aaa111/master.m3u8?t=${t}`)).text();
          const media = await (await fetch(master.split('\\n').find((l) => l.startsWith('/media/')))).text();
          const seg = await fetch(media.split('\\n').find((l) => l.startsWith('/media/')));
          const bytes = (await seg.arrayBuffer()).byteLength;
          const lib = await (await fetch('/api/videos', { headers: { 'X-Host-Password': 'test' } })).json();
          const poster = lib.library.find((x) => x.id === 'jf-aaa111').poster;
          const pOk = (await fetch(poster)).headers.get('content-type');
          const forged = (await fetch(poster.replace(/[^/]+$/, 'AAAAAAAAAAAAAAAA'))).status;
          const noAuth = (await fetch('/api/videos')).status;
          const noTok = (await fetch('/media/jf/jf-aaa111/master.m3u8')).status;
          return { bytes, leaks: /ApiKey|api_key|key-/.test(master + media), pOk, forged, noAuth, noTok };
        }""")
        report(out['bytes'] == 8192 and not out['leaks'], "library stream chain works from the guest's browser, no key leaks", str(out))
        report(out['pOk'] == 'image/jpeg' and out['forged'] == 404, 'posters need their signature')
        report(out['noAuth'] == 401 and out['noTok'] == 403, 'the catalog needs the host password; streams need a room token')
        await br.close()
        print(f'{sum(res)}/{len(res)} passed')
asyncio.run(main())
