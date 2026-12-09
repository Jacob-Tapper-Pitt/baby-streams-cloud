import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,'-m','http.server','4321','--bind','127.0.0.1'], cwd='/home/claude/bs-cloud', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1500,'height':760}); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:4321/tests/e2e/arcade/parent.html'); pg.wait_for_timeout(1500)
    H=pg.frame_locator('#host'); G=pg.frame_locator('#guest')
    print('guest sees before:', G.locator('.arc-together-text').inner_text())
    H.locator('.arc-card').nth(0).locator('button').click(); pg.wait_for_timeout(700)
    print('guest sees after the invite:', G.locator('.arc-together-text').inner_text())
    pg.screenshot(path='/tmp/arc/lobby1.png')
    G.locator('.arc-together.invite .arc-btn.primary').click(); pg.wait_for_timeout(500)
    G.locator('.arc-lobby-actions .arc-btn.primary').click(); pg.wait_for_timeout(500)
    print('host seats:', H.locator('.arc-seats').inner_text().replace('\\n',' | '))
    pg.screenshot(path='/tmp/arc/lobby2.png'); print('errors', errs[:3]); b.close()
finally: srv.terminate()
