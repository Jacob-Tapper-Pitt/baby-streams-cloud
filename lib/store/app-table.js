// lib/store/app-table.js — the bs-app DynamoDB table, mirrored in memory
// (RFC 0001, "Data Model"; docs/CLOUD-PORT.md B3).
//
// The core service is one task, and it holds every bs-app item it uses in
// memory, as the laptop version did with SQLite and its caches:
//
//   - load() at start-up reads the INDEX partition (one item per partition
//     in use), then every partition it lists. /api/health answers 503 until
//     this is done, so the load balancer sends no traffic before it.
//   - Reads (get, query, getValue) are synchronous, from memory. The
//     hundreds of existing call sites stay as they were.
//   - Writes (put, delete, putValue) change memory at once and are written
//     to DynamoDB in the background: repeated writes to an item within
//     FLUSH_MS become one, failures are retried with backoff (and logged as a
//     "Recent problem"), and flush() on SIGTERM writes what's left.
//   - The core service is the only writer, except the upload pipeline's
//     register step (TITLE items), which then asks core to reload(pk).
//
// Values bigger than DynamoDB's 400 KB item limit (a big flashcard deck, a
// drawing gallery) are stored across several items by putValue(): a head
// item and chunks "<SK>#c0001"…, only the chunks that changed rewritten.
//
// Without a dynamo client (the tests), it is a plain in-memory store.

const FLUSH_MS = 250;
const CHUNK_CHARS = 300 * 1024;
const INDEX = 'INDEX';

const partitionOf = (pk) => pk;

class AppTable {
  constructor({ dynamo = null, log = console, flushMs = FLUSH_MS, chunkChars = CHUNK_CHARS } = {}) {
    this.dynamo = dynamo;
    this.log = log;
    this.flushMs = flushMs;
    this.chunkChars = chunkChars;
    this.parts = new Map();       // pk -> Map(sk -> item)
    this.pending = new Map();     // `${pk}\u0000${sk}` -> { op: 'put' | 'delete', pk, sk, item }
    this.indexed = new Set();     // partitions known to have an INDEX entry
    this.timer = null;
    this.flushing = null;
    this.failures = 0;
    this.ready = !dynamo;         // in memory only: nothing to load
    this.writes = 0;              // items written (status page)
  }

  // ---- start-up -------------------------------------------------------------
  async load({ concurrency = 8 } = {}) {
    if (!this.dynamo) { this.ready = true; return { partitions: 0, items: 0 }; }
    const started = Date.now();
    const index = await this.dynamo.query(INDEX, {});
    const pks = index.map((it) => it.SK);
    for (const pk of pks) this.indexed.add(pk);
    let items = 0;
    for (let i = 0; i < pks.length; i += concurrency) {
      const batch = pks.slice(i, i + concurrency);
      const results = await Promise.all(batch.map((pk) => this.dynamo.query(pk, {})));
      batch.forEach((pk, j) => { this._fill(pk, results[j]); items += results[j].length; });
    }
    this.ready = true;
    this.log.log(`[store] Loaded ${items} item(s) in ${pks.length} partition(s) from DynamoDB in ${Date.now() - started} ms`);
    return { partitions: pks.length, items };
  }

  // Someone else wrote this partition (the upload pipeline): read it again.
  async reload(pk) {
    if (!this.dynamo) return;
    const items = await this.dynamo.query(pk, {});
    this.parts.delete(pk);
    this._fill(pk, items);
    if (items.length) this.indexed.add(pk);
  }

  _fill(pk, items) {
    const m = new Map();
    for (const it of items) m.set(it.SK, it);
    this.parts.set(pk, m);
  }

  // ---- reads (synchronous) --------------------------------------------------
  get(pk, sk) {
    const m = this.parts.get(pk);
    const it = m && m.get(sk);
    return it ? it : null;
  }

  // Items of a partition, sorted by SK; with a prefix, only those under it.
  query(pk, prefix = '') {
    const m = this.parts.get(pk);
    if (!m) return [];
    const out = [];
    for (const [sk, it] of m) if (!prefix || sk.startsWith(prefix)) out.push(it);
    return out.sort((a, b) => (a.SK < b.SK ? -1 : a.SK > b.SK ? 1 : 0));
  }

  // The partitions in memory whose key starts with prefix ("ROOM#").
  partitions(prefix = '') {
    return [...this.parts.keys()].filter((pk) => pk.startsWith(prefix) && this.parts.get(pk).size);
  }

