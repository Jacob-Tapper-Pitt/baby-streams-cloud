// lib/subtitles/store.js — subtitle tracks for each title (spec 9.4–9.6).
// Cloud version (RFC 0001):
//
//   bs-app  TITLE#<videoId> / SUB#<trackId>   a track's metadata (in memory: list, find)
//   S3      subs/<videoId>/<trackId>.json     its normalized cues
//           subs/<videoId>/<trackId>.orig     the uploaded ASS file (kept for styling)
//
// Metadata reads stay synchronous. Cues are read with `await get(trackId)`
// (kept in memory for the most recently used tracks); `find(trackId)` gives
// the metadata and, when they're in memory already, the cues.

const { AppTable } = require('../store/app-table');
const { BlobStore } = require('../store/blobs');
const crypto = require('crypto');
const Sub = require('../../public/js/subtitle-core');
const { decode } = require('./decode');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_TRACKS = 40;
const MAX_CUES = 20000;
const MAX_LABEL = 40;
// Title ids: YouTube's mix capitals and underscores (D-160); stored case-safely.
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TRACK_ID_RE = /^[A-Za-z0-9_-]{12}$/;

function cleanLabel(s) {
  if (typeof s !== 'string') return '';
  return Array.from(s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim()).slice(0, MAX_LABEL).join('');
}

class SubtitleStore {
  constructor({ table = null, blobs = null, now = Date.now, log = console, cacheTracks = 60 } = {}) {
    this.table = table || new AppTable();
    this.blobs = blobs || new BlobStore();
    this.now = now;
    this.log = log;
    this.cacheTracks = cacheTracks;
    this.cues = new Map();    // trackId -> cues (most recently used last)
    this.owner = new Map();   // trackId -> videoId
    this.lastAt = 0;          // added tracks keep their order, even within one millisecond
  }

  _pk(videoId) {
    if (!VIDEO_ID_RE.test(videoId)) throw new Error('bad video id');
    return `TITLE#${videoId}`;
  }
  _key(videoId, trackId, ext) { return `subs/${videoId}/${trackId}.${ext}`; }

  _remember(trackId, cues) {
    this.cues.delete(trackId);
    this.cues.set(trackId, cues);
    while (this.cues.size > this.cacheTracks) this.cues.delete(this.cues.keys().next().value);
  }

