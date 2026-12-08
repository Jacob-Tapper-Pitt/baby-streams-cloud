// End-to-end simulation of the sync protocol: host client + server room
// store + guest client, with network latency/jitter, skewed device clocks,
// seeks that take real time, and host buffering. The client-side
// orchestration here mirrors public/js/player.js; the decision logic is
// the real shared code from public/js/sync-core.js.
//
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { RoomStore } = require('../lib/rooms');
const { ClockSync, expectedPosition, FollowController, startLeadMs } = require('../public/js/sync-core');

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// A fake <video>: advances at playbackRate while playing; a seek freezes it
// and then lands exactly on the target; can be stalled. A short jump stays
// inside already-buffered data and is nearly instant; a long one costs
// `seekCostMs` (fetching new data).
class FakeVideo {
  constructor(seekCostMs) { this.t = 0; this.paused = true; this.rate = 1; this.seeking = false; this.stalledUntil = 0; this.seekCostMs = seekCostMs; this.bufferedSeekMs = 60; this.duration = 6000; }
  step(dtMs, now) {
    if (this.seeking && now >= this.seekDoneAt) { this.seeking = false; this.t = this.seekTarget; if (this.onSeeked) this.onSeeked(now); }
    if (!this.paused && !this.seeking && now >= this.stalledUntil) this.t += (dtMs / 1000) * this.rate;
  }
  seek(target, now) { this.seeking = true; this.seekTarget = target; this.seekDoneAt = now + (Math.abs(target - this.t) < 20 ? this.bufferedSeekMs : this.seekCostMs); }
}

function simulate({ seed = 1, hostSkewMs = 0, guestSkewMs = 0, latencyMs = 80, jitterMs = 40, guestSeekCostMs = 900, synchronizedStart = true, script, durationMs = 90_000 }) {
  const rand = rng(seed);
  let T = 0; // true time
  const quiet = { log() {}, warn() {}, error() {} };
  const store = new RoomStore({ now: () => T, log: quiet });
  const room = store.create('movie');

  const queue = [];
  const send = (fn) => queue.push({ at: T + latencyMs + rand() * jitterMs, fn });

  const host = { video: new FakeVideo(150), clock: new ClockSync({ now: () => T + hostSkewMs }), seq: 0, startAt: null, wasStalled: false };
  const guest = { video: new FakeVideo(guestSeekCostMs), clock: new ClockSync({ now: () => T + guestSkewMs }), state: null, ctl: new FollowController(), pendingSeekAt: null, seeks: [] };

  // Guest records how long its own seeks really take, like player.js does.
  guest.video.onSeeked = (now) => { if (guest.pendingSeekAt !== null) { guest.ctl.seekCompleted(now, (now - guest.pendingSeekAt) / 1000); guest.pendingSeekAt = null; } };

  const ping = (c) => { const t0 = c.clock.now(); send(() => { const s = T; send(() => c.clock.addSample(t0, s, c.clock.now())); }); };
  const broadcastToGuest = (state) => send(() => { guest.state = state; });

  // Host user actions (mirrors player.js: act locally, then tell the server).
  // A play from pause is a synchronized start: both begin at `startAt`.
  const hostControl = (action, position) => {
    const v = host.video;
    let startAt;
    if (action === 'play' && synchronizedStart) {
      // Both legs (host→server, server→guest) are slow in the simulation.
      startAt = host.clock.serverNow() + startLeadMs(4 * (latencyMs + jitterMs / 2));
      host.startAt = startAt; // the host's own player waits until then
    } else if (action === 'play') v.paused = false;
    if (action === 'pause') { v.paused = true; host.startAt = null; }
    if (action === 'seek') { v.t = position; }
    const playing = action === 'play' ? true : action === 'pause' ? false : (!v.paused || host.startAt !== null);
    const msg = { action, position: v.t, playing, sentAt: host.clock.serverNow(), startAt };
    send(() => { const r = store.applyControl(room, 'host', msg); if (r.ok) { send(() => { host.seq = r.state.seq; }); broadcastToGuest(r.state); } });
  };
  const hostReport = () => {
    const v = host.video;
    if (host.startAt !== null) return; // not playing yet (waiting for the synchronized start)
    const stalled = !v.paused && T < v.stalledUntil;
    const msg = { position: v.t, playing: !v.paused, stalled, seq: host.seq, sentAt: host.clock.serverNow() };
    send(() => { const r = store.applyReport(room, msg); if (r.accepted) broadcastToGuest(r.state); });
  };

  // Mirrors guestTick() in player.js, including the pre-play alignment and
  // waiting for a synchronized start.
  const guestTick = () => {
    if (!guest.state || !guest.clock.isReady()) return;
    const v = guest.video;
    const serverNow = guest.clock.serverNow();
    const exp = expectedPosition(guest.state, serverNow, v.duration);
    const waitingStart = guest.state.startAt && serverNow < guest.state.startAt;
    const wantPlaying = guest.state.playing && !guest.state.stalled && !waitingStart;
    if (wantPlaying && v.paused) {
      const gap = exp - v.t;
      if (Math.abs(gap) > 0.12 && Math.abs(gap) < 30 && !v.seeking) { v.seek(exp + Math.min(guest.ctl.seekCost, 0.5) * 0.3, T); guest.seeks.push(T); }
      v.paused = false;
      return;
    }
    if (!wantPlaying && !v.paused) v.paused = true;
    const plan = guest.ctl.plan({ drift: v.t - exp, expected: exp, playing: wantPlaying, seeking: v.seeking, bufferedAhead: 30, nowMs: T });
    if (plan.kind === 'seek') { v.seek(plan.target, T); guest.pendingSeekAt = wantPlaying ? T : null; v.rate = 1; guest.seeks.push(T); }
    else if (plan.kind === 'rate') v.rate = plan.rate;
  };

  for (let i = 0; i < 6; i++) { queue.push({ at: i * 150, fn: () => ping(host) }); queue.push({ at: i * 150, fn: () => ping(guest) }); }
  for (const step of script) queue.push({ at: step.at, fn: () => step.do({ hostControl, host, T: () => T }) });

  const samples = [];
  const STEP = 10;
  for (T = 0; T <= durationMs; T += STEP) {
    queue.sort((a, b) => a.at - b.at);
    while (queue.length && queue[0].at <= T) queue.shift().fn();
    // Host's own synchronized start, and immediate reports on stall changes (as player.js does).
    if (host.startAt !== null && host.clock.serverNow() >= host.startAt) { host.startAt = null; host.video.paused = false; }
    const longStall = !host.video.paused && host.video.stalledUntil - T > 0 && (host.stallBegan !== undefined && T - host.stallBegan >= 1200);
    if (!host.video.paused && T < host.video.stalledUntil && host.stallBegan === undefined) host.stallBegan = T;
    if (T >= host.video.stalledUntil && host.stallBegan !== undefined) { host.stallBegan = undefined; if (host.wasStalled) { host.wasStalled = false; hostReport(); } }
    if (longStall && !host.wasStalled) { host.wasStalled = true; hostReport(); }
    // Guest's precise start timer for a synchronized start.
    if (guest.state && guest.state.startAt && guest.video.paused && guest.clock.serverNow() >= guest.state.startAt) guestTick();
    host.video.step(STEP, T);
    guest.video.step(STEP, T);
    if (T % 2000 === 0) hostReport();
    if (T % 15000 === 0 && T > 0) { ping(host); ping(guest); }
    if (T % 250 === 0) guestTick();
    if (T % 100 === 0) samples.push({ T, gap: guest.video.t - host.video.t, hostT: host.video.t });
  }
  samples.guestSeeks = guest.seeks;
  return samples;
}

