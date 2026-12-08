import json, asyncio, os
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
FX = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'fixtures', 'subs')
XIAOMI = 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; 23127PN0CC Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.5845.163 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.4.40322'
res = []
def report(ok, label, extra=''): res.append(ok); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")

async def seek_pause(host, t):
    await host.evaluate(f"""() => {{ const v = document.getElementById('video'); v.pause(); }}""")
    await host.locator('body').press('k') if False else None

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        async def page(url, name, **ctx):
            c = await br.new_context(**ctx); pg = await c.new_page()
            pg.on('pageerror', lambda e: errs.append(f'[{name}] {e}'))
            await pg.goto(url); return c, pg
        hc, host = await page(urls['movie']['host'], 'host', viewport={'width': 1280, 'height': 800})
        gc, guest = await page(urls['movie']['guest'], 'guest', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, user_agent=XIAOMI)
        await asyncio.sleep(2)
        # Park both at 2.0 s, paused (host controls the room).
        await host.evaluate("() => { const b = document.getElementById('timeline'); }")
        async def host_seek(t):
            await host.evaluate(f"() => document.getElementById('video').pause()")
            await host.click('#videoTitle')
            # use the keyboard-free path: drag the timeline to a fraction of the duration
            box = await host.locator('#timeline').bounding_box()
            await host.mouse.move(box['x'] + 30, box['y'] + 30)
            await host.mouse.click(box['x'] + box['width'] * (t / 300), box['y'] + box['height'] / 2)
            await asyncio.sleep(1.5)
        await host_seek(2)
        await host.click('#videoTitle'); await host.locator('body').press('k') if not await host.evaluate("document.getElementById('video').paused") else None
        await asyncio.sleep(1)

        # 1. Guest uploads a GBK file; it is decoded, auto-selected, and shown at the right time.
        await guest.click('#ccBtn')
        await guest.set_input_files('#subsFile', os.path.join(FX, 'gbk.srt'))
        await asyncio.sleep(1.5)
        msg = await guest.text_content('#subsMsg')
        host_tracks = await host.evaluate("() => new Promise(r => setTimeout(() => r(document.querySelectorAll('#trackList .track').length), 300))")
        await guest.click('#subsClose')
        g_time = await guest.evaluate("document.getElementById('video').currentTime")
        line = await guest.text_content('#subPrimary')
        report('已添加' in msg, 'guest uploads a GBK subtitle file', msg)
        report(line.strip() == '你好，我们现在开始吧。', 'decoded correctly and shown at the right moment for the guest', f'{line!r} at {g_time:.2f}s')
        await host.click('#ccBtn'); await asyncio.sleep(0.4)
        n_host = await host.locator('#trackList .track').count()
        report(n_host == 2, 'the host sees the new track (plus Off)', f'rows={n_host}')
        await host.locator('#trackList .track').nth(1).locator('.track-main').click()
        await host.click('#subsClose'); await asyncio.sleep(0.4)
        report((await host.text_content('#subPrimary')).strip() == '你好，我们现在开始吧。', 'the host chooses it and sees the same line')

        # 2. Host uploads a bilingual file -> two tracks; guest shows both at once.
        await host.click('#ccBtn')
        await host.set_input_files('#subsFile', os.path.join(FX, 'bilingual.srt'))
        await asyncio.sleep(1.5)
        hmsg = await host.text_content('#subsMsg')
        await host.click('#subsClose')
        report('two tracks' in hmsg, 'a bilingual file is split into two tracks', hmsg[:60])
        await guest.click('#ccBtn'); await asyncio.sleep(0.4)
        rows = guest.locator('#trackList .track')
        labels = [await rows.nth(i).locator('.track-label').text_content() for i in range(await rows.count())]
        zh_i = labels.index('中文（简体）'); en_i = labels.index('English')
        await rows.nth(zh_i).locator('.track-main').click()
        await rows.nth(en_i).locator('input[type=checkbox]').check()
        await guest.click('#subsClose'); await asyncio.sleep(0.5)
        p1 = (await guest.text_content('#subPrimary')).strip(); s1 = (await guest.text_content('#subSecondary')).strip()
        await guest.screenshot(path='/tmp/e2e/40-dual-subs.png')
        report(p1 == '我们走吧 0' and s1 == "Let's go 0", 'dual subtitles: Chinese and English together', f'{p1!r} / {s1!r}')

        # 3. Permissions: the guest can't retime the host's track for both, only for themselves.
        await guest.click('#ccBtn'); await guest.click('[data-tab=timing]'); await asyncio.sleep(0.3)
        locked = await guest.is_visible('#timingLocked'); disabled = await guest.is_disabled('#offsetRange')
        await guest.screenshot(path='/tmp/e2e/41-timing-locked.png')
        report(locked and disabled, "guest can't change shared timing of the host's track", f'locked={locked}')
        await guest.click('#subsClose')

        # 4. The owner (guest) retimes their GBK track by +2 s; the host's display follows.
        await guest.click('#ccBtn'); await asyncio.sleep(0.3)
        rows = guest.locator('#trackList .track')
        labels = [await rows.nth(i).locator('.track-label').text_content() for i in range(await rows.count())]
        await rows.nth(labels.index('gbk')).locator('.track-main').click()
        await guest.click('[data-tab=timing]'); await asyncio.sleep(0.3)
        await guest.click('[data-step="1"]'); await guest.click('[data-step="1"]')
        await asyncio.sleep(1.2)
        out = await guest.text_content('#offsetOut')
        await guest.click('#subsClose')
        hline = (await host.text_content('#subPrimary')).strip()
        report(out.startswith('2.0') and hline == '', 'owner shifts the timing +2 s; at 2 s the host now sees nothing', f'{out!r} host={hline!r}')
        await host_seek(3.4)
        hline = (await host.text_content('#subPrimary')).strip()
        report(hline == '你好，我们现在开始吧。', '...and the line appears 2 s later for the host', f'{hline!r}')

        # 5. Sync to this line (host, who may edit everything)
        await host.click('#ccBtn'); await host.click('[data-tab=timing]'); await asyncio.sleep(0.6)
        await host.locator('#lineList button').nth(1).click(); await asyncio.sleep(1)
        out2 = await host.text_content('#offsetOut'); tp = await host.text_content('#twoPointMsg')
        report(out2.strip() != '2.0 s' and 'Synced' in tp, 'sync to this line sets the offset from the tapped line', f'{out2!r}')
        await host.click('#subsClose')

        # 6. Browser takeover / iPhone full screen: a native track with the same lines appears.
        await guest.evaluate("document.getElementById('video').dispatchEvent(new Event('webkitbeginfullscreen'))")
        await asyncio.sleep(0.5)
        nat = await guest.evaluate("""() => { const tr = document.querySelector('#video track'); return tr ? { mode: tr.track.mode, cues: tr.track.cues ? tr.track.cues.length : -1 } : null; }""")
        await guest.evaluate("document.getElementById('video').dispatchEvent(new Event('webkitendfullscreen'))")
        await asyncio.sleep(0.3)
        gone = await guest.evaluate("!document.querySelector('#video track')")
        report(nat and nat['mode'] == 'showing' and nat['cues'] == 3 and gone, 'takeover: native subtitles shown, removed afterwards', str(nat))

        # 7. Style
        await guest.click('#ccBtn'); await guest.click('[data-tab=style]'); await asyncio.sleep(0.2)
        await guest.locator('[data-style=size] .chip').nth(3).click()
        await guest.locator('[data-style=bg] .chip').nth(2).click()
        size = await guest.evaluate("getComputedStyle(document.getElementById('subLayer')).getPropertyValue('--sub-size').trim()")
        await guest.screenshot(path='/tmp/e2e/42-style.png')
        report(size == '1.45', 'subtitle size and background apply live', size)

        # 8. A link to a private address is refused with a clear message.
        await guest.click('[data-tab=tracks]')
        await guest.fill('#subsLink', 'http://192.168.1.1/subs.srt'); await guest.click('#subsLinkForm button')
        await asyncio.sleep(1)
        m8 = await guest.text_content('#subsMsg')
        report('内网' in m8, 'subtitle link to a private address refused', m8)

        # 9. Download fixed subtitles
        await guest.click('[data-tab=timing]'); await asyncio.sleep(0.3)
        off = float((await guest.text_content('#offsetOut')).split(' ')[0])
        async with guest.expect_download() as d:
            await guest.click('#downloadSubs')
        dl = await d.value
        text = open(await dl.path(), encoding='utf-8', newline='').read()
        first = text.split('\r\n')[1]
        start = 1.0 + off
        want = f"00:00:{int(start):02d},{round((start % 1) * 1000):03d}"
        report(first.startswith(want), 'downloaded SRT has the current shared timing applied', f'offset={off} first={first!r}')
        await guest.click('#subsClose')

        # 10. The choice survives a reload.
        await guest.reload(); await asyncio.sleep(3)
        await guest.click('#ccBtn'); await asyncio.sleep(0.3)
        checked = await guest.evaluate("() => { const r = [...document.querySelectorAll('#trackList input[type=radio]')].findIndex(x => x.checked); return document.querySelectorAll('#trackList .track-label')[r].textContent; }")
        report(checked == 'gbk', 'subtitle choice remembered after reload', checked)

        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await br.close()
asyncio.run(main())
