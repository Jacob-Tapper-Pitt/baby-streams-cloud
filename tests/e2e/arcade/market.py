import json
from playwright.sync_api import sync_playwright
base='http://127.0.0.1:4310'; fake=open('/tmp/fakeio.js').read()
with sync_playwright() as p:
    b=p.chromium.launch()
    for vp,mob in [((1280,800),False),((390,844),True)]:
        ctx=b.new_context(viewport={'width':vp[0],'height':vp[1]}, has_touch=mob, is_mobile=mob); pg=ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)[:160]))
        pg.add_init_script("window.__fakeMode='play';")
        pg.route('**/socket.io/socket.io.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=fake))
        pg.goto(base+'/player.html?room=ABC234&role=host&token=abcdefghijklmnopqrstuvwx'); pg.wait_for_timeout(2600)
        d='desk' if not mob else 'phone'
        info=pg.evaluate("() => ({ groups: [...document.querySelectorAll('.nm-group-title')].map(e=>e.textContent), stalls: [...document.querySelectorAll('.nm-row')].map(r=>r.children.length), scrollers: [...document.querySelectorAll('*')].filter(e => { const cs=getComputedStyle(e); return /(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4; }).map(e => e.id || e.className.toString().slice(0,30)) })")
        print(d, info, 'errors', errs[:3])
        pg.screenshot(path=f'/tmp/nm-{d}.png')
        st=pg.locator('#modeStage'); st.evaluate("e => e.scrollTop = e.scrollHeight * 0.45"); pg.wait_for_timeout(200); pg.screenshot(path=f'/tmp/nm-{d}-2.png')
        ctx.close()
    b.close()
