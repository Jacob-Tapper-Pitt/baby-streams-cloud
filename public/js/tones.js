// public/js/tones.js — Mandarin tone feedback (spec 23.6.5, D-203): a recorded
// word's pitch contour (Karaoke's YIN, every 10 ms), split into its syllables,
// each one's shape against the four tones'. Expected tones from the pinyin,
// with the third-tone change (nǐ hǎo is said ní hǎo); neutral tones not judged.
// Runs in the page on the recording (and in Node for its tests).
(function (root) {
  const yin = typeof module !== 'undefined' && module.exports ? require('./pitch').yinPitch : root.yinPitch;
  const MARK = { 'ā': 1, 'ē': 1, 'ī': 1, 'ō': 1, 'ū': 1, 'ǖ': 1, 'á': 2, 'é': 2, 'í': 2, 'ó': 2, 'ú': 2, 'ǘ': 2, 'ǎ': 3, 'ě': 3, 'ǐ': 3, 'ǒ': 3, 'ǔ': 3, 'ǚ': 3, 'à': 4, 'è': 4, 'ì': 4, 'ò': 4, 'ù': 4, 'ǜ': 4 };
  // Each tone's shape on the five-level scale (Chao), for drawing beside theirs.
  const IDEAL = { 1: [5, 5], 2: [3, 5], 3: [2, 1, 4], 4: [5, 1], 5: [3, 3] };
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  // Tones as written, then as said (two thirds together: the first is a second).
  function expected(pinyin) {
    const sylls = String(pinyin || '').trim().split(/\s+/).filter(Boolean);
    const written = sylls.map((s) => { for (const ch of s) if (MARK[ch]) return MARK[ch]; return 5; });
    const said = written.slice();
    for (let i = 0; i < said.length - 1; i++) if (written[i] === 3 && written[i + 1] === 3) said[i] = 2;
    return { sylls, written, said };
  }
  // The contour: { midi (0 if unvoiced), rms } every hop.
  function contour(samples, rate, { hopMs = 10, winMs = 40 } = {}) {
    const hop = Math.round((rate * hopMs) / 1000); const win = Math.round((rate * winMs) / 1000); const out = [];
    for (let i = 0; i + win <= samples.length; i += hop) {
      const frame = samples.subarray(i, i + win);
      let e = 0; for (let k = 0; k < frame.length; k++) e += frame[k] * frame[k];
      const m = yin(frame, rate, { fmin: 70, fmax: 500, threshold: 0.2 });
      out.push({ midi: m, rms: Math.sqrt(e / frame.length) });
    }
    // Smoothed (a median of five) and octave slips folded to the speaker's median.
    const voiced = out.filter((f) => f.midi > 0).map((f) => f.midi); const ref = median(voiced);
    for (const f of out) if (f.midi > 0) { while (f.midi - ref > 7) f.midi -= 12; while (ref - f.midi > 7) f.midi += 12; }
    const sm = out.map((f, i) => { if (!f.midi) return 0; const w = out.slice(Math.max(0, i - 2), i + 3).map((x) => x.midi).filter(Boolean); return median(w); });
    return out.map((f, i) => ({ midi: sm[i], rms: f.rms }));
  }
  // Split the voiced frames into n syllables: islands between gaps; merged at the
  // smallest gaps, or the longest split, until there are n.
  function syllables(c, n) {
    let isl = []; let cur = null; let gap = 0;
    c.forEach((f, i) => {
      if (f.midi > 0) { if (cur && gap <= 2) cur.end = i; else { if (cur) cur.gapAfter = gap; cur = { start: i, end: i }; isl.push(cur); } gap = 0; }
      else if (cur) gap++;
    });
    isl = isl.filter((x) => x.end - x.start >= 3); // a blip isn't a syllable
    if (!isl.length || !n) return [];
    while (isl.length > n) {
      let k = 0; for (let i = 1; i < isl.length - 1; i++) if ((isl[i].gapAfter || 0) < (isl[k].gapAfter || 0)) k = i;
      // A long silence (over 120 ms) isn't between a word's syllables: the shortest stray
      // piece (a cough, a click, the edge of another word) goes, rather than joining in.
      if ((isl[k].gapAfter || 0) > 12) { let m = 0; for (let i = 1; i < isl.length; i++) if (isl[i].end - isl[i].start < isl[m].end - isl[m].start) m = i; isl.splice(m, 1); continue; }
      isl.splice(k, 2, { start: isl[k].start, end: isl[k + 1].end, gapAfter: isl[k + 1].gapAfter });
    }
    while (isl.length < n) {
      let k = 0; for (let i = 1; i < isl.length; i++) if (isl[i].end - isl[i].start > isl[k].end - isl[k].start) k = i;
      const a = isl[k]; const len = a.end - a.start; if (len < 8) break;
      // At the energy's lowest point near the middle (a syllable boundary dips).
      let cut = a.start + Math.floor(len / 2); let lo = Infinity;
      for (let i = a.start + Math.floor(len * 0.3); i <= a.start + Math.floor(len * 0.7); i++) if (c[i].rms < lo) { lo = c[i].rms; cut = i; }
      isl.splice(k, 1, { start: a.start, end: cut, gapAfter: 0 }, { start: cut + 1, end: a.end, gapAfter: a.gapAfter });
    }
    return isl.map((x) => c.slice(x.start, x.end + 1).map((f) => f.midi).filter(Boolean));
  }
  // A syllable's tone from its shape (semitones), with the speaker's reference level.
  function classify(seg, ref, { multi = false } = {}) {
    if (seg.length < 4) return { tone: 0, shape: [] };
    const trim = seg.slice(Math.floor(seg.length * 0.1), Math.ceil(seg.length * 0.9));
    // The ends over their first and last 15 % (a quarter took in a third tone's fall, and its dip looked shallow).
    const q = Math.max(2, Math.round(trim.length * 0.15));
    const start = median(trim.slice(0, q)); const end = median(trim.slice(-q));
    const low = Math.min(...trim); const lowAt = trim.indexOf(low) / (trim.length - 1); const mean = trim.reduce((a, b) => a + b, 0) / trim.length;
    const d = end - start; const fell = start - low; const rose = end - low;
    const shape = Array.from({ length: 10 }, (_, i) => trim[Math.min(trim.length - 1, Math.floor((i / 9) * (trim.length - 1)))]);
    let tone;
    // A third falls first and is lowest in the middle; a second is lowest near its start and rises.
    if (lowAt > 0.25 && lowAt < 0.85 && fell >= 0.9 && rose >= 1.2) tone = 3;
    else if (d > 1.5) tone = 2;
    else if (d < -2.5) tone = 4;
    else if (multi && mean < ref - 1.5) tone = 3; // a third mid-word: low (and level or falling)
    else if (d < -1.2 && multi && mean < ref) tone = 3;
    else if (Math.abs(d) <= 1.5) tone = 1;
    else tone = d < 0 ? 4 : 2;
    return { tone, shape, d: Math.round(d * 10) / 10 };
  }
  // The whole word: each syllable's expected and heard tone.
  function analyse(samples, rate, pinyin) {
    const ex = expected(pinyin); const n = ex.sylls.length;
    // To a standard level first (a quiet voice far from a phone's mic read as silence); not faint noise.
    let peak = 0; for (let i = 0; i < samples.length; i++) { const a = Math.abs(samples[i]); if (a > peak) peak = a; }
    if (peak < 0.004) return { ok: false, reason: 'no_voice', expected: ex };
    if (peak < 0.5) { const k = 0.6 / peak; const s2 = new Float32Array(samples.length); for (let i = 0; i < samples.length; i++) s2[i] = samples[i] * k; samples = s2; }
    const c = contour(samples, rate); const voiced = c.filter((f) => f.midi > 0).map((f) => f.midi);
    if (voiced.length < 6) return { ok: false, reason: 'no_voice', expected: ex };
    const ref = median(voiced); const segs = syllables(c, n);
    if (segs.length !== n) return { ok: false, reason: 'syllables', expected: ex, found: segs.length };
    const out = segs.map((seg, i) => {
      const want = ex.said[i]; const got = classify(seg, ref, { multi: n > 1 });
      // A neutral tone isn't judged; a third mid-word may come out low-falling (a "half third").
      const judged = want !== 5;
      const right = !judged || got.tone === want || (want === 3 && i < n - 1 && got.tone === 4);
      return { syll: ex.sylls[i], want, got: got.tone, right, judged, shape: got.shape.map((m) => Math.round((m - ref) * 10) / 10) };
    });
    const judged = out.filter((x) => x.judged);
    return { ok: true, sylls: out, right: judged.filter((x) => x.right).length, of: judged.length };
  }
  const api = { expected, contour, syllables, classify, analyse, IDEAL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Tones = api;
}(typeof window !== 'undefined' ? window : globalThis));
