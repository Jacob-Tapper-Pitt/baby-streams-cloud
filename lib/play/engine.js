// lib/play/engine.js — Play's games (spec 23.3.2, D-193): every rule runs here,
// on the server; a page only sends what it wants to do. Every state has a
// sequence number: an action for an older state (a doubled tap, a slow
// phone) is refused, and the page gets the current one. Each player gets
// their own view (a hidden hand stays hidden). Deadlines are the server's.
// The game in progress lives in the room's Play state (kept on disk); its
// result goes to the history store.
const crypto = require('crypto');

class PlayEngine {
  constructor({ games, now = Date.now, rng = () => crypto.randomInt(0, 2 ** 31) / 2 ** 31, store = null, onChange = () => {} }) {
    // Every change bumps the room's version: a page drops any view older than
    // the one it has (a slow answer to its own request came after a newer
    // state and put it back on the shelf, D-194).
    Object.assign(this, { games, now, rng, store, onChange: (room) => { const s = this._slot(room); s.v = (s.v || 0) + 1; onChange(room); } });
  }
  _slot(room) {
    room.modeState = room.modeState || {};
    room.modeState.play = room.modeState.play || {};
    room.modeState.play.extra = room.modeState.play.extra || {};
    return room.modeState.play.extra;
  }
  current(room) { const g = this._slot(room).game; return g && this.games[g.kind] ? g : null; }
  start(room, role, kind, opts = {}) {
    const mod = Object.prototype.hasOwnProperty.call(this.games, kind) ? this.games[kind] : null;
    if (!mod || typeof mod.setup !== 'function' || typeof mod.act !== 'function') return { ok: false, error: 'no_game' }; // only real games
    const cur = this.current(room);
    // A board game in progress is set aside (resumed from the shelf: a move a
    // day across their time difference); any other game in progress blocks.
    if (cur && !cur.over) { if (!this._park(room, cur)) return { ok: false, error: 'game_on', kind: cur.kind }; }
    let state;
    try { state = mod.setup(mod.options ? mod.options(opts) : opts, { rng: this.rng, now: this.now(), by: role }); } catch (err) { return { ok: false, error: String(err.message || 'setup') }; } // e.g. a duel without photos
    const game = { id: crypto.randomBytes(6).toString('base64url'), kind, seq: 1, by: role, startedAt: this.now(), over: false, state };
    this._slot(room).game = game;
    this.onChange(room);
    return { ok: true, id: game.id };
  }
  _park(room, game) {
    const mod = this.games[game.kind];
    if (!mod || !mod.parkable) return false;
    const slot = this._slot(room);
    slot.parked = [game, ...(slot.parked || []).filter((g) => g.id !== game.id)].slice(0, 6);
    slot.game = null;
    return true;
  }
  parked(room, role) {
    return (this._slot(room).parked || []).filter((g) => this.games[g.kind] && !g.over).map((g) => {
      const mod = this.games[g.kind];
      return { id: g.id, kind: g.kind, startedAt: g.startedAt, yourMove: mod.toMove ? mod.toMove(g.state) === role : false, moves: mod.moveCount ? mod.moveCount(g.state) : 0, at: g.touchedAt || g.startedAt };
    });
  }
  resume(room, role, id) {
    const slot = this._slot(room);
    const g = (slot.parked || []).find((x) => x.id === id);
    if (!g) return { ok: false, error: 'no_game' };
    const cur = this.current(room);
    if (cur && !cur.over && !this._park(room, cur)) return { ok: false, error: 'game_on', kind: cur.kind };
    slot.parked = (slot.parked || []).filter((x) => x.id !== id);
    slot.game = g; g.seq += 1;
    this.onChange(room);
    return { ok: true, id: g.id };
  }
  // An action for the game in progress: { gid, seq, type, ... }.
  act(room, role, msg = {}) {
    const game = this.current(room);
    if (!game || game.id !== msg.gid) return { ok: false, error: 'no_game' };
    if (game.over) return { ok: false, error: 'over' };
    if (msg.seq !== game.seq) return { ok: false, error: 'stale', seq: game.seq };
    const mod = this.games[game.kind];
    const r = mod.act(game.state, role, msg, { rng: this.rng, now: this.now() });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'not_allowed' };
    game.seq += 1; game.touchedAt = this.now();
    this._drain(room, game);
    if (mod.isOver(game.state)) this._finish(room, game);
    this.onChange(room);
    // What the game said back to this player only (a guess's "close!").
    return { ok: true, seq: game.seq, ...(r.verdict ? { verdict: r.verdict } : {}) };
  }
  // A stream outside the sequence (a drawing's strokes, D-194): the game keeps
  // it and returns what to pass to the other player, or nothing.
  stream(room, role, msg = {}) {
    const game = this.current(room);
    if (!game || game.over || game.id !== msg.gid) return null;
    const mod = this.games[game.kind];
    return mod.stream ? mod.stream(game.state, role, msg) : null;
  }
  // What a game asked to keep (a finished drawing, for the gallery).
  _drain(room, game) {
    const s = game.state;
    if (!s || !Array.isArray(s.outbox) || !s.outbox.length) return;
    const items = s.outbox.splice(0);
    if (this.store && this.store.playSave) for (const it of items) this.store.playSave(room.id, game.kind, it);
  }
  // Either player ends it (a game of two doesn't go on alone). A board game
  // in progress can instead be set aside (keep: true).
  end(room, role, { keep = false } = {}) {
    const game = this.current(room);
    if (!game) return { ok: false, error: 'no_game' };
    if (keep && !game.over && this._park(room, game)) { this.onChange(room); return { ok: true, parked: true }; }
    if (!game.over) { game.endedBy = role; this._finish(room, game, { abandoned: true }); }
    this._slot(room).game = null;
    this.onChange(room);
    return { ok: true };
  }
  // Deadlines (a round's timer): the server's clock decides.
  tick(room, ctx = {}) {
    const game = this.current(room);
    if (!game || game.over) return false;
    const mod = this.games[game.kind];
    // A live clock waits while the player to move is away (D-195).
    if (mod.away && ctx.present) mod.away(game.state, { now: this.now(), present: ctx.present });
    if (!mod.deadline || !mod.timeout) return false;
    const due = mod.deadline(game.state);
    if (!due || this.now() < due) return false;
    mod.timeout(game.state, { rng: this.rng, now: this.now() });
    game.seq += 1;
    this._drain(room, game);
    if (mod.isOver(game.state)) this._finish(room, game);
    this.onChange(room);
    return true;
  }
  _finish(room, game, { abandoned = false } = {}) {
    game.over = true; game.endedAt = this.now();
    const mod = this.games[game.kind];
    game.summary = { ...(mod.summary ? mod.summary(game.state) : {}), abandoned };
    if (this.store && !game.summary.noRecord) this.store.recordGame(room.id, { kind: game.kind, at: game.endedAt, startedAt: game.startedAt, ...game.summary });
  }
  // What this player sees: never the other's hidden things.
  view(room, role, { full = false } = {}) {
    const game = this.current(room);
    const stats = this.store ? this.store.playStats(room.id) : null;
    const v = this._slot(room).v || 0;
    const parked = this.parked(room, role);
    if (!game) return { game: null, stats, v, parked };
    const mod = this.games[game.kind];
    return { game: { id: game.id, kind: game.kind, seq: game.seq, by: game.by, over: game.over, summary: game.over ? game.summary : null, startedAt: game.startedAt, deadline: mod.deadline ? mod.deadline(game.state) : null, ...mod.view(game.state, role, { now: this.now(), full }) }, stats, v, parked };
  }
}

module.exports = { PlayEngine };