  // ---- writes (memory now, DynamoDB soon) -----------------------------------
  put(item) {
    if (!item || typeof item.PK !== 'string' || typeof item.SK !== 'string') throw new Error('an item needs PK and SK');
    const clean = Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined));
    let m = this.parts.get(clean.PK);
    if (!m) { m = new Map(); this.parts.set(clean.PK, m); }
    m.set(clean.SK, clean);
    this._queue('put', clean.PK, clean.SK, clean);
    if (clean.PK !== INDEX && !this.indexed.has(clean.PK)) {
      this.indexed.add(clean.PK);
      this._queue('put', INDEX, clean.PK, { PK: INDEX, SK: clean.PK });
    }
    return clean;
  }

  delete(pk, sk) {
    const m = this.parts.get(pk);
    const had = !!(m && m.delete(sk));
    if (had) this._queue('delete', pk, sk, null);
    return had;
  }

  deletePartition(pk) {
    const m = this.parts.get(pk);
    if (m) for (const sk of [...m.keys()]) this.delete(pk, sk);
    this.parts.delete(pk);
    if (this.indexed.delete(pk)) this._queue('delete', INDEX, pk, null);
  }

  // ---- JSON values of any size ----------------------------------------------
  getValue(pk, sk, fallback = null) {
    const head = this.get(pk, sk);
    if (!head) return fallback;
    try {
      if (typeof head.v === 'string') return JSON.parse(head.v);
      if (Number.isInteger(head.chunks)) {
        let s = '';
        for (let i = 1; i <= head.chunks; i++) {
          const c = this.get(pk, `${sk}#c${String(i).padStart(4, '0')}`);
          if (!c) throw new Error(`chunk ${i} of ${head.chunks} missing`);
          s += c.v;
        }
        return JSON.parse(s);
      }
    } catch (err) {
      this.log.warn(`[store] ${pk} ${sk} could not be read (${err.message}); using the default`);
    }
    return fallback;
  }

  putValue(pk, sk, value, extra = {}) {
    const json = JSON.stringify(value === undefined ? null : value);
    const prev = this.get(pk, sk);
    const prevChunks = prev && Number.isInteger(prev.chunks) ? prev.chunks : 0;
    if (json.length <= this.chunkChars) {
      if (!(prev && prev.v === json && !prevChunks)) this.put({ ...extra, PK: pk, SK: sk, v: json });
      for (let i = 1; i <= prevChunks; i++) this.delete(pk, `${sk}#c${String(i).padStart(4, '0')}`);
      return;
    }
    const n = Math.ceil(json.length / this.chunkChars);
    for (let i = 1; i <= n; i++) {
      const csk = `${sk}#c${String(i).padStart(4, '0')}`;
      const part = json.slice((i - 1) * this.chunkChars, i * this.chunkChars);
      const cur = this.get(pk, csk);
      if (!cur || cur.v !== part) this.put({ PK: pk, SK: csk, v: part });
    }
    for (let i = n + 1; i <= prevChunks; i++) this.delete(pk, `${sk}#c${String(i).padStart(4, '0')}`);
    if (!(prev && prev.chunks === n && prev.v === undefined)) this.put({ ...extra, PK: pk, SK: sk, chunks: n });
  }

  // ---- the background writer ------------------------------------------------
  _queue(op, pk, sk, item) {
    if (!this.dynamo) return;
    this.pending.set(`${pk}\u0000${sk}`, { op, pk, sk, item });
    if (!this.timer) {
      this.timer = setTimeout(() => { this.timer = null; this._drain().catch(() => {}); }, this.flushMs);
      if (this.timer.unref) this.timer.unref();
    }
  }

  async _drain() {
    if (this.flushing) return this.flushing;
    if (!this.pending.size) return null;
    const batch = [...this.pending.values()];
    this.pending.clear();
    this.flushing = (async () => {
      try {
        await this.dynamo.batchWrite({
          puts: batch.filter((b) => b.op === 'put').map((b) => b.item),
          deletes: batch.filter((b) => b.op === 'delete').map((b) => [b.pk, b.sk]),
        });
        this.writes += batch.length;
        this.failures = 0;
      } catch (err) {
        // Put them back, unless something newer was written meanwhile.
        for (const b of batch) { const k = `${b.pk}\u0000${b.sk}`; if (!this.pending.has(k)) this.pending.set(k, b); }
        this.failures += 1;
        this.log.error(`[store] Could not write ${batch.length} item(s) to DynamoDB (${err.name || 'error'}: ${err.message}); retrying`);
      } finally { this.flushing = null; }
      if (this.pending.size && !this.timer) {
        const wait = this.failures ? Math.min(30000, this.flushMs * 2 ** Math.min(this.failures, 7)) : this.flushMs;
        this.timer = setTimeout(() => { this.timer = null; this._drain().catch(() => {}); }, wait);
        if (this.timer.unref) this.timer.unref();
      }
    })();
    return this.flushing;
  }

  // Everything written (SIGTERM; the tests).
  async flush({ timeoutMs = 20000 } = {}) {
    if (!this.dynamo) return true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const until = Date.now() + timeoutMs;
    while ((this.pending.size || this.flushing) && Date.now() < until) {
      await (this.flushing || this._drain());
      if (this.pending.size && this.failures) await new Promise((r) => setTimeout(r, 200));
    }
    return !this.pending.size;
  }

  stats() { return { ready: this.ready, partitions: this.parts.size, pending: this.pending.size, failures: this.failures, writes: this.writes }; }
}

// The rooms' key–value names ("playlog:ROOMID", "learncards:ROOMID:host")
// → items under the room's partition; anything else under "KV".
function kvLocation(key) {
  const m = /^([a-z0-9]+):([A-Z2-9]{6})(?::([a-z0-9]+))?$/.exec(String(key));
  if (m) return { pk: `ROOM#${m[2]}`, sk: `KV#${m[1]}${m[3] ? `#${m[3]}` : ''}` };
  return { pk: 'KV', sk: String(key) };
}

module.exports = { AppTable, kvLocation, INDEX, partitionOf };
