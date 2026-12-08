// public/js/subtitle-core.js — subtitle parsing, repair and timing (spec 9).
// Pure functions shared by the server (ingest) and the browser (rendering).
//
// A cue is { start, end, text } in seconds on the title's canonical
// timeline; `text` may contain only <i>, <b>, <u> and line breaks.
// Timing fixes are applied at render time, never to the stored file:
//   shown at  start × stretch + offsetSeconds

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SubtitleCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_CUE_SECONDS = 10;

  // ---- time stamps -------------------------------------------------------
  // Accepts 00:01:02,345 / 00:01:02.345 / 1:02.345 / 0:01:02.34 (ASS)
  function parseStamp(s) {
    var m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(s);
    if (!m) return NaN;
    var h = m[1] ? Number(m[1]) : 0;
    var frac = m[4] ? Number(m[4]) / Math.pow(10, m[4].length) : 0;
    return h * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac;
  }
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  function formatStamp(t, sep) {
    if (!(t > 0)) t = 0;
    var ms = Math.round(t * 1000);
    var h = Math.floor(ms / 3600000); ms -= h * 3600000;
    var m = Math.floor(ms / 60000); ms -= m * 60000;
    var s = Math.floor(ms / 1000); ms -= s * 1000;
    return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(s, 2) + (sep || '.') + pad(ms, 3);
  }

  // ---- text cleanup ----------------------------------------------------------
  // Keep <i>, <b>, <u>; turn SRT <font> and everything else into plain text.
  function cleanText(raw) {
    var t = String(raw)
      .replace(/\r/g, '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufeff]/g, '')
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<(\/?)([ibu])(?:\s[^>]*)?>/gi, function (m, close, tag) { return '\u0001' + close + tag.toLowerCase() + '\u0002'; })
      .replace(/<[^>]*>/g, '')
      .replace(/\{\\[^}]*\}/g, '') // stray ASS overrides in SRT files
      .replace(/\u0001(\/?[ibu])\u0002/g, '<$1>')
      .replace(/&nbsp;/gi, ' ').replace(/&lt;/g, '\u2039').replace(/&gt;/g, '\u203a').replace(/&amp;/g, '&');
    return t.split('\n').map(function (l) { return l.replace(/[ \t]+/g, ' ').trim(); }).filter(Boolean).join('\n');
  }
  function plainText(text) { return String(text).replace(/<\/?[ibu]>/g, ''); }

  // ---- parsers -------------------------------------------------------------------
  function detectFormat(text) {
    var head = text.slice(0, 2000);
    if (/^\uFEFF?WEBVTT/.test(head)) return 'vtt';
    if (/\[Script Info\]/i.test(head) || /^\s*\[V4\+? Styles\]/im.test(head) || /^Dialogue:/m.test(text.slice(0, 20000))) return 'ass';
    if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/.test(head)) return 'srt';
    if (/-->/.test(head)) return 'vtt';
    return null;
  }

  function parseSrtOrVtt(text) {
    var cues = [];
    var blocks = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
    for (var i = 0; i < blocks.length; i++) {
      var lines = blocks[i].split('\n');
      var k = 0;
      while (k < lines.length && lines[k].indexOf('-->') === -1) k++;
      if (k >= lines.length) continue;
      var m = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/.exec(lines[k]);
      if (!m) continue;
      var start = parseStamp(m[1]);
      var end = parseStamp(m[2]);
      // SRT/VTT made from ASS often keeps its styling codes ({\fn黑体\fs22…},
      // \N): reported showing on screen (D-119). Strip them like ASS's own.
      var raw = lines.slice(k + 1).join('\n');
      var body = /\{\\|\\[Nnh]/.test(raw) ? assToText(raw) : cleanText(raw);
      body = tidy(body);
      if (!isFinite(start) || !body) continue;
      cues.push({ start: start, end: isFinite(end) ? end : start + 2, text: body });
    }
    return cues;
  }

  function assToText(s) {
    var italic = false;
    var out = String(s).replace(/\{([^}]*)\}/g, function (m, tags) {
      var r = '';
      var it = /\\i([01])/.exec(tags);
      if (it) { var on = it[1] === '1'; if (on !== italic) { r = on ? '<i>' : '</i>'; italic = on; } }
      return r;
    });
    if (italic) out += '</i>';
    return cleanText(out.replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' '));
  }

  // ---- ASS styling (D-131): the file's look, kept for the styled renderer --
  // Colours are &HAABBGGRR (alpha 00 = opaque) → css rgba().
  function assColor(v) {
    var m = /&?H?([0-9a-f]{1,8})/i.exec(String(v || ''));
    if (!m) return null;
    var n = parseInt(m[1], 16) >>> 0;
    var a = (n >>> 24) & 255, b = (n >>> 16) & 255, g = (n >>> 8) & 255, r = n & 255;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + Math.round((1 - a / 255) * 100) / 100 + ')';
  }
  // SSA (v4) alignment numbering → ASS numpad numbering.
  var SSA_ALIGN = { 1: 1, 2: 2, 3: 3, 5: 7, 6: 8, 7: 9, 9: 4, 10: 5, 11: 6 };
  function assOverrides(raw) {
    var st = {};
    var blocks = String(raw).match(/\{[^}]*\}/g) || [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var m;
      if ((m = /\\an([1-9])/.exec(b))) st.an = +m[1];
      else if ((m = /\\a(\d{1,2})(?![a-z])/.exec(b)) && SSA_ALIGN[+m[1]]) st.an = SSA_ALIGN[+m[1]];
      if ((m = /\\pos\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/.exec(b))) st.pos = [+m[1], +m[2]];
      else if ((m = /\\move\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/.exec(b))) st.pos = [+m[1], +m[2]];
      if ((m = /\\fs([\d.]+)/.exec(b))) st.fs = +m[1];
      if ((m = /\\fn([^\\}]+)/.exec(b))) st.fn = m[1].trim();
      if ((m = /\\(?:1?c)(&H[0-9a-f]+&?)/i.exec(b))) st.c = assColor(m[1]);
      if ((m = /\\3c(&H[0-9a-f]+&?)/i.exec(b))) st.oc = assColor(m[1]);
      if ((m = /\\bord([\d.]+)/.exec(b))) st.bord = +m[1];
      if ((m = /\\shad([\d.]+)/.exec(b))) st.shad = +m[1];
      if ((m = /\\b(\d+)(?![a-z])/.exec(b))) st.b = +m[1] !== 0;
      if ((m = /\\i([01])(?![a-z])/.exec(b))) st.i = m[1] === '1';
    }
    return st;
  }
  function parseAssStyles(text) {
    var out = { playResX: 384, playResY: 288, styles: {} };
    var lines = text.replace(/\r\n?/g, '\n').split('\n');
    var section = ''; var format = null; var ssa = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var sec = /^\s*\[(.+)\]\s*$/.exec(line);
      if (sec) { section = sec[1].toLowerCase(); format = null; ssa = section === 'v4 styles'; continue; }
      var kv;
      if (section === 'script info' && (kv = /^\s*PlayRes([XY])\s*:\s*(\d+)/i.exec(line))) out['playRes' + kv[1].toUpperCase()] = +kv[2];
      if (!/styles/.test(section)) continue;
      if (/^Format:/i.test(line)) { format = line.slice(7).split(',').map(function (x) { return x.trim().toLowerCase(); }); continue; }
      if (!/^Style:/i.test(line) || !format) continue;
      var parts = line.slice(line.indexOf(':') + 1).split(',');
      var g = function (n) { var k = format.indexOf(n); return k >= 0 ? (parts[k] || '').trim() : ''; };
      var name = g('name');
      if (!name || Object.keys(out.styles).length >= 60) continue;
      var al = +g('alignment') || 2;
      out.styles[name] = {
        fn: g('fontname') || null, fs: +g('fontsize') || 20,
        c: assColor(g('primarycolour')), oc: assColor(g('outlinecolour')), bc: assColor(g('backcolour')),
        b: +g('bold') !== 0 && g('bold') !== '', i: +g('italic') !== 0 && g('italic') !== '',
        bord: +g('outline') || 0, shad: +g('shadow') || 0, an: ssa ? (SSA_ALIGN[al] || 2) : al,
        ml: +g('marginl') || 0, mr: +g('marginr') || 0, mv: +g('marginv') || 0,
      };
    }
    // Without PlayResY, ASS assumes 288 (and X follows the 4:3 default).
    if (!/PlayResY/i.test(text) && /PlayResX/i.test(text)) out.playResY = Math.round(out.playResX * 3 / 4);
    return out;
  }

  function parseAss(text) {
    var cues = [];
    var format = null;
    var lines = text.replace(/\r\n?/g, '\n').split('\n');
    var section = '';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var sec = /^\s*\[(.+)\]\s*$/.exec(line);
      if (sec) { section = sec[1].toLowerCase(); continue; }
      if (section !== 'events') continue;
      if (/^Format:/i.test(line)) { format = line.slice(7).split(',').map(function (x) { return x.trim().toLowerCase(); }); continue; }
      if (!/^Dialogue:/i.test(line)) continue;
      var fields = format || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
      var rest = line.slice(line.indexOf(':') + 1);
      var parts = [];
      for (var f = 0; f < fields.length - 1; f++) {
        var c = rest.indexOf(',');
        if (c === -1) break;
        parts.push(rest.slice(0, c).trim());
        rest = rest.slice(c + 1);
      }
      parts.push(rest);
      var get = function (name) { var idx = fields.indexOf(name); return idx >= 0 ? parts[idx] : ''; };
      var start = parseStamp(get('start'));
      var end = parseStamp(get('end'));
      // Drawing commands (\p1) are vector shapes, not words.
      if (/\\p[1-9]/.test(get('text'))) continue;
      var body = assToText(get('text'));
      if (!isFinite(start) || !body) continue;
      var cue = { start: start, end: isFinite(end) ? end : start + 2, text: body };
      // Its style and its own overrides, for the styled renderer (D-131).
      var st = assOverrides(get('text'));
      var sn = get('style');
      if (sn) st.s = sn.replace(/^\*/, '');
      var mv = +get('marginv'), ml = +get('marginl'), mr = +get('marginr');
      if (mv) st.mv = mv; if (ml) st.ml = ml; if (mr) st.mr = mr;
      var layer = +get('layer'); if (layer) st.l = layer;
      if (Object.keys(st).length) cue.st = st;
      cues.push(cue);
    }
    return cues;
  }

  // Sort, drop empties, fix impossible times, cap length, merge exact duplicates.
  // Whisper (and some fansubs) can loop: one phrase over and over in a line,
  // or the same line again and again (reported, near the end and in music).
  // Three or more in a row become one (D-119).
  function collapseRepeats(text) {
    var t = String(text);
    for (var pass = 0; pass < 3; pass++) {
      var before = t;
      t = t.replace(/([^\n]{2,60}?)(?:[\s,，、.。!！?？…]*\1){2,}([\s,，、.。!！?？…]*)/g, '$1$2');
      if (t === before) break;
    }
    return t.trim();
  }
  // A lone lowercase "i" in English is "I" (i'm, i'll, i've, i'd too).
  function fixEnglish(text) {
    return /[a-z]/i.test(text) && !/[\u3400-\u9fff]/.test(text)
      ? text.replace(/(^|[^A-Za-z'])i(?=$|[^A-Za-z]|'(m|ll|ve|d|s)\b)/g, '$1I')
      : text;
  }
  function tidy(text) {
    // Leftover override blocks without a backslash prefix ({\an8} already gone): any {…\…}.
    var t = String(text).replace(/\{[^}]*\\[^}]*\}/g, '').replace(/[ \t]{2,}/g, ' ');
    return fixEnglish(collapseRepeats(t)).trim();
  }

  function repair(cues) {
    var out = cues.filter(function (c) { return c && isFinite(c.start) && c.text; })
      .map(function (c) { var o = { start: Math.max(0, c.start), end: c.end, text: c.text }; if (c.st) o.st = c.st; return o; })
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var result = [];
    for (var i = 0; i < out.length; i++) {
      var c = out[i];
      var next = out[i + 1];
      if (!(c.end > c.start)) c.end = next && next.start > c.start ? Math.min(next.start, c.start + 2) : c.start + 2;
      if (c.end - c.start > MAX_CUE_SECONDS) c.end = c.start + MAX_CUE_SECONDS;
      var prev = result[result.length - 1];
      if (prev && prev.text === c.text && Math.abs(prev.start - c.start) < 0.01 && JSON.stringify(prev.st || null) === JSON.stringify(c.st || null)) continue;
      // The same line three or more times in a row (a loop): keep the first.
      if (result.length >= 2 && prev && prev.text === c.text && result[result.length - 2].text === c.text) { prev.end = Math.max(prev.end, Math.min(c.end, prev.start + MAX_CUE_SECONDS)); continue; }
      result.push(c);
    }
    return result;
  }

  function parse(text) {
    var format = detectFormat(text);
    if (!format) return { format: null, cues: [] };
    var cues = format === 'ass' ? parseAss(text) : parseSrtOrVtt(text);
    var out = { format: format, cues: repair(cues) };
    if (format === 'ass') out.ass = parseAssStyles(text);
    return out;
  }

  // ---- language --------------------------------------------------------------------
  // Characters whose Simplified and Traditional forms differ, most common first.
  var SIMP = '这们说国为来个时会后对过发经当与学进还见没么样现实点东头问间长开关车门话让认边应爱觉听难买卖钱电视欢谢吗妈别题体机写读书气场乐亲热语简单双变历内节约饭馆总号请务员级图设计导队广';
  var TRAD = '這們說國為來個時會後對過發經當與學進還見沒麼樣現實點東頭問間長開關車門話讓認邊應愛覺聽難買賣錢電視歡謝嗎媽別題體機寫讀書氣場樂親熱語簡單雙變歷內節約飯館總號請務員級圖設計導隊廣';
  var simpSet = {}, tradSet = {};
  for (var si = 0; si < SIMP.length; si++) { if (SIMP[si] !== TRAD[si]) { simpSet[SIMP[si]] = 1; tradSet[TRAD[si]] = 1; } }

  var CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
  var KANA_RE = /[\u3040-\u30ff]/;
  var HANGUL_RE = /[\uac00-\ud7af]/;
  var LATIN_RE = /[A-Za-z]/;

  function classify(text) {
    var n = { cjk: 0, kana: 0, hangul: 0, latin: 0, simp: 0, trad: 0 };
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (CJK_RE.test(ch)) { n.cjk++; if (simpSet[ch]) n.simp++; if (tradSet[ch]) n.trad++; }
      else if (KANA_RE.test(ch)) n.kana++;
      else if (HANGUL_RE.test(ch)) n.hangul++;
      else if (LATIN_RE.test(ch)) n.latin++;
    }
    return n;
  }

  // Returns { language: 'zh'|'en'|'ja'|'ko'|'und', script: 'Hans'|'Hant'|null }
  function detectLanguage(cues) {
    var sample = cues.slice(0, 400).map(function (c) { return plainText(c.text); }).join('\n');
    var n = classify(sample);
    var letters = n.cjk + n.kana + n.hangul + n.latin;
    if (!letters) return { language: 'und', script: null };
    if (n.kana > letters * 0.05) return { language: 'ja', script: null };
    if (n.hangul > letters * 0.2) return { language: 'ko', script: null };
    if (n.cjk > n.latin * 0.25 && n.cjk > 20) return { language: 'zh', script: n.trad > n.simp ? 'Hant' : 'Hans' };
    if (n.latin > letters * 0.6) return { language: 'en', script: null };
    return { language: 'und', script: null };
  }

  function defaultLabel(lang) {
    if (lang.language === 'zh') return lang.script === 'Hant' ? '中文（繁體）' : '中文（简体）';
    return { en: 'English', ja: '日本語', ko: '한국어' }[lang.language] || 'Subtitles';
  }

  // A "bilingual" file has, in most cues, one Chinese line and one Latin line.
  // Splits into two cue lists; returns null when the file isn't like that.
  function splitBilingual(cues) {
    if (cues.length < 10) return null;
    var both = 0;
    var zh = [], en = [];
    for (var i = 0; i < cues.length; i++) {
      var lines = cues[i].text.split('\n');
      var zl = [], el = [];
      for (var j = 0; j < lines.length; j++) {
        var n = classify(plainText(lines[j]));
        if (n.cjk > 0 && n.cjk >= n.latin * 0.5) zl.push(lines[j]);
        else if (n.latin > 0) el.push(lines[j]);
        else zl.push(lines[j]);
      }
      if (zl.length && el.length) both++;
      if (zl.length) zh.push({ start: cues[i].start, end: cues[i].end, text: zl.join('\n') });
      if (el.length) en.push({ start: cues[i].start, end: cues[i].end, text: el.join('\n') });
    }
    return both >= cues.length * 0.6 ? { zh: zh, en: en } : null;
  }

  // ---- timing ------------------------------------------------------------------------
  // offsetSeconds and stretch come from the track (shared); `personal` from
  // the viewer. Media time T shows cue c when c.start ≤ u < c.end, where
  // u = (T − offset − personal) / stretch.
  function toCueTime(t, timing) {
    var stretch = timing && timing.stretch > 0 ? timing.stretch : 1;
    var off = ((timing && timing.offsetMs) || 0) / 1000 + ((timing && timing.personalMs) || 0) / 1000;
    return (t - off) / stretch;
  }
  function toMediaTime(u, timing) {
    var stretch = timing && timing.stretch > 0 ? timing.stretch : 1;
    var off = ((timing && timing.offsetMs) || 0) / 1000 + ((timing && timing.personalMs) || 0) / 1000;
    return u * stretch + off;
  }

  // Index of the last cue starting at or before u (−1 if none).
  function lastStartingBefore(cues, u) {
    var lo = 0, hi = cues.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (cues[mid].start <= u) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // All cues visible at media time t (overlapping cues are allowed).
  function activeCues(cues, t, timing) {
    var u = toCueTime(t, timing);
    var i = lastStartingBefore(cues, u);
    var out = [];
    for (var k = i; k >= 0 && k > i - 8; k--) if (cues[k].end > u) out.unshift(cues[k]);
    return out;
  }

  // "Sync to this line": the cue the person tapped is being spoken at media
  // time t. Returns the new shared offset (personal offset left alone).
  function offsetForLine(cue, t, timing) {
    var stretch = timing && timing.stretch > 0 ? timing.stretch : 1;
    var personal = ((timing && timing.personalMs) || 0);
    return Math.round((t - cue.start * stretch) * 1000 - personal);
  }

  // Two-point sync: two (cueStart, mediaTime) pairs → offset and stretch.
  // Points must be at least 5 minutes apart in the film to be meaningful.
  function solveTwoPoint(a, b) {
    if (!a || !b || Math.abs(b.cueStart - a.cueStart) < 300) return null;
    var stretch = (b.mediaTime - a.mediaTime) / (b.cueStart - a.cueStart);
    if (!(stretch > 0.9 && stretch < 1.1)) return null; // not a frame-rate mismatch; something else is wrong
    return { stretch: Math.round(stretch * 1e6) / 1e6, offsetMs: Math.round((a.mediaTime - a.cueStart * stretch) * 1000) };
  }

  // ---- output -------------------------------------------------------------------------
  function toVtt(cues, timing) {
    var out = ['WEBVTT', ''];
    for (var i = 0; i < cues.length; i++) {
      var s = timing ? toMediaTime(cues[i].start, timing) : cues[i].start;
      var e = timing ? toMediaTime(cues[i].end, timing) : cues[i].end;
      if (e <= 0) continue;
      out.push(formatStamp(Math.max(0, s), '.') + ' --> ' + formatStamp(e, '.'));
      out.push(cues[i].text.replace(/-->/g, '→'));
      out.push('');
    }
    return out.join('\n');
  }
  function toSrt(cues, timing) {
    var out = [];
    var n = 0;
    for (var i = 0; i < cues.length; i++) {
      var s = timing ? toMediaTime(cues[i].start, timing) : cues[i].start;
      var e = timing ? toMediaTime(cues[i].end, timing) : cues[i].end;
      if (e <= 0) continue;
      out.push(String(++n), formatStamp(Math.max(0, s), ',') + ' --> ' + formatStamp(e, ','), cues[i].text, '');
    }
    return out.join('\r\n');
  }

  // Splits a cue's text into safe display tokens: [{ text, i, b, u }] per line.
  function tokenize(text) {
    var lines = String(text).split('\n');
    return lines.map(function (line) {
      var tokens = [];
      var state = { i: false, b: false, u: false };
      var re = /<(\/?)([ibu])>/g;
      var last = 0, m;
      while ((m = re.exec(line))) {
        if (m.index > last) tokens.push({ text: line.slice(last, m.index), i: state.i, b: state.b, u: state.u });
        state[m[2]] = !m[1];
        last = re.lastIndex;
      }
      if (last < line.length) tokens.push({ text: line.slice(last), i: state.i, b: state.b, u: state.u });
      return tokens;
    });
  }

  return {
    parse: parse, detectFormat: detectFormat, parseStamp: parseStamp, formatStamp: formatStamp, repair: repair,
    detectLanguage: detectLanguage, defaultLabel: defaultLabel, splitBilingual: splitBilingual, plainText: plainText,
    toCueTime: toCueTime, toMediaTime: toMediaTime, activeCues: activeCues, lastStartingBefore: lastStartingBefore,
    offsetForLine: offsetForLine, solveTwoPoint: solveTwoPoint, toVtt: toVtt, toSrt: toSrt, tokenize: tokenize, assColor: assColor, assOverrides: assOverrides, parseAssStyles: parseAssStyles, tidy: tidy, collapseRepeats: collapseRepeats, fixEnglish: fixEnglish };
}));
