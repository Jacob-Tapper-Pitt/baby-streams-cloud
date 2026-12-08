// lib/history.js — what each room has watched and wants to watch (spec
// 13.4–13.5), its plans and hidden titles, a cache of title details, and
// the rooms' key–value store (Play's results and gallery, Learn, the Daily
// Question). Cloud version: everything is kept in the bs-app table
// (lib/store/app-table.js), read from memory, written through to DynamoDB.
//
// Items (RFC 0001, "Data Model"):
//   ROOM#<id> / HIST#<titleKey>   where they are in a title (ts: for "continue watching")
//   ROOM#<id> / WL#<id>           the watchlist
//   ROOM#<id> / KV#<name>[#role]  the key–value store ("playlog:<id>", "learncards:<id>:host"…)
//   TITLECACHE / <titleKey>       the last known description of a title
//
// Without a table (the tests), each store uses a private in-memory one.

const crypto = require('crypto');
const { AppTable, kvLocation } = require('./store/app-table');

const FINISHED_FRACTION = 0.92;
const MIN_RESUME_SECONDS = 30;
const RECORD_EVERY_MS = 10 * 1000;
const MAX_NOTE = 120;
const MAX_WATCHLIST = 100;

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const cleanNote = (s) => (typeof s === 'string'
  ? Array.from(s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim()).slice(0, MAX_NOTE).join('')
  : '');
const roomPk = (roomId) => `ROOM#${roomId}`;

// The last known description of every title that has been played (a room
// whose title was removed still shows what it was).
class TitleCache {
  constructor({ table = null, now = Date.now } = {}) {
    this.table = table || new AppTable();
    this.now = now;
  }
  remember(video) {
    if (!video || !video.id) return;
    const data = JSON.stringify(video);
    const prev = this.table.get('TITLECACHE', video.id);
    if (prev && prev.data === data) return;
    this.table.put({ PK: 'TITLECACHE', SK: video.id, data, at: this.now() });
  }
  forget(key) { this.table.delete('TITLECACHE', key); }
  get(key) {
    if (typeof key !== 'string') return null;
    const it = this.table.get('TITLECACHE', key);
    return it ? parse(it.data) : null;
  }
}

class History {
  constructor({ table = null, now = Date.now } = {}) {
    this.table = table || new AppTable();
    this.now = now;
    this.lastWrite = new Map();
  }

  _row(it) { return { roomId: it.PK.slice(5), titleKey: it.SK.slice(5), position: it.position, duration: it.duration === undefined ? null : it.duration, finished: !!it.finished, updatedAt: it.ts }; }

  // Throttled unless `force` (pauses, seeks, title changes, leaving).
  record(roomId, titleKey, position, { duration = null, force = false } = {}) {
    if (!roomId || !titleKey || !Number.isFinite(position) || position < 0) return false;
    const k = `${roomId}|${titleKey}`;
    const now = this.now();
    if (!force && now - (this.lastWrite.get(k) || 0) < RECORD_EVERY_MS) return false;
    this.lastWrite.set(k, now);
    if (this.lastWrite.size > 5000) this.lastWrite.delete(this.lastWrite.keys().next().value); // bounded
    const prev = this.get(roomId, titleKey);
    const dur = Number.isFinite(duration) && duration > 0 ? duration : (prev && prev.duration) || null;
    const finished = !!(dur && position >= dur * FINISHED_FRACTION) || !!(prev && prev.finished && position < MIN_RESUME_SECONDS);
    this.table.put({ PK: roomPk(roomId), SK: `HIST#${titleKey}`, position, duration: dur, finished, ts: now });
    return true;
  }

  get(roomId, titleKey) {
    const it = this.table.get(roomPk(roomId), `HIST#${titleKey}`);
    return it ? this._row(it) : null;
  }

  list(roomId, limit = 30) {
    return this.table.query(roomPk(roomId), 'HIST#').map((it) => this._row(it)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  }

  // Where to start a title: the saved position, unless it was finished or
  // barely started.
  resumePosition(roomId, titleKey) {
    const h = this.get(roomId, titleKey);
    if (!h || h.finished || h.position < MIN_RESUME_SECONDS) return 0;
    return Math.max(0, h.position - 3); // a few seconds of context
  }

  continueWatching(roomId, limit = 12) {
    return this.list(roomId, 50).filter((h) => !h.finished && h.position >= MIN_RESUME_SECONDS).slice(0, limit);
  }

  // A title that no longer exists (a removed link or upload): gone from every room.
  forgetTitle(titleKey) {
    for (const pk of this.table.partitions('ROOM#')) this.table.delete(pk, `HIST#${titleKey}`);
  }

  // Titles this room has watched (for what the guest may see, 13.3).
  watchedKeys(roomId) {
    return new Set(this.list(roomId, 500).map((h) => h.titleKey));
  }
}

class Watchlist {
  constructor({ table = null, now = Date.now } = {}) {
    this.table = table || new AppTable();
    this.now = now;
  }

