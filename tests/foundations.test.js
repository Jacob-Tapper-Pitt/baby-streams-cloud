// Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { MediaSigner } = require('../lib/signing');
const { RoomStore, cleanName } = require('../lib/rooms');
const { sanitizeReport, ReportStore } = require('../lib/reports');
const { expectedPosition, startLeadMs, FollowController, ClockSync } = require('../public/js/sync-core');

const quiet = { log() {}, warn() {}, error() {} };

test('signed media tokens: valid, tamper-proof, expiring', () => {
  let t = 1000;
  const s = new MediaSigner(Buffer.alloc(32, 7), { now: () => t, ttlMs: 5000 });
  const { token } = s.issue('ABCDEF', 'guest');
  assert.deepEqual({ ...s.verify(token), expiresAt: undefined }, { roomId: 'ABCDEF', role: 'guest', expiresAt: undefined });
  assert.equal(s.verify(token.replace('ABCDEF', 'ZZZZZZ')), null, 'room swapped');
  assert.equal(s.verify(token.replace('guest', 'host')), null, 'role swapped');
  assert.equal(s.verify(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')), null, 'signature altered');
  assert.equal(new MediaSigner(Buffer.alloc(32, 8), { now: () => t }).verify(token), null, 'different key');
  t += 6000;
  assert.equal(s.verify(token), null, 'expired');
  assert.equal(s.verify(undefined), null);
  assert.equal(s.verify('a.b.c'), null);
});

test('display names are cleaned and editable by each person', () => {
  assert.equal(cleanName('  宝宝  '), '宝宝');
  assert.equal(cleanName('a\u202Eevil\u200B'), 'aevil', 'direction overrides and zero-width characters removed');
  assert.equal(cleanName('x'.repeat(40)).length, 24);
  assert.equal(Array.from(cleanName('😀'.repeat(30))).length, 24, 'counts characters, not UTF-16 units');
  assert.equal(cleanName(42), null);
  const store = new RoomStore({ log: quiet });
  const room = store.create('v');
  assert.equal(store.setName(room, 'guest', ' 小猫 ').ok, true);
  assert.equal(store.setName(room, 'host', 'Sam').ok, true);
  assert.deepEqual(store.profiles(room), { host: { name: 'Sam', color: 'pink' }, guest: { name: '小猫', color: 'lilac' } }); // default colours (D-142)
  assert.equal(store.setName(room, 'admin', 'x').ok, false);
});

test('synchronized start: bounded, and the timeline holds until it', () => {
  let t = 10_000;
  const store = new RoomStore({ now: () => t, log: quiet });
  const room = store.create('v');
  store.applyControl(room, 'host', { action: 'play', position: 50, sentAt: t, startAt: t + 400 });
  assert.equal(room.playback.startAt, 10_400);
  assert.equal(store.positionAt(room, 10_300), 50, 'holds before startAt');
  assert.equal(store.positionAt(room, 11_400), 51, 'advances from startAt');
  store.applyControl(room, 'host', { action: 'play', position: 50, startAt: t + 60_000 });
  assert.equal(room.playback.startAt, null, 'too far ahead is ignored');
  store.applyControl(room, 'host', { action: 'seek', position: 9, startAt: t + 300 });
  assert.equal(room.playback.startAt, null, 'only play schedules a start');
  // Client-side expectation agrees with the server.
  const st = { position: 50, playing: true, stalled: false, updatedAt: 10_000, startAt: 10_400 };
  assert.equal(expectedPosition(st, 10_200), 50);
  assert.equal(expectedPosition(st, 12_400), 52);
  assert.equal(startLeadMs(0), 250);
  assert.equal(startLeadMs(400), 450);
  assert.equal(startLeadMs(5000), 900);
});

test('the seek threshold grows with seek cost, within bounds', () => {
  const f = new FollowController();
  assert.equal(f.hardThreshold(), 1.25);
  f.seekCompleted(0, 2);   // first measurement replaces the guess
  assert.equal(f.hardThreshold(), 3);
  f.seekCompleted(0, 3); f.seekCompleted(0, 3); f.seekCompleted(0, 3);
  assert.equal(f.hardThreshold(), 4, 'capped');
});

test('clock: a congested round trip does not replace a good sample, but a lasting slowdown does', () => {
  const c = new ClockSync({ now: () => 0 });
  for (let i = 0; i < 4; i++) c.addSample(0, 1000 + 50, 100); // rtt 100, offset 1000
  assert.equal(c.addSample(0, 5000, 2000), false, 'one slow outlier rejected');
  assert.equal(c.offset, 1000);
  c.addSample(0, 0, 900); c.addSample(0, 0, 900);
  assert.equal(c.addSample(0, 0, 900), true, 'accepted after three rejections in a row');
});

test('diagnostics reports are size-limited and sanitized', () => {
  assert.equal(sanitizeReport(null), null);
  const r = sanitizeReport({ items: [{ id: 'socket', status: 'ok', value: 'websocket' }, { id: 'x', status: 'evil' }], env: { ua: 'Mozilla', nested: { a: 1 } } });
  assert.deepEqual(r.items[1], { id: 'x', status: 'skip', value: undefined });
  assert.equal(r.env.nested, undefined);
  const store = new ReportStore({ log: quiet });
  for (let i = 0; i < 15; i++) store.add('ROOM22', 'guest', { items: [{ id: `n${i}`, status: 'ok' }] });
  assert.equal(store.latest('ROOM22').items[0].id, 'n14');
  assert.equal(store.byRoom.ROOM22.length, 10);
});

test('a host seek into undownloaded video is a stall; a guest cannot claim one', () => {
  let t = 5000;
  const store = new RoomStore({ now: () => t, log: quiet });
  const room = store.create('v');
  store.updateSettings(room, { guestControl: true });
  store.applyControl(room, 'host', { action: 'seek', position: 100, playing: true, stalled: true });
  assert.equal(room.playback.stalled, true);
  t += 3000;
  assert.equal(store.positionAt(room), 100, 'the shared timeline waits');
  store.applyReport(room, { position: 100.2, playing: true, stalled: false, seq: room.playback.seq });
  assert.equal(room.playback.stalled, false);
  store.applyControl(room, 'guest', { action: 'seek', position: 50, playing: true, stalled: true });
  assert.equal(room.playback.stalled, false, 'only the host reports its own stalls');
});

test('buffered seeks are learned separately and never lower the network seek estimate', () => {
  const f = new FollowController();
  f.seekCompleted(0, 2);                       // a network seek
  f.seekCompleted(0, 0.4, { buffered: true }); // a jump inside downloaded video
  assert.equal(f.seekCost, 2);
  assert.equal(f.bufferedSeekCost, 0.4, 'first buffered measurement replaces the guess');
  f.seekCompleted(0, 0.2, { buffered: true });
  assert.ok(Math.abs(f.bufferedSeekCost - 0.3) < 1e-9);
  assert.equal(f.hardThreshold(), 3, 'threshold still follows network seeks only');
});
