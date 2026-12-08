// lib/responsiveness.js — how quickly the server answers (D-164). Everything
// (pages, buttons, sync) waits behind the main thread; this measures its
// pauses, shows them on the Status page and names what was running when one
// is long (reported: the site was slow while a heavy job ran on it).
const { monitorEventLoopDelay } = require('perf_hooks');

class Responsiveness {
  constructor({ log = console, whatsRunning = () => '', intervalMs = 10000, warnMs = 500, now = Date.now } = {}) {
    Object.assign(this, { log, whatsRunning, warnMs, now });
    this.h = monitorEventLoopDelay({ resolution: 20 });
    this.h.enable();
    this.windows = []; this.lastWarn = 0; this.startedAt = now();
    this.timer = setInterval(() => this.sample(), intervalMs);
    if (this.timer.unref) this.timer.unref();
  }
  sample() {
    const max = this.h.max / 1e6; const p99 = this.h.percentile(99) / 1e6;
    this.h.reset();
    // The first minute is start-up (big pieces load once): named as such.
    const running = this.whatsRunning() || (this.now() - this.startedAt < 60000 ? 'starting up' : '');
    this.windows.push({ at: this.now(), max, p99, running });
    if (this.windows.length > 60) this.windows.shift(); // 10 minutes
    if (max > this.warnMs && running !== 'starting up' && this.now() - this.lastWarn > 60000) {
      this.lastWarn = this.now();
      this.log.warn(`[server] the server paused for ${Math.round(max)} ms${running ? ` while ${running}` : ''}: pages and buttons wait meanwhile`);
    }
  }
  // The longest pause in the last 10 minutes (and what was running then).
  summary() {
    if (!this.windows.length) return null;
    const worst = this.windows.reduce((a, b) => (b.max > a.max ? b : a));
    return { worstMs: Math.round(worst.max), running: worst.running, at: worst.at, typicalMs: Math.round(Math.max(...this.windows.map((w) => w.p99))) };
  }
  stop() { clearInterval(this.timer); this.h.disable(); }
}

module.exports = { Responsiveness };
