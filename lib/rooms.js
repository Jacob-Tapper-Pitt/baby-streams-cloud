// lib/rooms.js
//
// Room + playback state machine. Deliberately free of Express and
// Socket.io so it can be unit-tested directly (see tests/rooms.test.js).
//
// The sync model, in one paragraph:
//   Every room holds ONE authoritative playback state:
//     { position, playing, stalled, updatedAt, seq, by }
//   `position` is the canonical (offset-free) time in seconds as of
//   `updatedAt`, a timestamp on the SERVER's clock. Clients never compare
//   it against their own Date.now(); they estimate the server clock first
//   (see public/js/sync-core.js), so phone/PC/WSL2 clock skew can't turn
//   into a position error.
//
//   Discrete actions (play/pause/seek) are "controls". Each one bumps
//   `seq`. The host additionally sends lightweight "reports" every couple
//   of seconds with its real position, so the shared state tracks what the
//   host actually sees (including when the host is buffering) instead of
//   assuming perfect playback. A report is only accepted if it carries the
//   current `seq` — so a report that was in flight when a newer control
//   landed can never overwrite it. That ordering rule is what prevents the
//   "jumps back to where it was" class of bugs.
//
// Rooms live in memory (seats and the hot playback state change many times
// a second) and are written to the database (lib/db.js) shortly after they
// change. A room may have nothing playing (`videoId === null`), which is
// how the permanent room ("Our room", spec 13.2) starts.

const crypto = require('crypto');

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const VALID_ROOM_ID_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
// Positions are seconds on the title's timeline — or, for live streams,
// wall-clock seconds (spec 8.10), hence the large ceiling.
const MAX_POSITION_SECONDS = 1e10;
// How far in the past a client-supplied timestamp may be and still be
// trusted. Anything outside this window (a badly-estimated clock, a
// message that sat in a reconnect buffer) falls back to "now".
const MAX_STAMP_AGE_MS = 3000;
const MAX_STAMP_FUTURE_MS = 500;

function isValidRoomId(id) {
  return typeof id === 'string' && VALID_ROOM_ID_RE.test(id);
}

// Constant-time comparison so token/password checks don't leak how many
// leading characters were correct through response timing.
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    crypto.timingSafeEqual(ab, ab); // keep timing roughly uniform
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

function generateToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function isValidPosition(p) {
  return typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= MAX_POSITION_SECONDS;
}

// Turns a client's estimate of "when this was true, in server time" into
// a trustworthy server timestamp. Using the client's send time instead of
// the server's receive time cancels out one-way network latency.
function resolveStamp(sentAt, now) {
  if (typeof sentAt === 'number' && Number.isFinite(sentAt)
      && sentAt >= now - MAX_STAMP_AGE_MS && sentAt <= now + MAX_STAMP_FUTURE_MS) {
    return Math.min(sentAt, now);
  }
  return now;
}

function freshPlayback(now) {
  return { position: 0, playing: false, stalled: false, updatedAt: now, startAt: null, seq: 0, by: 'server' };
}

// A synchronized start may be scheduled at most this far ahead (spec 8.12.2).
const MAX_START_LEAD_MS = 1500;

const MAX_NAME_LENGTH = 24;
function cleanName(name) {
  if (typeof name !== 'string') return null;
  // Strip control and invisible formatting characters; collapse whitespace.
  const cleaned = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return Array.from(cleaned).slice(0, MAX_NAME_LENGTH).join('');
}

function freshProfiles() {
  return { host: { name: '' }, guest: { name: '' } };
}

const DEFAULT_SETTINGS = Object.freeze({ guestSwitchModes: false, autoSubtitles: true, guestControl: false, autoplayNext: true, guestBrowsesLibrary: false, waitForEachOther: false });

