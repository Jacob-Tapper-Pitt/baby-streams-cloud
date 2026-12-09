import subprocess, time, sys
from playwright.sync_api import sync_playwright

def start_game(pg, H, G, nth):
    """The table: the host invites, the guest joins, both are ready, then the countdown."""
    H.locator('.arc-card').nth(nth).locator('button').click(); pg.wait_for_timeout(400)
    G.locator('.arc-together.invite .arc-btn.primary').click(); pg.wait_for_timeout(400)
    H.locator('.arc-lobby-actions .arc-btn.primary').click(); pg.wait_for_timeout(250)
    G.locator('.arc-lobby-actions .arc-btn.primary').click(); pg.wait_for_timeout(3600)
srv=subprocess.Popen([sys.executable,'-m','http.server','4321','--bind','127.0.0.1'], cwd='/home/claude/bs-cloud', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1600,'height':760})
    errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:4321/tests/e2e/arcade/parent.html'); pg.wait_for_timeout(1200)
    H=pg.frame_locator('#host'); G=pg.frame_locator('#guest')
    hf=pg.frame(url=lambda u: 'role=host' in u); gf=pg.frame(url=lambda u: 'role=guest' in u)
    for f in (hf,gf): f.on('console', lambda m: errs.append(m.text) if m.type=='error' else None) if hasattr(f,'on') else None
    pg.screenshot(path='/tmp/arc/hub.png')
    # ---- Lantern Path
    start_game(pg, H, G, 0)
    st=lambda f: f.evaluate('() => { const s=__arc._session(); return s ? { game: s.game, running: s.inst._debug.running, me: { x: Math.round(s.inst._debug.me.x), y: Math.round(s.inst._debug.me.y) }, mate: s.inst._debug.mate && { x: Math.round(s.inst._debug.mate.x), y: Math.round(s.inst._debug.mate.y) }, plates: s.inst._debug.plates } : null; }')
    print('both open:', st(hf)['game'], st(gf)['game'], 'running:', st(hf)['running'], st(gf)['running'])
    # host walks right to the gold plate (tile 13); guest waits
    hf.evaluate('() => { __arc._session().inst._debug.input.r = true; }'); pg.wait_for_timeout(1250); hf.evaluate('() => { __arc._session().inst._debug.input.r = false; }'); pg.wait_for_timeout(500)
    print('host on plate?', st(hf)['me'], st(hf)['plates'], '| guest sees host at', st(gf)['mate'], 'guest plates', st(gf)['plates'])
    # guest walks right through the open gate (tile 16) to beyond it
    gf.evaluate('() => { __arc._session().inst._debug.input.r = true; }'); pg.wait_for_timeout(1700); gf.evaluate('() => { __arc._session().inst._debug.input.r = false; }'); pg.wait_for_timeout(500)
    print('guest after gate:', st(gf)['me'], '(gate at x=480; past it means > 510)')
    pg.screenshot(path='/tmp/arc/lantern.png')
    # jump test (host)
    hf.evaluate('() => { const d=__arc._session().inst._debug; d.input.jPressedAt = performance.now()/1000; d.input.j = true; }'); pg.wait_for_timeout(250)
    y_air=st(hf)['me']['y']; hf.evaluate('() => { __arc._session().inst._debug.input.j = false; }'); pg.wait_for_timeout(900)
    print('host jumped to y', y_air, 'then landed at y', st(hf)['me']['y'])
    # ---- Four in a Row
    H.locator('.arc-head .arc-icon-btn').first.click(); pg.wait_for_timeout(500)
    print('after leaving: host session', hf.evaluate('() => !!__arc._session()'), 'guest session', gf.evaluate('() => !!__arc._session()'))
    start_game(pg, H, G, 2)
    for c,who in [(3,'h'),(4,'g'),(3,'h'),(4,'g'),(3,'h'),(4,'g'),(3,'h')]:
        (H if who=='h' else G).locator('.fr-cell').nth(c).click(); pg.wait_for_timeout(450)
    pg.wait_for_timeout(1200)
    print('four: host banner', H.locator('.arc-banner-big').inner_text(), '| guest banner', G.locator('.arc-banner-big').inner_text(), '| host wins', hf.evaluate('() => __arc._session().inst._debug.wins'))
    pg.screenshot(path='/tmp/arc/four.png')
    # ---- Memory Pairs
    H.locator('.arc-head .arc-icon-btn').first.click(); pg.wait_for_timeout(400)
    start_game(pg, H, G, 5)
    deck_h=hf.evaluate('() => __arc._session().inst._debug.deck'); deck_g=gf.evaluate('() => __arc._session().inst._debug.deck')
    print('same deck on both:', deck_h==deck_g)
    a=0; bb=deck_h.index(deck_h[0], 1)
    H.locator('.mp-card').nth(a).click(); pg.wait_for_timeout(300); H.locator('.mp-card').nth(bb).click(); pg.wait_for_timeout(900)
    first=[i for i in range(16) if i not in (a,bb)][0]
    miss=[i for i in range(16) if deck_h[i]!=deck_h[first] and i not in (a,bb,first)][0]
    H.locator('.mp-card').nth(first).click(); pg.wait_for_timeout(300); H.locator('.mp-card').nth(miss).click(); pg.wait_for_timeout(1400)
    print('memory: host pts', hf.evaluate('() => __arc._session().inst._debug.pts'), 'guest sees pts', gf.evaluate('() => __arc._session().inst._debug.pts'), 'turn now', gf.evaluate('() => __arc._session().inst._debug.turn'))
    pg.screenshot(path='/tmp/arc/pairs.png')
    # ---- Gomoku: the host makes five in a row
    H.locator('.arc-head .arc-icon-btn').first.click(); pg.wait_for_timeout(400)
    start_game(pg, H, G, 3)
    for k in range(5):
        H.locator('.gm-pt').nth(7*15+3+k).click(); pg.wait_for_timeout(350)
        if k < 4: G.locator('.gm-pt').nth(2*15+k).click(); pg.wait_for_timeout(350)
    pg.wait_for_timeout(1300)
    print('gomoku: host', H.locator('.arc-banner-big').inner_text(), '| guest', G.locator('.arc-banner-big').inner_text(), '| wins', hf.evaluate('() => __arc._session().inst._debug.wins'))
    pg.screenshot(path='/tmp/arc/gomoku.png')
    # ---- Dots and Boxes: the host closes a box and goes again
    H.locator('.arc-head .arc-icon-btn').first.click(); pg.wait_for_timeout(400)
    start_game(pg, H, G, 4)
    seq=[('H','0.1'),('G','2.1'),('H','1.0'),('G','4.1'),('H','1.2')]
    for who,lid in seq:
        (H if who=='H' else G).locator(f'.db-line[data-id="{lid}"]').click(); pg.wait_for_timeout(400)
    pg.wait_for_timeout(500)
    print('boxes: host pts', hf.evaluate('() => __arc._session().inst._debug.pts'), 'guest sees', gf.evaluate('() => __arc._session().inst._debug.pts'), 'turn', gf.evaluate('() => __arc._session().inst._debug.turn'))
    pg.screenshot(path='/tmp/arc/boxes.png')
    # ---- Tea House: the host makes the tea, the guest the snack; the ticket is served on both
    H.locator('.arc-head .arc-icon-btn').first.click(); pg.wait_for_timeout(400)
    start_game(pg, H, G, 1)
    orders=hf.evaluate('() => __arc._session().inst._debug.st.orders.map(o => ({ tea: o.tea, snack: o.snack }))')
    o=orders[0]; print('tea: first ticket', o, '| guest sees', len(gf.evaluate('() => __arc._session().inst._debug.st.orders')), 'tickets')
    if o['tea']: H.locator(f'.th-item[data-k="{o["tea"]}"]').click(); pg.wait_for_timeout(300)
    if o['snack']: G.locator(f'.th-item[data-k="{o["snack"]}"]').click(); pg.wait_for_timeout(900)
    print('tea: host', hf.evaluate('() => { const s=__arc._session().inst._debug.st; return { served: s.served, score: s.score }; }'), '| guest sees', gf.evaluate('() => { const s=__arc._session().inst._debug.st; return { served: s.served, score: s.score }; }'))
    pg.screenshot(path='/tmp/arc/tea.png')
    print('relayed', pg.evaluate('relayed'), 'errors', errs[:5])
    b.close()
finally:
  srv.terminate()
