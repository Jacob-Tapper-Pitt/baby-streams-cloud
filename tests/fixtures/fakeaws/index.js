// tests/fixtures/fakeaws — in-memory stand-ins for lib/aws, with exactly the
// same interfaces. Conditions, prefix queries, the byTime index, multipart
// uploads and queue visibility behave as the real services do for the
// calls the app makes. tests/aws-contract.test.js runs the same checks
// against these and (in CI, with AWS_CONTRACT=1) against the real wrappers
// on the local stack.
const crypto = require('crypto');
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function condOk(item, c) {
  if (!c) return true;
  if (c.notExists && item) return false;
  if (c.exists && !item) return false;
  for (const [k, v] of Object.entries(c.equals || {})) if (!item || JSON.stringify(item[k]) !== JSON.stringify(v)) return false;
  for (const [k, v] of Object.entries(c.atLeast || {})) if (!item || !(Number(item[k]) >= v)) return false;
  return true;
}

function fakeDynamo(table = 'table', { file = null } = {}) {
  const fs = require('fs');
  const rows = new Map(); const key = (pk, sk) => `${pk}\u0000${sk}`;
  if (file && fs.existsSync(file)) for (const it of JSON.parse(fs.readFileSync(file, 'utf8'))) rows.set(key(it.PK, it.SK), it);
  const persist = () => { if (file) fs.writeFileSync(file, JSON.stringify([...rows.values()])); };
  const api = {
    table, rows,
    async get(pk, sk) { return clone(rows.get(key(pk, sk))) || null; },
    async put(item, { condition } = {}) {
      const k = key(item.PK, item.SK);
      if (!condOk(rows.get(k), condition)) return { ok: false, reason: 'condition' };
      rows.set(k, clone(Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined)))); return { ok: true };
    },
    async update(pk, sk, { set = {}, add = {}, remove = [], condition } = {}) {
      const k = key(pk, sk); const cur = rows.get(k);
      if (!condOk(cur, condition)) return { ok: false, reason: 'condition' };
      const next = clone(cur) || { PK: pk, SK: sk };
      for (const [a, v] of Object.entries(set)) if (v !== undefined) next[a] = clone(v);
      for (const [a, v] of Object.entries(add)) next[a] = (Number(next[a]) || 0) + v;
      for (const a of remove) delete next[a];
      rows.set(k, next); return { ok: true, item: clone(next) };
    },
    async query(pk, { prefix = null, index = null, desc = false, limit = 0 } = {}) {
      let out = [...rows.values()].filter((r) => r.PK === pk && (index ? r.ts !== undefined : (prefix === null || String(r.SK).startsWith(prefix))));
      out.sort(index ? (a, b) => a.ts - b.ts : (a, b) => (a.SK < b.SK ? -1 : a.SK > b.SK ? 1 : 0));
      if (desc) out.reverse();
      if (limit) out = out.slice(0, limit);
      return clone(out);
    },
    async delete(pk, sk, { condition } = {}) {
      const k = key(pk, sk);
      if (!condOk(rows.get(k), condition)) return { ok: false, reason: 'condition' };
      rows.delete(k); return { ok: true };
    },
    async batchWrite({ puts = [], deletes = [] } = {}) {
      for (const it of puts) rows.set(key(it.PK, it.SK), clone(it));
      for (const [pk, sk] of deletes) rows.delete(key(pk, sk));
    },
  };
  for (const m of ['put', 'update', 'delete', 'batchWrite']) { const f = api[m]; api[m] = async (...a) => { const r = await f(...a); persist(); return r; }; }
  return api;
}