// Wait for each other (spec 8.12.1).
const HOLD = Object.freeze({ triggerMs: 3000, resumeBuffer: 5, readyBuffer: 2, maxMs: 30_000, minGapMs: 60_000 });
// autoSubtitles: find Chinese subtitles for the guest by itself (spec 9.10).
// A room's modes (spec 22.3, D-154). Each keeps its own state while another
// is in use; switching pauses the one being left, at its spot.
const MODES = ['cinema', 'play', 'learn']; // Play (D-193), Learn (D-201). Music, Karaoke and Explore aren't in the cloud version.
function cleanModeState(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const m of MODES) {
    const v = raw[m];
    if (!v || typeof v !== 'object') continue;
    const s = {};
    if (isValidPosition(v.position)) s.position = v.position;
    if (typeof v.videoId === 'string' && v.videoId.length < 120) s.videoId = v.videoId;
    if (v.extra && typeof v.extra === 'object') { try { const j = JSON.stringify(v.extra); if (j.length < 20000) s.extra = JSON.parse(j); } catch { /* skip */ } }
    out[m] = s;
  }
  return out;
}

// The colours a person can pick (defaults: pink for the host, lilac for the guest).
const PALETTE = ['pink', 'lilac', 'mint', 'sky', 'peach', 'lemon', 'coral', 'lavender'];

function cleanSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (raw && typeof raw === 'object') for (const k of Object.keys(DEFAULT_SETTINGS)) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  return out;
}

const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 32);
const MAX_REPLACED_TOKENS = 5;

class RoomStore {
  // db: a lib/db.js Database (rooms are kept there). Without one, rooms
  // live in memory only (tests). legacyFile: a 2.0 rooms.json to import
  // once, then renamed to rooms.json.migrated (spec 5.4).
  // onEmpty / onOccupied: the room's last person left / someone is back
  // (voice messages are kept only while someone is there, spec 12.2).
  constructor({ table = null, idleTtlMs = 48 * 3600 * 1000, now = Date.now, log = console, onProgress = null, onEmpty = null, onOccupied = null } = {}) {
    this.onEmpty = onEmpty;
    this.onOccupied = onOccupied;
    this.table = table; // lib/store/app-table.js: ROOM#<id> / META (null: in memory only)
    this.idleTtlMs = idleTtlMs;
    this.now = now;
    this.log = log;
    this.onProgress = onProgress; // (room, position, { force }) — history (13.5)
    this.rooms = new Map();
    this._dirty = new Set();
    this._saveTimer = null;
    this._load();
  }

  // --- lifecycle -----------------------------------------------------------

  _newId() {
    let id;
    do {
      id = Array.from({ length: 6 }, () => ROOM_ALPHABET[crypto.randomInt(ROOM_ALPHABET.length)]).join('');
    } while (this.rooms.has(id));
    return id;
  }

  create(videoId = null, { kind = 'temporary', tenantId = null } = {}) {
    const now = this.now();
    const room = {
      id: this._newId(),
      kind: kind === 'permanent' ? 'permanent' : 'temporary',
      tenantId: tenantId || null, // the owner (RFC 0001): its titles are the only ones this room can play
      videoId: videoId || null,
      hostToken: generateToken(),
      guestToken: generateToken(),
      replacedTokens: [],
      createdAt: now,
      lastActivityAt: now,
      settings: cleanSettings(null),
      profiles: freshProfiles(),
      mode: 'cinema',
      modeState: {},
      playback: freshPlayback(now),
      // Runtime-only (never persisted):
      seats: { host: null, guest: null },
    };
    this.rooms.set(room.id, room);
    this._markDirty(room);
    return room;
  }

  // The one room each owner's guest bookmarks (spec 13.2): made on the
  // owner's first sign-in; never swept; starts with nothing playing.
  permanent(tenantId = null) {
    for (const r of this.rooms.values()) if (r.kind === 'permanent' && (r.tenantId || null) === (tenantId || null)) return r;
    return null;
  }
  ensurePermanent(tenantId = null) {
    const existing = this.permanent(tenantId);
    if (existing) return existing;
    const room = this.create(null, { kind: 'permanent', tenantId });
    this.saveNow();
    this.log.log(`[rooms] Created the permanent room ${room.id}`);
    return room;
  }

