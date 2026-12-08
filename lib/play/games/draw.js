// lib/play/games/draw.js — Draw & Guess (你画我猜) and Draw together (spec
// 23.4.2, D-194). The drawer picks one of three words (each in both
// languages); the guesser may answer in English, Chinese or toneless pinyin;
// a near miss is told "close!" privately. Strokes stream outside the state's
// sequence (lib/play/engine.js stream()); the server keeps them, so a page
// that comes back gets the whole drawing at once.
const PACK = require('../../data/play/draw.json');
const { toPinyin } = require('../../pinyin');

const MAX_POINTS = 60000; const MAX_STROKES = 3000;
const CHOOSE_MS = 15000; const REVEAL_MS = 5500;
const POINTS = { 1: 1, 2: 2, 3: 3 };

// ---- Matching a guess --------------------------------------------------------------
const plain = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
const noTones = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ü/g, 'v').toLowerCase().replace(/[^a-z]/g, '');
const singular = (s) => s.replace(/(ies)$/, 'y').replace(/(ches|shes|sses|xes)$/, (m) => m.slice(0, -2)).replace(/s$/, '');
function formsOf(w) {
  const en = [w.en, ...(w.syn || [])].map(plain).filter(Boolean);
  const pinyin = w.zh ? noTones(toPinyin(w.zh)) : '';
  return { en: [...new Set([...en, ...en.map(singular)])], zh: w.zh ? [plain(w.zh)] : [], pinyin: pinyin ? [pinyin, pinyin.replace(/v/g, 'u')] : [] };
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function judge(word, guess) {
  const f = formsOf(word); const g = plain(guess); const gs = singular(g); const gp = noTones(guess);
  if (!g) return 'no';
  if (f.en.includes(g) || f.en.includes(gs) || f.zh.includes(g) || (gp && f.pinyin.includes(gp))) return 'yes';
  // Close: a letter or two off (longer words), the same first character and length (Chinese), a pinyin letter off.
  for (const e of f.en) if (e.length >= 4 && lev(e, gs) <= (e.length > 7 ? 2 : 1)) return 'close';
  for (const z of f.zh) if (z.length >= 2 && g.length === 1 && /\p{Script=Han}/u.test(g) && z.includes(g)) return 'close'; // one character of it (熊 for 熊猫)
  for (const z of f.zh) if (z.length >= 2 && g.length === z.length && /\p{Script=Han}/u.test(g) && (g[0] === z[0] || [...g].filter((c) => z.includes(c)).length >= Math.ceil(z.length / 2))) return 'close';
  for (const p of f.pinyin) if (p.length >= 4 && gp.length >= 3 && lev(p, gp) <= 1) return 'close';
  return 'no';
}

// ---- The game ------------------------------------------------------------------------
function options(o = {}) {
  const cats = (Array.isArray(o.categories) ? o.categories : []).filter((c) => PACK.categories.includes(c));
  const ours = (Array.isArray(o.ours) ? o.ours : []).filter((w) => w && (w.en || w.zh)).slice(0, 300).map((w) => ({ en: String(w.en || '').slice(0, 40), zh: String(w.zh || '').slice(0, 20), d: 2, c: 'ours', syn: [] }));
  return { rounds: [1, 2, 3, 4].includes(Number(o.rounds)) ? Number(o.rounds) : 2, seconds: Math.max(45, Math.min(150, Number(o.seconds) || 80)), categories: cats, oursOnly: !!o.oursOnly && ours.length >= 3, ours, seen: Array.isArray(o.seen) ? o.seen.slice(-300) : [] };
}
function deal(s, rng) {
  // Three words: easy, medium, hard (or three of "our words"), not seen lately.
  let pool = s.oursOnly ? s.ours : PACK.words.filter((w) => !s.categories.length || s.categories.includes(w.c)).concat(s.ours);
  const fresh = pool.filter((w) => !s.used.includes(w.en || w.zh) && !s.seen.includes(w.en || w.zh));
  if (fresh.length >= 6) pool = fresh;
  const pick = (cands) => cands.length ? cands[Math.floor(rng() * cands.length)] : null;
  const out = [];
  for (const d of s.oursOnly ? [2, 2, 2] : [1, 2, 3]) {
    const c = pick(pool.filter((w) => (s.oursOnly || w.d === d) && !out.includes(w))) || pick(pool.filter((w) => !out.includes(w)));
    if (c) out.push(c);
  }
  return out;
}
function setup(opts, { rng, now, by }) {
  const s = { ...opts, phase: 'choose', turn: 0, turns: opts.rounds * 2, drawer: by, scores: { host: 0, guest: 0 }, used: [], strokes: [], pts: 0, sv: 0, guesses: [], outbox: [] };
  s.offer = deal(s, rng); s.until = now + CHOOSE_MS;
  return s;
}
const other = (r) => (r === 'host' ? 'guest' : 'host');
function begin(s, word, now, rng) {
  s.word = word; s.phase = 'draw'; s.started = now; s.until = now + s.seconds * 1000;
  s.used.push(word.en || word.zh); s.strokes = []; s.pts = 0; s.sv += 1; s.guesses = []; s.flagged = false;
  // Hints: which letters show, in a random order (never all of them).
  const order = (t) => { const idx = [...t].map((c, i) => (/\s/.test(c) ? -1 : i)).filter((i) => i >= 0); for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; } return idx.slice(0, Math.max(0, Math.min(3, idx.length - 1))); };
  s.hintOrder = { en: order(word.en || ''), zh: order(word.zh || '') };
}
function finishTurn(s, now, guessedBy) {
  s.phase = 'reveal'; s.until = now + REVEAL_MS; s.revealedAt = now;
  const pts = POINTS[s.word.d] || 2;
  if (guessedBy && !s.flagged) {
    const left = Math.max(0, s.started + s.seconds * 1000 - now) / (s.seconds * 1000);
    const g = Math.round(100 * pts * (0.5 + 0.5 * left)); const d = 50 * pts;
    s.scores[guessedBy] += g; s.scores[s.drawer] += d;
    s.last = { word: s.word, guessed: true, guesser: guessedBy, gained: { [guessedBy]: g, [s.drawer]: d } };
  } else s.last = { word: s.word, guessed: false, flagged: !!s.flagged, gained: {} };
  // The drawing goes to the gallery (if anything was drawn).
  if (s.strokes.length) s.outbox.push({ type: 'drawing', word: { en: s.word.en, zh: s.word.zh }, by: s.drawer, strokes: s.strokes, guessed: !!guessedBy });
}
function nextTurn(s, now, rng) {
  s.turn += 1;
  if (s.turn >= s.turns) { s.phase = 'over'; return; }
  s.drawer = other(s.drawer); s.phase = 'choose'; s.offer = deal(s, rng); s.until = now + CHOOSE_MS;
  s.strokes = []; s.pts = 0; s.sv += 1; s.guesses = []; s.word = null;
}
function act(s, role, a, { now, rng }) {
  switch (a.type) {
    case 'choose':
      if (s.phase !== 'choose' || role !== s.drawer || !s.offer[a.i | 0]) return { ok: false, error: 'not_now' };
      begin(s, s.offer[a.i | 0], now, rng); return { ok: true };
    case 'guess': {
      if (s.phase !== 'draw' || role === s.drawer) return { ok: false, error: 'not_now' };
      const text = String(a.text || '').trim().slice(0, 60);
      if (!text) return { ok: false, error: 'empty' };
      const v = judge(s.word, text);
      if (v === 'yes') { s.guesses.push({ text, ok: true }); finishTurn(s, now, role); return { ok: true, verdict: 'yes' }; }
      s.guesses.push({ text, close: v === 'close' }); if (s.guesses.length > 60) s.guesses.shift();
      return { ok: true, verdict: v };
    }
    case 'undo': {
      if (s.phase !== 'draw' || role !== s.drawer || !s.strokes.length) return { ok: false, error: 'not_now' };
      const st = s.strokes.pop(); s.pts -= st.pts.length / 2; s.sv += 1; return { ok: true };
    }
    case 'clear':
      if (s.phase !== 'draw' || role !== s.drawer) return { ok: false, error: 'not_now' };
      s.strokes = []; s.pts = 0; s.sv += 1; return { ok: true };
    case 'giveup': // the drawer passes on a hard one: no points, the word shown
      if (s.phase !== 'draw' || role !== s.drawer) return { ok: false, error: 'not_now' };
      finishTurn(s, now, null); return { ok: true };
    case 'flag': // "letters!": that turn scores nothing (on trust)
      if (s.phase !== 'draw' || role === s.drawer) return { ok: false, error: 'not_now' };
      s.flagged = true; finishTurn(s, now, null); return { ok: true };
    case 'next':
      if (s.phase !== 'reveal') return { ok: false, error: 'not_now' };
      nextTurn(s, now, rng); return { ok: true };
    default: return { ok: false, error: 'bad_action' };
  }
}
// A stroke, outside the sequence: { op: 'add', id, c, w, t, pts } or { op: 'more', id, pts }.
function stream(s, role, m) {
  if (s.phase !== 'draw' || role !== s.drawer || !m) return null;
  return addStroke(s, role, m);
}
function addStroke(s, role, m) {
  const pts = Array.isArray(m.pts) ? m.pts.slice(0, 400).map((n) => Math.max(0, Math.min(4095, n | 0))) : [];
  if (pts.length % 2 || s.pts + pts.length / 2 > MAX_POINTS) return null;
  const id = String(m.id || '').slice(0, 24);
  if (m.op === 'add') {
    if (s.strokes.length >= MAX_STROKES) return null;
    const st = { id, by: role, c: /^#[0-9a-f]{6}$/i.test(m.c) ? m.c : '#222222', w: Math.max(1, Math.min(80, m.w | 0)), t: m.t === 'eraser' ? 'eraser' : 'pen', pts };
    s.strokes.push(st); s.pts += pts.length / 2;
    return { op: 'add', id, by: role, c: st.c, w: st.w, t: st.t, pts };
  }
  if (m.op === 'more') {
    const st = [...s.strokes].reverse().find((x) => x.id === id && x.by === role);
    if (!st) return null;
    st.pts.push(...pts); s.pts += pts.length / 2;
    return { op: 'more', id, by: role, pts };
  }
  return null;
}
const deadline = (s) => (s.phase === 'over' ? null : s.until);
function timeout(s, { now, rng }) {
  if (s.phase === 'choose') begin(s, s.offer[0], now, rng); // the easy one
  else if (s.phase === 'draw') finishTurn(s, now, null);
  else if (s.phase === 'reveal') nextTurn(s, now, rng);
}
const isOver = (s) => s.phase === 'over';
function hint(text, order, shown) {
  const reveal = new Set(order.slice(0, shown));
  return [...text].map((c, i) => (/\s/.test(c) ? ' ' : reveal.has(i) ? c : '_')).join('');
}
function view(s, role, { now, full }) {
  const drawer = role === s.drawer;
  const v = { phase: s.phase, turn: Math.min(s.turn + 1, s.turns), turns: s.turns, drawer: s.drawer, scores: s.scores, until: s.until, seconds: s.seconds, sv: s.sv, strokeCount: s.strokes.length, guesses: s.guesses, last: s.phase === 'reveal' || s.phase === 'over' ? s.last : null };
  if (s.phase === 'choose' && drawer) v.offer = s.offer.map((w) => ({ en: w.en, zh: w.zh, d: w.d }));
  if (s.phase === 'draw') {
    if (drawer) v.word = { en: s.word.en, zh: s.word.zh, d: s.word.d };
    else {
      // The hint grows at 30, 45 and 60 seconds into an 80-second turn (in proportion otherwise).
      const t = (now - s.started) / (s.seconds * 1000);
      const shown = t >= 0.75 ? 3 : t >= 0.5625 ? 2 : t >= 0.375 ? 1 : 0;
      v.hint = { en: s.word.en ? hint(s.word.en, s.hintOrder.en, shown) : null, zh: s.word.zh ? hint(s.word.zh, s.hintOrder.zh, shown) : null, d: s.word.d };
    }
  }
  if (full) v.strokes = s.strokes;
  return v;
}
function summary(s) {
  const w = s.scores.host === s.scores.guest ? null : s.scores.host > s.scores.guest ? 'host' : 'guest';
  return { scores: s.scores, winner: w, seen: s.used.slice(0, 30) };
}

// ---- Draw together: a free canvas, both drawing at once ------------------------------
const canvas = {
  setup: () => ({ phase: 'draw', strokes: [], pts: 0, sv: 0, outbox: [] }),
  act(s, role, a) {
    if (a.type === 'clear') { s.strokes = []; s.pts = 0; s.sv += 1; return { ok: true }; }
    if (a.type === 'undo') { const i = s.strokes.map((x) => x.by).lastIndexOf(role); if (i < 0) return { ok: false, error: 'not_now' }; s.pts -= s.strokes[i].pts.length / 2; s.strokes.splice(i, 1); s.sv += 1; return { ok: true }; }
    if (a.type === 'save') { if (!s.strokes.length) return { ok: false, error: 'empty' }; s.outbox.push({ type: 'drawing', word: null, by: 'both', strokes: s.strokes.map((x) => ({ ...x })), together: true }); return { ok: true }; }
    return { ok: false, error: 'bad_action' };
  },
  stream: (s, role, m) => addStroke(s, role, m),
  isOver: () => false,
  view: (s, role, { full }) => ({ phase: 'draw', sv: s.sv, strokeCount: s.strokes.length, ...(full ? { strokes: s.strokes } : {}) }),
  summary: () => ({ noRecord: true }),
};

module.exports = { options, setup, act, stream, deadline, timeout, isOver, view, summary, judge, canvas };