  list(videoId) {
    if (!VIDEO_ID_RE.test(videoId || '')) return [];
    return this.table.query(this._pk(videoId), 'SUB#').map((it) => it.meta)
      .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0) || (a.id < b.id ? -1 : 1));
  }

  _meta(trackId) {
    if (!TRACK_ID_RE.test(trackId || '')) return null;
    let videoId = this.owner.get(trackId);
    if (!videoId) {
      for (const pk of this.table.partitions('TITLE#')) if (this.table.get(pk, `SUB#${trackId}`)) { videoId = pk.slice(6); break; }
      if (!videoId) return null;
      this.owner.set(trackId, videoId);
    }
    const it = this.table.get(this._pk(videoId), `SUB#${trackId}`);
    return it ? it.meta : null;
  }

  // Metadata (synchronous); the cues too when they're in memory.
  find(trackId) {
    const meta = this._meta(trackId);
    if (!meta) return null;
    return { meta, cues: this.cues.has(trackId) ? this.cues.get(trackId) : null };
  }

  // Metadata and cues, reading the cues from S3 if they aren't in memory.
  async get(trackId) {
    const meta = this._meta(trackId);
    if (!meta) return null;
    if (!this.cues.has(trackId)) {
      const cues = await this.blobs.getJson(this._key(meta.videoId, trackId, 'json'), null);
      if (!Array.isArray(cues)) { this.log.warn(`[subtitles] The lines of ${trackId} are missing from storage`); return { meta, cues: [] }; }
      this._remember(trackId, cues);
    }
    return { meta, cues: this.cues.get(trackId) };
  }

  _putMeta(meta) {
    this.owner.set(meta.id, meta.videoId);
    this.table.put({ PK: this._pk(meta.videoId), SK: `SUB#${meta.id}`, meta });
  }
  _putCues(videoId, trackId, cues) {
    this._remember(trackId, cues);
    this.blobs.put(this._key(videoId, trackId, 'json'), JSON.stringify(cues), 'application/json');
  }

  // A track that grows while it's being made (transcription in pieces,
  // D-118): its lines are replaced and its revision bumped, so players fetch
  // them again.
  replaceCues(trackId, cues) {
    const meta = this._meta(trackId);
    if (!meta || !Array.isArray(cues) || cues.length > MAX_CUES) return { ok: false, error: 'not_found' };
    const sorted = cues.slice().sort((a, b) => a.start - b.start);
    const next = { ...meta, rev: (meta.rev || 0) + 1, cueCount: sorted.length };
    this._putCues(meta.videoId, trackId, sorted);
    this._putMeta(next);
    return { ok: true, meta: next };
  }

  // The uploaded ASS file as text (kept for styling), or null.
  async original(trackId) {
    const meta = this._meta(trackId);
    if (!meta) return null;
    return this.blobs.getText(this._key(meta.videoId, trackId, 'orig'));
  }

  // Ingest bytes → one track, or two when the file is bilingual.
  // Returns { ok, tracks: [meta], split: boolean } or { ok: false, error }.
  // language: when it's known rather than guessed (a translation we made).
  add(videoId, { buffer, fileName = '', label = '', addedBy, origin = 'upload', language = null, script = null }) {
    if (!VIDEO_ID_RE.test(videoId || '')) return { ok: false, error: 'bad_video' };
    if (!buffer || !buffer.length) return { ok: false, error: 'empty' };
    if (buffer.length > MAX_BYTES) return { ok: false, error: 'too_large' };
    if (this.list(videoId).length >= MAX_TRACKS) return { ok: false, error: 'too_many' };

    const { text, encoding } = decode(buffer);
    const parsed = Sub.parse(text);
    const { format, cues } = parsed;
    if (!format) return { ok: false, error: 'not_subtitle' };
    if (!cues.length) return { ok: false, error: 'no_cues' };
    if (cues.length > MAX_CUES) return { ok: false, error: 'too_large' };

    const base = cleanLabel(label) || cleanLabel(fileName.replace(/\.(srt|vtt|ass|ssa|txt)$/i, ''));
    const parts = [];
    const split = format !== 'ass' ? Sub.splitBilingual(cues) : null;
    if (split) {
      parts.push({ cues: split.zh, lang: Sub.detectLanguage(split.zh) });
      parts.push({ cues: split.en, lang: Sub.detectLanguage(split.en) });
    } else {
      parts.push({ cues, lang: Sub.detectLanguage(cues) });
    }

    const created = [];
    for (const part of parts) {
      const id = crypto.randomBytes(9).toString('base64url');
      const meta = {
        id,
        videoId,
        label: split || !base ? Sub.defaultLabel(part.lang) : base,
        language: language || part.lang.language,
        script: language ? script : part.lang.script,
        format,
        encoding,
        origin,
        addedBy: addedBy === 'host' ? 'host' : 'guest',
        addedAt: (this.lastAt = Math.max(this.now(), this.lastAt + 1)),
        cueCount: part.cues.length,
        // The file's own look (ASS), for the styled renderer (D-131).
        ...(format === 'ass' && parsed.ass && Object.keys(parsed.ass.styles).length ? { ass: parsed.ass } : {}),
        offsetMs: 0,
        stretch: 1,
        fileName: cleanLabel(fileName),
      };
      this._putCues(videoId, id, part.cues);
      if (format === 'ass') this.blobs.put(this._key(videoId, id, 'orig'), text, 'text/plain; charset=utf-8');
      this._putMeta(meta);
      created.push(meta);
    }
    return { ok: true, tracks: created, split: !!split, encoding };
  }

  _update(trackId, fn) {
    const meta = this._meta(trackId);
    if (!meta) return null;
    const next = fn({ ...meta });
    if (next === null) {
      this.table.delete(this._pk(meta.videoId), `SUB#${trackId}`);
      for (const ext of ['json', 'orig']) this.blobs.delete(this._key(meta.videoId, trackId, ext));
      this.cues.delete(trackId);
      this.owner.delete(trackId);
      return { removed: true, meta };
    }
    this._putMeta(next);
    return { meta: next };
  }

  canEdit(meta, role) {
    return role === 'host' || meta.addedBy === role;
  }

  setTiming(trackId, role, { offsetMs, stretch }) {
    const entry = this.find(trackId);
    if (!entry) return { ok: false, error: 'not_found' };
    if (!this.canEdit(entry.meta, role)) return { ok: false, error: 'not_allowed' };
    const o = Number(offsetMs);
    const st = stretch === undefined ? entry.meta.stretch : Number(stretch);
    if (!Number.isFinite(o) || Math.abs(o) > 600000) return { ok: false, error: 'bad_offset' };
    if (!Number.isFinite(st) || st < 0.9 || st > 1.1) return { ok: false, error: 'bad_stretch' };
    const r = this._update(trackId, (m) => ({ ...m, offsetMs: Math.round(o), stretch: Math.round(st * 1e6) / 1e6 }));
    return { ok: true, meta: r.meta };
  }

  rename(trackId, role, label) {
    const entry = this.find(trackId);
    if (!entry) return { ok: false, error: 'not_found' };
    if (!this.canEdit(entry.meta, role)) return { ok: false, error: 'not_allowed' };
    const l = cleanLabel(label);
    if (!l) return { ok: false, error: 'bad_label' };
    return { ok: true, meta: this._update(trackId, (m) => ({ ...m, label: l })).meta };
  }

  remove(trackId, role) {
    const entry = this.find(trackId);
    if (!entry) return { ok: false, error: 'not_found' };
    if (!this.canEdit(entry.meta, role)) return { ok: false, error: 'not_allowed' };
    this._update(trackId, () => null);
    return { ok: true, videoId: entry.meta.videoId };
  }
}

module.exports = { SubtitleStore, MAX_BYTES };
