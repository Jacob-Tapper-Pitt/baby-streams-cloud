// Wait for each other (spec 8.12.1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { RoomStore } = require('../lib/rooms');
const { expectedPosition } = require('../public/js/sync-core');

const quiet = { log() {}, warn() {}, error() {} };
function setup({ wait = true } = {}) {
  let t = 1_000_000;
  const store = new RoomStore({ now: () => t, log: quiet });
  const room = store.create('movie');
  store.seat(room, 'host', 'h'); store.seat(room, 'guest', 'g');
  store.updateSettings(room, { waitForEachOther: wait });
  store.applyControl(room, 'host', { action: 'play', position: 100, sentAt: t });
  return { store, room, advance: (ms) => { t += ms; }, now: () => t };
}
const buffering = { phase: 'buffering', buffer: 0.2 };

test('a guest buffering for more than 3 s holds the room; the timeline freezes', () => {
  const { store, room, advance, now } = setup();
  const since = now();
  advance(2900);
  assert.equal(store.evaluateHold(room, buffering, since), null, 'not yet');
  advance(200);
  assert.equal(store.evaluateHold(room, buffering, since), 'start');
  const s = store.snapshot(room);
  assert.equal(s.hold.reason, 'guest-buffering');
  assert.equal(s.by, 'server');
  assert.ok(Math.abs(s.position - 103.1) < 0.01);
  advance(5000);
  assert.ok(Math.abs(store.positionAt(room) - 103.1) < 0.01, 'frozen on the server');
  assert.ok(Math.abs(expectedPosition(s, now(), NaN) - 103.1) < 0.01, 'frozen for clients');
  assert.equal(store.applyReport(room, { position: 104, playing: true, seq: s.seq, sentAt: now() }).accepted, false, 'host reports cannot undo it');
});

test('the hold ends with a synchronized start once the guest has 5 s buffered', () => {
  const { store, room, advance, now } = setup();
  advance(3100);
  store.evaluateHold(room, buffering, now() - 3100);
  advance(2000);
  assert.equal(store.evaluateHold(room, { phase: 'buffering', buffer: 3 }, now() - 5000), null);
  assert.equal(store.evaluateHold(room, { phase: 'paused', buffer: 1.5 }, null), null, 'paused but too little video');
  assert.equal(store.evaluateHold(room, { phase: 'paused', buffer: 5.2 }, null, 600), 'end');
  const s = store.snapshot(room);
  assert.equal(s.hold, null);
  assert.equal(s.playing, true);
  assert.equal(s.startAt, now() + 600);
});

test('safety valves: at most 30 s, at most one hold a minute, off by default, ends if the guest leaves', () => {
  const a = setup();
  a.advance(3100); a.store.evaluateHold(a.room, buffering, a.now() - 3100);
  a.advance(30_001);
  assert.equal(a.store.evaluateHold(a.room, buffering, a.now() - 33_000), 'end', 'never longer than 30 s');
  a.advance(10_000);
  assert.equal(a.store.evaluateHold(a.room, buffering, a.now() - 10_000), null, 'no second hold within a minute');
  a.advance(60_000);
  assert.equal(a.store.evaluateHold(a.room, buffering, a.now() - 10_000), 'start');
  assert.equal(a.store.evaluateHold(a.room, null, null), 'end', 'guest gone: carry on');

  const off = setup({ wait: false });
  off.advance(10_000);
  assert.equal(off.store.evaluateHold(off.room, buffering, off.now() - 10_000), null);
});

test('a host action during a hold replaces it', () => {
  const { store, room, advance, now } = setup();
  advance(3100);
  store.evaluateHold(room, buffering, now() - 3100);
  store.applyControl(room, 'host', { action: 'play', position: 103, sentAt: now() });
  assert.equal(store.snapshot(room).hold, null);
});
