# Add videos from the start page: resumable pieces, progress, retry (D-137).
import asyncio, os, time, hashlib
from playwright.async_api import async_playwright
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def wait_for(fn, timeout=20.0):
    end = time.time() + timeout
    while time.time() < end:
        v = await fn()
        if v: return v
        await asyncio.sleep(0.3)
    return await fn()
def make(path, mb):
    with open(path, 'wb') as f: f.write(os.urandom(mb * 1024 * 1024 + 4321))
    return hashlib.sha256(open(path, 'rb').read()).hexdigest()
async def main():
    a = '/tmp/e2e/Our Film (2024).mkv'; b = '/tmp/e2e/Episode 03.mp4'
    ha = make(a, 20); hb = make(b, 18)
    async with async_playwright() as p:
        br = await p.chromium.launch()
        page = await (await br.new_context(viewport={'width': 1280, 'height': 900})).new_page()
        await page.goto(BASE + '/'); await page.fill('#hostPassword', 'test'); await page.click('#signinBtn')
        shown = await wait_for(lambda: page.evaluate("!document.getElementById('uploadPanel').hidden"), timeout=6)
        report(shown, 'signed in: the Add videos panel is there', await page.text_content('#dropSub'))
        await page.set_input_files('#uploadInput', a)
        done = await wait_for(lambda: page.evaluate("(() => { const s = document.querySelector('#uploadList .up-item.done .up-status'); return s && s.textContent; })()"))
        report(done and 'Our Film (2024).mkv' in done, 'a 20 MB video goes up in pieces and is added', repr(done))
        same = os.path.exists('/tmp/e2e/uploads/Our Film (2024).mkv') and hashlib.sha256(open('/tmp/e2e/uploads/Our Film (2024).mkv', 'rb').read()).hexdigest() == ha
        report(same, 'every byte arrived, in order')
        # A dropped connection on the second file's second piece: it retries by itself.
        state = {'n': 0}
        async def flaky(route):
            if 'offset=' in route.request.url and route.request.method == 'PUT':
                state['n'] += 1
                if state['n'] == 2: await route.abort('connectionreset'); return
            await route.continue_()
        await page.route('**/api/uploads/*', flaky)
        await page.set_input_files('#uploadInput', b)
        saw = await wait_for(lambda: page.evaluate("[...document.querySelectorAll('#uploadList .up-status')].some(s => /retrying/.test(s.textContent))"), timeout=10)
        report(saw, 'the connection drops: “Connection lost, retrying…”')
        done2 = await wait_for(lambda: page.evaluate("(() => { const d = [...document.querySelectorAll('#uploadList .up-item.done .up-name')].map(e => e.textContent); return d.includes('Episode 03.mp4') && d; })()"), timeout=30)
        ok2 = done2 and 'Episode 03.mp4' in done2 and hashlib.sha256(open('/tmp/e2e/uploads/Episode 03.mp4', 'rb').read()).hexdigest() == hb
        report(ok2, 'and it carries on to the end, intact', f'{done2}')
        bad = '/tmp/e2e/notes.exe'; open(bad, 'wb').write(b'x' * 100)
        await page.set_input_files('#uploadInput', bad)
        msg = await wait_for(lambda: page.evaluate("(() => { const s = [...document.querySelectorAll('#uploadList .up-status')].find(x => x.dataset.kind === 'error'); return s && s.textContent; })()"), timeout=6)
        report(msg and 'Not a video' in msg, 'a file that isn’t a video is refused, with a clear reason', repr(msg))
        await page.screenshot(path='/tmp/e2e/upload.png', clip={'x': 0, 'y': 0, 'width': 1280, 'height': 900})
        print(f'{sum(res)}/{len(res)} passed')
        await br.close()
asyncio.run(main())
