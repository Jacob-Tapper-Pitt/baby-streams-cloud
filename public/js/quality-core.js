// public/js/quality-core.js — adaptive quality for library streams
// (spec 7.8). Jellyfin's live transcodes produce one quality per session,
// so the player runs this controller over a fixed ladder and restarts its
// own stream at a new ceiling when the connection calls for it. Pure logic:
// the same code runs in the browser and in tests/quality.test.js.
//
//   Down quickly: buffer < 15 s and throughput < 1.3 × the current level
//                 for 10 s in a row.
//   Up slowly:    buffer > 45 s and throughput > 2 × the next level
//                 for 60 s in a row.
//   Never two changes within 30 s. A quality the viewer picked by hand
//   disables changes until they choose Auto again.
//   Start: from the last session's measured throughput; one step lower
//   during the Beijing evening peak (20:00–23:00).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QualityCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Video bitrate per level (audio is ~128 kbps on top).
  // One level per resolution, like YouTube's menu (D-66).
  const LADDER = [
    { id: 'L1', label: '360p', height: 360, kbps: 800 },
    { id: 'L2', label: '480p', height: 480, kbps: 1400 },
    { id: 'L3', label: '720p', height: 720, kbps: 3000 },
    // Jellyfin picks the output size from the bitrate: at ~5 Mbps a HEVC
    // source comes out at 720p, so "1080p" wasn't (reported) (D-93).
    { id: 'L4', label: '1080p', height: 1080, kbps: 9000 },
  ];
  const AUDIO_KBPS = 128;

  const DEFAULTS = {
    downBuffer: 15, downFactor: 1.3, downHoldMs: 10_000,
    upBuffer: 45, upFactor: 2, upHoldMs: 60_000,
    minGapMs: 30_000,
    peakStartHour: 20, peakEndHour: 23, // Beijing time
  };

  // Levels this viewer may use under the server's ceiling (kbps).
  // ...and never above the source: a 720p file offers 720p and below.
  function ladderFor(maxKbps, sourceHeight) {
    const out = LADDER.filter((l) => l.kbps + AUDIO_KBPS <= maxKbps && (!sourceHeight || l.height <= sourceHeight + 8));
    return out.length ? out : [LADDER[0]];
  }

  function beijingHour(nowMs) {
    return new Date(nowMs + 8 * 3600 * 1000).getUTCHours();
  }

  // Starting level index from a remembered throughput (kbps), or the
  // second level when nothing is known.
  // Is this device set to China's time zone? The evening rule is about the
  // China–Cloudflare link, not about the clock in Beijing (reported: Auto
  // started at 480p for a viewer in the US during Beijing's evening).
  function inChinaTime() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (/^Asia\/(Shanghai|Chongqing|Harbin|Urumqi|Kashgar)$/.test(tz)) return true;
      return !tz && new Date().getTimezoneOffset() === -480;
    } catch { return false; }
  }

  function startLevel(ladder, { throughputKbps = null, nowMs = Date.now(), config = DEFAULTS, inChina = true } = {}) {
    let i;
    if (Number.isFinite(throughputKbps) && throughputKbps > 0) {
      // The highest level with comfortable headroom (1.5×).
      i = 0;
      for (let k = 0; k < ladder.length; k++) if ((ladder[k].kbps + AUDIO_KBPS) * 1.5 <= throughputKbps) i = k;
    } else {
      // Nothing measured yet: 720p, like YouTube's usual start.
      const hd = ladder.findIndex((l) => l.height === 720);
      i = hd >= 0 ? hd : ladder.length - 1;
    }
    const h = beijingHour(nowMs);
    if (inChina && h >= config.peakStartHour && h < config.peakEndHour) i = Math.max(0, i - 1);
    return i;
  }

  // Throughput estimate: a fast and a slow moving average of segment
  // download rates; the lower of the two is used (react to drops, ignore
  // one-off spikes — like hls.js's own estimator, with an asymmetric fast one).
  function Throughput() { this.fast = null; this.slow = null; this.samples = 0; }
  Throughput.prototype.add = function (bytes, ms) {
    if (!(bytes > 16 * 1024) || !(ms > 0)) return; // tiny segments say nothing about bandwidth
    const kbps = (bytes * 8) / ms; // bits per ms = kbps
    const mix = (prev, x, a) => (prev === null ? x : prev + a * (x - prev));
    // The fast average falls quickly and rises cautiously, so a drop shows
    // within a few segments even right after a one-off spike.
    this.fast = mix(this.fast, kbps, this.fast !== null && kbps < this.fast ? 0.7 : 0.3);
    this.slow = mix(this.slow, kbps, 0.15);
    this.samples++;
  };
  Throughput.prototype.estimate = function () {
    if (this.samples < 2) return null;
    return Math.min(this.fast, this.slow);
  };

  function Controller(ladder, { level = 0, config = {} } = {}) {
    this.ladder = ladder;
    this.level = Math.max(0, Math.min(level, ladder.length - 1));
    this.c = Object.assign({}, DEFAULTS, config);
    this.lastChangeAt = -Infinity;
    this.downSince = null;
    this.upSince = null;
    this.fixed = false;
  }

  // Call about once a second. Returns a new level index to switch to, or null.
  Controller.prototype.tick = function ({ nowMs, bufferAhead, throughputKbps }) {
    const c = this.c;
    if (this.fixed || !Number.isFinite(throughputKbps) || !Number.isFinite(bufferAhead)) { this.downSince = this.upSince = null; return null; }
    const cur = this.ladder[this.level];
    const next = this.ladder[this.level + 1];
    const wantDown = this.level > 0 && bufferAhead < c.downBuffer && throughputKbps < (cur.kbps + AUDIO_KBPS) * c.downFactor;
    const wantUp = !!next && bufferAhead > c.upBuffer && throughputKbps > (next.kbps + AUDIO_KBPS) * c.upFactor;
    this.downSince = wantDown ? (this.downSince === null ? nowMs : this.downSince) : null;
    this.upSince = wantUp ? (this.upSince === null ? nowMs : this.upSince) : null;
    if (nowMs - this.lastChangeAt < c.minGapMs) return null;
    if (wantDown && nowMs - this.downSince >= c.downHoldMs) {
      // Step to the highest level the measured throughput can carry.
      let to = 0;
      for (let k = this.level - 1; k >= 0; k--) if ((this.ladder[k].kbps + AUDIO_KBPS) * c.downFactor <= throughputKbps) { to = k; break; }
      return this._change(to, nowMs);
    }
    if (wantUp && nowMs - this.upSince >= c.upHoldMs) return this._change(this.level + 1, nowMs);
    return null;
  };
  Controller.prototype._change = function (to, nowMs) {
    if (to === this.level) return null;
    this.level = to;
    this.lastChangeAt = nowMs;
    this.downSince = this.upSince = null;
    return to;
  };
  // The viewer picked a level by hand (or Auto again, with null).
  Controller.prototype.setFixed = function (levelOrNull, nowMs) {
    if (levelOrNull === null) { this.fixed = false; return; }
    this.fixed = true;
    this.level = Math.max(0, Math.min(levelOrNull, this.ladder.length - 1));
    this.lastChangeAt = nowMs;
  };

  return { inChinaTime: inChinaTime, LADDER: LADDER, AUDIO_KBPS: AUDIO_KBPS, DEFAULTS: DEFAULTS, ladderFor: ladderFor, startLevel: startLevel, beijingHour: beijingHour, Throughput: Throughput, Controller: Controller };
}));
