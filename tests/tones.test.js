// Mandarin tone feedback (D-203), on made-up voices: the pitch moving as each tone moves.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../public/js/tones.js');
const RATE = 16000;
// A voice-like sound (harmonics) whose pitch follows f(t) (t from 0 to 1), with soft edges.
function syll(f, ms, base) {
  const n = Math.round((RATE * ms) / 1000); const out = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n; const f0 = base * Math.pow(2, f(t) / 12); ph += (2 * Math.PI * f0) / RATE;
    const env = Math.min(1, t * 12, (1 - t) * 12);
    out[i] = env * 0.3 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph));
  }
  return out;
}
const silence = (ms) => new Float32Array(Math.round((RATE * ms) / 1000));
const join = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Float32Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
// The tones' movements in semitones (a level, a rise, a dip and back, a fall).
const SHAPE = { 1: () => 3, 2: (t) => -1 + 5 * t, 3: (t) => -2 - 4 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + (t > 0.7 ? (t - 0.7) * 14 : 0), 4: (t) => 5 - 9 * t };

test('each tone alone, at a man’s and a woman’s pitch', () => {
  for (const base of [110, 220]) for (const tone of [1, 2, 3, 4]) {
    const r = T.analyse(join(silence(80), syll(SHAPE[tone], 420, base), silence(80)), RATE, { 1: 'mā', 2: 'má', 3: 'mǎ', 4: 'mà' }[tone]);
    assert.equal(r.ok, true, `${base} Hz tone ${tone}: heard`);
    assert.equal(r.sylls[0].got, tone, `${base} Hz: tone ${tone} heard as ${r.sylls[0].got}`);
    assert.equal(r.right, 1);
  }
});

test('a word of two: 你好 said ní hǎo (the third-tone change) is right; said level then falling is wrong; joined syllables are split', () => {
  const good = join(silence(60), syll(SHAPE[2], 300, 180), silence(70), syll(SHAPE[3], 420, 180), silence(60));
  const r = T.analyse(good, RATE, 'nǐ hǎo');
  assert.deepEqual(r.sylls.map((s) => [s.want, s.got]), [[2, 2], [3, 3]]); assert.equal(r.right, 2); assert.equal(r.of, 2);
  const bad = join(silence(60), syll(SHAPE[1], 300, 180), silence(70), syll(SHAPE[4], 400, 180), silence(60));
  const w = T.analyse(bad, RATE, 'nǐ hǎo');
  assert.equal(w.right, 0, `level then falling: ${JSON.stringify(w.sylls.map((s) => s.got))}`);
  // No gap between them (said quickly): still two syllables.
  const joined = join(silence(60), syll(SHAPE[4], 300, 200), syll((t) => 5 - 9 * t, 300, 200), silence(60));
  const j = T.analyse(joined, RATE, 'zài jiàn');
  assert.equal(j.ok, true); assert.equal(j.sylls.length, 2); assert.equal(j.right, 2, `both falling: ${JSON.stringify(j.sylls.map((s) => s.got))}`);
});

test('the expected tones: as said (thirds together), neutral ones not judged; silence is “no voice”, not a verdict', () => {
  assert.deepEqual(T.expected('nǐ hǎo').said, [2, 3]); assert.deepEqual(T.expected('xiè xie').said, [4, 5]);
  assert.deepEqual(T.expected('wǒ xiǎng nǐ le').said, [2, 2, 3, 5]);
  const r = T.analyse(join(silence(60), syll(SHAPE[4], 350, 200), silence(60), syll(SHAPE[1], 200, 200), silence(60)), RATE, 'xiè xie');
  assert.equal(r.of, 1, 'only the first judged'); assert.equal(r.sylls[1].judged, false);
  assert.equal(T.analyse(silence(800), RATE, 'nǐ hǎo').ok, false); assert.equal(T.analyse(silence(800), RATE, 'nǐ hǎo').reason, 'no_voice');
});

test('as people really say them: a second with a small dip first, a third that barely comes back, a first drifting down; with a wobble and noise', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const real = {
    2: (t) => (t < 0.25 ? -1 - 0.8 * Math.sin((Math.PI * t) / 0.25) : -1 + 5.5 * ((t - 0.25) / 0.75)),
    3: (t) => -1.5 - 3 * Math.sin(Math.PI * Math.min(1, t * 1.25)) + (t > 0.75 ? (t - 0.75) * 9 : 0),
    1: (t) => 3 - 1.1 * t,
    4: (t) => 4 - 8 * Math.pow(t, 0.9),
  };
  for (const base of [105, 215]) for (const tone of [1, 2, 3, 4]) {
    const wob = (t) => real[tone](t) + 0.3 * Math.sin(2 * Math.PI * 6 * t);
    const s = join(silence(70), syll(wob, 380, base), silence(70));
    for (let i = 0; i < s.length; i++) s[i] += (rnd() - 0.5) * 0.02; // a little noise
    const r = T.analyse(s, RATE, { 1: 'mā', 2: 'má', 3: 'mǎ', 4: 'mà' }[tone]);
    assert.equal(r.ok, true); assert.equal(r.sylls[0].got, tone, `${base} Hz: a real tone ${tone} heard as ${r.sylls[0].got}`);
  }
});

test('a click or a cough before the word (a long silence apart) is left out, not joined in', () => {
  const click = syll(() => 9, 90, 300);
  const r = T.analyse(join(silence(40), click, silence(260), syll(SHAPE[2], 420, 200), silence(60)), RATE, 'má');
  assert.equal(r.ok, true); assert.equal(r.sylls[0].got, 2, `heard ${r.sylls[0].got}`);
});
