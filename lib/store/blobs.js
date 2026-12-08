// lib/store/blobs.js — files in the media bucket (RFC 0001: subs/, voice/,
// photos/, tts/), written in the background like the table's items.
//
//   put(key, body, contentType)  memory now (readable at once), S3 soon
//   get(key)                      → Buffer | null (a queued write is read back)
//   delete(key)
//   flush()                       everything written (SIGTERM; tests)
//
// Without an S3 client (the tests), files are kept in memory.
class BlobStore {
  constructor({ s3 = null, log = console, flushMs = 100 } = {}) {
    this.s3 = s3;
    this.log = log;
    this.flushMs = flushMs;
    this.memory = new Map();   // no S3: the files themselves
    this.pending = new Map();  // key -> { op, body, contentType }
    this.timer = null;
    this.flushing = null;
    this.failures = 0;
  }

  async get(key) {
    const p = this.pending.get(key);
    if (p) return p.op === 'put' ? Buffer.from(p.body) : null;
    if (!this.s3) return this.memory.has(key) ? Buffer.from(this.memory.get(key)) : null;
    return this.s3.getBuffer(key);
  }
  async getText(key) { const b = await this.get(key); return b === null ? null : b.toString('utf8'); }
  async getJson(key, fallback = null) { const t = await this.getText(key); if (t === null) return fallback; try { return JSON.parse(t); } catch { return fallback; } }

  put(key, body, contentType = 'application/octet-stream') {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    if (!this.s3) { this.memory.set(key, buf); return; }
    this.pending.set(key, { op: 'put', body: buf, contentType });
    this._schedule();
  }

  delete(key) {
    if (!this.s3) { this.memory.delete(key); return; }
    this.pending.set(key, { op: 'delete' });
    this._schedule();
  }

  _schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this._drain().catch(() => {}); }, this.failures ? Math.min(30000, this.flushMs * 2 ** Math.min(this.failures, 8)) : this.flushMs);
    if (this.timer.unref) this.timer.unref();
  }

  async _drain() {
    if (this.flushing) return this.flushing;
    if (!this.pending.size) return null;
    const batch = [...this.pending.entries()];
    this.pending.clear();
    this.flushing = (async () => {
      const failed = [];
      await Promise.all(batch.map(async ([key, p]) => {
        try {
          if (p.op === 'put') await this.s3.put(key, p.body, { contentType: p.contentType });
          else await this.s3.delete(key);
        } catch (err) { failed.push([key, p]); this.log.error(`[blobs] Could not ${p.op} ${key} (${err.name || 'error'}: ${err.message}); retrying`); }
      }));
      for (const [key, p] of failed) if (!this.pending.has(key)) this.pending.set(key, p);
      this.failures = failed.length ? this.failures + 1 : 0;
      this.flushing = null;
      if (this.pending.size) this._schedule();
    })();
    return this.flushing;
  }

  async flush({ timeoutMs = 20000 } = {}) {
    if (!this.s3) return true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const until = Date.now() + timeoutMs;
    while ((this.pending.size || this.flushing) && Date.now() < until) {
      await (this.flushing || this._drain());
      if (this.pending.size && this.failures) await new Promise((r) => setTimeout(r, 200));
    }
    return !this.pending.size;
  }
}
module.exports = { BlobStore };
