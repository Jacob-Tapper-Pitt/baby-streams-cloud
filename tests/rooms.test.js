// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AppTable } = require('../lib/store/app-table');
const { RoomStore, resolveStamp, safeEqual } = require('../lib/rooms');

const quiet = { log() {}, warn() {}, error() {} };
function makeStore(extra = {}) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const store = new RoomStore({ now: clock.now, log: quiet, ...extra });
  return { store, clock };
}

test('room ids use the unambiguous alphabet and tokens validate', () => {
  const { store } = makeStore();
  const room = store.create('movie');
  assert.match(room.id, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  assert.equal(store.checkToken(room, 'host', room.hostToken), true);
  assert.equal(store.checkToken(room, 'guest', room.hostToken), false);
  assert.equal(store.checkToken(room, 'guest', room.guestToken), true);
  assert.equal(store.checkToken(room, 'host', undefined), false);
  assert.equal(store.get('O0O0O0'), null);
});

test('only the host can control unless guest control is enabled', () => {
  const { store } = makeStore();
  const room = store.create('movie');
  assert.equal(store.applyControl(room, 'guest', { action: 'play', position: 5 }).ok, false);
  assert.equal(store.applyControl(room, 'host', { action: 'play', position: 5 }).ok, true);
  store.updateSettings(room, { guestControl: true });
  assert.equal(store.applyControl(room, 'guest', { action: 'pause', position: 9 }).ok, true);
  assert.equal(room.playback.by, 'guest');
});

test('position extrapolates on the server clock while playing', () => {
  const { store, clock } = makeStore();
  const room = store.create('movie');
  store.applyControl(room, 'host', { action: 'play', position: 100 });
  clock.advance(2500);
  assert.equal(store.positionAt(room), 102.5);
  store.applyControl(room, 'host', { action: 'pause', position: 102.5 });
  clock.advance(10000);
  assert.equal(store.positionAt(room), 102.5);
});

test('a stale report can never overwrite a newer control (the jump-back bug)', () => {
  const { store, clock } = makeStore();
  const room = store.create('movie');
  const a = store.applyControl(room, 'host', { action: 'play', position: 10 });
  const seqAfterPlay = a.state.seq;
  clock.advance(1000);
  // Host seeks to 600. Meanwhile a report it sent BEFORE the seek (still
  // describing position ~11, with the old seq) arrives afterwards.
  const b = store.applyControl(room, 'host', { action: 'seek', position: 600 });
  const late = store.applyReport(room, { position: 11, playing: true, stalled: false, seq: seqAfterPlay });
  assert.equal(late.accepted, false);
  assert.equal(room.playback.position, 600);
  // A report carrying the current seq is accepted and does not bump seq.
  const ok = store.applyReport(room, { position: 601, playing: true, stalled: false, seq: b.state.seq });
  assert.equal(ok.accepted, true);
  assert.equal(room.playback.seq, b.state.seq);
});

test('stalled host freezes extrapolation', () => {
  const { store, clock } = makeStore();
  const room = store.create('movie');
  const r = store.applyControl(room, 'host', { action: 'play', position: 50 });
  store.applyReport(room, { position: 52, playing: true, stalled: true, seq: r.state.seq });
  clock.advance(5000);
  assert.equal(store.positionAt(room), 52);
});

test('client send-time stamps cancel latency but cannot be abused', () => {
  const now = 10_000;
  assert.equal(resolveStamp(now - 120, now), now - 120);   // normal: 120ms in flight
  assert.equal(resolveStamp(now + 300, now), now);         // slightly-ahead estimate: clamp to now
  assert.equal(resolveStamp(now - 60_000, now), now);      // absurd: ignore
  assert.equal(resolveStamp('x', now), now);
});

test('seeking keeps the play state unless told otherwise; bad input is rejected', () => {
  const { store } = makeStore();
  const room = store.create('movie');
  store.applyControl(room, 'host', { action: 'play', position: 0 });
  store.applyControl(room, 'host', { action: 'seek', position: 30 });
  assert.equal(room.playback.playing, true);
  assert.equal(store.applyControl(room, 'host', { action: 'seek', position: -1 }).ok, false);
  assert.equal(store.applyControl(room, 'host', { action: 'seek', position: NaN }).ok, false);
  assert.equal(store.applyControl(room, 'host', { action: 'explode', position: 1 }).ok, false);
});

test('a newer connection takes over a seat; old one is reported for eviction', () => {
  const { store } = makeStore();
  const room = store.create('movie');
  assert.equal(store.seat(room, 'guest', 'sock-1'), null);
  assert.equal(store.seat(room, 'guest', 'sock-2'), 'sock-1');
  assert.equal(store.unseat(room, 'guest', 'sock-1'), false); // stale socket can't unseat the new one
  assert.equal(room.seats.guest, 'sock-2');
});

test('playback freezes when everyone leaves, so rejoin does not fast-forward', () => {
  const { store, clock } = makeStore();
  const room = store.create('movie');
  store.seat(room, 'host', 'h');
  store.applyControl(room, 'host', { action: 'play', position: 10 });
  clock.advance(4000);
  store.unseat(room, 'host', 'h');
  clock.advance(60_000);
  assert.equal(room.playback.playing, false);
  assert.equal(store.positionAt(room), 14);
});

test('rooms persist across restarts as paused snapshots', () => {
  const db = new AppTable();
  const { store, clock } = makeStore({ table: db });
  const room = store.create('movie');
  store.applyControl(room, 'host', { action: 'play', position: 20 });
  clock.advance(3000);
  store.saveNow();
  const db2 = db; // a restart: a new store on the same table
  const reloaded = new RoomStore({ table: db2, log: quiet });
  const r2 = reloaded.get(room.id);
  assert.ok(r2);
  assert.equal(r2.hostToken, room.hostToken);
  assert.equal(r2.playback.playing, false);
  assert.equal(r2.playback.position, 23);
  assert.deepEqual(r2.seats, { host: null, guest: null });

});

test('idle empty rooms are swept, occupied ones are kept', () => {
  const { store, clock } = makeStore({ idleTtlMs: 1000 });
  const a = store.create('x');
  const b = store.create('y');
  store.seat(b, 'host', 's');
  clock.advance(5000);
  assert.equal(store.sweep(), 1);
  assert.equal(store.get(a.id), null);
  assert.ok(store.get(b.id));
});

test('safeEqual handles different lengths and types', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('abc', null), false);
});
