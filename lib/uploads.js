// lib/uploads.js — an owner's video, from their browser straight to S3
// (RFC 0001): multipart, resumable, never through this server.
//
//   start      a title in the catalog (state "uploading"), an S3 multipart upload
//              at uploads/<tenant>/<id>/source.<ext>, and how to cut the file
//   partUrls   presigned PUT URLs for some parts (the browser asks as it goes)
//   status     the parts S3 already has (a resumed upload sends only the rest)
//   complete   S3 joins the parts it has (its own list); the title becomes "processing"; S3's
//              "Object Created" event starts the pipeline (EventBridge →
//              Step Functions → MediaConvert)
//   abort      the upload and its title are gone
//
const crypto = require('crypto');

const PART_SIZE = 16 * 1024 * 1024;   // ×10,000 parts (S3's limit) = 160 GB
const MAX_PARTS = 10000;
const URLS_PER_ASK = 100;
const VIDEO_EXT = /\.(mp4|m4v|mkv|mov|avi|webm|ts|m2ts|mts|mpg|mpeg)$/i;
const cleanName = (s, n) => Array.from(String(s || '').replace(/[\u0000-\u001f\u007f\\]/g, '').trim()).slice(0, n).join('');
const titleOf = (fileName) => cleanName(fileName.replace(VIDEO_EXT, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' '), 120) || 'Video';

class Uploads {
  constructor({ s3, catalog, table, maxBytes = 50 * 1024 ** 3, now = Date.now, log = console }) {
    this.s3 = s3; this.catalog = catalog; this.table = table;
    this.maxBytes = maxBytes; this.now = now; this.log = log;
  }

  _record(id) { return this.table.get(`TITLE#${id}`, 'UPLOAD'); }
  _mine(tenantId, id) {
    const it = this.catalog.get(id);
    return it && it.tenantId === tenantId && it.state === 'uploading' ? it : null;
  }

  // direct: the browser checked that it plays the file as it is (H.264 MP4,
  // WebM): it's stored where it plays, and is ready the moment it's uploaded.
  async start(tenantId, { fileName, size, contentType = '', folder = '', direct = false, durationSeconds = null, height = null } = {}) {
    const name = cleanName(fileName, 200);
    if (!name || !VIDEO_EXT.test(name)) return { ok: false, error: 'not_video' };
    const bytes = Number(size);
    if (!Number.isSafeInteger(bytes) || bytes <= 0) return { ok: false, error: 'bad_size' };
    if (bytes > this.maxBytes) return { ok: false, error: 'too_large' };
    const partCount = Math.max(1, Math.ceil(bytes / PART_SIZE));
    if (partCount > MAX_PARTS) return { ok: false, error: 'too_large' };
    const id = `up-${crypto.randomBytes(9).toString('base64url')}`;
    const ext = name.match(VIDEO_EXT)[0].toLowerCase();
    const playsAsIs = !!direct && /^\.(mp4|m4v|mov|webm)$/.test(ext);
    const key = playsAsIs ? `media/${tenantId}/${id}/source${ext}` : `uploads/${tenantId}/${id}/source${ext}`;
    const type = /^video\/[\w.+-]+$/.test(contentType) ? contentType : 'application/octet-stream';
    const uploadId = await this.s3.multipart.start(key, type);
    const dur = Number(durationSeconds); const hgt = Number(height);
    this.catalog.put({ id, tenantId, title: titleOf(name), fileName: name, folder: cleanName(folder, 200), state: 'uploading', sourceKey: key, bytes, createdAt: this.now(),
      direct: playsAsIs, runtimeSeconds: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null, sourceHeight: Number.isInteger(hgt) && hgt > 0 ? hgt : null });
    this.table.put({ PK: `TITLE#${id}`, SK: 'UPLOAD', uploadId, key, size: bytes, partSize: PART_SIZE, partCount, startedAt: this.now() });
    return { ok: true, id, partSize: PART_SIZE, partCount, direct: playsAsIs };
  }

