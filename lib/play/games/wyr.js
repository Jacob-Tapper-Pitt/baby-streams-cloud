// lib/play/games/wyr.js — Would You Rather (二选一) (spec 23.4.6, D-193): nine
// questions; each picks in secret; both answers shown together; how in sync
// they are at the end. Co-operative: a match is a point for the pair.
const PACK = require('../../data/play/wyr.json');
const CATS = Object.keys(PACK.categories);

function options(o = {}) {
  const cats = (Array.isArray(o.categories) ? o.categories : [o.category]).filter((c) => CATS.includes(c));
  return { categories: cats.length ? cats : CATS, rounds: Math.max(3, Math.min(15, Number(o.rounds) || 9)), seen: Array.isArray(o.seen) ? o.seen.slice(-200) : [] };
}
function setup(opts, { rng }) {
  // Questions not seen lately first; shuffled.
  let pool = opts.categories.flatMap((c) => PACK.categories[c]);
  const fresh = pool.filter((q) => !opts.seen.includes(q.id));
  if (fresh.length >= opts.rounds) pool = fresh;
  pool = pool.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return { qs: pool.slice(0, opts.rounds), i: 0, picks: { host: null, guest: null }, revealed: false, history: [], categories: opts.categories };
}
function act(s, role, a) {
  if (a.type === 'pick') {
    if (s.revealed || !['a', 'b'].includes(a.choice) || s.picks[role]) return { ok: false, error: 'not_now' };
    s.picks[role] = a.choice;
    if (s.picks.host && s.picks.guest) {
      s.revealed = true;
      s.history.push({ id: s.qs[s.i].id, host: s.picks.host, guest: s.picks.guest, match: s.picks.host === s.picks.guest });
    }
    return { ok: true };
  }
  if (a.type === 'change') { // before the reveal, one can still change their mind
    if (s.revealed || !s.picks[role]) return { ok: false, error: 'not_now' };
    s.picks[role] = null;
    return { ok: true };
  }
  if (a.type === 'next') {
    if (!s.revealed) return { ok: false, error: 'not_now' };
    s.i += 1; s.picks = { host: null, guest: null }; s.revealed = false;
    return { ok: true };
  }
  return { ok: false, error: 'bad_action' };
}
const isOver = (s) => s.i >= s.qs.length;
function view(s, role) {
  const other = role === 'host' ? 'guest' : 'host';
  const q = s.qs[Math.min(s.i, s.qs.length - 1)];
  return {
    round: Math.min(s.i + 1, s.qs.length), rounds: s.qs.length, q,
    mine: s.picks[role], otherPicked: !!s.picks[other],
    // The other's pick only once both have picked.
    reveal: s.revealed ? { host: s.picks.host, guest: s.picks.guest, match: s.picks.host === s.picks.guest } : null,
    matches: s.history.filter((h) => h.match).length, played: s.history.length,
    history: s.history,
    // At the end, all its questions (for the list); not secret then.
    ...(s.i >= s.qs.length ? { qs: s.qs } : {}),
  };
}
function summary(s) {
  const played = s.history.length; const matches = s.history.filter((h) => h.match).length;
  return { coop: true, played, matches, sync: played ? Math.round((100 * matches) / played) : 0, seen: s.history.map((h) => h.id) };
}
module.exports = { options, setup, act, isOver, view, summary, CATS };
