// public/js/lang-prefs.js — which audio track and which subtitles each person
// gets by default (spec 9.10, D-100). Pure logic, shared by the player and
// tests/lang-prefs.test.js.
//
// The host prefers English; the guest prefers Chinese.
//
//   Host   audio:     English if there is one, else the title's default.
//          subtitles: none — unless there are several audio tracks and none
//                     is English: then English subtitles if there are any.
//                     (A single audio track is most likely English.)
//   Guest  audio:     Mandarin/Chinese, else English, else the default
//                     (Cantonese counts after English: it isn't Mandarin).
//          subtitles: none if the audio is Chinese; otherwise Chinese
//                     subtitles (Simplified first), else English ones.
//
// A choice someone makes by hand for a title always wins over these.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LangPrefs = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Language codes from Jellyfin (ISO 639-2: eng, chi, zho, cmn, yue…), HLS
  // (BCP 47: en-US, zh-Hans, zh-CN…) and titles ("Mandarin", "国语"…).
  function normalize(code, title) {
    var c = String(code || '').toLowerCase().replace('_', '-');
    var t = String(title || '').toLowerCase();
    if (/cantonese|粤语|粵語/.test(t) || /^(yue|zh-yue|zh-hk)$/.test(c)) return 'yue';
    if (/mandarin|国语|國語|普通话|普通話|中文|chinese/.test(t) || /^(zh|chi|zho|cmn|chs|cht|zh-.*)$/.test(c)) return 'zh';
    if (/english/.test(t) || /^(en|eng|en-.*)$/.test(c)) return 'en';
    if (/^(ja|jpn)$/.test(c) || /japanese|日本語/.test(t)) return 'ja';
    if (/^(ko|kor)$/.test(c) || /korean|한국어/.test(t)) return 'ko';
    return c ? c.slice(0, 3) : 'und';
  }

  // tracks: [{ index, lang, isDefault }] (lang already normalized)
  function chooseAudio(tracks, role) {
    if (!tracks || !tracks.length) return null;
    var order = role === 'guest' ? ['zh', 'en', 'yue'] : ['en'];
    for (var i = 0; i < order.length; i++) {
      for (var j = 0; j < tracks.length; j++) if (tracks[j].lang === order[i]) return tracks[j].index;
    }
    for (var k = 0; k < tracks.length; k++) if (tracks[k].isDefault) return tracks[k].index;
    return tracks[0].index;
  }

  // Which subtitle languages to try, in order ([] = none), given the audio
  // actually chosen and how many audio tracks the title has.
  function subtitleWish(role, audioLang, audioCount) {
    if (role === 'guest') return audioLang === 'zh' ? [] : ['zh', 'en'];
    if (!audioCount || audioCount <= 1) return []; // one track: most likely English
    return audioLang === 'en' ? [] : ['en'];
  }

  // subs: [{ id, language, script }]; returns a track id or null.
  function chooseSubtitle(subs, wish) {
    for (var i = 0; i < wish.length; i++) {
      var lang = wish[i];
      var candidates = (subs || []).filter(function (s) { return normalize(s.language) === lang; });
      if (!candidates.length) continue;
      if (lang === 'zh') {
        var hans = candidates.filter(function (s) { return s.script !== 'Hant'; });
        if (hans.length) return hans[0].id;
      }
      return candidates[0].id;
    }
    return null;
  }

  var NAMES = {
    en: { en: 'English', zh: '英语' }, zh: { en: 'Chinese (Mandarin)', zh: '国语' }, yue: { en: 'Cantonese', zh: '粤语' },
    ja: { en: 'Japanese', zh: '日语' }, ko: { en: 'Korean', zh: '韩语' }, fre: { en: 'French', zh: '法语' }, spa: { en: 'Spanish', zh: '西班牙语' },
    ger: { en: 'German', zh: '德语' }, und: { en: 'Unknown', zh: '未知' },
  };
  function label(lang, ui, extra) {
    var n = NAMES[lang] ? NAMES[lang][ui === 'zh' ? 'zh' : 'en'] : String(lang || '').toUpperCase();
    return extra ? n + ' · ' + extra : n;
  }

  return { normalize: normalize, chooseAudio: chooseAudio, subtitleWish: subtitleWish, chooseSubtitle: chooseSubtitle, label: label };
}));