  async partUrls(tenantId, id, numbers) {
    if (!this._mine(tenantId, id)) return { ok: false, error: 'not_found' };
    const rec = this._record(id);
    const list = Array.isArray(numbers) ? numbers.slice(0, URLS_PER_ASK) : [];
    if (!list.length || !list.every((n) => Number.isInteger(n) && n >= 1 && n <= rec.partCount)) return { ok: false, error: 'bad_parts' };
    const urls = {};
    for (const n of list) urls[n] = await this.s3.multipart.partUrl(rec.key, rec.uploadId, n);
    return { ok: true, urls };
  }

  async status(tenantId, id) {
    const it = this.catalog.get(id);
    if (!it || it.tenantId !== tenantId) return { ok: false, error: 'not_found' };
    if (it.state !== 'uploading') return { ok: true, id, state: it.state };
    const rec = this._record(id);
    const parts = await this.s3.multipart.parts(rec.key, rec.uploadId).catch(() => []);
    return { ok: true, id, state: 'uploading', fileName: it.fileName, size: rec.size, partSize: rec.partSize, partCount: rec.partCount, done: parts };
  }

  async complete(tenantId, id, parts) {
    if (!this._mine(tenantId, id)) return { ok: false, error: 'not_found' };
    const rec = this._record(id);
    // S3's own list of what arrived (with its ETags): the browser needn't read
    // ETags from S3's answers, so no CORS expose-headers rule is needed.
    const list = await this.s3.multipart.parts(rec.key, rec.uploadId).catch(() => []);
    const have = new Set(list.map((p) => p.n));
    for (let n = 1; n <= rec.partCount; n++) if (!have.has(n)) return { ok: false, error: 'missing_parts', missing: n };
    try { await this.s3.multipart.complete(rec.key, rec.uploadId, list); } catch (err) {
      this.log.warn(`[uploads] ${id}: S3 could not join the parts (${err.name || 'error'}: ${err.message})`);
      return { ok: false, error: 'bad_parts' };
    }
    this.table.delete(`TITLE#${id}`, 'UPLOAD');
    const it = this.catalog.get(id);
    if (it && it.direct) {
      // Plays as it is: ready now (S3's event doesn't start the pipeline for media/).
      this.catalog.put({ id, state: 'ready', file: `/${rec.key}`, uploadedAt: this.now(), readyAt: this.now() });
      return { ok: true, id, state: 'ready' };
    }
    this.catalog.put({ id, state: 'processing', progress: 0, uploadedAt: this.now() });
    return { ok: true, id, state: 'processing' };
  }

  async abort(tenantId, id) {
    if (!this._mine(tenantId, id)) return { ok: false, error: 'not_found' };
    const rec = this._record(id);
    if (rec) await this.s3.multipart.abort(rec.key, rec.uploadId).catch(() => {});
    this.catalog.remove(id);
    return { ok: true };
  }

  // A title out of the library for good: its original, its converted copy,
  // its extracted subtitles (an unfinished upload is cancelled first).
  async remove(tenantId, id) {
    if (!this._mine(tenantId, id)) return { ok: false, error: 'not_found' };
    const rec = this._record(id);
    if (rec) await this.s3.multipart.abort(rec.key, rec.uploadId).catch(() => {});
    let removed = 0;
    for (const prefix of [`uploads/${tenantId}/${id}/`, `media/${tenantId}/${id}/`]) {
      const objs = await this.s3.list(prefix).catch(() => []);
      for (const o of objs) { await this.s3.delete(o.key).catch(() => {}); removed++; }
    }
    this.table.delete(`TITLE#${id}`, 'UPLOAD');
    this.catalog.remove(id);
    return { ok: true, removed };
  }

  // This owner's uploads still in progress (the start page offers to carry on).
  list(tenantId) {
    return this.catalog.list(tenantId).filter((it) => it.state === 'uploading').map((it) => {
      const rec = this._record(it.id) || {};
      return { id: it.id, fileName: it.fileName, size: rec.size || it.bytes || 0, partCount: rec.partCount || 0, startedAt: rec.startedAt || it.createdAt };
    });
  }
}

module.exports = { Uploads, PART_SIZE, VIDEO_EXT, titleOf };