function maxGapBetween(samples, from, to) {
  return samples.filter((s) => s.T >= from && s.T <= to).reduce((m, s) => Math.max(m, Math.abs(s.gap)), 0);
}

const scenario = [
  { at: 1500, do: ({ hostControl }) => hostControl('play') },
  { at: 20_000, do: ({ hostControl }) => hostControl('seek', 1500) },   // jump forward 25 min
  { at: 35_000, do: ({ hostControl }) => hostControl('seek', 900) },    // jump back
  { at: 36_000, do: ({ hostControl }) => hostControl('seek', 1200) },   // rapid second seek
  { at: 50_000, do: ({ hostControl }) => hostControl('pause') },
  { at: 58_000, do: ({ hostControl }) => hostControl('seek', 300) },    // seek while paused
  { at: 62_000, do: ({ hostControl }) => hostControl('play') },
];

test('stays tightly in sync with large clock skew, jitter and slow guest seeks', () => {
  const s = simulate({ hostSkewMs: -4200, guestSkewMs: 7300, guestSeekCostMs: 1200, script: scenario });
  // Steady playback segments, after a settling window following each action.
  assert.ok(maxGapBetween(s, 8000, 19_900) < 0.15, `pre-seek gap ${maxGapBetween(s, 8000, 19_900)}`);
  assert.ok(maxGapBetween(s, 28_000, 34_900) < 0.15, `after forward seek ${maxGapBetween(s, 28_000, 34_900)}`);
  assert.ok(maxGapBetween(s, 43_000, 49_900) < 0.15, `after back+forward seeks ${maxGapBetween(s, 43_000, 49_900)}`);
  assert.ok(maxGapBetween(s, 52_000, 57_900) < 0.3, `paused gap ${maxGapBetween(s, 52_000, 57_900)}`);
  assert.ok(maxGapBetween(s, 60_000, 61_900) < 0.3, `paused after seek ${maxGapBetween(s, 60_000, 61_900)}`);
  assert.ok(maxGapBetween(s, 69_000, 90_000) < 0.15, `after resume ${maxGapBetween(s, 69_000, 90_000)}`);
});

