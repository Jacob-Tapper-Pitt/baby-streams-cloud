// lib/voice.js — voice messages (spec 12.2) and photos in chat (12.1).
// Cloud version (RFC 0001):
//
//   S3      voice/<roomId>/<id>.<webm|m4a|ogg>   exactly as the browser recorded it
//           photos/<roomId>/<id>.<jpg|png|webp>  (Opus in WebM on Android and
//                                                desktop, AAC in MP4 on iPhone)
//   bs-app  ROOM#<roomId> / VOICE#<id> | PHOTO#<id>   type, size, length, who, when
//
// Only the two people in that room can send or open them: every request is
// checked against the room's token first (lib/app.js). They are kept: no
// background clean-up (the professor's review of RFC 0001).

const crypto = require('crypto');
const { AppTable } = require('./store/app-table');
const { BlobStore } = require('./store/blobs');

const MAX_BYTES = 3 * 1024 * 1024;   // 60 s of AAC is ~0.5 MB; generous headroom
const MAX_SECONDS = 62;
const ID_RE = /^[A-Za-z0-9_-]{16}$/;
const ROOM_RE = /^[A-Z2-9]{6}$/;

// Photos in chat (spec 12.1) use the same store:
// new VoiceStore({ kind: 'photo' }). The browser has already re-encoded
// them as JPEG at most 1600 px (which also drops location data); PNG and
// WebP are accepted too.
function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (buf.readUInt32BE(0) === 0x89504e47) return { ext: 'png', type: 'image/png' };
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  return null;
}

// Recognised by content, not by what the browser claims.
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { ext: 'webm', type: 'audio/webm' };
  if (buf.toString('latin1', 4, 8) === 'ftyp') return { ext: 'm4a', type: 'audio/mp4' };
  if (buf.toString('latin1', 0, 4) === 'OggS') return { ext: 'ogg', type: 'audio/ogg' };
  return null;
}

class VoiceStore {
  constructor({ table = null, blobs = null, now = Date.now, log = console, kind = 'voice' } = {}) {
    this.kind = kind === 'photo' ? 'photo' : 'voice';
    this.maxBytes = this.kind === 'photo' ? 2 * 1024 * 1024 : MAX_BYTES;
    this.sniff = this.kind === 'photo' ? sniffImage : sniff;
    this.prefix = this.kind === 'photo' ? 'PHOTO#' : 'VOICE#';
    this.folder = this.kind === 'photo' ? 'photos' : 'voice';
    this.table = table || new AppTable();
    this.blobs = blobs || new BlobStore();
    this.now = now;
    this.log = log;
    this.roomOf = new Map(); // id -> roomId
    for (const pk of this.table.partitions('ROOM#')) for (const it of this.table.query(pk, this.prefix)) this.roomOf.set(it.SK.slice(this.prefix.length), pk.slice(5));
  }

  close() {}

  add(roomId, { buffer, duration, by }) {
    if (!ROOM_RE.test(roomId || '')) return { ok: false, error: 'bad_room' };
    if (!buffer || !buffer.length) return { ok: false, error: 'empty' };
    if (buffer.length > this.maxBytes) return { ok: false, error: 'too_large' };
    const kind = this.sniff(buffer);
    if (!kind) return { ok: false, error: this.kind === 'photo' ? 'not_image' : 'not_audio' };
    const seconds = Number(duration);
    const id = crypto.randomBytes(12).toString('base64url');
    const item = { id, roomId, ext: kind.ext, type: kind.type, bytes: buffer.length, duration: this.kind === 'voice' && Number.isFinite(seconds) ? Math.max(0, Math.min(MAX_SECONDS, seconds)) : null, at: this.now(), by };
    this.blobs.put(this._key(item), buffer, kind.type);
    this.table.put({ PK: `ROOM#${roomId}`, SK: `${this.prefix}${id}`, ext: item.ext, type: item.type, bytes: item.bytes, duration: item.duration, at: item.at, by });
    this.roomOf.set(id, roomId);
    return { ok: true, id, duration: item.duration, type: item.type };
  }

  _key(item) { return `${this.folder}/${item.roomId}/${item.id}.${item.ext}`; }

  // A voice message's words (Amazon Transcribe) and their translation, kept with it.
  setTranscript(id, transcript) {
    const roomId = this.roomOf.get(id);
    const it = roomId && this.table.get(`ROOM#${roomId}`, `${this.prefix}${id}`);
    if (it) this.table.put({ ...it, transcript });
  }

  get(id) {
    if (!ID_RE.test(id || '')) return null;
    const roomId = this.roomOf.get(id);
    const it = roomId && this.table.get(`ROOM#${roomId}`, `${this.prefix}${id}`);
    return it ? { id, roomId, ext: it.ext, type: it.type, bytes: it.bytes, duration: it.duration === undefined ? null : it.duration, at: it.at, by: it.by, transcript: it.transcript || null } : null;
  }

  // Sends a clip with range support (Safari insists on ranges for audio).
  async serve(item, req, res) {
    const buf = await this.blobs.get(this._key(item)).catch(() => null);
    if (!buf) { res.writeHead(404); return res.end(); }
    const size = buf.length;
    let start = 0;
    let end = size - 1;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    const headers = { 'Content-Type': item.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' };
    if (m && (m[1] !== '' || m[2] !== '')) {
      if (m[1] === '') start = Math.max(0, size - Number(m[2]));
      else { start = Number(m[1]); if (m[2] !== '') end = Math.min(Number(m[2]), size - 1); }
      if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
    } else {
      headers['Content-Length'] = size;
      res.writeHead(200, headers);
    }
    if (req.method === 'HEAD') return res.end();
    res.end(buf.subarray(start, end + 1));
  }
}

module.exports = { VoiceStore, sniff, sniffImage, MAX_BYTES, MAX_SECONDS };