  _rows(roomId) {
    return this.table.query(roomPk(roomId), 'WL#')
      .map((it) => ({ id: it.SK.slice(3), roomId, titleKey: it.titleKey || null, addedBy: it.addedBy, note: it.note || '', sort: it.sort, addedAt: it.addedAt }))
      .sort((a, b) => a.sort - b.sort);
  }
  _save(r) { this.table.put({ PK: roomPk(r.roomId), SK: `WL#${r.id}`, titleKey: r.titleKey || null, addedBy: r.addedBy, note: r.note, sort: r.sort, addedAt: r.addedAt }); }
  list(roomId) { return this._rows(roomId).map(({ roomId: _r, sort: _s, ...rest }) => rest); }

  // A title, or a free-text request ("想看：千与千寻") when titleKey is null.
  add(roomId, { titleKey = null, addedBy, note = '' }) {
    const cleanedNote = cleanNote(note);
    if (!titleKey && !cleanedNote) return { ok: false, error: 'empty' };
    if (addedBy !== 'host' && addedBy !== 'guest') return { ok: false, error: 'bad_role' };
    const rows = this._rows(roomId);
    if (rows.length >= MAX_WATCHLIST) return { ok: false, error: 'too_many' };
    if (titleKey && rows.some((r) => r.titleKey === titleKey)) return { ok: true, duplicate: true };
    const item = { id: crypto.randomBytes(6).toString('base64url'), roomId, titleKey, addedBy, note: cleanedNote, sort: rows.length ? rows[rows.length - 1].sort + 1 : 1, addedAt: this.now() };
    this._save(item);
    return { ok: true, item };
  }

  remove(roomId, id) { return this.table.delete(roomPk(roomId), `WL#${id}`); }

  removeTitle(roomId, titleKey) {
    if (!titleKey) return false;
    let removed = false;
    for (const r of this._rows(roomId)) if (r.titleKey === titleKey) removed = this.table.delete(roomPk(roomId), `WL#${r.id}`) || removed;
    return removed;
  }

  removeTitleEverywhere(titleKey) {
    if (!titleKey) return;
    for (const pk of this.table.partitions('ROOM#')) this.removeTitle(pk.slice(5), titleKey);
  }

  // Swap with the neighbour above (-1) or below (+1).
  move(roomId, id, dir) {
    const rows = this._rows(roomId);
    const i = rows.findIndex((r) => r.id === id);
    const j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= rows.length) return false;
    const a = rows[i];
    const b = rows[j];
    [a.sort, b.sort] = [b.sort, a.sort];
    this._save(a); this._save(b);
    return true;
  }
}

// The rooms' key–value store. Values are kept parsed in memory (callers
// change what they got and set it back) and written as JSON items under
// the room's partition (big ones across several items).
class RoomKV {
  constructor({ table = null, now = Date.now } = {}) {
    this.table = table || new AppTable();
    this.now = now;
    this.memory = new Map();
  }
  _get(k, d) {
    if (this.memory.has(k)) return this.memory.get(k);
    const { pk, sk } = kvLocation(k);
    const v = this.table.getValue(pk, sk, d);
    this.memory.set(k, v);
    return v;
  }
  _set(k, v) {
    this.memory.set(k, v);
    const { pk, sk } = kvLocation(k);
    this.table.putValue(pk, sk, v);
  }

