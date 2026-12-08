// The guest's one-shot correction after a cheap jump lands off target (spec 8.6).
const test = require('node:test');
const assert = require('node:assert/strict');
const { FollowController } = require('../public/js/sync-core');

const input = (over) => ({ drift: 0.17, expected: 10, playing: true, seeking: false, bufferedAhead: 20, bufferedAtTarget: true, nowMs: 10_000, ...over });

test('a buffered jump that landed 0.17 s off gets one immediate correcting jump', () => {
  const f = new FollowController();
  f.seekCompleted(9_500, 0.02, { buffered: true });
  const p = f.plan(input());
  assert.equal(p.kind, 'seek');
  assert.equal(p.refine, true);
  assert.equal(f.bufferedSeekCost, 0.02, 'the real cost replaced the guess');
  // The correcting jump lands; it must not trigger another one.
  f.seekCompleted(10_100, 0.02, { buffered: true });
  assert.equal(f.plan(input({ nowMs: 10_200 })).kind, 'rate');
});

test('no correcting jump for small gaps, network seeks, late notice, or undownloaded targets', () => {
  const small = new FollowController();
  small.seekCompleted(9_500, 0.02, { buffered: true });
  assert.equal(small.plan(input({ drift: 0.06 })).kind, 'rate');


  const network = new FollowController();
  network.seekCompleted(9_500, 0.8, { buffered: false });
  assert.equal(network.plan(input()).kind, 'rate');

  const late = new FollowController();
  late.seekCompleted(5_000, 0.02, { buffered: true });
  assert.equal(late.plan(input()).kind, 'rate', 'after the window it is ordinary drift');

  const notBuffered = new FollowController();
  notBuffered.seekCompleted(9_500, 0.02, { buffered: true });
  assert.equal(notBuffered.plan(input({ bufferedAtTarget: false })).kind, 'rate');
});

