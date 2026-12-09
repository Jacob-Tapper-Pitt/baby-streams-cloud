import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,'-m','http.server','4321','--bind','127.0.0.1'], cwd='/home/claude/bs-cloud', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try:
  with sync_playwright() as p:
    b=p.chromium.launch()
    for label, vp in [('portrait',(390*2,844)),('landscape',(844*2,390))]:
        ctx=b.new_context(viewport={'width':vp[0],'height':vp[1]}, has_touch=True, is_mobile=True); pg=ctx.new_page(); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://127.0.0.1:4321/tests/e2e/arcade/parent.html'); pg.wait_for_timeout(1300)
        H=pg.frame_locator('#host'); G=pg.frame_locator('#guest')
        H.locator('.arc-card').nth(0).locator('button').click(); pg.wait_for_timeout(400)
        G.locator('.arc-together.invite .arc-btn.primary').click(); pg.wait_for_timeout(300)
        H.locator('.arc-lobby-actions .arc-btn.primary').click(); pg.wait_for_timeout(200); G.locator('.arc-lobby-actions .arc-btn.primary').click(); pg.wait_for_timeout(3600)
        if label=='landscape': H.locator('.arc-head .arc-icon-btn').nth(1).click(); pg.wait_for_timeout(600)
        hf=pg.frame(url=lambda u: 'role=host' in u)
        print(label, 'boxes:', hf.evaluate("() => ['.arc-frame','.arc-body','.lp-wrap','.lp-canvas','.lp-pad'].map(q => { const r=document.querySelector(q).getBoundingClientRect(); return q+' '+[r.x,r.y,r.width,r.height].map(Math.round).join(','); })"), 'viewport', hf.evaluate('() => [innerWidth, innerHeight]'))
        print(label, 'max:', hf.evaluate("() => document.querySelector('.arc-frame').classList.contains('arc-max')"), 'pad over the picture:', hf.evaluate("() => getComputedStyle(document.querySelector('.lp-pad')).position"), 'errors', errs[:2])
        pg.screenshot(path=f'/tmp/arc/pad-{label}.png'); ctx.close()
    b.close()
finally: srv.terminate()
