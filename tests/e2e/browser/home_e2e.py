# The start page (spec 13.1–13.2, 14.1): sign in once, Our room, picking what
# to watch, separate rooms, signed-in devices, the 2.0 saved-password upgrade.
import asyncio, json
from playwright.async_api import async_playwright
urls = json.loads(open('/tmp/e2e/harness.log').readline())
BASE = 'http://127.0.0.1:4100/'
res = []
def report(ok, label, extra=''): res.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'} {label} {extra}")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        errs = []
        ctx = await b.new_context(viewport={'width': 1280, 'height': 860})
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.goto(BASE); await asyncio.sleep(0.6)
        report(await pg.is_visible('#signinPanel') and not await pg.is_visible('#console'), 'signed out: only the sign-in box shows')
        await pg.fill('#hostPassword', 'wrong'); await pg.click('#signinBtn'); await asyncio.sleep(0.5)
        msg = await pg.text_content('#signinMsg')
        report('isn’t right' in msg, 'a wrong password is explained', repr(msg))
        await pg.fill('#hostPassword', 'test'); await pg.click('#signinBtn'); await asyncio.sleep(1.2)
        report(await pg.is_visible('#console'), 'signing in shows the console')
        stored = await pg.evaluate("localStorage.getItem('bs.hostSession')")
        report(stored and 'test' not in stored, 'a session token is kept, never the password', (stored or '')[:12])
        titles = await pg.locator('.item-title').all_text_contents()
        posters = await pg.evaluate("performance.getEntriesByType('resource').filter(e => e.name.includes('/api/poster/')).length")
        report(len(titles) == 4 and 'Spirited Away' in titles and 'Half done' not in titles, 'library: movie, series, Downloads items (unfinished one hidden)', f'{titles}')
        report(posters >= 1, 'library items fetch their posters (a broken one falls back to an icon)', f'posters={posters}')
        link = await pg.input_value('#guestLink')
        report(f"room={urls['our']['id']}&role=guest" in link, 'Our room card shows the permanent guest link', link[:70])
        await pg.click('#copyWeChat'); await asyncio.sleep(0.2)
        clip = await pg.evaluate('navigator.clipboard.readText()')
        report(link in clip and '华为浏览器' in clip, 'Copy for WeChat: link plus Chinese instructions')
        await pg.screenshot(path='/tmp/e2e/20-home.png', full_page=True)

        await pg.reload(); await asyncio.sleep(1.0)
        report(await pg.is_visible('#console') and not await pg.is_visible('#signinPanel'), 'still signed in after a reload')

        await pg.click('.item:has-text("The Show")')
        report(await pg.is_visible('#episodePick') and await pg.is_visible('#pickBar'), 'choosing a series shows the pick bar with an episode picker')
        await pg.select_option('#episodeSelect', 'show-ep02')
        await pg.click('#watchBtn'); await asyncio.sleep(2.0)
        url = pg.url
        title = await pg.text_content('#videoTitle')
        report(f"room={urls['our']['id']}&role=host" in url and title == 'Episode 2', 'Watch in our room opens Our room on the chosen episode', f'{title!r}')
        await pg.goto(BASE); await asyncio.sleep(1.0)
        now = await pg.text_content('#ourNow')
        report('Episode 2' in now, 'the card shows what Our room is playing', repr(now))

        await pg.click('.item:has-text("Home Alone")')
        await pg.click('#tempRoomBtn'); await asyncio.sleep(0.6)
        temp = await pg.input_value('#tempGuestLink')
        report(await pg.is_visible('#readyPanel') and 'role=guest' in temp and urls['our']['id'] not in temp, 'a separate room gets its own link', temp[:60])
        report(await pg.locator('.recent-item').count() == 1, 'it is listed under Separate rooms')

        await pg.click('#devicesPanel > summary'); await asyncio.sleep(0.5)
        devices = await pg.locator('.device-name').all_text_contents()
        report(len(devices) == 1 and 'this one' in devices[0], 'signed-in devices are listed', f'{devices}')

        old = await (await b.new_context()).new_page()
        await old.goto(BASE)
        await old.evaluate("localStorage.setItem('babyStreamsHostPassword', JSON.stringify('test'))")
        await old.reload(); await asyncio.sleep(1.2)
        gone = await old.evaluate("localStorage.getItem('babyStreamsHostPassword')")
        report(await old.is_visible('#console') and gone is None, 'a password saved by 2.0 becomes a session and is forgotten')

        await pg.click('#signOut'); await asyncio.sleep(0.5)
        report(await pg.is_visible('#signinPanel'), 'Sign out returns to the sign-in box')
        await pg.reload(); await asyncio.sleep(0.6)
        report(await pg.is_visible('#signinPanel'), 'and stays signed out')

        m = await (await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)).new_page()
        await m.goto(BASE)
        await m.evaluate("localStorage.setItem('babyStreamsHostPassword', JSON.stringify('test'))")
        await m.reload(); await asyncio.sleep(1.2)
        overflow = await m.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
        report(not overflow, 'phone layout has no sideways scrolling')
        await m.screenshot(path='/tmp/e2e/22-home-phone.png', full_page=True)
        print('errors:', errs or 'none'); print(f'{sum(res)}/{len(res)} passed')
        await b.close()
asyncio.run(main())
