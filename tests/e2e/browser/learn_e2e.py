# Learn L1 (D-201): learners, the course, sessions (right, wrong and back again), both progresses, words from a chat. E2E_FAKE_YT=1 (the stand-in dictionary)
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
CARD = "(() => { const w = document.querySelector('#lnFront .ln-word, #lnFront .ln-mean'); const r = document.querySelector('#lnFront .ln-read'); return w ? [w.textContent, r ? r.textContent : ''] : null; })()"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        hc = await b.new_context(viewport={'width': 1280, 'height': 900}); pc = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        host = await hc.new_page(); phone = await pc.new_page()
        for pg in (host, phone): pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        errs = []; host.on('pageerror', lambda e: errs.append(str(e)[:160])); phone.on('pageerror', lambda e: errs.append(str(e)[:160]))
        await host.goto(urls['our']['host']); await phone.goto(urls['our']['guest']); await asyncio.sleep(2.5)
        await host.click('#modePill [data-mode="learn"]')
        hs = await wait_for(lambda: host.evaluate(f"({VIS})('lnSetup') && document.querySelector('#lnTargets .on').dataset.t"), timeout=8)
        ps = await wait_for(lambda: phone.evaluate(f"({VIS})('lnSetup') && document.querySelector('#lnTargets .on').dataset.t"), timeout=8)
        report(hs == 'zh' and ps == 'en', 'each starts with the other’s language chosen', f'{hs} / {ps}')
        await host.click('#lnPer [data-n="5"]'); await host.click('#lnBegin'); await phone.tap('#lnBegin')
        both = await wait_for(lambda: phone.evaluate(f"({VIS})('lnDash') && [document.querySelector('#lnCard_host .lnc-what').textContent, document.querySelector('#lnCard_guest .lnc-what').textContent]"), timeout=8)
        report(both and both[0] == '在学中文' and both[1] == '在学英文', 'both learners on both pages', f'{both}')
        # The host's session: 你好 first; one right (Good), one wrong (Again, back later).
        await host.click('#lnStart')
        first = await wait_for(lambda: host.evaluate(f"({VIS})('lnSession') && {CARD}"), timeout=6)
        report(first == ['你好', 'nǐ hǎo'], 'the first card: 你好 with its pinyin', f'{first}')
        await host.click("#lnChoices .ln-choice >> text='hello'")
        fb = await host.evaluate("document.getElementById('lnFeedback').dataset.ok")
        await host.click('#lnRate [data-g="3"]')
        second = await wait_for(lambda: host.evaluate(CARD), timeout=4)
        wrong = await host.evaluate("[...document.querySelectorAll('#lnChoices .ln-choice')].map(b => b.textContent)")
        right_m = {'谢谢': 'thank you', '不客气': "you're welcome", '对不起': 'sorry', '没关系': "it's okay"}.get(second[0])
        await host.click(f"#lnChoices .ln-choice >> text='{[w for w in wrong if w != right_m][0]}'")
        fb2 = await host.evaluate("document.getElementById('lnFeedback').dataset.ok")
        await host.click('#lnRate [data-g="1"]')
        seen = []; back = False
        course = {c['w']: c['m'] for c in json.load(open('/home/claude/watch-sync/lib/data/learn/starter.json', encoding='utf-8'))['zh']}
        for _ in range(12):
            c = await wait_for(lambda: host.evaluate(f"({VIS})('lnSession') && {CARD}"), timeout=3)
            if not c: break
            seen.append(c[0])
            if c[0] == second[0]: back = True
            # Answer right: the meaning that belongs to it (from the course).
            await host.click(f"#lnChoices .ln-choice >> text={json.dumps(course[c[0]])}")
            await host.evaluate("(() => { const b = [...document.querySelectorAll('#lnRate .btn')].find(x => !x.hidden); b.click(); })()")
            await asyncio.sleep(0.3)
        report(fb == 'true' and fb2 == 'false' and back, 'right → Good; wrong → Again, and that one came back in the session', f'{second[0]} later in {seen}')
        done = await wait_for(lambda: host.evaluate(f"({VIS})('lnDone') && document.getElementById('lnDoneText').textContent"), timeout=8)
        report(done and '5' in done, 'the session’s end: how many, new, right', repr(done))
        await host.click('#lnBack')
        prog = await wait_for(lambda: phone.evaluate("(() => { const n = Number(document.querySelector('#lnCard_host .lnc-known').textContent); return n >= 1 && n; })()"), timeout=8)
        report(prog, 'the guest sees the host’s progress', f'{prog} known')
        alldone = await wait_for(lambda: host.evaluate("document.getElementById('lnStart').classList.contains('done') && document.getElementById('lnStart').textContent"), timeout=5)
        report(alldone, 'the day’s words done: the button says so (not “5 new” again)', repr(alldone))
        # A Chinese message in the chat: its words suggested to the host (the one learning Chinese).
        await phone.fill('#chatInput', '我们今天吃火锅'); await phone.press('#chatInput', 'Enter')
        sug = await wait_for(lambda: host.evaluate("[...document.querySelectorAll('#lnSugs .ln-sug b')].map(e => e.textContent)"), timeout=10)
        src = await host.evaluate("[...document.querySelectorAll('#lnSugs .lns-src')].map(e => e.textContent).join('')")
        report(sug and '火锅' in sug and '今天' in sug and '💬' in src, 'words from a chat: suggested (今天, 火锅), marked as from the chat', f'{sug}')
        await host.evaluate("[...document.querySelectorAll('#lnSugs .ln-sug')].find(r => r.querySelector('b').textContent === '火锅').querySelector('.btn.primary').click()")
        left = await wait_for(lambda: host.evaluate("![...document.querySelectorAll('#lnSugs .ln-sug b')].some(e => e.textContent === '火锅')"), timeout=5)
        report(left, 'accepted: it joins the deck (and leaves the suggestions)')
        # The guest's session: English, with Chinese meanings.
        await phone.tap('#lnStart')
        g1 = await wait_for(lambda: phone.evaluate(f"({VIS})('lnSession') && [{CARD}, [...document.querySelectorAll('#lnChoices .ln-choice')].map(b => b.textContent)]"), timeout=6)
        report(g1 and g1[0][0] == 'hello' and '你好' in g1[1], 'the guest learns English: “hello”, its meanings in Chinese', f'{g1}')
        await phone.screenshot(path='/tmp/e2e/learn-phone.png'); await host.screenshot(path='/tmp/e2e/learn-laptop.png')
        sl = await phone.evaluate("(() => { const s = document.querySelector('.mode-slider').getBoundingClientRect(); const b = document.querySelector('#modePill [data-mode=\"learn\"]').getBoundingClientRect(); const pill = document.getElementById('modePill').getBoundingClientRect(); return [Math.round(s.left - b.left), Math.round(pill.right - s.right)]; })()")
        report(abs(sl[0]) <= 1 and sl[1] >= 0, 'the phone’s mode bar: the highlight on Learn, inside the bar', f'{sl}')
        wide = await phone.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        report(wide <= 1, 'the phone: nothing sticks out sideways (six modes in the bar)', f'{wide}px')
        report(not errs, 'no page errors', f'{errs[:2]}')
        print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
