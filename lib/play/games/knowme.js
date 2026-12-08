// lib/play/games/knowme.js — How Well Do You Know Me (默契问答) (spec 23.4.3,
// D-195). Nine questions; who it's about alternates. A choice or free
// question: its subject answers about themselves, the other predicts. "Who's
// more likely": both answer (Host, Guest, Both, Neither). Answers show only
// when both are in; a free answer's subject judges the guess (right 1, close
// ½, no 0). Co-operative: the pair's in-sync percentage.
const PACK = require('../../data/play/knowme.json');
const other = (r) => (r === 'host' ? 'guest' : 'host');
const LIKELY = ['host', 'guest', 'both', 'neither'];

function options(o = {}) {
  const cats = (Array.isArray(o.categories) ? o.categories : []).filter((c) => PACK.categories.includes(c));
  return { categories: cats.length ? cats : PACK.categories, rounds: [5, 9, 12].includes(Number(o.rounds)) ? Number(o.rounds) : 9, seen: Array.isArray(o.seen) ? o.seen.slice(-200) : [] };
}
function setup(opts, { rng, by }) {
  let pool = PACK.questions.filter((q) => opts.categories.includes(q.c));
  const fresh = pool.filter((q) => !opts.seen.includes(q.id));
  if (fresh.length >= opts.rounds) pool = fresh;
  pool = pool.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return { qs: pool.slice(0, opts.rounds), i: 0, starter: by, ans: { host: null, guest: null }, phase: 'answer', points: null, history: [] };
}
const subjectOf = (s) => (s.i % 2 ? other(s.starter) : s.starter);
function settle(s) {
  const q = s.qs[s.i];
  if (q.t === 'free') { s.phase = 'judge'; return; } // the subject judges the guess
  const pts = s.ans.host === s.ans.guest ? 1 : 0;
  s.points = pts; s.phase = 'reveal';
  s.history.push({ id: q.id, host: s.ans.host, guest: s.ans.guest, points: pts, subject: subjectOf(s) });
}
function act(s, role, a) {
  const q = s.qs[s.i];
  if (a.type === 'answer') {
    if (s.phase !== 'answer' || s.ans[role] !== null) return { ok: false, error: 'not_now' };
    if (q.t === 'choice') { const k = a.choice | 0; if (!(k >= 0 && k < q.opts.length) || a.choice === undefined) return { ok: false, error: 'bad_answer' }; s.ans[role] = k; }
    else if (q.t === 'likely') { if (!LIKELY.includes(a.choice)) return { ok: false, error: 'bad_answer' }; s.ans[role] = a.choice; }
    else { const text = String(a.text || '').trim().slice(0, 140); if (!text) return { ok: false, error: 'empty' }; s.ans[role] = text; }
    if (s.ans.host !== null && s.ans.guest !== null) settle(s);
    return { ok: true };
  }
  if (a.type === 'change') { if (s.phase !== 'answer' || s.ans[role] === null) return { ok: false, error: 'not_now' }; s.ans[role] = null; return { ok: true }; }
  if (a.type === 'judge') {
    if (s.phase !== 'judge' || role !== subjectOf(s) || !['yes', 'close', 'no'].includes(a.v)) return { ok: false, error: 'not_now' };
    s.points = a.v === 'yes' ? 1 : a.v === 'close' ? 0.5 : 0; s.phase = 'reveal';
    s.history.push({ id: q.id, host: s.ans.host, guest: s.ans.guest, points: s.points, subject: subjectOf(s), verdict: a.v });
    return { ok: true };
  }
  if (a.type === 'next') {
    if (s.phase !== 'reveal') return { ok: false, error: 'not_now' };
    s.i += 1; s.ans = { host: null, guest: null }; s.phase = 'answer'; s.points = null;
    return { ok: true };
  }
  return { ok: false, error: 'bad_action' };
}
const isOver = (s) => s.i >= s.qs.length;
function view(s, role) {
  const q = s.qs[Math.min(s.i, s.qs.length - 1)];
  const open = s.phase === 'judge' || s.phase === 'reveal';
  const got = s.history.reduce((a, h) => a + h.points, 0);
  return {
    round: Math.min(s.i + 1, s.qs.length), rounds: s.qs.length, q, subject: subjectOf(s), phase: s.phase,
    mine: s.ans[role], otherIn: s.ans[other(role)] !== null,
    // Both answers only once both are in.
    reveal: open ? { host: s.ans.host, guest: s.ans.guest, points: s.points } : null,
    got, played: s.history.length, history: s.history,
    ...(isOver(s) ? { qs: s.qs } : {}),
  };
}
function summary(s) {
  const played = s.history.length; const got = s.history.reduce((a, h) => a + h.points, 0);
  return { coop: true, played, sync: played ? Math.round((100 * got) / played) : 0, seen: s.history.map((h) => h.id) };
}
module.exports = { options, setup, act, isOver, view, summary, LIKELY };
