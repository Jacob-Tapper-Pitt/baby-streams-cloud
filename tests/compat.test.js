const test = require('node:test');
const assert = require('node:assert/strict');
const Compat = require('../public/js/compat');

// Representative user agents (Xiaomi phone in WeChat and in its own browser, etc.)
const UA = {
  wechatXiaomi: 'Mozilla/5.0 (Linux; Android 14; 23127PN0CC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.120 Mobile Safari/537.36 XWEB/1220099 MMWEBSDK/20240404 MMWEBID/2307 MicroMessenger/8.0.49.2600(0x28003133) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64',
  wechatX5: 'Mozilla/5.0 (Linux; Android 10; MI 9 Build/QKQ1.190825.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/78.0.3904.62 XWEB/2692 MMWEBSDK/200201 Mobile Safari/537.36 MMWEBID/1234 MicroMessenger/7.0.12.1620(0x27000C37) Process/tools NetType/4G Language/zh_CN ABI/arm64',
  xiaomiBrowser: 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; 23127PN0CC Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.5845.163 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.4.40322',
  huaweiBrowser: 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00; HMSCore 6.11.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.5.302 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  iphoneWechat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36',
  uc: 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2309A Build/TP1A.220624.014) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 UCBrowser/16.4.8.1293 Mobile Safari/537.36',
  windowsChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
};

test('WeChat on a Xiaomi phone is recognised as an in-app Tencent browser', () => {
  const e = Compat.parse(UA.wechatXiaomi);
  assert.equal(e.wechat, true);
  assert.equal(e.inApp, true);
  assert.equal(e.tencentEngine, true);
  assert.equal(e.xweb, true);
  assert.equal(e.android, true);
  assert.equal(e.browserName, 'WeChat');
  assert.equal(e.mayTakeOverVideo, true);
  assert.equal(Compat.installSteps(e), 'openInBrowserFirst');
  assert.equal(Compat.preferredHlsEngine(e, { mse: true, nativeHls: false }), 'mp4');
});

test('Xiaomi browser, Huawei, UC, iPhone and Chrome', () => {
  const x = Compat.parse(UA.xiaomiBrowser);
  assert.equal(x.xiaomiBrowser, true); assert.equal(x.inApp, false); assert.equal(x.browserName, 'Xiaomi Browser');
  assert.equal(Compat.installSteps(x), 'xiaomi');
  assert.equal(Compat.preferredHlsEngine(x, { mse: true }), 'hlsjs');
  const h = Compat.parse(UA.huaweiBrowser);
  assert.equal(h.huaweiBrowser, true); assert.equal(h.harmony, true); assert.equal(Compat.installSteps(h), 'huawei');
  const u = Compat.parse(UA.uc);
  assert.equal(u.uc, true); assert.equal(u.mayTakeOverVideo, true); assert.equal(u.browserName, 'UC Browser');
  const i = Compat.parse(UA.iphone);
  assert.equal(i.ios, true); assert.equal(i.iosVersion, 17.4); assert.equal(Compat.preferredHlsEngine(i, { nativeHls: true, mse: false }), 'native');
  const iw = Compat.parse(UA.iphoneWechat);
  assert.equal(iw.wechat && iw.ios, true); assert.equal(Compat.installSteps(iw), 'openInBrowserFirst');
  const c = Compat.parse(UA.chromeAndroid);
  assert.equal(c.browserName, 'Chrome'); assert.equal(c.mayTakeOverVideo, false); assert.equal(Compat.installSteps(c), 'android');
  assert.equal(Compat.installSteps(Compat.parse(UA.windowsChrome)), null);
});

test('inline attributes are set without overwriting existing ones', () => {
  const attrs = { playsinline: '' };
  const fake = { hasAttribute: (k) => k in attrs, setAttribute: (k, v) => { attrs[k] = v; } };
  Compat.keepInline(fake);
  assert.equal(attrs['x5-video-player-type'], 'h5-page');
  assert.equal(attrs['x5-playsinline'], 'true');
});

// From Huawei's ArkWeb documentation and real reports (2025–2026).
const HUAWEI = {
  nextBrowser: 'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0.3.351',
  nextBrowserMasked: 'Mozilla/5.0 (Phone; OpenHarmony 6.0; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 ArkWeb/6.0.0.125 Mobile HuaweiBrowser/5.1.12.303',
  nextWeChat: 'Mozilla/5.0 (Phone; OpenHarmony 5.0; HarmonyOS 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile MicroMessenger/8.0.1.50(0x20000132) NetType/WIFI Language/zh_CN',
  harmony4Browser: 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; ALN-AL00; HMSCore 6.13.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.5735.196 HuaweiBrowser/15.0.4.312 Mobile Safari/537.36',
  harmony4WeChat: 'Mozilla/5.0 (Linux; Android 12; ALN-AL00 Build/HUAWEIALN-AL00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.120 Mobile Safari/537.36 XWEB/1220133 MMWEBSDK/20240404 MicroMessenger/8.0.49.2600(0x28003133) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64',
};

test('Huawei: HarmonyOS NEXT is recognised first, even when the browser claims Android', () => {
  for (const ua of [HUAWEI.nextBrowser, HUAWEI.nextBrowserMasked]) {
    const e = Compat.parse(ua);
    assert.equal(e.harmonyNext, true);
    assert.equal(e.android, false, 'not mistaken for Android');
    assert.equal(e.huaweiBrowser, true);
    assert.equal(e.arkweb, true);
    assert.equal(e.browserName, 'Huawei Browser');
    assert.equal(e.tencentEngine, false);
    assert.equal(e.mayTakeOverVideo, true);
    assert.equal(Compat.installSteps(e), 'huawei');
    assert.equal(Compat.preferredHlsEngine(e, { mse: true }), 'hlsjs');
  }
  assert.equal(Compat.parse(HUAWEI.nextBrowserMasked).harmonyVersion, 6);
});

test('Huawei: WeChat on HarmonyOS NEXT runs on ArkWeb, not Tencent\'s engine', () => {
  const e = Compat.parse(HUAWEI.nextWeChat);
  assert.equal(e.wechat && e.inApp, true);
  assert.equal(e.tencentEngine, false);
  assert.equal(Compat.installSteps(e), 'openInBrowserFirst');
  assert.equal(Compat.preferredHlsEngine(e, { mse: true }), 'hlsjs');
});

test('Huawei: HarmonyOS 2-4 is Android-based; its WeChat uses Tencent XWeb', () => {
  const b = Compat.parse(HUAWEI.harmony4Browser);
  assert.equal(b.harmony && b.android && !b.harmonyNext, true);
  assert.equal(b.huaweiBrowser, true);
  assert.equal(Compat.installSteps(b), 'huawei');
  const w = Compat.parse(HUAWEI.harmony4WeChat);
  assert.equal(w.wechat && w.tencentEngine && w.xweb, true);
  assert.equal(Compat.preferredHlsEngine(w, { mse: true }), 'mp4');
});
