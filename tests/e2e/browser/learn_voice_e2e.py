# Learn L2 (D-202): the server's voice, listening cards, speaking cards (heard by Whisper), the chat's 🔊, a sung song's words. E2E_FAKE_YT=1 E2E_FAKE_WHISPER=1 E2E_HLS_STUB=1
import asyncio, json, time, urllib.request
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
def post(url, body=b'{}'): return urllib.request.urlopen(urllib.request.Request(url, data=body, method='POST'), timeout=5).read()
def shift(days): urllib.request.urlopen(f'http://127.0.0.1:4198/learn-shift?ms={int(days * 86400000)}', timeout=5).read()
VIS = "(id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.offsetParent !== null; }"
EMIT = "(([name, msg]) => new Promise((r) => window.__bsSocket.timeout(8000).emit(name, msg, (e, x) => r(x))))"
COURSE = {c['w']: c for c in json.load(open('/home/claude/watch-sync/lib/data/learn/starter.json', encoding='utf-8'))['zh']}
async def card(page): return await page.evaluate("(() => { const f = document.getElementById('lnFront'); const w = f.querySelector('.ln-word'); const m = f.querySelector('.ln-mean'); return { kind: f.querySelector('.ln-listen') ? 'listen' : document.getElementById('lnSpeakBox').hidden === false ? 'speak' : !document.getElementById('lnTypeRow').hidden ? 'type' : w ? 'recognise' : 'recall', w: w && w.textContent, m: m && m.textContent }; })()")
async def main():
    post('http://127.0.0.1:4108/v1/models/deepdml/faster-whisper-large-v3-turbo-ct2')
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
        hc = await b.new_context(viewport={'width': 1280, 'height': 900}, permissions=['microphone']); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        for pg in (host, phone): pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        said = []; host.on('request', lambda r: said.append(r.url) if '/api/learn/say' in r.url else None)
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="learn"]')
        await wait_for(lambda: host.evaluate(f"({VIS})('lnSetup')"), timeout=8)
        await host.click('#lnPer [data-n="5"]'); await host.click('#lnBegin'); await phone.tap('#lnBegin')
        await wait_for(lambda: host.evaluate(f"({VIS})('lnDash')"), timeout=6)
        spk = await host.evaluate(f"({VIS})('lnSpeakRow') && document.getElementById('lnSpeakToggle').textContent")
        report(spk == 'On', 'speaking practice offered (Whisper is there), on', repr(spk))
        kinds = set(); listened = None; spoke = []
        async def answer_right(c):
            nonlocal listened
            cur = await host.evaluate("window.__lnCur()")
            if c['kind'] == 'listen':
                reads = await host.evaluate("[...document.querySelectorAll('#lnChoices .lnc-read')].map(e => e.textContent)")
                listened = listened or (cur['w'], reads)
                await host.click(f"#lnChoices .ln-choice[data-v={json.dumps(cur['w'], ensure_ascii=False)}]")
            elif c['kind'] == 'speak':
                post('http://127.0.0.1:4108/test/heard', json.dumps({'text': None if not spoke else 'banana'}).encode())
                box = await host.locator('#lnHold').bounding_box()
                await host.mouse.move(box['x'] + 20, box['y'] + 20); await host.mouse.down(); await asyncio.sleep(1.4); await host.mouse.up()
                heard = await wait_for(lambda: host.evaluate("document.getElementById('lnHeard').dataset.v"), timeout=8)
                spoke.append((cur['w'], heard, await host.evaluate("document.getElementById('lnHeard').textContent")))
                if len(spoke) <= 2: await host.screenshot(path=f'/tmp/e2e/learn-speak-{len(spoke)}.png')
                if heard != 'right':
                    more = await host.evaluate(f"({VIS})('lnSpeakMore')")
                    spoke[-1] = spoke[-1] + (more,)
                    await host.click('#lnSaidRight')
            elif c['kind'] == 'type':
                await host.fill('#lnType', cur['r'].replace(' ', '') if cur['r'] else cur['w']); await host.click('#lnCheck')
            else:
                v = cur['m'] if c['kind'] == 'recognise' else cur['w']
                await host.click(f"#lnChoices .ln-choice[data-v={json.dumps(v, ensure_ascii=False)}]")
            await wait_for(lambda: host.evaluate(f"({VIS})('lnRate')"), timeout=6)
            await host.evaluate("(() => { const b = [...document.querySelectorAll('#lnRate .btn')].find(x => !x.hidden && x.dataset.g === '3') || [...document.querySelectorAll('#lnRate .btn')].find(x => !x.hidden); b.click(); })()")
        import urllib.parse
        for day in range(10):
            n_before = len(said)
            await host.evaluate("document.getElementById('lnStart').click()")
            got = await wait_for(lambda: host.evaluate(f"({VIS})('lnSession')"), timeout=4)
            while got and await host.evaluate(f"({VIS})('lnSession')"):
                n_card = len(said)
                c = await card(host); kinds.add(c['kind'])
                await answer_right(c); await asyncio.sleep(0.25)
            await wait_for(lambda: host.evaluate(f"({VIS})('lnDone')"), timeout=4)
            if await host.evaluate(f"({VIS})('lnDone')"): await host.click('#lnBack')
            if 'speak' in kinds and len(spoke) >= 2 and listened: break
            shift(25)
            await asyncio.sleep(0.4)
        voiced = [u for u in said if '/api/learn/say' in u]
        ok_voice = voiced and urllib.request.urlopen(urllib.request.Request(voiced[0]), timeout=5).status == 200
        report(ok_voice, 'words said in the server’s voice (made once, served)', f'{len(voiced)} said')
        report(listened and listened[0] and all(listened[1]), 'a listening card: heard, then picked from words with their pinyin', f'{listened}')
        report(len(spoke) >= 2 and spoke[0][1] == 'right' and spoke[1][1] in ('no', 'close') and spoke[1][3], 'speaking cards: said and heard right; misheard → try again or “I said it right”', f'{spoke}')
        report({'recognise', 'listen'} <= kinds and 'speak' in kinds, 'the kinds over the days', f'{sorted(kinds)}')
        # The chat's 🔊: a message in the server's voice.
        before = len(said)
        await phone.fill('#chatInput', '晚上好'); await phone.press('#chatInput', 'Enter')
        await wait_for(lambda: host.evaluate("!!document.querySelector('.msg-say')"), timeout=8)
        await host.click('.msg-say')
        await asyncio.sleep(0.8)
        report(len(said) > before, 'the chat’s 🔊: the message in the server’s voice', f'{said[-1][-60:] if said else None}')
        # A song sung in Karaoke: its words for the one learning English.
        await host.click('#modePill [data-mode="karaoke"]'); await asyncio.sleep(0.6)
        await host.evaluate(EMIT, ['music:add', {'item': {'key': 'yta-dQw4w9WgXcQ', 'title': 'First', 'artist': 'A', 'duration': 20}, 'now': True}])
        await asyncio.sleep(5)
        await host.click('#modePill [data-mode="learn"]')
        sug = await wait_for(lambda: phone.evaluate("(() => { const r = [...document.querySelectorAll('#lnSugs .ln-sug')].filter(x => x.querySelector('.lns-src').textContent === '🎤').map(x => x.querySelector('b').textContent); return r.length && r; })()"), timeout=12)
        report(sug and ('song' in sug or 'line' in sug), 'a song sung in Karaoke: its words suggested to the one learning English (🎤)', f'{sug}')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
