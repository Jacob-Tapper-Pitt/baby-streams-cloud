// lib/play/daily.js — the Daily Question (spec 23.4.3, D-195). One question
// for both; neither sees the other's answer until both have answered (even
// the server's views keep it back). Then both, each with its translation.
// The next question opens at 4 a.m. in each person's own time zone; a streak
// counts days both answered (a day's grace between).
const PACK = require('../data/play/daily.json');
const DAY_MS = 86400000;

// "Today" for a person: their local date, the day turning at 4 a.m.
function dayKey(at, tzOffsetMin) { return new Date(at - (tzOffsetMin || 0) * 60000 - 4 * 3600000).toISOString().slice(0, 10); }
function nextOpen(at, tzOffsetMin) {
  // The next 4 a.m. local after `at`.
  const local = at - (tzOffsetMin || 0) * 60000; const d = new Date(local); d.setUTCHours(4, 0, 0, 0);
  let t = d.getTime(); if (t <= local) t += DAY_MS;
  return t + (tzOffsetMin || 0) * 60000;
}

class Daily {
  constructor({ store, now = Date.now, translate = null }) { Object.assign(this, { store, now, translate }); }
  _get(room) { return this.store._get(`daily:${room}`, { n: 0, cur: null, history: [], tz: {} }); }
  _set(room, s) { this.store._set(`daily:${room}`, s); }
  _open(s) { const q = PACK.questions[s.n % PACK.questions.length]; s.cur = { qid: q.id, q: q.q, answers: {}, openedAt: this.now(), opensFor: s.cur && s.cur.nextOpens ? s.cur.nextOpens : {} }; }
  // What this person sees (tz: minutes behind UTC, as Date#getTimezoneOffset).
  view(room, role, tz) {
    const s = this._get(room);
    if (Number.isFinite(tz)) { s.tz[role] = tz; }
    if (!s.cur) this._open(s);
    this._set(room, s);
    const cur = s.cur; const other = role === 'host' ? 'guest' : 'host';
    const lockedUntil = cur.opensFor && cur.opensFor[role] && cur.opensFor[role] > this.now() ? cur.opensFor[role] : null;
    return {
      ok: true, qid: cur.qid, q: cur.q, lockedUntil,
      mine: cur.answers[role] || null, otherIn: !!cur.answers[other],
      streak: this.streak(s),
      last: s.history.length ? s.history[s.history.length - 1] : null, // the last one both answered (both shown)
      count: s.history.length,
    };
  }
  async answer(room, role, text, tz) {
    const s = this._get(room);
    if (!s.cur) this._open(s);
    if (Number.isFinite(tz)) s.tz[role] = tz;
    const cur = s.cur;
    if (cur.opensFor && cur.opensFor[role] > this.now()) return { ok: false, error: 'not_yet' };
    if (cur.answers[role]) return { ok: false, error: 'answered' };
    text = String(text || '').trim().slice(0, 600);
    if (!text) return { ok: false, error: 'empty' };
    cur.answers[role] = { text, at: this.now() };
    let revealed = null;
    if (cur.answers.host && cur.answers.guest) {
      // Both in: the pair, each with its translation; the next question for each at their 4 a.m.
      const both = { qid: cur.qid, q: cur.q, host: { ...cur.answers.host }, guest: { ...cur.answers.guest }, at: this.now() };
      s.history.push(both); if (s.history.length > 400) s.history.shift();
      const opens = { host: nextOpen(this.now(), s.tz.host), guest: nextOpen(this.now(), s.tz.guest) };
      s.n += 1; s.cur = { nextOpens: opens }; this._open(s);
      revealed = both;
    }
    this._set(room, s);
    if (revealed && this.translate) this._translate(room, revealed).catch(() => {});
    return { ok: true, revealed: !!revealed };
  }
  async _translate(room, item) {
    for (const r of ['host', 'guest']) {
      const a = item[r]; if (!a || a.tr) continue;
      const zh = /\p{Script=Han}/u.test(a.text);
      try { const out = await this.translate(a.text, { target: zh ? 'en' : 'zh' }); const text = typeof out === 'string' ? out : out && out.text; if (text) a.tr = text; } catch { /* the original is enough */ }
    }
    const s = this._get(room); const h = s.history.find((x) => x.at === item.at && x.qid === item.qid);
    if (h) { h.host.tr = item.host.tr; h.guest.tr = item.guest.tr; this._set(room, s); }
    if (this.onTranslated) this.onTranslated(room);
  }
  history(room) { return this._get(room).history.slice().reverse(); }
  // Days in a row both answered (a day's grace between).
  streak(s) {
    const h = s.history; if (!h.length) return 0;
    let n = 1;
    for (let i = h.length - 1; i > 0; i--) { if (h[i].at - h[i - 1].at <= 2.2 * DAY_MS) n++; else break; }
    return this.now() - h[h.length - 1].at <= 2.2 * DAY_MS ? n : 0;
  }
}
module.exports = { Daily, dayKey, nextOpen };
