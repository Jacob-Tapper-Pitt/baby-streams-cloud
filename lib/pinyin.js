// lib/pinyin.js — pinyin for Chinese lyrics (D-185), from Unicode's Unihan
// readings (kMandarin: each character's most common reading) and a list of
// everyday words read otherwise (长大 zhǎng, 重新 chóng…), matched longest
// first. Two tone changes everyone makes: 不 → bú before a 4th tone; 一 → yí
// before a 4th tone, yì before the others (yī in counting and dates).
let data = null;
const load = () => (data = data || JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'data', 'pinyin.json'), 'utf8')));
const HAN = /\p{Script=Han}/u;
const FOURTH = /[àèìòùǜ]/;

function toPinyin(text) {
  const { chars, phrases } = load();
  const s = [...String(text || '')];
  const out = []; // { syl, ch }
  let i = 0;
  while (i < s.length) {
    if (!HAN.test(s[i])) {
      // A Latin word or a number stays as it is; punctuation is a gap.
      let j = i; while (j < s.length && !HAN.test(s[j])) j++;
      const run = s.slice(i, j).join('').replace(/[，。！？、；：“”‘’（）《》…—,.!?;:"()]/g, ' ').trim();
      if (run) out.push({ syl: run, ch: null });
      i = j; continue;
    }
    let hit = null;
    for (let n = 4; n >= 2; n--) { const w = s.slice(i, i + n).join(''); if (phrases[w]) { hit = [w, n]; break; } }
    if (hit) { const syls = phrases[hit[0]].split(' '); hit[0] = [...hit[0]]; syls.forEach((syl, k) => out.push({ syl, ch: hit[0][k], fixed: true })); i += hit[1]; continue; }
    out.push({ syl: chars[s[i]] || s[i], ch: s[i] });
    i++;
  }
  for (let k = 0; k < out.length; k++) {
    const cur = out[k]; const next = out[k + 1]; const prev = out[k - 1];
    if (cur.fixed || !next || !next.ch) continue;
    if (cur.ch === '不' && FOURTH.test(next.syl)) cur.syl = 'bú';
    if (cur.ch === '一' && !(prev && prev.ch === '第') && !/[月号日〇一二三四五六七八九十0-9]/.test(next.ch)) cur.syl = FOURTH.test(next.syl) ? 'yí' : 'yì';
  }
  return out.map((x) => x.syl).join(' ').replace(/\s+/g, ' ').trim();
}

module.exports = { toPinyin };