  // ---- Play's results (D-193): the last 500 games; per game, wins and plays;
  // co-operative games, their best; game nights (days both played).
  recordGame(roomId, r) {
    const list = [...this._get(`playlog:${roomId}`, [])];
    list.push({ kind: String(r.kind), at: r.at, winner: r.winner || null, coop: !!r.coop, sync: Number.isFinite(r.sync) ? r.sync : null, abandoned: !!r.abandoned, seen: Array.isArray(r.seen) ? r.seen.slice(0, 30) : undefined });
    this._set(`playlog:${roomId}`, list.slice(-500));
  }
  playLog(roomId) { return this._get(`playlog:${roomId}`, []); }
  playStats(roomId) {
    const list = this.playLog(roomId).filter((g) => !g.abandoned);
    const per = {}; const wins = { host: 0, guest: 0 }; const days = new Set();
    for (const g of list) {
      const p = (per[g.kind] = per[g.kind] || { plays: 0, wins: { host: 0, guest: 0 }, best: null, last: 0 });
      p.plays += 1; p.last = Math.max(p.last, g.at);
      if (g.winner === 'host' || g.winner === 'guest') { p.wins[g.winner] += 1; wins[g.winner] += 1; }
      if (g.coop && Number.isFinite(g.sync)) p.best = Math.max(p.best || 0, g.sync);
      days.add(new Date(g.at).toISOString().slice(0, 10));
    }
    // The current streak of wins, whoever's it is.
    let streak = { who: null, n: 0 };
    for (let i = list.length - 1; i >= 0; i--) { const w = list[i].winner; if (!w) continue; if (!streak.who) streak = { who: w, n: 1 }; else if (w === streak.who) streak.n += 1; else break; }
    return { per, wins, streak, nights: days.size, games: list.length };
  }
  // The gallery (D-194): finished drawings (strokes and their word), the last 200.
  playSave(roomId, kind, it) {
    if (!it || it.type !== 'drawing') return;
    const list = [...this._get(`drawings:${roomId}`, [])];
    const crypto = require('crypto');
    list.push({ id: crypto.randomBytes(6).toString('base64url'), word: it.word, by: it.by, guessed: !!it.guessed, together: !!it.together, strokes: it.strokes, at: this.now(), fav: false });
    this._set(`drawings:${roomId}`, list.slice(-200));
  }
  drawings(roomId) { return this._get(`drawings:${roomId}`, []); }
  drawingUpdate(roomId, id, patch) {
    const list = [...this._get(`drawings:${roomId}`, [])]; const i = list.findIndex((d) => d.id === id);
    if (i < 0) return false;
    if (patch.remove) list.splice(i, 1); else list[i] = { ...list[i], fav: !!patch.fav };
    this._set(`drawings:${roomId}`, list); return true;
  }
  // "Our words" for Draw & Guess: their own list (inside jokes, places, people).
  ourWords(roomId) { return this._get(`ourwords:${roomId}`, []); }
  setOurWords(roomId, list) { this._set(`ourwords:${roomId}`, (Array.isArray(list) ? list : []).filter((w) => w && (w.en || w.zh)).slice(0, 300).map((w) => ({ en: String(w.en || '').trim().slice(0, 40), zh: String(w.zh || '').trim().slice(0, 20) }))); }
  recentlySeen(roomId, kind) { return this.playLog(roomId).filter((g) => g.kind === kind && g.seen).flatMap((g) => g.seen).slice(-200); }
}

// Titles the host has hidden from the guest (spec 13.3), per room.
class HiddenTitles {
  constructor({ table = null, kv = null } = {}) { this.kv = kv || new RoomKV({ table }); this.sets = new Map(); }
  set(roomId) {
    if (!this.sets.has(roomId)) this.sets.set(roomId, new Set(this.kv._get(`hidden:${roomId}`, [])));
    return this.sets.get(roomId);
  }
  has(roomId, key) { return this.set(roomId).has(key); }
  hide(roomId, key, hidden) {
    const s = this.set(roomId);
    if (hidden) s.add(key); else s.delete(key);
    if (s.size > 5000) return false;
    this.kv._set(`hidden:${roomId}`, [...s]);
    return true;
  }
}

// Plan a time (D-107): one per room, gone two hours after its time.
class Plans {
  constructor({ table = null, kv = null, now = Date.now } = {}) { this.kv = kv || new RoomKV({ table }); this.now = now; }
  get(roomId) {
    let p = this.kv._get(`plan:${roomId}`, null);
    if (p && this.now() > p.at + 2 * 3600 * 1000) p = null;
    return p || null;
  }
  set(roomId, plan) { this.kv._set(`plan:${roomId}`, plan); }
}

const MusicLog = RoomKV; // the old name, used by realtime and Play

module.exports = { RoomKV, MusicLog, Plans, TitleCache, History, Watchlist, HiddenTitles, FINISHED_FRACTION, MIN_RESUME_SECONDS };
