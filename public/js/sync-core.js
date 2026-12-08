// public/js/sync-core.js
//
// Pure sync math shared by the browser player and the Node test suite.
// No DOM, no sockets — just numbers in, decisions out.
//
//   ClockSync          estimates the server's clock from ping round-trips,
//                      so device clock skew never becomes a position error.
//   expectedPosition   where the shared playback should be right now.
//   FollowController   the guest's correction policy: leave small jitter
//                      alone, nudge playbackRate for small drift, and only
//                      seek for large drift — leading the seek by how long
//                      seeks have actually been taking on this connection.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SyncCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  // NTP-style offset estimation. For a ping sent at local t0, answered with
  // server time s, and received at local t1:
  //   offset ≈ s - (t0 + t1) / 2      (server = local + offset)
  // The estimate is only as good as the round trip is symmetric, so we keep
  // a window of recent samples and trust the one with the smallest RTT.
  // The window slides, so slow clock drift (WSL2 is notorious for it) is
  // tracked rather than locked in at the first measurement.
  function ClockSync(opts) {
    opts = opts || {};
    this.now = opts.now || function () { return Date.now(); };
    this.windowSize = opts.windowSize || 12;
    this.samples = [];
    this.offset = 0;
    this.rtt = Infinity;
    this.rejectedInARow = 0;
  }
  ClockSync.prototype.addSample = function (t0, serverTime, t1) {
    if (!(t1 >= t0) || !Number.isFinite(serverTime)) return false;
    var rtt = t1 - t0;
    if (rtt > 10000) return false; // useless sample
    // One congested round trip shouldn't push a good sample out of the
    // window (spec 8.4). But never reject more than 3 in a row: if the link
    // has genuinely become slower, the window must still refresh.
    if (this.samples.length >= 4 && rtt > 3 * this.rtt && this.rejectedInARow < 3) {
      this.rejectedInARow++;
      return false;
    }
    this.rejectedInARow = 0;
    this.samples.push({ offset: serverTime - (t0 + t1) / 2, rtt: rtt });
    if (this.samples.length > this.windowSize) this.samples.shift();
    var best = this.samples[0];
    for (var i = 1; i < this.samples.length; i++) if (this.samples[i].rtt < best.rtt) best = this.samples[i];
    this.offset = best.offset;
    this.rtt = best.rtt;
    return true;
  };
  // Spread of offsets in the window: a rough "how much to trust this" figure.
  ClockSync.prototype.spread = function () {
    if (this.samples.length < 2) return Infinity;
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < this.samples.length; i++) { lo = Math.min(lo, this.samples[i].offset); hi = Math.max(hi, this.samples[i].offset); }
    return hi - lo;
  };
  ClockSync.prototype.isReady = function () { return this.samples.length > 0; };
  ClockSync.prototype.serverNow = function () { return this.now() + this.offset; };
  ClockSync.prototype.reset = function () { this.samples = []; this.offset = 0; this.rtt = Infinity; this.rejectedInARow = 0; };

  // Where the shared timeline is at server time `serverNow`. `stalled`
  // (the host is buffering) freezes extrapolation so nobody runs ahead.
  // `startAt` (a synchronized start, spec 8.12.2) holds the position until
  // that moment, then advances from it.
  function expectedPosition(state, serverNow, duration) {
    if (!state) return 0;
    var pos = state.position;
    if (state.playing && !state.stalled && !state.hold) {
      var from = state.startAt ? Math.max(state.updatedAt, state.startAt) : state.updatedAt;
      pos += Math.max(0, serverNow - from) / 1000;
    }
    if (Number.isFinite(duration) && duration > 0) pos = Math.min(pos, Math.max(0, duration - 0.05));
    return Math.max(0, pos);
  }

  var DEFAULTS = {
    deadband: 0.08,          // s — below this, drift is invisible noise; don't touch anything
    exitBand: 0.04,          // s — once correcting, keep going until drift is this small (hysteresis)
    hardThreshold: 1.25,     // s — minimum gap that justifies a seek (grows with seek cost, below)
    hardThresholdMax: 4,     // s — ...up to this, when seeks are expensive (live transcoding)
    hardThresholdCostFactor: 1.5,
    pausedThreshold: 0.1,    // s — when paused, positions should simply match (a paused seek is cheap)
    gain: 0.4,               // rate change per second of drift (proportional controller)
    maxRateDelta: 0.1,       // never play faster/slower than ±10% (pitch is preserved, so it just sounds slightly brisk)
    minBufferForSpeedup: 2.5,// s — don't speed up into a buffer we'd immediately drain
    seekCooldownMs: 2500,    // after a seek LANDS, give the rate controller this long before seeking again
    bigJump: 8,              // s — drift this large bypasses the cooldown (host jumped)
    initialSeekCost: 0.6,    // s — starting guess for how long a seek takes here
    initialBufferedSeekCost: 0.15, // s — same, for a jump into already-downloaded video
    maxSeekLead: 3,          // s
    refineMin: 0.1,          // s — a cheap jump that landed at least this far off gets one quick correction
    refineWindowMs: 1500,    // ...if it's noticed this soon after the jump landed
  };

  // The guest's correction policy. Stateless apart from hysteresis, the
  // seek cooldown, and a running estimate of seek cost.
  function FollowController(opts) {
    this.cfg = Object.assign({}, DEFAULTS, opts || {});
    this.correcting = false;
    this.lastSeekAt = -Infinity;   // when our last seek LANDED (or was issued, until it lands)
    this.seekCost = this.cfg.initialSeekCost;
    this.seekSamples = 0;
    // Jumps into already-downloaded video don't wait for the network, but
    // they still take time (decoding from the previous keyframe — slow on
    // low-end phones), so they're learned separately and never pollute the
    // network estimate that drives the hard-seek threshold.
    this.bufferedSeekCost = this.cfg.initialBufferedSeekCost;
    this.bufferedSamples = 0;
    // One correcting jump after a cheap jump that missed (see plan()).
    this.refineUntil = -Infinity;
    this.refining = false;
  }

  // Call when a seek we issued has landed and playback is moving again,
  // with how long it took. The cooldown runs from here — measuring it from
  // when the seek was ISSUED would let a slow seek (2–3s on a congested
  // link) finish and immediately trigger another one, freezing twice.
  FollowController.prototype.seekCompleted = function (nowMs, costSeconds, opts) {
    this.lastSeekAt = nowMs;
    // A jump into downloaded video was led by a GUESS of its cost; now the
    // real cost is known, so if it landed noticeably off, plan() may correct
    // it once, right away, instead of slowing down for several seconds.
    // (Found in testing: the first skip-back of a session landed ~0.2 s
    // ahead with the 0.15 s initial guess, and took >5 s to settle.)
    var wasRefine = this.refining;
    this.refining = false;
    this.refineUntil = opts && opts.buffered && !wasRefine ? nowMs + this.cfg.refineWindowMs : -Infinity;
    if (!Number.isFinite(costSeconds) || costSeconds < 0) return;
    if (opts && opts.buffered) {
      var b = clamp(costSeconds, 0.01, 1); // a jump inside downloaded video never legitimately takes longer
      this.bufferedSeekCost = this.bufferedSamples === 0 ? b : this.bufferedSeekCost * 0.5 + b * 0.5;
      this.bufferedSamples++;
      return;
    }
    var c = clamp(costSeconds, 0.05, this.cfg.maxSeekLead);
    // The first real measurement replaces the guess outright; after that,
    // a moving average (seeks on one connection cost similar amounts).
    this.seekCost = this.seekSamples === 0 ? c : this.seekCost * 0.5 + c * 0.5;
    this.seekSamples++;
  };

  // When seeks are expensive (a live transcode restarting over a slow link),
  // a speed nudge is the better tool for longer: the gap that justifies a
  // seek grows with the measured seek cost (spec 8.6).
  FollowController.prototype.hardThreshold = function () {
    var c = this.cfg;
    return clamp(this.seekCost * c.hardThresholdCostFactor, c.hardThreshold, c.hardThresholdMax);
  };

  // Lead for a synchronized start (spec 8.12.2): enough for the play to
  // travel sender → server → other person before the start time, never long
  // enough to feel like a delay. Pass the SUM of both people's round trips:
  // half of each is one leg of that journey.
  function startLeadMs(combinedRttMs) {
    var r = Number.isFinite(combinedRttMs) ? combinedRttMs : 300;
    // 250 ms of margin for jitter: arriving after the start time forces a
    // catch-up jump, which is far less precise than waiting a moment longer.
    return Math.round(clamp(r / 2 + 250, 250, 900));
  }

  // input: { drift (local - expected, s; + means ahead), expected, playing,
  //          seeking, bufferedAhead (s), nowMs }
  // output: { kind: 'none' | 'rate' | 'seek', rate?, target? }
  // Gentle mode (D-97), for Safari and touch devices: there, every speed
  // change hitches the picture (measured on the host's iPhone: 16 speed
  // changes and 12 freezes a minute, none at segment boundaries, while the
  // engine chased ±50 ms of clock noise). It acts on the median of the last
  // readings, leaves gaps under a quarter second alone, corrects with one
  // fixed speed held for seconds, and jumps only for big gaps.
  var GENTLE = { medianWindow: 5, deadband: 0.25, exitBand: 0.06, step: 0.05, minRateHoldMs: 3000, hard: 1.5, ineffectiveMs: 8000 };
  function median(xs) {
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  FollowController.prototype._gentle = function (input) {
    var g = GENTLE;
    var now = input.nowMs;
    this.gWin = this.gWin || [];
    if (this.gRate === undefined) { this.gRate = 1; this.gSince = -Infinity; }
    var reset = () => { this.gWin = []; this.gRate = 1; this.correcting = false; };
    if (!input.playing || input.seeking) { reset(); return null; } // the usual paused / seeking rules
    // A huge gap (the host jumped): at once, unfiltered.
    if (Math.abs(input.drift) >= this.cfg.bigJump) { reset(); this.lastSeekAt = now; return { kind: 'seek', target: input.expected + this.seekCost, rate: 1 }; }
    this.gWin.push(input.drift);
    if (this.gWin.length > g.medianWindow) this.gWin.shift();
    var f = median(this.gWin);
    var fa = Math.abs(f);
    var cooledDown = now - this.lastSeekAt > this.cfg.seekCooldownMs;
    // Where did the last jump really land? Some browsers (Safari on iPhone)
    // land at the nearest keyframe before the target, so a jump can't close
    // a gap smaller than that: reported, 10 jumps a minute and the guest
    // still 0.5 s behind after each. If a jump misses, the tolerance widens
    // to just past the miss and the jumping stops (D-117).
    if (this.jumpCheckAt && now >= this.jumpCheckAt && this.gWin.length >= g.medianWindow) {
      this.jumpCheckAt = 0;
      if (fa > 0.3) {
        this.jumpMisses = (this.jumpMisses || 0) + 1;
        this.jumpTol = Math.min(2, Math.max(this.jumpTol || 0.4, fa + 0.25));
      } else this.jumpMisses = 0;
    }
    // A jump's lead: what a jump into already-downloaded video costs, when
    // that's where it lands (it overshot by the network cost before, D-114).
    var lead = input.bufferedAtTarget === true ? this.bufferedSeekCost : this.seekCost;
    if (this.gWin.length >= 3 && fa >= Math.max(g.hard, this.hardThreshold(), this.jumpTol || 0) && cooledDown) {
      reset(); this.lastSeekAt = now; this.jumpCheckAt = now + 2500;
      return { kind: 'seek', target: input.expected + lead, rate: 1 };
    }
    if (input.ready === false) return { kind: 'none', rate: this.gRate };
    if (this.gRate !== 1) {
      var ahead = this.gRate < 1;
      var overshot = (ahead && f < 0) || (!ahead && f > 0);
      if (fa <= g.exitBand || overshot) { this.gRate = 1; this.gSince = now; this.correcting = false; return { kind: 'rate', rate: 1 }; }
      // Some browsers accept a speed and silently ignore it (embedded
      // engines such as WeChat's). If the gap hasn't shrunk after a while,
      // one small jump fixes it instead of drifting forever.
      if (now - this.gSince > g.ineffectiveMs && fa > Math.max(0.3, this.gStartAbs * 0.8)) {
        reset(); this.lastSeekAt = now; this.gSince = now; this.rateIneffective = (this.rateIneffective || 0) + 1;
        return { kind: 'seek', target: input.expected + lead, rate: 1 };
      }
      return { kind: 'rate', rate: this.gRate };
    }
    if (this.gWin.length >= g.medianWindow && fa > g.deadband && now - this.gSince > g.minRateHoldMs) {
      // Where pitch can't be preserved, a smaller step (3%) keeps voices natural.
      var step = this.cfg.pitchPreserved === false ? 0.03 : g.step;
      // Speed changes don't work here, or freeze the picture (D-114): no speed
      // changes at all; one small jump for a gap over 0.4 s, at most every 6 s.
      if ((this.rateIneffective || 0) >= 2) {
        if (fa > (this.jumpTol || 0.4) && now - this.lastSeekAt > 6000) { reset(); this.lastSeekAt = now; this.gSince = now; this.jumpCheckAt = now + 2500; return { kind: 'seek', target: input.expected + lead, rate: 1 }; }
        return { kind: 'rate', rate: 1 };
      }
      this.gStartAbs = fa;
      var r = f > 0 ? 1 - step : 1 + step;
      if (r > 1 && Number.isFinite(input.bufferedAhead) && input.bufferedAhead < this.cfg.minBufferForSpeedup) return { kind: 'rate', rate: 1 };
      this.gRate = r; this.gSince = now; this.correcting = true;
    }
    return { kind: 'rate', rate: this.gRate };
  };

  // Switch modes at runtime (the player learns that a device hitches).
  FollowController.prototype.setGentle = function (on) {
    if (!!this.cfg.gentle === !!on) return;
    this.cfg.gentle = !!on;
    this.gWin = []; this.gRate = 1; this.gSince = -Infinity; this.correcting = false;
  };

  FollowController.prototype.plan = function (input) {
    var c = this.cfg;
    if (c.gentle) { var gp = this._gentle(input); if (gp) return gp; }
    var drift = input.drift;
    var abs = Math.abs(drift);
    var now = input.nowMs;

    if (!input.playing) {
      this.correcting = false;
      if (abs > c.pausedThreshold && !input.seeking && now - this.lastSeekAt > 400) {
        this.lastSeekAt = now;
        return { kind: 'seek', target: input.expected, rate: 1 };
      }
      return { kind: 'none', rate: 1 };
    }

    var cooledDown = now - this.lastSeekAt > c.seekCooldownMs;
    if (abs >= this.hardThreshold() && !input.seeking && (cooledDown || abs >= c.bigJump)) {
      this.correcting = false;
      this.lastSeekAt = now;
      // Lead the target by the expected seek cost: by the time the new
      // position is decoded and playing, the shared timeline has moved on.
      return { kind: 'seek', target: input.expected + this.seekCost, rate: 1 };
    }

    if (input.seeking) return { kind: 'none', rate: 1 };

    // A cheap jump that just landed off target: one immediate correction,
    // led by the cost just measured. Only when the target is downloaded, so
    // the correction is itself near-instant.
    if (now <= this.refineUntil && abs >= c.refineMin && input.bufferedAtTarget === true) {
      this.refineUntil = -Infinity;
      this.refining = true;
      this.correcting = false;
      this.lastSeekAt = now;
      return { kind: 'seek', target: input.expected + this.seekCost, rate: 1, refine: true };
    }

    var band = this.correcting ? c.exitBand : c.deadband;
    if (abs <= band) {
      this.correcting = false;
      return { kind: 'rate', rate: 1 };
    }

    this.correcting = true;
    var rate = 1 - clamp(drift * c.gain, -c.maxRateDelta, c.maxRateDelta);
    if (rate > 1 && Number.isFinite(input.bufferedAhead) && input.bufferedAhead < c.minBufferForSpeedup) {
      rate = 1; // behind but starved of buffer — speeding up would just cause a stall
    }
    return { kind: 'rate', rate: Math.round(rate * 1000) / 1000 };
  };

  return { ClockSync: ClockSync, expectedPosition: expectedPosition, FollowController: FollowController, startLeadMs: startLeadMs, DEFAULTS: DEFAULTS, clamp: clamp };
}));
