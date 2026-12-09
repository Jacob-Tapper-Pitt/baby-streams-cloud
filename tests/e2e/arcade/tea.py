import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,'-m','http.server','4321','--bind','127.0.0.1'], cwd='/home/claude/bs-cloud', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1600,'height':760}); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:4321/tests/e2e/arcade/parent.html'); pg.wait_for_timeout(1200)
    H=pg.frame_locator('#host'); G=pg.frame_locator('#guest'); hf=pg.frame(url=lambda u: 'role=host' in u); gf=pg.frame(url=lambda u: 'role=guest' in u)
    H.locator('.arc-card').nth(1).locator('button').click(); pg.wait_for_timeout(3800)
    snack=None
    for _ in range(40):
        os_=hf.evaluate('() => __arc._session().inst._debug.st.orders.filter(o => o.snack && !o.hasSnack).map(o => ({ id: o.id, snack: o.snack }))')
        if os_: snack=os_[0]; break
        pg.wait_for_timeout(500)
    print('a ticket needing', snack)
    G.locator(f'.th-item[data-k="{snack["snack"]}"]').click(); pg.wait_for_timeout(800)
    hs=hf.evaluate(f'() => {{ const s=__arc._session().inst._debug.st; const o=s.orders.find(x => x.id === {snack["id"]}); return {{ hasSnack: o ? o.hasSnack : "served", served: s.served }}; }}')
    print('host after the guest made it:', hs)
    # a wrong item (nothing needs it) breaks the combo and shakes the button
    pg.wait_for_timeout(2500); pg.screenshot(path='/tmp/arc/tea.png'); print('errors', errs[:3]); b.close()
finally: srv.terminate()
