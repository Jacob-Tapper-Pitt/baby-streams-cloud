import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,'-m','http.server','4321','--bind','127.0.0.1'], cwd='/home/claude/bs-cloud', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1600,'height':800}); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:4321/tests/e2e/arcade/parent.html'); pg.wait_for_timeout(1200)
    H=pg.frame_locator('#host'); G=pg.frame_locator('#guest')
    H.locator('.arc-card').nth(0).locator('button').click(); pg.wait_for_timeout(3600)
    G.locator('.lp-level').nth(4).click(); pg.wait_for_timeout(3800)
    lv=lambda F: F.locator('.lp-level.on').inner_text()
    print('guest chose level 5: host shows', lv(H), '| guest shows', lv(G), '| hint:', H.locator('.lp-hint').inner_text()[:60])
    hf=pg.frame(url=lambda u: 'role=host' in u); gf=pg.frame(url=lambda u: 'role=guest' in u)
    print('spawns apart on Seesaw: host x', round(hf.evaluate('() => __arc._session().inst._debug.me.x')), 'guest x', round(gf.evaluate('() => __arc._session().inst._debug.me.x')))
    pg.screenshot(path='/tmp/arc/seesaw.png'); print('errors', errs[:3]); b.close()
finally: srv.terminate()
