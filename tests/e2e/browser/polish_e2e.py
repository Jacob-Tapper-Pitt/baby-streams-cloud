# The host's reports after the first real test: controls hide in full
# screen; chat groups messages with one time and one moment; the settings
# sheet; and the invite QR codes really scan (decoded with WeChat's engine).
import asyncio, json, subprocess
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
def scan(png):
    py = "import cv2,sys\nimg=cv2.imread(sys.argv[1])\nw,_=cv2.wechat_qrcode_WeChatQRCode().detectAndDecode(img)\nprint(w[0] if len(w) else '')"
    return subprocess.run(['python3', '-c', py, png], capture_output=True, text=True).stdout.strip()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        hctx = await b.new_context(viewport={'width': 1280, 'height': 800})
        await hctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        host = await hctx.new_page(); guest = await (await b.new_context()).new_page()
        for pg in (host, guest): pg.on('pageerror', lambda e: errs.append(str(e)))
        await host.goto(urls['movie']['host']); await guest.goto(urls['movie']['guest']); await asyncio.sleep(2)
        await host.click('#playBtn'); await asyncio.sleep(1.5)

        # 1. Full screen with the mouse: the controls must still hide.
        await host.mouse.move(400, 300)
        await host.click('#fsBtn'); await asyncio.sleep(0.6)
        fs = await host.evaluate('!!(document.fullscreenElement || document.webkitFullscreenElement)')
        await host.mouse.move(420, 320); await asyncio.sleep(4.5)
        idle = await host.evaluate("document.getElementById('player').classList.contains('idle')")
        report(idle, 'after clicking full screen with the mouse, the controls hide by themselves', f'fullscreen={fs}')
        await host.mouse.move(440, 330); await asyncio.sleep(0.3)
        report(not await host.evaluate("document.getElementById('player').classList.contains('idle')"), 'and come back when the mouse moves')
        if fs: await host.evaluate('document.exitFullscreen()'); await asyncio.sleep(0.8)

        # 2. Chat groups.
        for m in ['hey', 'this part is so good', 'look at the dog']:
            await host.fill('#chatInput', m); await host.press('#chatInput', 'Enter'); await asyncio.sleep(0.3)
        await asyncio.sleep(0.8)
        info = await host.evaluate("""(() => { const ms = [...document.querySelectorAll('#chatList .msg.mine')];
          return { n: ms.length, cont: ms.map(m => m.classList.contains('cont')), times: ms.filter(m => getComputedStyle(m.querySelector('.msg-time')).display !== 'none').length,
                   moments: document.querySelectorAll('#chatList .msg.mine .msg-moment').length, names: document.querySelectorAll('#chatList .msg.mine .msg-name').length }; })()""")
        report(info['cont'] == [False, True, True], 'three quick messages form one group', f'{info}')
        report(info['times'] == 1 and info['moments'] == 1 and info['names'] == 1, 'one name, one time and one moment for the group', f'times={info["times"]} moments={info["moments"]}')
        await host.screenshot(path='/tmp/e2e/60-chat-v2.png')

        # 3. Settings.
        await host.click('#settingsBtn'); await asyncio.sleep(0.4)
        st = await host.evaluate("""(() => { const s = document.getElementById('settingsSheet'); const g = document.getElementById('guestControlToggle');
          return { inSheet: s.contains(g), save: document.getElementById('nameSave').getBoundingClientRect().height, cards: s.querySelectorAll('.set-card').length,
                   panelRight: Math.round(window.innerWidth - s.querySelector('.sheet').getBoundingClientRect().right) }; })()""")
        report(st['inSheet'] and st['save'] >= 36 and st['cards'] >= 4, 'settings: grouped cards, room switches together, a proper Save button', f'{st}')
        report(st['panelRight'] <= 24, 'on a laptop it opens as a panel under the gear', f'{st["panelRight"]}px from the right')
        await host.screenshot(path='/tmp/e2e/61-settings-v2.png')

        # 4. Invite QR (watch page) — the one actually drawn on screen.
        await host.click('#openInviteFromSettings'); await asyncio.sleep(0.4)
        await host.locator('#inviteQr').screenshot(path='/tmp/e2e/62-qr-watch.png')
        got = scan('/tmp/e2e/62-qr-watch.png')
        report(got == urls['movie']['guest'], 'the Invite QR code scans to exactly the guest link (WeChat’s engine)', got[-40:])
        async with host.expect_download() as dl:
            await host.click('#inviteSaveQr')
        path = await (await dl.value).path()
        report(scan(path) == urls['movie']['guest'], 'the saved QR image scans too')
        await host.screenshot(path='/tmp/e2e/63-invite.png')

        # 5. Start page QR.
        home = await hctx.new_page()
        await home.goto(BASE + '/'); await home.fill('#hostPassword', 'test'); await home.click('#signinBtn'); await asyncio.sleep(1)
        await home.click('#showQr'); await asyncio.sleep(0.4)
        await home.locator('#qrBox').screenshot(path='/tmp/e2e/64-qr-home.png')
        report(scan('/tmp/e2e/64-qr-home.png') == urls['our']['guest'], 'the start page QR code scans to Our room’s guest link')
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