  // A leaked guest link can be replaced (spec 13.2). The old token is
  // remembered (hashed) so its holder is told what happened instead of
  // seeing a generic error.
  resetGuestToken(room) {
    room.replacedTokens = [tokenHash(room.guestToken), ...(room.replacedTokens || [])].slice(0, MAX_REPLACED_TOKENS);
    room.guestToken = generateToken();
    this.touch(room);
    this.saveNow();
    return room.guestToken;
  }
  isReplacedToken(room, role, token) {
    return role === 'guest' && typeof token === 'string' && (room.replacedTokens || []).includes(tokenHash(token));
  }

  get(id) {
    return isValidRoomId(id) ? this.rooms.get(id) || null : null;
  }

  touch(room) {
    room.lastActivityAt = this.now();
  }

  checkToken(room, role, token) {
    if (role === 'host') return safeEqual(token, room.hostToken);
    if (role === 'guest') return safeEqual(token, room.guestToken);
    return false;
  }

  // Seats a socket. A newer connection presenting a valid token always
  // wins over an older one — the old one is almost always a dead tab or a
  // phone that silently lost signal and hasn't timed out yet. Returns the
  // socket id that was displaced (so the caller can notify/disconnect it).
  seat(room, role, socketId) {
    const previous = room.seats[role];
    if (!room.seats.host && !room.seats.guest && this.onOccupied) this.onOccupied(room);
    room.seats[role] = socketId;
    this.touch(room);
    return previous && previous !== socketId ? previous : null;
  }

  unseat(room, role, socketId) {
    if (room.seats[role] === socketId) {
      room.seats[role] = null;
      this.touch(room);
      // A disconnect with nobody left behind: freeze playback where it is
      // so a later rejoin doesn't fast-forward through time nobody watched.
      if (!room.seats.host && !room.seats.guest) {
        this._freeze(room);
        if (this.onEmpty) this.onEmpty(room);
      }
      this._markDirty(room);
      return true;
    }
    return false;
  }

  // Rooms currently watching a title (for reloads after a link is replaced).
  withVideo(videoId) {
    if (!videoId) return [];
    return [...this.rooms.values()].filter((r) => r.videoId === videoId);
  }

  isEmpty(room) {
    return !room.seats.host && !room.seats.guest;
  }

  // --- playback ------------------------------------------------------------

  // Position right now (server clock), extrapolated from the last update.
  positionAt(room, at = this.now()) {
    const p = room.playback;
    if (!p.playing || p.stalled || p.hold) return p.position;
    const from = p.startAt ? Math.max(p.updatedAt, p.startAt) : p.updatedAt;
    return p.position + Math.max(0, at - from) / 1000;
  }

  snapshot(room) {
    const { position, playing, stalled, updatedAt, startAt, seq, by, hold } = room.playback;
    return { position, playing, stalled, updatedAt, startAt: startAt || null, seq, by, hold: hold || null };
  }

  canControl(room, role) {
    return role === 'host' || (role === 'guest' && room.settings.guestControl === true);
  }

  // A deliberate play / pause / seek. `sync` is the host re-asserting its
  // own state after a reconnect.
  // Switch the room's mode (D-154): the mode being left is paused at its
  // spot and remembered; the one being entered comes back paused where it was.
  setMode(room, mode) {
    if (!MODES.includes(mode)) return { ok: false, error: 'bad_mode' };
    const from = room.mode || 'cinema';
    if (from === mode) return { ok: true, changed: false, mode };
    const now = this.now();
    const p = room.playback;
    const position = this.positionAt(room, now);
    room.modeState = room.modeState || {};
    // Each mode has its own title and spot (D-170): the one being left is
    // kept; the one being entered comes back, paused there.
    room.modeState[from] = { ...(room.modeState[from] || {}), position, videoId: room.videoId || null };
    const paused = !!(p.playing || p.startAt);
    room.mode = mode;
    const target = room.modeState[mode] || {};
    const titleChanged = (target.videoId || null) !== (room.videoId || null);
    const state = this.switchVideo(room, target.videoId || null, { resumeAt: target.position || 0 });
    return { ok: true, changed: true, mode, from, paused, titleChanged, state };
  }

