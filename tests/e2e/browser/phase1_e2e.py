import json, asyncio, urllib.request
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
res = []
def report(ok, label, extra=''): res.append(ok); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
WECHAT_XIAOMI = 'Mozilla/5.0 (Linux; Android 14; 23127PN0CC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.120 Mobile Safari/537.36 XWEB/1220099 MMWEBSDK/20240404 MMWEBID/2307 MicroMessenger/8.0.49.2600(0x28003133) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64'
XIAOMI_BROWSER = 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; 23127PN0CC Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.5845.163 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.4.40322'
V = "() => { const v=document.getElementById('video'); return {t:v.currentTime, paused:v.paused, now:Date.now()}; }"
async def gap(a, b):
    x, y = await asyncio.gather(a.evaluate(V), b.evaluate(V))
    T = max(x['now'], y['now'])
    return (y['t'] + (0 if y['paused'] else (T - y['now'])/1000)) - (x['t'] + (0 if x['paused'] else (T - x['now'])/1000))

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        async def page(url, name, **ctx):
            c = await br.new_context(**ctx)
            pg = await c.new_page()
            pg.on('pageerror', lambda e: errs.append(f'[{name}] {e}'))
            await pg.goto(url)
            return c, pg
        hc, host = await page(urls['movie']['host'], 'host', viewport={'width': 1280, 'height': 800})
        await hc.grant_permissions(['clipboard-read', 'clipboard-write'])
        gc, guest = await page(urls['movie']['guest'], 'guest', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, user_agent=XIAOMI_BROWSER)
        await asyncio.sleep(2)

        # 1. Editable names
        await guest.click('#settingsBtn'); await guest.fill('#nameInput', '  小猫  '); await guest.click('#nameSave')
        await asyncio.sleep(0.8)
        who = await host.text_content('#togetherWho')
        report('小猫' in who, 'guest renames themselves; the host sees it', repr(who))
        await host.click('#settingsBtn'); await host.fill('#nameInput', 'Sam'); await host.click('#nameSave')
        await asyncio.sleep(0.8)
        who = await guest.text_content('#togetherWho')
        report('Sam' in who, 'host renames themselves; the guest sees it', repr(who))

        # 2. Synchronized start (after a first real play)
        await host.click('#playBtn'); await asyncio.sleep(4)
        await host.locator('body').press('k'); await asyncio.sleep(2)
        await host.locator('body').press('k'); await asyncio.sleep(1.2)
        g = await gap(host, guest)
        report(abs(g) < 0.12, 'synchronized start: 1.2 s after resuming, both are together', f'gap={g:+.3f}s')

        # 3. Chinese keyboard: Enter while composing must not send
        before = await host.locator('.msg').count()
        await guest.evaluate("""() => { const i = document.getElementById('chatInput');
          i.focus(); i.dispatchEvent(new CompositionEvent('compositionstart')); i.value = 'ni';
          i.dispatchEvent(new Event('input')); 
          const e = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }); i.dispatchEvent(e);
          if (!e.defaultPrevented) i.form.requestSubmit(); }""")
        await asyncio.sleep(0.6)
        mid = await host.locator('.msg').count()
        await guest.evaluate("""() => { const i = document.getElementById('chatInput');
          i.value = '你好'; i.dispatchEvent(new CompositionEvent('compositionend')); i.dispatchEvent(new Event('input'));
          const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); i.dispatchEvent(e);
          if (!e.defaultPrevented) i.form.requestSubmit(); }""")
        await asyncio.sleep(0.6)
        right_after = await host.locator('.msg').count()
        await guest.press('#chatInput', 'Enter'); await asyncio.sleep(1)
        after = await host.locator('.msg').count()
        report(mid == before and right_after == before and after == before + 1, 'pinyin: Enter while composing (and just after) does not send; the next Enter does', f'{before}->{mid}->{right_after}->{after}')

        # 4. Signed media
        src = await guest.evaluate("document.getElementById('video').currentSrc")
        base = src.split('?')[0]
        def status(u):
            try: return urllib.request.urlopen(urllib.request.Request(u, headers={'Range': 'bytes=0-9'})).status
            except urllib.error.HTTPError as e: return e.code
        tok = src.split('t=')[1].split('#')[0]
        report(status(base) == 403 and status(base + '?t=' + tok[:-2] + 'xx') == 403 and status(base + '?t=' + tok) == 206, 'video refused without a valid signed token', f'{status(base)}/{status(base + "?t=" + tok[:-2] + "xx")}/{status(base + "?t=" + tok)}')

        # 5. Invite copies the WeChat-ready message
        await host.click('#inviteBtn'); await asyncio.sleep(0.3)  # Invite opens a sheet with the QR code
        await host.click('#inviteCopyWeChat'); await asyncio.sleep(0.3)
        await host.click('#inviteClose')
        clip = await host.evaluate('navigator.clipboard.readText()')
        report('微信' in clip and 'role=guest' in clip, 'Invite copies a WeChat message with Chinese instructions', clip.split('\n')[0][:30])

        # 6. Device check from the guest's phone reaches the host
        await guest.evaluate("document.activeElement && document.activeElement.blur()"); await asyncio.sleep(0.35)  # done typing
        await guest.click('#settingsBtn')
        check_href = await guest.get_attribute('#openCheck', 'href')
        cc, check = await page(urls['movie']['guest'].replace('player.html', 'check.html'), 'check', viewport={'width': 390, 'height': 844}, is_mobile=True, user_agent=XIAOMI_BROWSER)
        await check.click('#runBtn')
        await check.wait_for_selector('#sentMsg:not([hidden])', timeout=60000)
        rows = await check.locator('.results li').count()
        fails = await check.locator('.results .dot.fail').count()
        sent = await check.text_content('#sentMsg')
        await check.screenshot(path='/tmp/e2e/30-check-page.png', full_page=True)
        report(rows >= 14 and '已发送' in sent, 'device check runs and sends results', f'rows={rows} fails={fails} msg={sent!r}')
        await asyncio.sleep(0.6)
        await host.click('#settingsBtn'); await asyncio.sleep(0.3)
        hostRows = await host.locator('#checkList li').count()
        summary = await host.text_content('#checkSummary')
        await host.screenshot(path='/tmp/e2e/31-host-check-report.png')
        report(hostRows >= 14 and 'Xiaomi Browser' in summary, "the host sees the guest's report", summary[:70])
        g_still = await guest.evaluate("document.getElementById('player').dataset.phase")
        report(g_still == 'watching', 'running the check did not kick the guest out of the room', g_still)

        # 7. WeChat on Xiaomi: open-in-browser banner, no install guide
        wc, wpage = await page(urls['show']['guest'], 'wechat', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, user_agent=WECHAT_XIAOMI)
        await asyncio.sleep(1.5)
        banner = await wpage.is_visible('#browserBanner')
        text = await wpage.text_content('#browserBannerText')
        attr = await wpage.get_attribute('#video', 'x5-video-player-type')
        await wpage.screenshot(path='/tmp/e2e/32-wechat-banner.png')
        report(banner and '在浏览器中打开' in text and attr == 'h5-page', 'WeChat shows how to open in the browser; video kept in the page', f'attr={attr}')

        # 8. Xiaomi browser: install guide offered at the first pause
        await guest.click('#settingsClose') if await guest.is_visible('#settingsSheet') else None
        await host.click('#settingsClose')
        quick = False
        await host.locator('body').press('k'); await asyncio.sleep(3)
        quick = await guest.is_visible('#installSheet')
        await asyncio.sleep(6.5)
        shown = await guest.is_visible('#installSheet')
        steps = await guest.text_content('#installSteps')
        await guest.screenshot(path='/tmp/e2e/33-install-guide.png')
        report(not quick and shown and '添加到桌面' in steps, 'Xiaomi browser: install guide waits for a real break (not a quick pause)', steps[:24])

        # 9. Installed app with no network: opens and explains
        reg = await guest.evaluate("navigator.serviceWorker.getRegistration('/').then(r => !!(r && r.active))")
        await gc.set_offline(True)
        await guest.reload(wait_until='domcontentloaded')
        await asyncio.sleep(5)
        title = await guest.text_content('#coverTitle')
        await guest.screenshot(path='/tmp/e2e/34-offline.png')
        report(reg and '无法连接' in title, 'offline: the app still opens and says the address may have changed', repr(title))

        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await br.close()
asyncio.run(main())
