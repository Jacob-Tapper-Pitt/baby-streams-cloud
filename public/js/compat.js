// public/js/compat.js — what browser is this, and what can it do?
// (spec 15.2–15.5). Detection only picks defaults; nothing is ever refused.
// Runs in the browser (window.Compat) and in Node (tests).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Compat = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function parse(ua) {
    ua = ua || '';
    var m;
    // HarmonyOS NEXT says "OpenHarmony" and runs Huawei's own ArkWeb engine.
    // Huawei recommends checking for it before anything else: its browser
    // sometimes sends another platform's identifier on some sites, so
    // "Android" in the string doesn't mean Android there. HarmonyOS 2–4 is
    // Android-based and says both "HarmonyOS" and "Android".
    var harmonyNext = /OpenHarmony/i.test(ua);
    var env = {
      ua: ua,
      harmonyNext: harmonyNext,
      ios: !harmonyNext && (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile\//.test(ua))),
      android: !harmonyNext && /Android/i.test(ua),
      harmony: harmonyNext || /HarmonyOS/i.test(ua),
      arkweb: /ArkWeb\//i.test(ua),
      wechat: /MicroMessenger/i.test(ua),
      wecom: /wxwork/i.test(ua),
      qq: /\sQQ\/[\d.]+/i.test(ua), // QQ's in-app browser (not QQ Browser, which is MQQBrowser)
      qqBrowser: /MQQBrowser/i.test(ua) && !/MicroMessenger|\sQQ\//i.test(ua),
      uc: /UCBrowser|UCWEB/i.test(ua),
      xiaomi: /MiuiBrowser|XiaoMi\/MiuiBrowser|\bMI\s|Redmi|POCO|HyperOS/i.test(ua),
      xiaomiBrowser: /MiuiBrowser/i.test(ua),
      huawei: /HuaweiBrowser|HUAWEI|HONOR|HarmonyOS|OpenHarmony/i.test(ua),
      huaweiBrowser: /HuaweiBrowser/i.test(ua),
      oppo: /HeyTapBrowser|OPPO|OnePlus|realme/i.test(ua),
      vivo: /VivoBrowser|\bvivo\b/i.test(ua),
      samsung: /SamsungBrowser/i.test(ua),
      // Tencent's X5/XWeb engines — not on HarmonyOS NEXT, where WeChat runs on ArkWeb.
      tencentEngine: !harmonyNext && /MicroMessenger|MQQBrowser|\sQQ\/|TBS\/|XWEB\//i.test(ua),
      xweb: /XWEB\//i.test(ua),
      x5: /TBS\/\d+/i.test(ua) && !/XWEB\//i.test(ua),
      iosVersion: null,
      androidVersion: null,
      harmonyVersion: null,
      wechatVersion: null,
    };
    if ((m = /OS (\d+)[_.](\d+)/.exec(ua)) && env.ios) env.iosVersion = Number(m[1]) + Number(m[2]) / 10;
    if (env.android && (m = /Android (\d+(?:\.\d+)?)/i.exec(ua))) env.androidVersion = Number(m[1]);
    if ((m = /(?:OpenHarmony|HarmonyOS)[ /](\d+(?:\.\d+)?)/i.exec(ua))) env.harmonyVersion = Number(m[1]);
    if ((m = /MicroMessenger\/([\d.]+)/i.exec(ua))) env.wechatVersion = m[1];
    env.inApp = env.wechat || env.wecom || env.qq;
    env.browserName = env.wechat ? 'WeChat' : env.qq ? 'QQ' : env.qqBrowser ? 'QQ Browser' : env.uc ? 'UC Browser'
      : env.xiaomiBrowser ? 'Xiaomi Browser' : env.huaweiBrowser ? 'Huawei Browser' : /HeyTapBrowser/i.test(ua) ? 'HeyTap Browser'
      : /VivoBrowser/i.test(ua) ? 'vivo Browser' : env.samsung ? 'Samsung Internet' : /EdgA?\//.test(ua) ? 'Edge'
      : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    // Browsers known to take a page's video over into their own player.
    env.mayTakeOverVideo = env.tencentEngine || env.uc || env.xiaomiBrowser || env.qqBrowser || env.huaweiBrowser;
    return env;
  }

  // Feature probes (browser only).
  function features(win) {
    win = win || (typeof window !== 'undefined' ? window : {});
    var doc = win.document;
    var video = doc && doc.createElement ? doc.createElement('video') : null;
    var MS = win.ManagedMediaSource || win.MediaSource;
    var h264 = 'video/mp4; codecs="avc1.64001F,mp4a.40.2"';
    return {
      mse: !!(MS && MS.isTypeSupported && MS.isTypeSupported(h264)),
      // iOS 17.1+: Apple's Managed Media Source — hls.js can use it (D-79).
      mms: !!win.ManagedMediaSource,
      managedMse: !!win.ManagedMediaSource,
      nativeHls: !!(video && video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl')),
      mp4: !!(video && video.canPlayType && video.canPlayType(h264)),
      serviceWorker: !!(win.navigator && 'serviceWorker' in win.navigator),
      wakeLock: !!(win.navigator && 'wakeLock' in win.navigator),
      mediaSession: !!(win.navigator && 'mediaSession' in win.navigator),
      elementFullscreen: !!(doc && doc.documentElement && (doc.documentElement.requestFullscreen || doc.documentElement.webkitRequestFullscreen)),
      standalone: !!((win.matchMedia && win.matchMedia('(display-mode: standalone)').matches) || (win.navigator && win.navigator.standalone)),
      memoryGb: win.navigator && win.navigator.deviceMemory || null,
      cores: win.navigator && win.navigator.hardwareConcurrency || null,
    };
  }

  // Which playback engine to try first for HLS sources (spec 7.3).
  function preferredHlsEngine(env, feat) {
    // iOS 17.1+ has Managed Media Source: hls.js then gives the same long
    // buffer and adaptive quality as everywhere else; older iOS uses Apple's
    // own player (reported: freezes and a 2 s buffer on the native player).
    if (env.ios && feat.mms) return 'hlsjs';
    if (env.ios && feat.nativeHls) return 'native';
    if (env.tencentEngine) return 'mp4';
    if (feat.mse) return 'hlsjs';
    if (feat.nativeHls) return 'native';
    return 'mp4';
  }

  // Attributes that keep video inside the page on Tencent's engines and
  // other browsers that like to take it over (spec 15.2).
  var INLINE_ATTRS = {
    playsinline: '',
    'webkit-playsinline': '',
    'x5-playsinline': 'true',
    'x5-video-player-type': 'h5-page',
    'x5-video-player-fullscreen': 'false',
    'x5-video-orientation': 'landscape|portrait',
  };
  function keepInline(video) {
    for (var k in INLINE_ATTRS) if (!video.hasAttribute(k)) video.setAttribute(k, INLINE_ATTRS[k]);
  }

  // How to add the app to the home screen in this browser (spec 14.8).
  function installSteps(env) {
    if (env.inApp) return 'openInBrowserFirst';
    if (env.ios) return 'ios';
    if (env.xiaomiBrowser) return 'xiaomi';
    if (env.huaweiBrowser) return 'huawei';
    if (/HeyTapBrowser|VivoBrowser/i.test(env.ua)) return 'oppoVivo';
    if (env.android) return 'android';
    return null;
  }

  // Which browsers get smooth (gentle) sync up front (D-98): those where a
  // playback-speed change hitches the picture. Returns the reason, or null
  // for precise sync. Anything this misses is learned on the device.
  function gentleSyncReason(ua, opts) {
    opts = opts || {};
    ua = String(ua || '');
    var iPadAsMac = /Macintosh/.test(ua) && (opts.maxTouchPoints || 0) > 1;
    // Every iOS browser is WebKit underneath (Chrome = CriOS, Firefox = FxiOS…).
    if (/iPhone|iPad|iPod/.test(ua) || iPadAsMac) return 'safari';
    if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\/|Android/.test(ua)) return 'safari';
    if (/Android|HarmonyOS|OpenHarmony|Mobile|MicroMessenger|UCBrowser|Quark|SamsungBrowser|HuaweiBrowser|MQQBrowser/i.test(ua)) return 'mobile';
    if (opts.coarsePointer) return 'touch';
    return null;
  }

  return { gentleSyncReason: gentleSyncReason, parse: parse, features: features, preferredHlsEngine: preferredHlsEngine, keepInline: keepInline, installSteps: installSteps, INLINE_ATTRS: INLINE_ATTRS };
}));