function fakeS3(bucket = 'bucket') {
  const objects = new Map(); const uploads = new Map();
  const api = {
    bucket, objects,
    async getBuffer(k) { const o = objects.get(k); return o ? Buffer.from(o.body) : null; },
    async getText(k) { const b = await api.getBuffer(k); return b === null ? null : b.toString('utf8'); },
    async getJson(k) { const t = await api.getText(k); return t === null ? null : JSON.parse(t); },
    async put(k, body, { contentType = 'application/octet-stream' } = {}) { objects.set(k, { body: Buffer.from(body), contentType }); },
    async delete(k) { objects.delete(k); },
    async download(k, filePath) { const o = objects.get(k); if (!o) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' }); require('fs').writeFileSync(filePath, o.body); },
    async uploadFile(k, filePath, { contentType = 'application/octet-stream' } = {}) { objects.set(k, { body: require('fs').readFileSync(filePath), contentType }); },
    async list(prefix) { return [...objects.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, o]) => ({ key: k, size: o.body.length })); },
    async head(k) { const o = objects.get(k); return o ? { size: o.body.length, contentType: o.contentType } : null; },
    async presignGet(k, { expires = 3600 } = {}) { return `https://fake-s3.local/${bucket}/${encodeURI(k)}?X-Amz-Expires=${expires}&X-Amz-Signature=fake`; },
    async presignPut(k, { expires = 900 } = {}) { return `https://fake-s3.local/${bucket}/${encodeURI(k)}?X-Amz-Expires=${expires}&X-Amz-Signature=fake&put=1`; },
    multipart: {
      async start(k, contentType) { const id = crypto.randomBytes(12).toString('hex'); uploads.set(id, { key: k, contentType, parts: new Map() }); return id; },
      async partUrl(k, id, n) { if (!uploads.has(id)) throw Object.assign(new Error('NoSuchUpload'), { name: 'NoSuchUpload' }); return `https://fake-s3.local/${bucket}/${encodeURI(k)}?uploadId=${id}&partNumber=${n}`; },
      // A test's stand-in for the browser PUTting a part to its URL.
      _uploadPart(id, n, body) { const u = uploads.get(id); const etag = `"${crypto.createHash('md5').update(body).digest('hex')}"`; u.parts.set(n, { body: Buffer.from(body), etag }); return etag; },
      async parts(k, id) { const u = uploads.get(id); if (!u) throw Object.assign(new Error('NoSuchUpload'), { name: 'NoSuchUpload' }); return [...u.parts.entries()].sort(([a], [b]) => a - b).map(([n, p]) => ({ n, etag: p.etag, size: p.body.length })); },
      async complete(k, id, parts) {
        const u = uploads.get(id); if (!u) throw Object.assign(new Error('NoSuchUpload'), { name: 'NoSuchUpload' });
        const bufs = parts.slice().sort((a, b) => a.n - b.n).map((p) => { const have = u.parts.get(p.n); if (!have || have.etag !== p.etag) throw Object.assign(new Error('InvalidPart'), { name: 'InvalidPart' }); return have.body; });
        objects.set(k, { body: Buffer.concat(bufs), contentType: u.contentType }); uploads.delete(id);
      },
      async abort(k, id) { uploads.delete(id); },
    },
  };
  return api;
}

function fakeSqs({ now = Date.now } = {}) {
  const queues = new Map(); const q = (url) => { if (!queues.has(url)) queues.set(url, []); return queues.get(url); };
  return {
    queues,
    async send(url, body, { delaySeconds = 0 } = {}) { const id = crypto.randomBytes(8).toString('hex'); q(url).push({ id, body: clone(body), visibleAt: now() + delaySeconds * 1000, receives: 0, receipt: null }); return id; },
    async receive(url, { max = 1, visibilitySeconds = 300 } = {}) {
      const out = [];
      for (const m of q(url)) { if (out.length >= max) break; if (m.visibleAt > now()) continue; m.receives += 1; m.receipt = crypto.randomBytes(8).toString('hex'); m.visibleAt = now() + visibilitySeconds * 1000; out.push({ id: m.id, receipt: m.receipt, body: clone(m.body), receiveCount: m.receives }); }
      return out;
    },
    async delete(url, receipt) { const l = q(url); const i = l.findIndex((m) => m.receipt === receipt); if (i >= 0) l.splice(i, 1); },
    async extend(url, receipt, seconds) { const m = q(url).find((x) => x.receipt === receipt); if (m) m.visibleAt = now() + seconds * 1000; },
  };
}

