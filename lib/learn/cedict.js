// lib/learn/cedict.js — CC-CEDICT, the free Chinese–English dictionary (CC
// BY-SA), fetched by the host's server on first use (spec 23.6.2, D-201): to
// split Chinese into words (the longest match first), their pinyin with tone
// marks, their English; and English back to Chinese (for the guest).
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const DEFAULT_URL = 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz';
const MARKS = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' };
// "ni3 hao3" → "nǐ hǎo"
function marks(py) {
  return String(py).split(/\s+/).map((syl) => {
    const m = /^([a-zü:v]+)([1-5])$/i.exec(syl.replace(/u:|v/gi, 'ü')); if (!m) return syl.replace(/u:/g, 'ü');
    const [, s, n] = m; const tone = Number(n); if (tone === 5) return s;
    const lower = s.toLowerCase(); let i = lower.indexOf('a'); if (i < 0) i = lower.indexOf('e'); if (i < 0 && lower.includes('ou')) i = lower.indexOf('o');
    if (i < 0) for (let k = lower.length - 1; k >= 0; k--) if ('aeiouü'.includes(lower[k])) { i = k; break; }
    if (i < 0) return s;
    return s.slice(0, i) + MARKS[lower[i]][tone - 1] + s.slice(i + 1);
  }).join(' ');
}
class Cedict {
  constructor({ dir, url = DEFAULT_URL, fetchImpl = globalThis.fetch, log = console }) { Object.assign(this, { dir, url, fetchImpl, log }); this.map = null; this.rev = null; this.loading = null; this.maxLen = 1; }
  get ready() { return !!this.map; }
  file() { return path.join(this.dir, 'cedict.txt'); }
  // Loaded once (downloaded the first time).
  load() {
    if (this.map) return Promise.resolve(true);
    if (this.loading) return this.loading;
    this.loading = (async () => {
      let text;
      try { text = await fs.promises.readFile(this.file(), 'utf8'); }
      catch {
        const r = await this.fetchImpl(this.url, { signal: AbortSignal.timeout(120000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        text = (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8');
        await fs.promises.mkdir(this.dir, { recursive: true }); await fs.promises.writeFile(this.file(), text);
      }
      this.parse(text); return true;
    })().catch((err) => { this.log.warn(`[learn] the dictionary: ${err.message}`); this.loading = null; return false; });
    return this.loading;
  }
  parse(text) {
    const map = new Map(); const rev = new Map(); let maxLen = 1;
    for (const line of text.split('\n')) {
      if (!line || line[0] === '#') continue;
      const m = /^(\S+) (\S+) \[([^\]]+)\] \/(.+)\/\s*$/.exec(line); if (!m) continue;
      const [, trad, simp, py, defsRaw] = m;
      const defs = defsRaw.split('/').filter((d) => d && !/^(variant of|old variant|surname |see |CL:|abbr\. for )/i.test(d));
      if (!defs.length) continue;
      const e = { simp, trad, py: marks(py), defs: defs.slice(0, 4) };
      for (const k of new Set([simp, trad])) { if (!map.has(k)) map.set(k, []); map.get(k).push(e); maxLen = Math.max(maxLen, [...k].length); }
      // English back to Chinese: a definition that's a word or two.
      for (const d of defs.slice(0, 3)) { const k = d.toLowerCase().replace(/^to /, '').replace(/\(.*?\)/g, '').trim(); if (k && k.split(' ').length <= 2 && !rev.has(k)) rev.set(k, e); }
    }
    this.map = map; this.rev = rev; this.maxLen = Math.min(maxLen, 8);
  }
  lookup(w) { return this.map ? (this.map.get(w) || [])[0] || null : null; }
  reverse(en) { return this.rev ? this.rev.get(String(en).toLowerCase().trim()) || null : null; }
  // Chinese text into words: the longest dictionary match at each point.
  segment(text) {
    const out = []; const s = [...String(text || '')];
    for (let i = 0; i < s.length;) {
      if (!/\p{Script=Han}/u.test(s[i])) { i++; continue; }
      let hit = null;
      for (let n = Math.min(this.maxLen, s.length - i); n >= 1; n--) { const w = s.slice(i, i + n).join(''); if (this.map && this.map.has(w)) { hit = w; break; } }
      if (hit) { out.push(hit); i += [...hit].length; } else i++;
    }
    return out;
  }
}
module.exports = { Cedict, marks };
