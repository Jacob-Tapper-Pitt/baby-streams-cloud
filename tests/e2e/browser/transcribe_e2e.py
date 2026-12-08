# Subtitles from speech (D-106). Run with E2E_FAKE_WHISPER=1.
import asyncio, json, time
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=15.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.3)
    return await fn()
TRACKS = "[...document.querySelectorAll('#trackList .track')].map(li => li.textContent.trim().slice(0, 40) + (li.querySelector('input:checked') ? '*' : ''))"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800})
        host = await hctx.new_page(); host.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await asyncio.sleep(2)
        await host.click('#ccBtn'); await asyncio.sleep(0.3)
        report(await host.is_visible('#subsTranscribe'), 'no subtitles at all: the host is offered subtitles from the speech')
        await host.click('#subsTranscribe')
        got = await wait_for(lambda: host.evaluate(f"(() => {{ const t = {TRACKS}; return t.some(x => x.includes('transcription')) && t; }})()"))
        report(got, 'the job runs, and an AI-transcription track appears', f'{got}')
        # The status page lists it.
        st = await hctx.new_page()
        await st.goto(BASE + '/'); await st.fill('#hostPassword', 'test'); await st.click('#signinBtn'); await asyncio.sleep(1)
        await st.goto(BASE + '/status.html')
        jobs = await wait_for(lambda: st.evaluate("(() => { const c = document.querySelector('[data-card=\"jobs\"]'); return c && c.textContent.includes('Done') && c.textContent; })()"), timeout=20)
        report('Done' in jobs, 'the status page’s Jobs card lists the finished job', jobs[:90])
        await st.click('[data-card="jobs"] li.with-actions .line-action:text("Log")')
        log = None
        for _ in range(20):
            log = await st.evaluate("(() => { const p = document.querySelector('[data-card=\"jobs\"] li.job-log pre'); return p && p.textContent !== '…' && p.textContent; })()")
            if log: break
            await asyncio.sleep(0.25)
        report(log and 'transcribing' in log and 'done' in log, 'its Log opens under it, step by step (D-145)', (log or '')[:120].replace('\n', ' | '))
        # The guest's automatic chain: no subtitles anywhere → speech → Chinese.
        guest = await (await b.new_context(locale='zh-CN')).new_page(); guest.on('pageerror', lambda e: errs.append(str(e)))
        sh = await (await b.new_context()).new_page()
        await sh.goto(urls['show']['host']); await guest.goto(urls['show']['guest']); await asyncio.sleep(1)
        await guest.click('#ccBtn'); await asyncio.sleep(0.3)
        zh = await wait_for(lambda: guest.evaluate(f"(() => {{ const t = {TRACKS}; return t.some(x => x.includes('机器翻译') && x.endsWith('*')) && t; }})()"), timeout=25)
        report(zh, 'for the guest, by itself: transcribed, translated, and on the Chinese', f'{zh}')
        # The subtitles grow piece by piece, and the next episode is queued (D-118).
        counts = []
        for _ in range(6):
            n = await guest.evaluate("fetch('/api/test/subtitle-counts?video=show-ep01').then(r => r.json()).then(d => d.counts || {})")
            counts.append(sum(n.values()) if n else 0)
            await asyncio.sleep(0.8)
        report(counts[-1] >= counts[0] and counts[-1] > 2, 'the subtitles grow as each piece is transcribed', f'{counts}')
        nxt = await wait_for(lambda: st.evaluate("fetch('/api/status', { headers: { 'X-Host-Session': localStorage.getItem('bs.hostSession') ? JSON.parse(localStorage.getItem('bs.hostSession')) : '' } }).then(r => r.json()).then(d => (d.cards.find(c => c.id === 'jobs') || {lines: []}).lines.map(l => typeof l === 'string' ? l : l.text).join(' | '))"), timeout=20)
        report(nxt and 'Episode 2' in nxt, 'then the next episode is transcribed in advance', (nxt or '')[:140])
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