// ID tokens are dev-signed JWTs (lib/jwt-dev.js): lib/identity.js checks them
// with the same secret, as it checks Cognito's in AWS.
function fakeCognito({ devSecret = 'bs-fake-aws-dev-secret' } = {}) {
  const { signDev } = require('../../../lib/jwt-dev');
  const users = new Map(); const sessions = new Map();
  const issue = (u) => { const accessToken = `acc.${crypto.randomBytes(8).toString('hex')}`; const refreshToken = `ref.${crypto.randomBytes(8).toString('hex')}`; sessions.set(accessToken, u.email); sessions.set(refreshToken, u.email); return { ok: true, idToken: signDev({ sub: u.sub, email: u.email }, devSecret), accessToken, refreshToken, expiresIn: 3600 }; };
  return {
    users, devSecret,
    // For the tests: an owner who exists already (a known sub).
    addUser(email, password, sub = crypto.randomUUID()) { users.set(email, { email, password, sub, confirmed: true, code: '123456' }); return sub; },
    async signUp(email, password) { if (users.has(email)) return { ok: false, error: 'UsernameExistsException' }; if (String(password).length < 8) return { ok: false, error: 'InvalidPasswordException' }; const sub = crypto.randomUUID(); users.set(email, { email, password, sub, confirmed: false, code: '123456' }); return { ok: true, sub, confirmed: false }; },
    async confirm(email, code) { const u = users.get(email); if (!u) return { ok: false, error: 'UserNotFoundException' }; if (u.code !== code) return { ok: false, error: 'CodeMismatchException' }; u.confirmed = true; return { ok: true }; },
    async login(email, password) { const u = users.get(email); if (!u || u.password !== password) return { ok: false, error: 'NotAuthorizedException' }; if (!u.confirmed) return { ok: false, error: 'UserNotConfirmedException' }; return issue(u); },
    async refresh(refreshToken) { const e = sessions.get(refreshToken); if (!e) return { ok: false, error: 'NotAuthorizedException' }; const t = issue(users.get(e)); return { ...t, refreshToken: null }; },
    async signOutEverywhere(accessToken) { const e = sessions.get(accessToken); if (!e) return { ok: false, error: 'NotAuthorizedException' }; for (const [k, v] of sessions) if (v === e) sessions.delete(k); return { ok: true }; },
    userPoolId: 'fake-pool',
  };
}

function makeFakeAws({ dir = null, devSecret = 'bs-fake-aws-dev-secret' } = {}) {
  const lines = [];
  const file = (n) => (dir ? require('path').join(dir, `${n}.json`) : null);
  if (dir) require('fs').mkdirSync(dir, { recursive: true });
  return {
    cfg: { region: 'us-east-1', tables: { app: 'bs-app', usage: 'bs-usage' }, buckets: { media: 'bs-media' }, queues: { high: 'q-high', low: 'q-low' }, cognito: { userPoolId: '', clientId: '' } }, // tokens are dev-signed (no Cognito keys to fetch)
    app: fakeDynamo('bs-app', { file: file('bs-app') }), usage: fakeDynamo('bs-usage', { file: file('bs-usage') }), media: fakeS3('bs-media'), sqs: fakeSqs(),
    secrets: { values: new Map(), async get(n) { if (!this.values.has(n)) throw Object.assign(new Error('not found'), { name: 'ResourceNotFoundException' }); return this.values.get(n); } },
    cognito: fakeCognito({ devSecret }),
    polly: { calls: [], async speak(text, lang) { this.calls.push({ text, lang }); return Buffer.from(`mp3:${lang}:${text}`); } },
    translate: { calls: [], async translate(text, source, target) { this.calls.push({ text, source, target }); return `[${target}] ${text}`; } },
    // Transcribe: a job finishes after `polls` status checks; the test puts its output in S3.
    transcribe: { jobs: new Map(), polls: 1, async start(o) { if (this.jobs.has(o.name)) throw Object.assign(new Error('exists'), { name: 'ConflictException' }); this.jobs.set(o.name, { ...o, state: 'in_progress', checks: 0 }); },
      async status(n) { const j = this.jobs.get(n); if (!j) return { state: 'failed', error: 'not found', subtitles: [] }; j.checks += 1; if (j.state === 'in_progress' && j.checks >= this.polls) j.state = j.fail ? 'failed' : 'completed';
        const base = String(j.outputKey).replace(/\.json$/, ''); return { state: j.state, language: j.detected || 'en-US', subtitles: j.state === 'completed' && j.subtitles !== false ? [`https://s3.us-east-1.amazonaws.com/${j.outputBucket}/${base}.vtt`] : [], transcript: j.state === 'completed' ? `https://s3.us-east-1.amazonaws.com/${j.outputBucket}/${base}.json` : null, error: j.fail ? 'bad audio' : null }; } },
    metrics: { lines, emit(m, d = {}) { lines.push({ ...d, ...m }); } },
    sfn: { answers: [], async succeed(token, output) { this.answers.push({ token, ok: true, output }); }, async fail(token, error, cause) { this.answers.push({ token, ok: false, error, cause }); }, async heartbeat() {} },
  };
}

module.exports = { makeFakeAws, fakeDynamo, fakeS3, fakeSqs, fakeCognito };