// Gentle mode (D-97): measured on the host's iPhone, every speed change hitched the picture.
function runGentle(drifts, { gentle = true } = {}) {
  const f = new FollowController(gentle ? { gentle: true } : undefined);
  let t = 0; let rate = 1; const changes = []; const seeks = [];
  for (const d of drifts) {
    const p = f.plan({ drift: typeof d === 'function' ? d(rate) : d, expected: 100, playing: true, seeking: false, bufferedAhead: 30, bufferedAtTarget: true, ready: true, nowMs: t });
    if (p.kind === 'seek') seeks.push(t);
    else if (p.kind === 'rate' && p.rate !== rate) { rate = p.rate; changes.push([t, rate]); }
    t += 250;
  }
  return { changes, seeks, rate };
}
let seedG = 7;
const noiseG = (amp) => ((seedG = (seedG * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5) * 2 * amp;

test('gentle: a minute of ±120 ms measurement noise changes nothing (precise mode chases it)', () => {
  const noise = Array.from({ length: 240 }, () => noiseG(0.12));
  const g = runGentle(noise);
  assert.deepEqual(g.changes, []);
  assert.deepEqual(g.seeks, []);
  const p = runGentle(noise, { gentle: false });
  assert.ok(p.changes.length > g.changes.length, `precise mode reacts to the same noise (${p.changes.length} changes)`);
});

test('gentle: a real 0.4 s gap gets one fixed, held correction, then back to normal speed', () => {
  let gap = 0.4;
  const steps = Array.from({ length: 160 }, () => (rate) => { const d = gap + noiseG(0.03); gap -= (1 - rate) * 0.25; return d; });
  const g = runGentle(steps);
  assert.equal(g.seeks.length, 0);
  assert.equal(g.changes.length, 2, `one start and one stop: ${JSON.stringify(g.changes)}`);
  assert.equal(g.changes[0][1], 0.95);
  assert.equal(g.rate, 1);
  assert.ok(Math.abs(gap) < 0.12, `closed (${gap.toFixed(3)})`);
});

test('gentle: a 2 s gap (confirmed by the median) is a jump; a single odd reading is not', () => {
  assert.equal(runGentle([0, 0, 2, 0, 0, 0, 0, 0]).seeks.length, 0, 'one outlier ignored');
  assert.equal(runGentle(Array(8).fill(2)).seeks.length, 1);
});

test('gentle: where speed changes are silently ignored, a stuck correction becomes one small jump; after twice, jumps directly', () => {
  // The gap never shrinks, whatever speed is asked for (an engine that ignores playbackRate).
  const r = runGentle(Array(160).fill(0.6));
  assert.ok(r.seeks.length >= 1, `the stuck correction ends in a jump (${r.seeks.length})`);
  const f = new FollowController({ gentle: true });
  f.rateIneffective = 2;
  let t = 0; let kind = null;
  for (let i = 0; i < 10; i++) { const p = f.plan({ drift: 0.6, expected: 100, playing: true, seeking: false, bufferedAhead: 30, ready: true, nowMs: t }); if (p.kind === 'seek') { kind = 'seek'; break; } t += 250; }
  assert.equal(kind, 'seek', 'known-ineffective: no more speed changes, a jump');
});

test('gentle: a smaller speed step where pitch can’t be preserved; modes switch at runtime', () => {
  const f = new FollowController({ gentle: true, pitchPreserved: false });
  let t = 0; let rate = 1;
  for (let i = 0; i < 20; i++) { const p = f.plan({ drift: 0.4, expected: 100, playing: true, seeking: false, bufferedAhead: 30, ready: true, nowMs: t }); if (p.kind === 'rate' && p.rate !== 1) { rate = p.rate; break; } t += 250; }
  assert.equal(rate, 0.97);
  const g = new FollowController();
  assert.ok(!g.cfg.gentle);
  g.setGentle(true);
  assert.ok(g.cfg.gentle);
});

test('gentle, speed changes off (they freeze the picture here, D-114): one accurate jump, no speed changes, no jump storm', () => {
  const f = new FollowController({ gentle: true });
  f.rateIneffective = 2;
  let t = 0; const seeks = []; let rates = 0;
  for (let i = 0; i < 60; i++) { // 15 s at a steady 0.6 s behind (the jump "doesn't land" in this test)
    const p = f.plan({ drift: -0.6, expected: 100, playing: true, seeking: false, bufferedAhead: 30, bufferedAtTarget: true, ready: true, nowMs: t });
    if (p.kind === 'seek') seeks.push({ t, target: p.target });
    else if (p.kind === 'rate' && p.rate !== 1) rates++;
    t += 250;
  }
  assert.equal(rates, 0, 'never a speed change');
  assert.ok(seeks.length >= 1 && seeks.length <= 3, `a jump at most every 6 s (${seeks.length})`);
  assert.ok(Math.abs(seeks[0].target - (100 + f.bufferedSeekCost)) < 1e-9, 'led by the downloaded-video cost, not the network one');
  for (let i = 1; i < seeks.length; i++) assert.ok(seeks[i].t - seeks[i - 1].t >= 6000);
});

test('jumps that land short (Safari snaps to the keyframe before) stop after a miss: the tolerance widens past it (D-117)', () => {
  const f = new FollowController({ gentle: true });
  f.rateIneffective = 2; // speed changes off on this device
  let t = 0; let gap = -0.52; const seeks = [];
  for (let i = 0; i < 4 * 60; i++) { // a minute
    const p = f.plan({ drift: gap + (i % 3 - 1) * 0.02, expected: 100, playing: true, seeking: false, bufferedAhead: 30, bufferedAtTarget: true, ready: true, nowMs: t });
    if (p.kind === 'seek') { seeks.push(t); gap = -0.52; } // the jump lands 0.52 s short, every time
    t += 250;
  }
  assert.ok(seeks.length <= 2, `a miss or two, then no more jumps (${seeks.length} in a minute; was 10)`);
  assert.ok(f.jumpTol > 0.52 && f.jumpTol < 1.2, `tolerance widened past the miss (${f.jumpTol})`);
  // A real gap beyond that still gets corrected.
  const before = seeks.length;
  for (let i = 0; i < 60; i++) { const p = f.plan({ drift: -1.6, expected: 200, playing: true, seeking: false, bufferedAhead: 30, bufferedAtTarget: true, ready: true, nowMs: t }); if (p.kind === 'seek') seeks.push(t); t += 250; }
  assert.ok(seeks.length > before, 'a genuinely big gap is still corrected');
});
