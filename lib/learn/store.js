// lib/learn/store.js — Learn's learners, cards and sessions (spec 23.6, D-201).
// Each learner: the language they learn (the other's, by default), new words
// a day. Their deck: the starter course in order, and their own words (from
// Draw & Guess, places, chats) once accepted, first. A session: what's due,
// then new ones; each with its exercise (recognise → recall → type, by how
// well it's known) and three wrong choices from the same deck.
const crypto = require('crypto');
const F = require('./fsrs');
const COURSE = require('../data/learn/starter.json');
const DAY = 86400000;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

class Learn {
  constructor({ store, now = Date.now }) { Object.assign(this, { store, now }); }
  _k(room, role, what) { return `learn${what}:${room}:${role}`; }
  learner(room, role) { return this.store._get(this._k(room, role, ''), null); }
  setLearner(room, role, l) {
    const cur = this.learner(room, role) || {};
    const v = { target: ['zh', 'en'].includes(l.target) ? l.target : cur.target || (role === 'host' ? 'zh' : 'en'), perDay: [5, 10, 20].includes(Number(l.perDay)) ? Number(l.perDay) : cur.perDay || 10, speak: l.speak === undefined ? cur.speak !== false : !!l.speak, since: cur.since || this.now() };
    this.store._set(this._k(room, role, ''), v); return v;
  }
  deck(room, role) { return this.store._get(this._k(room, role, 'cards'), []); }
  _saveDeck(room, role, d) { this.store._set(this._k(room, role, 'cards'), d.slice(-5000)); }
  // Their own word, from a game, a place or a chat: a suggestion (not one they have or skipped).
  suggest(room, role, items) {
    const l = this.learner(room, role); if (!l) return 0;
    const deck = this.deck(room, role); const sug = this.store._get(this._k(room, role, 'sug'), []); const skip = new Set(this.store._get(this._k(room, role, 'skip'), []));
    const have = new Set([...deck.map((c) => plain(c.w)), ...sug.map((s) => plain(s.w)), ...skip]);
    let n = 0;
    for (const it of items) {
      if (!it || !it.w || !it.m || it.lang !== l.target) continue;
      const k = plain(it.w); if (!k || have.has(k)) continue;
      have.add(k); sug.push({ id: crypto.randomBytes(5).toString('base64url'), w: String(it.w).slice(0, 80) /* a corrected sentence fits */, r: String(it.r || '').slice(0, 80), m: String(it.m).slice(0, 120), src: String(it.src || '').slice(0, 30), ex: String(it.ex || '').slice(0, 200), at: this.now() }); n++;
    }
    if (n) this.store._set(this._k(room, role, 'sug'), sug.slice(-200));
    return n;
  }
  suggestions(room, role) { return this.store._get(this._k(room, role, 'sug'), []).slice().reverse(); }
  decide(room, role, id, accept) {
    const sug = this.store._get(this._k(room, role, 'sug'), []); const s = sug.find((x) => x.id === id); if (!s) return false;
    this.store._set(this._k(room, role, 'sug'), sug.filter((x) => x.id !== id));
    if (accept) { const deck = this.deck(room, role); deck.push({ id: crypto.randomBytes(6).toString('base64url'), w: s.w, r: s.r, m: s.m, src: s.src, ex: s.ex, state: 'new', mine: true, added: this.now() }); this._saveDeck(room, role, deck); }
    else { const skip = this.store._get(this._k(room, role, 'skip'), []); skip.push(plain(s.w)); this.store._set(this._k(room, role, 'skip'), skip.slice(-2000)); }
    return true;
  }
  addWord(room, role, w) { return this.suggest(room, role, [{ ...w, lang: (this.learner(room, role) || {}).target, src: 'mine' }]) && this.decide(room, role, this.store._get(this._k(room, role, 'sug'), []).slice(-1)[0].id, true); }
  // Today's session.
  session(room, role, { max = 30, speak = false } = {}) {
    const l = this.learner(room, role); if (!l) return null;
    const now = this.now(); const deck = this.deck(room, role);
    const course = COURSE[l.target] || [];
    const due = deck.filter((c) => c.state !== 'new' && c.due <= now).sort((a, b) => a.due - b.due);
    const today = new Date(now).toISOString().slice(0, 10);
    const newToday = deck.filter((c) => c.firstSeen && new Date(c.firstSeen).toISOString().slice(0, 10) === today).length;
    let room4new = Math.max(0, l.perDay - newToday);
    const fresh = deck.filter((c) => c.state === 'new').sort((a, b) => Number(b.mine) - Number(a.mine) || a.added - b.added).slice(0, room4new);
    room4new -= fresh.length;
    // The course's next words, if their own words haven't filled the day.
    if (room4new > 0) {
      const have = new Set(deck.map((c) => c.cid).filter(Boolean));
      const add = course.filter((c) => !have.has(c.id)).slice(0, room4new).map((c) => ({ id: crypto.randomBytes(6).toString('base64url'), cid: c.id, w: c.w, r: c.r, m: c.m, src: 'course', u: c.u, state: 'new', added: now }));
      if (add.length) { deck.push(...add); this._saveDeck(room, role, deck); fresh.push(...add); }
    }
    const pick = [...due, ...fresh].slice(0, max);
    const pool = [...deck, ...course];
    const canSpeak = speak && l.speak !== false;
    return { target: l.target, cards: pick.map((c) => this._exercise(c, pool, now, { speak: canSpeak })), dueCount: due.length, newCount: fresh.length, speak: canSpeak };
  }
  card(room, role, id) { return this.deck(room, role).find((c) => c.id === id) || null; }
  // The kind: recognise when new (or just forgotten); then a ladder by its review —
  // hear it, recall it, say it, type it, and round again (D-202). By review, not by
  // stability: a word known well is weeks apart, and saying it waited months.
  static kindOf(c, { speak = false } = {}) {
    if (c.state === 'new' || !c.s || c.state === 'learning') return 'recognise';
    const ladder = speak ? ['listen', 'recall', 'speak', 'type'] : ['listen', 'recall', 'type'];
    return ladder[Math.max(0, (c.reps || 1) - 1) % ladder.length];
  }
  _exercise(c, pool, now, opts = {}) {
    const kind = Learn.kindOf(c, opts);
    const others = pool.filter((x) => plain(x.w) !== plain(c.w) && plain(x.m) !== plain(c.m));
    const pickN = (n) => { const out = []; const seen = new Set(); while (out.length < n && seen.size < others.length) { const x = others[Math.floor(Math.random() * others.length)]; const k = kind === 'recognise' ? plain(x.m) : plain(x.w); if (!seen.has(k)) { seen.add(k); out.push(kind === 'recognise' ? x.m : x.w); } else seen.add(`${k}#${seen.size}`); } return out; };
    const noChoices = kind === 'type' || kind === 'speak';
    const wrong = noChoices ? [] : pickN(3);
    const right = kind === 'recognise' ? c.m : c.w;
    const choices = noChoices ? [] : [...wrong, right].sort(() => Math.random() - 0.5);
    // A word's reading beside it (listening and recalling show words: Chinese ones with their pinyin).
    const readOf = (w) => { const x = pool.find((p) => p.w === w); return x ? x.r || '' : ''; };
    const readings = kind === 'recall' || kind === 'listen' ? choices.map(readOf) : null;
    return { id: c.id, kind, w: c.w, r: c.r, m: c.m, src: c.src, ex: c.ex, choices, readings, isNew: c.state === 'new', r90: Math.round(F.retrievability(c, now) * 100) };
  }
  // A typed answer: right, if it matches the word (or its pinyin, toneless, spaces aside; or a listed meaning's word).
  check(card, typed) {
    const t = plain(typed); if (!t) return false;
    return [card.w, card.r].some((x) => x && plain(x) === t);
  }
  review(room, role, id, rating) {
    const deck = this.deck(room, role); const i = deck.findIndex((c) => c.id === id); if (i < 0) return null;
    const now = this.now(); const c = deck[i];
    const next = F.review(c, rating, now); if (!c.firstSeen) next.firstSeen = now;
    deck[i] = next; this._saveDeck(room, role, deck);
    const log = this.store._get(this._k(room, role, 'log'), []); log.push({ id, g: rating, at: now }); this.store._set(this._k(room, role, 'log'), log.slice(-3000));
    this._snapshot(room, role, deck, now);
    return { due: next.due, s: next.s, state: next.state };
  }
  // Today's words known, kept a day at a time (for progress over weeks) (D-204).
  _snapshot(room, role, deck, now) {
    const k = this._k(room, role, 'days'); const days = this.store._get(k, {}); const d = new Date(now).toISOString().slice(0, 10);
    days[d] = { known: deck.filter((c) => c.reps && F.retrievability(c, now) >= 0.9).length, learning: deck.filter((c) => c.reps).length };
    const keep = Object.keys(days).sort().slice(-400); this.store._set(k, Object.fromEntries(keep.map((x) => [x, days[x]])));
  }
  // Minutes of a language swap, for both (D-204).
  recordSwap(room, role, minutes) {
    const k = this._k(room, role, 'swap'); const days = this.store._get(k, {}); const d = new Date(this.now()).toISOString().slice(0, 10);
    days[d] = Math.min(600, (days[d] || 0) + Math.max(0, Math.round(minutes))); this.store._set(k, days);
  }
  // A gift: the word one sends the other today (one a day, by the sender's day) (D-204).
  gift(room, from, item, dayKey) {
    const k = `learngift:${room}`; const g = this.store._get(k, {}); g[dayKey] = g[dayKey] || {};
    if (g[dayKey][from]) return { ok: false, error: 'sent_today' };
    g[dayKey][from] = { w: String(item.w).slice(0, 40), r: String(item.r || '').slice(0, 80), m: String(item.m).slice(0, 120), ex: String(item.ex || '').slice(0, 200), at: this.now() };
    const keep = Object.keys(g).sort().slice(-120); this.store._set(k, Object.fromEntries(keep.map((x) => [x, g[x]])));
    return { ok: true };
  }
  gifts(room, role, dayKey) {
    const g = this.store._get(`learngift:${room}`, {}); const other = role === 'host' ? 'guest' : 'host';
    const days = Object.keys(g).sort();
    // Days both sent one, in a row up to today (or yesterday).
    let streak = 0; const DAYMS = 86400000; let d = Date.parse(`${dayKey}T00:00:00Z`);
    if (!(g[dayKey] && g[dayKey].host && g[dayKey].guest)) d -= DAYMS;
    for (;;) { const key = new Date(d).toISOString().slice(0, 10); if (g[key] && g[key].host && g[key].guest) { streak++; d -= DAYMS; } else break; }
    const today = g[dayKey] || {};
    return { sent: today[role] || null, received: today[other] || null, streak, total: days.filter((x) => g[x][role]).length };
  }
  // Progress over the last eight weeks (Monday to Sunday), for one learner (D-204).
  weeks(room, role, n = 8) {
    const now = this.now(); const DAYMS = 86400000;
    const days = this.store._get(this._k(room, role, 'days'), {}); const log = this.store._get(this._k(room, role, 'log'), []);
    const tones = this.store._get(this._k(room, role, 'tones'), {}); const swap = this.store._get(this._k(room, role, 'swap'), {});
    const today = new Date(now); const dow = (today.getUTCDay() + 6) % 7; const monday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - dow * DAYMS;
    const out = []; let lastKnown = 0;
    // The known count before the window: the last snapshot before it.
    const first = monday - (n - 1) * 7 * DAYMS; for (const d of Object.keys(days).sort()) if (Date.parse(`${d}T00:00:00Z`) < first) lastKnown = days[d].known;
    for (let w = n - 1; w >= 0; w--) {
      const from = monday - w * 7 * DAYMS; const to = from + 7 * DAYMS;
      let known = lastKnown; let tR = 0; let tN = 0; let mins = 0;
      for (let d = from; d < to; d += DAYMS) { const k = new Date(d).toISOString().slice(0, 10); if (days[k]) known = days[k].known; if (tones[k]) { tR += tones[k].right; tN += tones[k].of; } mins += swap[k] || 0; }
      lastKnown = known;
      out.push({ week: new Date(from).toISOString().slice(0, 10), known, reviews: log.filter((x) => x.at >= from && x.at < to).length, tones: tN ? Math.round((100 * tR) / tN) : null, swap: mins });
    }
    return out;
  }
  // Tone practice's results, by day (D-203).
  recordTones(room, role, right, of) {
    right = Math.max(0, right | 0); of = Math.max(0, Math.min(50, of | 0)); if (!of || right > of) return false;
    const k = this._k(room, role, 'tones'); const days = this.store._get(k, {}); const d = new Date(this.now()).toISOString().slice(0, 10);
    days[d] = { right: (days[d] ? days[d].right : 0) + right, of: (days[d] ? days[d].of : 0) + of };
    const keep = Object.keys(days).sort().slice(-120); this.store._set(k, Object.fromEntries(keep.map((x) => [x, days[x]]))); return true;
  }
  stats(room, role) {
    const l = this.learner(room, role); if (!l) return null;
    const now = this.now(); const deck = this.deck(room, role); const log = this.store._get(this._k(room, role, 'log'), []);
    const days = new Set(log.map((x) => new Date(x.at).toISOString().slice(0, 10)));
    let streak = 0; for (let d = 0; d < 400; d++) { const k = new Date(now - d * DAY).toISOString().slice(0, 10); if (days.has(k)) streak++; else if (d) break; }
    const today = new Date(now).toISOString().slice(0, 10);
    const newToday = deck.filter((c) => c.firstSeen && new Date(c.firstSeen).toISOString().slice(0, 10) === today).length;
    const waiting = deck.filter((c) => c.state === 'new').length + Math.max(0, (COURSE[l.target] || []).length - deck.filter((c) => c.cid).length);
    return { target: l.target, perDay: l.perDay, newLeft: Math.min(waiting, Math.max(0, l.perDay - newToday)), known: deck.filter((c) => c.reps && F.retrievability(c, now) >= 0.9).length, learning: deck.filter((c) => c.reps).length, due: deck.filter((c) => c.state !== 'new' && c.due <= now).length, total: deck.length, reviewsToday: log.filter((x) => new Date(x.at).toISOString().slice(0, 10) === today).length, streak, course: (COURSE[l.target] || []).length, suggestions: this.store._get(this._k(room, role, 'sug'), []).length };
  }
}
// A spoken answer: right if what was heard has the word (Chinese: its characters, or
// its pinyin without tones — a homophone said right is said right; tones are L3's);
// close if a letter or two off.
function lev(a, b) { const m = a.length; const n = b.length; if (!m || !n) return m + n; const d = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= n; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } } return d[n]; }
function compareSpoken(card, heard, lang, toPinyin) {
  const h = String(heard || '');
  if (!plain(h)) return { right: false, close: false };
  if (lang === 'zh') {
    if (h.includes(card.w)) return { right: true, close: false };
    const hp = plain(toPinyin ? toPinyin(h) : h); const wp = plain(card.r || (toPinyin ? toPinyin(card.w) : card.w));
    if (wp && hp.includes(wp)) return { right: true, close: false };
    const best = Math.min(...Array.from({ length: Math.max(1, hp.length - wp.length + 1) }, (_, i) => lev(hp.slice(i, i + wp.length), wp)));
    return { right: false, close: best <= Math.max(1, Math.floor(wp.length / 4)) };
  }
  const hw = plain(h); const ww = plain(card.w);
  if (hw.includes(ww)) return { right: true, close: false };
  const best = Math.min(...Array.from({ length: Math.max(1, hw.length - ww.length + 1) }, (_, i) => lev(hw.slice(i, i + ww.length), ww)));
  return { right: false, close: best <= (ww.length > 5 ? 2 : 1) };
}
module.exports = { Learn, plain, compareSpoken };
