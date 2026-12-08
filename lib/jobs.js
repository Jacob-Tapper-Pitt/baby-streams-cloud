// lib/jobs.js — background jobs (RFC 0001): kept in bs-app, done by the
// worker service, which takes them from SQS.
//
//   TITLE#<titleKey> / JOB#<id>   { kind, state, stage, progress, label, tenantId,
//                                   roomId, priority, payload, log, result, error, … }
//
// Two queues: "high" (what a room is watching now, priority ≤ 2) and "low"
// (the next episode, anything that can wait). The worker reports back to core
// (POST /internal/jobs/:id), which is the only writer of the table: it keeps
// the job's state, and turns results into subtitle tracks. Kinds:
//   translate   a track's lines, by our own model (Amazon Translate when it can't)
//   transcribe  an upload's speech → subtitles, by Amazon Transcribe
//   voice       a voice message's words, by Amazon Transcribe
// (The upload pipeline's "probe" messages come from Step Functions, not here.)
//
// Cancelling marks a job; the worker sees it at its next report and stops.
const crypto = require('crypto');

const ACTIVE = new Set(['queued', 'running']);
const DONE = new Set(['done', 'failed', 'cancelled']);
const MAX_LOG = 300;

class Jobs {
  constructor({ table, sqs = null, queues = {}, now = Date.now, log = console, onChange = () => {} }) {
    this.table = table; this.sqs = sqs; this.queues = queues;
    this.now = now; this.log = log; this.onChange = onChange;
    this.where = new Map();   // id -> titleKey
    this.waiters = new Map(); // id -> [resolve]
    for (const pk of this.table.partitions('TITLE#')) for (const it of this.table.query(pk, 'JOB#')) this.where.set(it.SK.slice(4), pk.slice(6));
  }

  _put(job) {
    const { id, titleKey, ...rest } = job;
    this.table.put({ PK: `TITLE#${titleKey}`, SK: `JOB#${id}`, ...rest });
    this.where.set(id, titleKey);
  }
  get(id) {
    const titleKey = this.where.get(String(id));
    const it = titleKey && this.table.get(`TITLE#${titleKey}`, `JOB#${id}`);
    if (!it) return null;
    const { PK, SK, ...rest } = it;
    return { id: SK.slice(4), titleKey: PK.slice(6), ...rest };
  }
  _all() {
    const out = [];
    for (const [id] of this.where) { const j = this.get(id); if (j) out.push(j); }
    return out;
  }

  // Returns the job (an active one of the same kind for the same thing, if there is one).
  async enqueue({ kind, titleKey, tenantId = null, label = '', roomId = null, priority = 3, payload = {}, dedupe = '' }) {
    const same = this._all().find((j) => j.kind === kind && j.titleKey === titleKey && (j.dedupe || '') === dedupe && ACTIVE.has(j.state));
    if (same) return same;
    const now = this.now();
    const job = { id: `j-${crypto.randomBytes(6).toString('hex')}`, kind, titleKey, tenantId, label: String(label).slice(0, 120), roomId, priority, dedupe, state: 'queued', stage: 'queued', progress: null, payload, createdAt: now, updatedAt: now, log: [{ at: now, text: 'queued' }] };
    const url = priority <= 2 ? this.queues.high : this.queues.low;
    if (!this.sqs || !url) {
      Object.assign(job, { state: 'failed', stage: 'failed', error: 'background jobs aren’t set up here', endedAt: now });
      this._put(job); this.onChange(job);
      return job;
    }
    this._put(job);
    try {
      await this.sqs.send(url, { jobId: job.id, kind, titleKey, tenantId, ...payload });
    } catch (err) {
      return this.update(job.id, { state: 'failed', error: `could not queue it (${err.name || 'error'})` });
    }
    this.onChange(job);
    return job;
  }

  update(id, fields = {}) {
    const job = this.get(id);
    if (!job) return null;
    if (DONE.has(job.state) && fields.state && fields.state !== job.state) return job; // finished stays finished
    const now = this.now();
    const next = { ...job, ...fields, updatedAt: now };
    if (fields.state === 'running' && !job.startedAt) next.startedAt = now;
    if (fields.state && DONE.has(fields.state)) { next.endedAt = now; next.stage = fields.state; next.log = [...(job.log || []), { at: now, text: fields.error ? `${fields.state}: ${String(fields.error).slice(0, 280)}` : fields.state }].slice(-MAX_LOG); }
    if (fields.stage && fields.stage !== job.stage) next.log = [...(job.log || []), { at: now, text: String(fields.stage).slice(0, 300) }].slice(-MAX_LOG);
    if (fields.note) { next.log = [...(next.log || []), { at: now, text: String(fields.note).slice(0, 300) }].slice(-MAX_LOG); delete next.note; }
    this._put(next);
    this.onChange(next);
    if (DONE.has(next.state)) { for (const w of this.waiters.get(id) || []) w(next); this.waiters.delete(id); }
    return next;
  }

  cancel(id, tenantId = undefined) {
    const job = this.get(id);
    if (!job || (tenantId !== undefined && job.tenantId !== tenantId)) return { ok: false, error: 'not_found' };
    if (!ACTIVE.has(job.state)) return { ok: false, error: 'not_active' };
    this.update(id, { state: 'cancelled' });
    return { ok: true };
  }

  async retry(id, tenantId = undefined) {
    const job = this.get(id);
    if (!job || (tenantId !== undefined && job.tenantId !== tenantId)) return { ok: false, error: 'not_found' };
    if (ACTIVE.has(job.state)) return { ok: false, error: 'still_running' };
    const again = await this.enqueue({ kind: job.kind, titleKey: job.titleKey, tenantId: job.tenantId, label: job.label, roomId: job.roomId, priority: job.priority, payload: job.payload, dedupe: job.dedupe });
    return { ok: true, id: again.id };
  }

  getLog(id, tenantId = undefined) {
    const job = this.get(id);
    if (!job || (tenantId !== undefined && job.tenantId !== tenantId)) return null;
    return { id: job.id, label: job.label, state: job.state, lines: job.log || [] };
  }

  wait(job) {
    const cur = this.get(job.id);
    if (!cur || DONE.has(cur.state)) return Promise.resolve(cur);
    return new Promise((resolve) => { const l = this.waiters.get(job.id) || []; l.push(resolve); this.waiters.set(job.id, l); });
  }

  // What the status page and title pages show (an owner's jobs only).
  list(tenantId = undefined) {
    const mine = this._all().filter((j) => tenantId === undefined || j.tenantId === tenantId);
    const running = mine.filter((j) => j.state === 'running').sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
    return {
      paused: null,
      running: running[0] || null,
      queued: [...running.slice(1), ...mine.filter((j) => j.state === 'queued')].sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt),
      recent: mine.filter((j) => DONE.has(j.state)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0)).slice(0, 10),
    };
  }
  forTitle(titleKey) { return this._all().filter((j) => j.titleKey === titleKey && ACTIVE.has(j.state)); }
}

module.exports = { Jobs, ACTIVE, DONE };