  applyControl(room, role, msg = {}) {
    if (!this.canControl(room, role)) return { ok: false, error: 'not_allowed' };
    const { action, position, playing, sentAt, startAt } = msg;
    if (!isValidPosition(position)) return { ok: false, error: 'bad_position' };

    const p = room.playback;
    let nextPlaying;
    switch (action) {
      case 'play': nextPlaying = true; break;
      case 'pause': nextPlaying = false; break;
      case 'seek': nextPlaying = typeof playing === 'boolean' ? playing : p.playing; break;
      case 'sync':
        if (role !== 'host' || typeof playing !== 'boolean') return { ok: false, error: 'bad_action' };
        nextPlaying = playing;
        break;
      default: return { ok: false, error: 'bad_action' };
    }

    const now = this.now();
    // Synchronized start (spec 8.12.2): a play may name a moment, a little
    // in the future, at which both players start together.
    const scheduled = action === 'play' && typeof startAt === 'number' && Number.isFinite(startAt)
      && startAt > now && startAt <= now + MAX_START_LEAD_MS ? startAt : null;
    room.playback = {
      position: position,
      playing: nextPlaying,
      // A host seek into video it hasn't downloaded yet is a brief stall:
      // the guest waits on the same frame until the host reports it's
      // playing again, instead of running ahead by the host's fetch time.
      stalled: role === 'host' && msg.stalled === true && nextPlaying,
      updatedAt: resolveStamp(sentAt, now),
      startAt: scheduled,
      seq: p.seq + 1,
      by: role,
    };
    this.touch(room);
    this._markDirty(room);
    this._progress(room, { force: action !== 'play' });
    return { ok: true, state: this.snapshot(room), action };
  }

  // The host's periodic "here's where I really am". Never bumps seq.
  applyReport(room, msg = {}) {
    const { position, playing, stalled, seq, sentAt } = msg;
    const p = room.playback;
    if (seq !== p.seq) return { accepted: false, reason: 'stale' };
    if (p.hold) return { accepted: false, reason: 'held' }; // the host is paused locally for the hold
    if (!isValidPosition(position) || typeof playing !== 'boolean') return { accepted: false, reason: 'bad_report' };
    const now = this.now();
    const stamp = resolveStamp(sentAt, now);
    const wantStalled = stalled === true && playing;
    room.playback = {
      position,
      playing,
      stalled: wantStalled,
      updatedAt: stamp,
      startAt: p.startAt && p.startAt > now ? p.startAt : null,
      seq: p.seq,
      by: p.by,
    };
    this.touch(room);
    this._markDirty(room);
    this._progress(room, { force: false });
    return { accepted: true, changed: true, state: this.snapshot(room) };
  }

  // Changes what's playing (or, with null, stops it). The title starts
  // paused at `resumeAt` (0 = the beginning).
  switchVideo(room, videoId, { resumeAt = 0 } = {}) {
    const now = this.now();
    if (room.videoId) this._progress(room, { force: true });
    room.videoId = videoId || null;
    const position = isValidPosition(resumeAt) ? resumeAt : 0;
    room.playback = { ...freshPlayback(now), position, seq: room.playback.seq + 1, by: 'host' };
    this.touch(room);
    this._markDirty(room);
    return this.snapshot(room);
  }

  updateSettings(room, patch = {}) {
    const next = { ...room.settings };
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    room.settings = next;
    this.touch(room);
    this._markDirty(room);
    return { ...room.settings };
  }

  // Display names: each person edits their own, any time (spec 13.2).
  setName(room, role, name) {
    const cleaned = cleanName(name);
    if (cleaned === null || (role !== 'host' && role !== 'guest')) return { ok: false, error: 'bad_name' };
    if (!room.profiles) room.profiles = freshProfiles();
    room.profiles[role] = { ...room.profiles[role], name: cleaned };
    this.touch(room);
    this._markDirty(room);
    return { ok: true, profiles: this.profiles(room) };
  }