test('the host is never moved by the sync system (no self-correction)', () => {
  const s = simulate({ hostSkewMs: 9000, guestSkewMs: -9000, script: scenario });
  // Between host actions, the host's own timeline must advance smoothly at 1x.
  const seg = s.filter((x) => x.T >= 21_000 && x.T <= 34_000);
  for (let i = 1; i < seg.length; i++) {
    const dt = (seg[i].T - seg[i - 1].T) / 1000;
    assert.ok(Math.abs(seg[i].hostT - seg[i - 1].hostT - dt) < 1e-6, 'host timeline was disturbed');
  }
});

test('host buffering pauses the guest instead of letting it run ahead', () => {
  const s = simulate({
    script: [
      { at: 1500, do: ({ hostControl }) => hostControl('play') },
      { at: 15_000, do: ({ host, T }) => { host.video.stalledUntil = T() + 8000; } }, // host stalls 8s
    ],
    durationMs: 40_000,
  });
  // During the stall the guest may drift up to ~one report interval, then waits.
  assert.ok(maxGapBetween(s, 15_000, 23_000) < 2.6, `during stall ${maxGapBetween(s, 15_000, 23_000)}`);
  assert.ok(maxGapBetween(s, 30_000, 40_000) < 0.15, `after stall ${maxGapBetween(s, 30_000, 40_000)}`);
});

test('converges on a very slow connection (300ms latency, 250ms jitter, 2.5s seeks)', () => {
  const s = simulate({ seed: 7, latencyMs: 300, jitterMs: 250, guestSeekCostMs: 2500, guestSkewMs: 3100, script: scenario });
  // The very first seek can't know the cost yet and lands short. Because
  // seeks here freeze the picture for 2.5 s, the guest must NOT freeze a
  // second time; it closes the gap by playing slightly faster (spec 8.6).
  const extraSeeks = s.guestSeeks.filter((t) => t > 24_500 && t < 34_900);
  assert.equal(extraSeeks.length, 0, `extra seeks after the first: ${extraSeeks}`);
  const g = (t) => Math.abs(s.find((x) => x.T === t).gap);
  assert.ok(g(34_000) < g(26_000), 'gap shrinks smoothly');
  // Once the cost is known, later seeks land accurately.
  assert.ok(maxGapBetween(s, 45_000, 49_900) < 0.25, `slow link after learned seeks ${maxGapBetween(s, 45_000, 49_900)}`);
  assert.ok(maxGapBetween(s, 75_000, 90_000) < 0.25, `slow link steady ${maxGapBetween(s, 75_000, 90_000)}`);
});

test('synchronized start: both begin together, no catch-up afterwards', () => {
  for (const [lat, jit] of [[80, 40], [300, 250]]) {
    const s = simulate({ latencyMs: lat, jitterMs: jit, guestSkewMs: -5000, script: [
      { at: 1500, do: ({ hostControl }) => hostControl('play') },
      { at: 12_000, do: ({ hostControl }) => hostControl('pause') },
      { at: 15_000, do: ({ hostControl }) => hostControl('play') },
    ], durationMs: 25_000 });
    const limit = lat > 100 ? 0.12 : 0.06;
    assert.ok(maxGapBetween(s, 2600, 6000) < limit, `${lat}ms: right after first start ${maxGapBetween(s, 2600, 6000)}`);
    assert.ok(maxGapBetween(s, 16_200, 20_000) < limit, `${lat}ms: right after resume ${maxGapBetween(s, 16_200, 20_000)}`);
  }
});

test('without synchronized start the guest starts late (shows what the feature fixes)', () => {
  const s = simulate({ latencyMs: 300, jitterMs: 250, synchronizedStart: false, script: [
    { at: 1500, do: ({ hostControl }) => hostControl('play') },
  ], durationMs: 8000 });
  const sync = simulate({ latencyMs: 300, jitterMs: 250, script: [
    { at: 1500, do: ({ hostControl }) => hostControl('play') },
  ], durationMs: 8000 });
  assert.ok(maxGapBetween(sync, 2600, 4000) < maxGapBetween(s, 1600, 4000), 'synchronized start is tighter');
});
