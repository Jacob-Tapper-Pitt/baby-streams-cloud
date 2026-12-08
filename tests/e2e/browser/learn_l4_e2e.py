# Learn L3–L4 (D-203, D-204): tones (heard from a recording: a rising tone), corrections in chat, the language swap (kept across a reload), a word a day each, progress by week. E2E_FAKE_YT=1
import asyncio, json, time, os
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
# A plain absolute path: Chrome won't read a fake capture file through ".." (it gave silence, without an error).
WAV = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'fixtures', 'tone2-rising.wav'))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', f'--use-file-for-fake-audio-capture={WAV}', '--autoplay-policy=no-user-gesture-required'])
        hc = await b.new_context(viewport={'width': 1280, 'height': 900}, permissions=['microphone']); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        for pg in (host, phone): pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="learn"]')
        await wait_for(lambda: host.evaluate(f"({VIS})('lnSetup')"), timeout=8)
        await host.click('#lnBegin')
        ps = await wait_for(lambda: phone.evaluate(f"({VIS})('lnSetup')"), timeout=8)
        await phone.tap('#lnBegin')
        await wait_for(lambda: host.evaluate(f"({VIS})('lnTonesBtn')"), timeout=6)
        # Tone practice: a round, then saying it (the microphone plays a rising tone).
        await host.click('#lnTonesBtn')
        await wait_for(lambda: host.evaluate(f"({VIS})('lnTonePractice')"), timeout=4)
        want = await host.evaluate("window.__lnTp().rounds[0].tone")
        await host.click(f"#ltpTones [data-t='{want}']")
        ok1 = await host.evaluate("document.querySelector('#ltpTones .right').dataset.t")
        box = await host.locator('#ltpHold').bounding_box()
        await host.mouse.move(box['x'] + 20, box['y'] + 20); await host.mouse.down(); await asyncio.sleep(3.7); await host.mouse.up()
        cell = await wait_for(lambda: host.evaluate("(() => { const c = document.querySelector('#ltpStrip .tone-cell'); return c && [c.className, c.querySelector('.tc-say').textContent, !!c.querySelector('.tc-theirs')]; })()"), timeout=8)
        heard2 = cell and (('right' in cell[0] and want == 2) or ('2nd' in cell[1]))
        report(ok1 == str(want) and cell and heard2 and cell[2], 'tone practice: picked; said it — heard as the 2nd (rising), drawn against the ideal', f'want={want} {cell}')
        await host.screenshot(path='/tmp/e2e/tones-laptop.png')
        await host.click('#ltpQuit')
        # A correction: the guest practises English; the host corrects it.
        await phone.fill('#chatInput', 'I am go to shop'); await phone.press('#chatInput', 'Enter')
        await wait_for(lambda: host.evaluate("!!document.querySelector('.msg-fix-btn')"), timeout=8)
        await host.click('.msg-fix-btn')
        await host.fill('.msg-fix-edit textarea', 'I am going to the shop'); await host.fill('.msg-fix-edit input', '“go” → “going”, and “the shop”')
        await host.click('.msg-fix-edit .btn.primary')
        fix = await wait_for(lambda: phone.evaluate("(() => { const f = document.querySelector('.msg-fix'); return f && [[...f.querySelectorAll('del')].map(e => e.textContent.trim()), [...f.querySelectorAll('ins')].map(e => e.textContent.trim()), f.querySelector('.mf-note') && f.querySelector('.mf-note').textContent]; })()"), timeout=6)
        report(fix and 'go' in fix[0] and 'going' in fix[1] and any('the' in x for x in fix[1]) and fix[2], 'a correction: on both pages, what went and what came, with its note', f'{fix}')
        on_host = await host.evaluate("!!document.querySelector('.msg-fix ins')")
        await phone.tap('.msg-fix .btn')
        kept = await wait_for(lambda: phone.evaluate("document.querySelector('.msg-fix .btn').disabled"), timeout=6)
        report(on_host and kept, 'the one corrected keeps it to learn (“＋ Learn it”)')
        await phone.screenshot(path='/tmp/e2e/correction-phone.png')
        # The language swap, for both, kept across a reload.
        await host.click('#tabChat') if await host.evaluate("!!document.getElementById('tabChat')") else None
        await host.click('#swapBtn'); await host.click('#swapGo')
        hb = await wait_for(lambda: host.evaluate(f"({VIS})('swapBar') && document.getElementById('swapText').textContent"), timeout=6)
        pb = await wait_for(lambda: phone.evaluate("!document.getElementById('swapBar').hidden && document.getElementById('swapText').textContent"), timeout=6)
        report(hb and 'Chinese' in hb and pb and '中文' in pb and '英文' in pb, 'the language swap on both: Chinese first, the time left (each in their own language)', f'{hb!r} / {pb!r}')
        await phone.reload(); await asyncio.sleep(3)
        again = await wait_for(lambda: phone.evaluate("!document.getElementById('swapBar').hidden && document.getElementById('swapText').textContent"), timeout=8)
        report(again and ('9:' in again or '10:' in again), 'a reload: the same swap, the same time left', repr(again))
        await host.click('#swapStop')
        gone = await wait_for(lambda: phone.evaluate("document.getElementById('swapBar').hidden"), timeout=6)
        report(gone, 'stopped: gone from both')
        # A word a day for each other.
        await host.click('#modePill [data-mode="learn"]') if not await host.evaluate("document.body.dataset.mode === 'learn'") else None
        await wait_for(lambda: host.evaluate(f"({VIS})('lnGift')"), timeout=6)
        await host.fill('#lngWord', 'hug'); await host.click('#lngSend')
        sent = await wait_for(lambda: host.evaluate("document.getElementById('lngSent').textContent"), timeout=6)
        got = await wait_for(lambda: phone.evaluate("[...document.querySelectorAll('#lnSugs .ln-sug')].some(x => x.querySelector('b').textContent === 'hug' && x.querySelector('.lns-src').textContent === '🎁')"), timeout=6)
        report(sent and 'hug' in sent and got, 'a word for the guest (its meaning translated): in her suggestions, 🎁', repr(sent))
        twice = await host.evaluate("new Promise((r) => window.__bsSocket.timeout(5000).emit('learn:gift', { w: 'kiss', tz: 0 }, (e, x) => r(x && x.error)))")
        report(twice == 'sent_today', 'one a day', repr(twice))
        await phone.fill('#lngWord', '抱抱'); await phone.fill('#lngMeaning', 'a hug'); await phone.tap('#lngSend')
        streak = await wait_for(lambda: phone.evaluate("document.getElementById('lngStreak').textContent"), timeout=6)
        await host.evaluate("document.getElementById('lnSettings') && 0")
        hstreak = await wait_for(lambda: host.evaluate("(async () => { const r = await new Promise((res) => window.__bsSocket.timeout(5000).emit('learn:giftState', { tz: 0 }, (e, x) => res(x))); return r && r.streak; })()"), timeout=6)
        report(streak and hstreak == 1, 'both sent one today: a streak of one, for both', f'{streak!r} {hstreak}')
        # Progress by week.
        bars = await wait_for(lambda: host.evaluate("[document.querySelectorAll('#lnw_host rect').length, document.querySelectorAll('#lnw_guest rect').length]"), timeout=6)
        report(bars == [8, 8], 'progress: eight weeks for each of them', f'{bars}')
        await phone.screenshot(path='/tmp/e2e/learn-dash-phone.png')
        # Learn's stage stays in its place: its content scrolls inside, not over the chat.
        over = await phone.evaluate("(() => { const st = document.querySelector('.mode-stage').getBoundingClientRect(); const ls = document.getElementById('learnStage'); const chat = document.getElementById('chatPanel').getBoundingClientRect(); return [Math.round(st.bottom), Math.round(chat.top), ls.scrollHeight > ls.clientHeight]; })()")
        report(over[0] <= over[1] + 1, 'the phone: Learn’s stage ends above the chat (its content scrolls inside)', f'{over}')
        wide = await phone.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        report(wide <= 1, 'the phone: nothing sticks out sideways', f'{wide}px')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