  // Each person's colour, from the palette (spec 13.2, D-142).
  setColor(room, role, color) {
    if (!PALETTE.includes(color) || (role !== 'host' && role !== 'guest')) return { ok: false, error: 'bad_color' };
    if (!room.profiles) room.profiles = freshProfiles();
    room.profiles[role] = { ...room.profiles[role], color };
    this.touch(room);
    this._markDirty(room);
    return { ok: true, profiles: this.profiles(room) };
  }

  profiles(room) {
    const pr = room.profiles || freshProfiles();
    return {
      host: { name: pr.host.name || '', color: PALETTE.includes(pr.host.color) ? pr.host.color : 'pink' },
      guest: { name: pr.guest.name || '', color: PALETTE.includes(pr.guest.color) ? pr.guest.color : 'lilac' },
    };
  }

  // Wait for each other (spec 8.12.1). Called about twice a second with the
  // guest's latest status ({ phase, buffer }) and when it buffers since
  // (server ms, or null). Returns 'start', 'end', or null; the caller
  // broadcasts the new state. leadMs: the synchronized-start lead (8.12.2).
  evaluateHold(room, guest, bufferingSince, leadMs = 500) {
    const now = this.now();
    const p = room.playback;
    if (p.hold) {
      // 5 s buffered — or, since a paused browser only buffers a little
      // ahead, ready to play (its seek done: phase 'paused') with 2 s.
      // Found in testing: a held guest never reached 5 s while paused.
      const b = guest && Number.isFinite(guest.buffer) ? guest.buffer : 0;
      const ready = !guest || (guest.phase !== 'loading' && (b >= HOLD.resumeBuffer || (guest.phase === 'paused' && b >= HOLD.readyBuffer)));
      if (!ready && now - p.hold.since < HOLD.maxMs) return null;
      room.playback = { ...p, hold: null, playing: true, stalled: false, updatedAt: now, startAt: now + leadMs, seq: p.seq + 1, by: 'server' };
      this._markDirty(room);
      return 'end';
    }
    if (!room.settings.waitForEachOther || !p.playing || p.stalled || !room.seats.host || !room.seats.guest) return null;
    if (!guest || guest.phase !== 'buffering' || bufferingSince === null || now - bufferingSince < HOLD.triggerMs) return null;
    if (now - (room.lastHoldAt || -Infinity) < HOLD.minGapMs) return null; // never stack holds
    room.lastHoldAt = now;
    room.playback = { ...p, position: this.positionAt(room, now), hold: { reason: 'guest-buffering', since: now }, startAt: null, updatedAt: now, seq: p.seq + 1, by: 'server' };
    this._markDirty(room);
    return 'start';
  }

  _freeze(room) {
    const p = room.playback;
    if (p.playing) {
      room.playback = { ...p, position: this.positionAt(room), playing: false, stalled: false, hold: null, updatedAt: this.now(), startAt: null, seq: p.seq + 1, by: 'server' };
      this._progress(room, { force: true });
    }
  }

  _progress(room, { force }) {
    if (!this.onProgress || !room.videoId) return;
    try { this.onProgress(room, this.positionAt(room), { force }); } catch (err) { this.log.warn(`[rooms] progress hook failed: ${err.message}`); }
  }

  // --- housekeeping --------------------------------------------------------

  sweep() {
    const now = this.now();
    let removed = 0;
    for (const [id, room] of this.rooms) {
      if (room.kind === 'permanent') continue;
      if (this.isEmpty(room) && now - room.lastActivityAt > this.idleTtlMs) {
        this.rooms.delete(id);
        this._dirty.delete(id);
        if (this.table) this.table.deletePartition(`ROOM#${id}`); // its history, watchlist and games go with it
        removed++;
      }
    }
    return removed;
  }

