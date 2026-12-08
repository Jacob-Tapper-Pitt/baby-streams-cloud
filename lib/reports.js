// lib/reports.js — results from the /check diagnostics page (spec 6.10).
// Device facts only (browser, engine support, speeds); never chat or media.


const MAX_PER_ROOM = 10;
const MAX_BYTES = 24 * 1024;
const STATUS = new Set(['ok', 'warn', 'fail', 'skip']);

function sanitizeReport(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
  const items = raw.items.slice(0, 40).map((it) => ({
    id: String(it && it.id || '').slice(0, 40),
    status: STATUS.has(it && it.status) ? it.status : 'skip',
    value: typeof (it && it.value) === 'string' ? it.value.slice(0, 200) : undefined,
  })).filter((it) => it.id);
  const env = raw.env && typeof raw.env === 'object' ? raw.env : {};
  const cleanEnv = {};
  for (const [k, v] of Object.entries(env).slice(0, 40)) {
    if (['string', 'number', 'boolean'].includes(typeof v)) cleanEnv[String(k).slice(0, 40)] = typeof v === 'string' ? v.slice(0, 300) : v;
  }
  const out = { items, env: cleanEnv };
  return JSON.stringify(out).length <= MAX_BYTES ? out : null;
}

class ReportStore {
  // db: lib/db.js Database. legacyFile: the JSON file used before 3.0,
  // imported once and renamed to *.migrated.
  constructor({ table = null, now = Date.now, log = console } = {}) {
    this.table = table; // ROOM#<id> / REPORT#<at>… (null: in memory only)
    this.now = now;
    this.log = log;
    this.byRoom = {};
  }

  _store(report) {
    if (this.table) {
      const pk = `ROOM#${report.roomId}`;
      const sk = `REPORT#${String(report.at).padStart(15, '0')}#${require('crypto').randomBytes(3).toString('hex')}`;
      this.table.put({ PK: pk, SK: sk, role: report.role, at: report.at, items: report.items, env: report.env });
      const all = this.table.query(pk, 'REPORT#');
      for (const old of all.slice(0, Math.max(0, all.length - MAX_PER_ROOM))) this.table.delete(pk, old.SK);
      return;
    }
    const list = (this.byRoom[report.roomId] = this.byRoom[report.roomId] || []);
    list.unshift(report);
    list.length = Math.min(list.length, MAX_PER_ROOM);
  }

  add(roomId, role, raw) {
    const clean = sanitizeReport(raw);
    if (!clean) return null;
    const report = { roomId, role, at: this.now(), ...clean };
    this._store(report);
    return report;
  }

  latest(roomId) {
    if (this.table) {
      const all = this.table.query(`ROOM#${roomId}`, 'REPORT#');
      const r = all[all.length - 1];
      return r ? { roomId, role: r.role, at: r.at, items: r.items || [], env: r.env || {} } : null;
    }
    const list = this.byRoom[roomId];
    return list && list.length ? list[0] : null;
  }
}

module.exports = { ReportStore, sanitizeReport };
