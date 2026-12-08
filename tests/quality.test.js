// Adaptive quality for library streams (spec 7.8).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const Q = require('../public/js/quality-core');

const quiet = { log() {}, warn() {}, error() {} };
const ladder = Q.ladderFor(3500); // a capped guest: 360p–720p

test('the ladder respects the guest ceiling', () => {
  assert.deepEqual(Q.ladderFor(10000).map((l) => l.label), ['360p', '480p', '720p', '1080p'], 'the default guest ceiling reaches 1080p');
  assert.deepEqual(Q.ladderFor(10000, 720).map((l) => l.label), ['360p', '480p', '720p'], 'never above the source');
  assert.deepEqual(Q.ladderFor(10000, 1080).map((l) => l.label), ['360p', '480p', '720p', '1080p']);
  assert.ok(Q.LADDER.find((l) => l.label === '1080p').kbps >= 8000, '1080p gets enough bitrate that Jellyfin really outputs 1080p (D-93)');
  assert.deepEqual(Q.ladderFor(500).map((l) => l.id), ['L1'], 'never empty');
});

test('starting level: from measured throughput, one lower in the Beijing evening', () => {
  const noonBeijing = Date.UTC(2026, 9, 24, 4, 0); // 12:00 in Beijing
  const eveningBeijing = Date.UTC(2026, 9, 24, 13, 0); // 21:00 in Beijing
  assert.equal(Q.beijingHour(eveningBeijing), 21);
  assert.equal(ladder[Q.startLevel(ladder, { nowMs: noonBeijing })].label, '720p', 'nothing known: 720p');
  assert.equal(ladder[Q.startLevel(ladder, { throughputKbps: 20000, nowMs: noonBeijing })].label, '720p');
  assert.equal(ladder[Q.startLevel(ladder, { throughputKbps: 3000, nowMs: noonBeijing })].label, '480p', '3 Mbps cannot comfortably carry 3 Mbps');
  assert.equal(ladder[Q.startLevel(ladder, { throughputKbps: 20000, nowMs: eveningBeijing })].label, '480p', 'one lower in the evening');
});

test('throughput: ignores tiny segments, reacts to drops, not to one-off spikes', () => {
  const t = new Q.Throughput();
  t.add(1000, 10);
  assert.equal(t.estimate(), null);
  for (let i = 0; i < 5; i++) t.add(1_000_000, 1000); // 8 Mbps
  assert.ok(Math.abs(t.estimate() - 8000) < 1);
  t.add(10_000_000, 1000); // one 80 Mbps spike
  assert.ok(t.estimate() < 20000, `spike mostly ignored (${t.estimate()})`);
  for (let i = 0; i < 3; i++) t.add(125_000, 1000); // drops to 1 Mbps
  assert.ok(t.estimate() < 3000, `drop seen quickly (${t.estimate()})`);
});

function run(ctrl, seconds, { buffer, kbps, start = 0 }) {
  const changes = [];
  for (let s = 0; s < seconds; s++) {
    const r = ctrl.tick({ nowMs: start + s * 1000, bufferAhead: buffer, throughputKbps: kbps });
    if (r !== null) changes.push({ at: s, to: r });
  }
  return changes;
}

test('down quickly: low buffer and too little throughput for 10 s', () => {
  const c = new Q.Controller(ladder, { level: 2 });
  const changes = run(c, 20, { buffer: 8, kbps: 2000 });
  assert.deepEqual(changes, [{ at: 10, to: 1 }], 'straight to the level 2 Mbps can carry (480p)');
});

test('no change while the buffer is healthy, however slow the last segment was', () => {
  const c = new Q.Controller(ladder, { level: 2 });
  assert.deepEqual(run(c, 120, { buffer: 40, kbps: 1500 }), []);
});

test('up slowly: big buffer and plenty of throughput for 60 s, one step at a time', () => {
  const c = new Q.Controller(ladder, { level: 0 });
  const changes = run(c, 200, { buffer: 60, kbps: 20000 });
  assert.deepEqual(changes, [{ at: 60, to: 1 }, { at: 121, to: 2 }], 'each step needs its own full minute');
});

test('never two changes within 30 s', () => {
  const c = new Q.Controller(ladder, { level: 1 });
  c.lastChangeAt = 0;
  const changes = run(c, 40, { buffer: 5, kbps: 500, start: 1000 });
  assert.equal(changes.length, 1);
  assert.ok(changes[0].at >= 29, `waited for the gap (${changes[0].at})`);
});

test('a hand-picked quality stays until Auto is chosen again', () => {
  const c = new Q.Controller(ladder, { level: 1 });
  c.setFixed(2, 0);
  assert.deepEqual(run(c, 60, { buffer: 2, kbps: 500, start: 100_000 }), []);
  c.setFixed(null, 0);
  assert.equal(run(c, 60, { buffer: 2, kbps: 500, start: 200_000 }).length, 1);
});

test('the 1080p rung is offered for a wide-screen 1080p film (1920×800), and the evening rule is China-only', () => {
  const wide = Math.max(800, Math.round(1920 * 9 / 16)); // what the provider records
  assert.deepEqual(Q.ladderFor(10000, wide).map((l) => l.label), ['360p', '480p', '720p', '1080p']);
  const lad = Q.ladderFor(10000, 1080);
  const eveningBeijing = Date.UTC(2026, 9, 24, 13, 0);
  assert.equal(lad[Q.startLevel(lad, { nowMs: eveningBeijing, inChina: false })].label, '720p', 'a viewer outside China starts at 720p');
  assert.equal(lad[Q.startLevel(lad, { nowMs: eveningBeijing, inChina: true })].label, '480p');
});