  _markDirty(room) {
    this._dirty.add(room.id);
    this._scheduleSave();
  }

  _scheduleSave() {
    if (!this.table || this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.saveNow();
    }, 1500);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  _item(room, now) {
    // Saved as a paused snapshot of where things are right now — after a
    // restart nobody could have kept watching through the downtime.
    const playback = { ...room.playback, position: this.positionAt(room, now), playing: false, stalled: false, updatedAt: now, startAt: null, mode: room.mode || 'cinema', modeState: room.modeState || {} };
    return {
      PK: `ROOM#${room.id}`, SK: 'META', id: room.id, kind: room.kind, tenantId: room.tenantId || null, videoId: room.videoId || null,
      hostToken: room.hostToken, guestToken: room.guestToken, replacedTokens: room.replacedTokens || [],
      createdAt: room.createdAt, lastActivityAt: room.lastActivityAt, settings: room.settings, profiles: this.profiles(room), playback,
    };
  }

  saveNow() {
    if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
    if (!this.table || !this._dirty.size) return;
    const now = this.now();
    const ids = [...this._dirty];
    this._dirty.clear();
    try {
      for (const id of ids) {
        const room = this.rooms.get(id);
        if (room) this.table.put(this._item(room, now));
      }
    } catch (err) {
      for (const id of ids) this._dirty.add(id);
      this.log.error(`[rooms] Could not save rooms: ${err.message}`);
    }
  }

  _restore(r) {
    if (!isValidRoomId(r.id) || typeof r.hostToken !== 'string' || typeof r.guestToken !== 'string') return null;
    const pb = r.playback || {};
    const pr = r.profiles || {};
    return {
      id: r.id,
      kind: r.kind === 'permanent' ? 'permanent' : 'temporary',
      tenantId: typeof r.tenantId === 'string' && r.tenantId ? r.tenantId : null,
      videoId: typeof r.videoId === 'string' && r.videoId ? r.videoId : null,
      hostToken: r.hostToken,
      guestToken: r.guestToken,
      replacedTokens: Array.isArray(r.replacedTokens) ? r.replacedTokens.filter((x) => typeof x === 'string').slice(0, MAX_REPLACED_TOKENS) : [],
      createdAt: r.createdAt || this.now(),
      lastActivityAt: r.lastActivityAt || this.now(),
      settings: cleanSettings(r.settings),
      profiles: {
        // The colours too (D-142): they were lost on a restart.
        host: { name: cleanName(pr.host && pr.host.name) || '', ...(PALETTE.includes(pr.host && pr.host.color) ? { color: pr.host.color } : {}) },
        guest: { name: cleanName(pr.guest && pr.guest.name) || '', ...(PALETTE.includes(pr.guest && pr.guest.color) ? { color: pr.guest.color } : {}) },
      },
      mode: MODES.includes(pb.mode) ? pb.mode : 'cinema',
      modeState: cleanModeState(pb.modeState),
      playback: {
        position: isValidPosition(pb.position) ? pb.position : 0,
        playing: false,
        stalled: false,
        updatedAt: this.now(),
        startAt: null,
        seq: Number.isInteger(pb.seq) ? pb.seq : 0,
        by: 'server',
      },
      seats: { host: null, guest: null },
    };
  }

  _load() {
    if (!this.table) return;
    try {
      for (const pk of this.table.partitions('ROOM#')) {
        const it = this.table.get(pk, 'META');
        const room = it && this._restore(it);
        if (room) this.rooms.set(room.id, room);
      }
      if (this.rooms.size) this.log.log(`[rooms] Restored ${this.rooms.size} room(s)`);
    } catch (err) {
      this.log.error(`[rooms] Could not read rooms (starting empty): ${err.message}`);
    }
  }
}

module.exports = { MODES, PALETTE, HOLD, RoomStore, isValidRoomId, isValidPosition, resolveStamp, safeEqual, cleanName, cleanSettings, tokenHash, DEFAULT_SETTINGS, MAX_START_LEAD_MS };
