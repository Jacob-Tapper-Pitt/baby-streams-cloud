// lib/providers/links.js — play a pasted HLS (.m3u8) or MP4 link (spec 7.5).
//
// Probing works out what a link is. Relaying serves it through our own
// address (most foreign stream hosts are slow or unreachable from China and
// don't allow cross-origin requests). Every URI inside a playlist is
// rewritten to a relay URL carrying an HMAC signature over (link id,
// upstream URL), so the relay can fetch exactly the URLs that appeared in
// that link's own playlists and nothing else — it can't be used as a
// general proxy. All upstream requests go through the safe fetcher
// (no private addresses, redirects re-checked).

const crypto = require('crypto');
const { safeOpen, safeFetch, FetchError } = require('../net/safe-fetch');
const Sub = require('../../public/js/subtitle-core');

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAX_SEGMENT_BYTES = 64 * 1024 * 1024;
const CACHE_MAX_BYTES = 256 * 1024 * 1024;
const CACHE_ITEM_MAX = 8 * 1024 * 1024;
const ID_RE = /^link-[a-z0-9]{10}$/;
const HEADER_ALLOW = ['referer', 'origin', 'user-agent'];

// ---- playlist helpers (pure) ----------------------------------------------

function parseAttrs(s) {
  const out = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = m[2].startsWith('"') ? m[2].slice(1, -1) : m[2];
  return out;
}

// A disguised segment (D-205): bytes before an MPEG-TS stream (an image's header, so it
// passes as .jpg/.png). The offset of the real stream when three sync bytes, 188 apart,
// confirm it; 0 when it's plain TS, begins with an ID3 tag (TS audio's own start), or is
// fMP4 (its boxes). A player hunts past such bytes; ffmpeg took it for an image.
const FMP4 = new Set(['ftyp', 'styp', 'moof', 'sidx', 'moov', 'emsg', 'prft']);
function tsOffset(buf) {
  if (!buf || buf.length < 4) return 0;
  if (buf[0] === 0x47) return 0;
  if (buf.slice(0, 3).toString('latin1') === 'ID3') return 0;
  if (buf.length >= 8 && FMP4.has(buf.slice(4, 8).toString('latin1'))) return 0;
  const end = Math.min(buf.length - 377, 65536);
  for (let k = 1; k <= end; k++) if (buf[k] === 0x47 && buf[k + 188] === 0x47 && buf[k + 376] === 0x47) return k;
  return 0;
}

function isPlaylistText(buf) {
  return buf.slice(0, 16).toString('utf8').replace(/^\uFEFF/, '').startsWith('#EXTM3U');
}

// Rewrites every URI in a playlist with makeUrl(absoluteUrl). URIs in tags
// (URI="...") and bare URI lines are both handled; non-http(s) URIs
// (data:, skd://) are left alone.
function rewritePlaylist(text, baseUrl, makeUrl) {
  const abs = (u) => {
    try {
      const a = new URL(u, baseUrl);
      return a.protocol === 'http:' || a.protocol === 'https:' ? a.toString() : null;
    } catch { return null; }
  };
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (m, u) => { const a = abs(u); return a ? `URI="${makeUrl(a)}"` : m; });
    }
    const a = abs(trimmed);
    return a ? makeUrl(a) : line;
  }).join('\n');
}

function summarizeMaster(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const variants = [];
  const audio = [];
  const subtitles = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.startsWith('#EXT-X-STREAM-INF:')) {
      const a = parseAttrs(l.slice(18));
      let uri = '';
      for (let j = i + 1; j < lines.length; j++) { const n = lines[j].trim(); if (n && !n.startsWith('#')) { uri = n; break; } }
      variants.push({ bandwidth: Number(a.BANDWIDTH) || null, resolution: a.RESOLUTION || null, codecs: a.CODECS || null, uri });
    } else if (l.startsWith('#EXT-X-MEDIA:')) {
      const a = parseAttrs(l.slice(13));
      const item = { name: a.NAME || '', language: a.LANGUAGE || '', groupId: a['GROUP-ID'] || '', uri: a.URI || null };
      if (a.TYPE === 'AUDIO') audio.push(item);
      if (a.TYPE === 'SUBTITLES') subtitles.push(item);
    }
  }
  return { variants, audio, subtitles };
}

function summarizeMedia(text) {
  let duration = 0;
  let segments = 0;
  const keys = new Set();
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trim();
    if (l.startsWith('#EXTINF:')) { duration += parseFloat(l.slice(8)) || 0; segments++; }
    if (l.startsWith('#EXT-X-KEY:')) keys.add((parseAttrs(l.slice(11)).METHOD || 'NONE').toUpperCase());
  }
  const live = !/#EXT-X-ENDLIST/.test(text) && !/#EXT-X-PLAYLIST-TYPE:VOD/.test(text);
  const encryption = keys.has('SAMPLE-AES') || keys.has('SAMPLE-AES-CTR') ? 'unsupported' : keys.has('AES-128') ? 'aes-128' : 'none';
  return { live, durationSeconds: live ? null : Math.round(duration), segments, encryption };
}

function codecWarnings(codecs) {
  const c = String(codecs || '').toLowerCase();
  const w = [];
  if (/hvc1|hev1/.test(c)) w.push('hevc');
  if (/av01/.test(c)) w.push('av1');
  if (/ac-3|ec-3|ac3|eac3/.test(c)) w.push('dolby_audio');
  return w;
}

// ---- tiny LRU for segments both viewers fetch ---------------------------------
class SegmentCache {
  constructor(maxBytes = CACHE_MAX_BYTES) { this.max = maxBytes; this.size = 0; this.map = new Map(); }
  get(k) { const v = this.map.get(k); if (v) { this.map.delete(k); this.map.set(k, v); } return v; }
  set(k, v) {
    if (v.body.length > CACHE_ITEM_MAX) return;
    if (this.map.has(k)) { this.size -= this.map.get(k).body.length; this.map.delete(k); }
    this.map.set(k, v); this.size += v.body.length;
    while (this.size > this.max) { const [ok, ov] = this.map.entries().next().value; this.map.delete(ok); this.size -= ov.body.length; }
  }
}

function cleanHeaders(h) {
  const out = {};
  if (!h || typeof h !== 'object') return out;
  for (const [k, v] of Object.entries(h)) {
    const key = String(k).toLowerCase().trim();
    if (HEADER_ALLOW.includes(key) && typeof v === 'string' && v.trim() && v.length <= 500 && !/[\r\n]/.test(v)) out[key] = v.trim();
  }
  return out;
}

class LinkStore {
  constructor({ table = null, macKey, fetchOptions = {}, log = console, now = Date.now }) {
    this.table = table; // LINKS / <id> (null: in memory only)
    this.macKey = macKey;
    this.fetchOptions = fetchOptions; // tests only: { allowPrivate }
    this.log = log;
    this.now = now;
    this.links = new Map();
    this.cache = new SegmentCache();
    if (table) for (const it of table.query('LINKS')) if (it.link && ID_RE.test(it.link.id)) this.links.set(it.link.id, it.link);
  }

  _save() {
    if (!this.table) return;
    for (const l of this.links.values()) {
      const prev = this.table.get('LINKS', l.id);
      if (!prev || JSON.stringify(prev.link) !== JSON.stringify(l)) this.table.put({ PK: 'LINKS', SK: l.id, link: l });
    }
    for (const it of this.table.query('LINKS')) if (!this.links.has(it.SK)) this.table.delete('LINKS', it.SK);
  }

  _sig(id, url) { return crypto.createHmac('sha256', this.macKey).update(`${id}|${url}`).digest('base64url').slice(0, 22); }

  // Relay URL for an upstream resource of link `id`. The filename at the end
  // is cosmetic (some players look at extensions).
  relayUrl(id, upstream, token) {
    const payload = Buffer.from(upstream).toString('base64url');
    let name = 'r';
    try { name = (new URL(upstream).pathname.split('/').pop() || 'r').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 60) || 'r'; } catch { /* keep */ }
    return `/link/${id}/r/${this._sig(id, upstream)}/${payload}/${name}${token ? `?t=${encodeURIComponent(token)}` : ''}`;
  }

  verifyRelay(id, sig, payload) {
    let upstream;
    try { upstream = Buffer.from(payload, 'base64url').toString('utf8'); } catch { return null; }
    const expected = this._sig(id, upstream);
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? upstream : null;
  }

  // ---- probing & storage -----------------------------------------------------------
  async probe(url, headers = {}) {
    const opts = { ...this.fetchOptions, headers, timeoutMs: 12000 };
    const first = await safeOpen(url, opts);
    const head = await new Promise((resolve) => {
      const chunks = []; let n = 0;
      first.res.on('data', (c) => { chunks.push(c); n += c.length; if (n > MAX_PLAYLIST_BYTES) first.req.destroy(); });
      first.res.on('end', () => resolve(Buffer.concat(chunks)));
      first.res.on('close', () => resolve(Buffer.concat(chunks)));
      first.res.on('error', () => resolve(Buffer.concat(chunks)));
      // An MP4 can be huge: stop after the first chunk.
      if (/^video\/|^audio\/|octet-stream/.test(first.type) && !/mpegurl/.test(first.type)) {
        first.res.once('data', () => first.req.destroy());
      }
    });
    if (isPlaylistText(head)) {
      const text = head.toString('utf8');
      const master = summarizeMaster(text);
      let mediaText = text;
      let mediaUrl = first.url;
      if (master.variants.length) {
        const best = master.variants.slice().sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];
        mediaUrl = new URL(best.uri, first.url).toString();
        mediaText = (await safeFetch(mediaUrl, { ...opts, maxBytes: MAX_PLAYLIST_BYTES })).body.toString('utf8');
      }
      const media = summarizeMedia(mediaText);
      // A playlist with no streams and no segments (a broken export, an
      // expired session) isn't "live" — it's empty.
      if (!master.variants.length && media.segments === 0) throw new FetchError('empty_playlist', 'The playlist has nothing in it');
      const codecs = master.variants.map((v) => v.codecs).filter(Boolean).join(',');
      // Kept server-side so the stream's own subtitles can be imported (9.3).
      const subtitleRenditions = master.subtitles.filter((x) => x.uri).map((x) => ({ name: x.name, language: x.language, uri: new URL(x.uri, first.url).toString() }));
      return {
        subtitleRenditions,
        kind: 'hls',
        finalUrl: first.url,
        live: media.live,
        durationSeconds: media.durationSeconds,
        encryption: media.encryption,
        variants: master.variants.map(({ bandwidth, resolution, codecs: c }) => ({ bandwidth, resolution, codecs: c })),
        audio: master.audio.map(({ name, language }) => ({ name, language })),
        subtitles: master.subtitles.map(({ name, language }) => ({ name, language })),
        warnings: codecWarnings(codecs),
      };
    }
    const looksMp4 = /video\/(mp4|quicktime|x-m4v)/.test(first.type) || /\.(mp4|m4v|mov)(\?|$)/i.test(first.url)
      || (head.length >= 12 && head.slice(4, 8).toString('latin1') === 'ftyp');
    if (looksMp4) {
      const size = Number(first.headers['content-length']) || null;
      return { kind: 'mp4', finalUrl: first.url, live: false, durationSeconds: null, encryption: 'none', sizeBytes: size, rangeable: first.headers['accept-ranges'] === 'bytes', variants: [], audio: [], subtitles: [], warnings: [] };
    }
    throw new FetchError('not_media', 'That link isn’t an HLS playlist or an MP4 video');
  }

  async add({ url, title, headers, tenantId = null }) {
    if (typeof url !== 'string' || url.length > 4000) return { ok: false, error: 'bad_url' };
    const h = cleanHeaders(headers);
    let info;
    try { info = await this.probe(url.trim(), h); } catch (err) { return { ok: false, error: err.code || 'probe_failed' }; }
    if (info.encryption === 'unsupported') return { ok: false, error: 'drm', info };
    const id = `link-${crypto.randomBytes(8).toString('hex').slice(0, 10)}`;
    let host = '';
    try { host = new URL(info.finalUrl).hostname; } catch { /* keep */ }
    const link = {
      id,
      url: url.trim(),
      headers: h,
      title: (typeof title === 'string' && title.trim() ? title.trim() : host || 'Link').slice(0, 120),
      createdAt: this.now(),
      ...info,
      tenantId: tenantId || null,
    };
    this.links.set(id, link);
    this._save();
    return { ok: true, link: this.publicInfo(link) };
  }

  // The stream's server refusing (an expired token, a removed file): marked,
  // and the rooms told at most once a minute, so the host can paste a fresh
  // address (D-134). A bare .m3u8 can't be renewed by us: its token comes
  // from the site that issued it.
  _refused(l, err) {
    if (!err || err.code !== 'http_status' || ![401, 403, 404, 410].includes(err.status)) return;
    const now = this.now();
    if (l.expiredAt && now - l.expiredAt < 60000) return;
    l.expiredAt = now; l.expiredStatus = err.status;
    this._save();
    if (this.onExpired) { try { this.onExpired(l.id, err.status); } catch { /* fine */ } }
  }
  _working(l) { if (l.expiredAt) { delete l.expiredAt; delete l.expiredStatus; this._save(); } }

  replaceUrl(id, url) {
    const l = this.links.get(id);
    if (!l) return { ok: false, error: 'not_found' };
    return this.probe(url, l.headers).then((info) => {
      delete l.expiredAt; delete l.expiredStatus;
      Object.assign(l, { url, ...info });
      this._save();
      return { ok: true, link: this.publicInfo(l) };
    }, (err) => ({ ok: false, error: err.code || 'probe_failed' }));
  }

  get(id) { return ID_RE.test(id || '') ? this.links.get(id) || null : null; }
  list(tenantId = undefined) { return [...this.links.values()].filter((l) => tenantId === undefined || (l.tenantId || null) === (tenantId || null)).sort((a, b) => b.createdAt - a.createdAt).map((l) => this.publicInfo(l)); }
  remove(id) { const had = this.links.delete(id); if (had) this._save(); return had; }

  // The stream's own subtitle tracks (EXT-X-MEDIA TYPE=SUBTITLES): fetch
  // every WebVTT segment, align them, and return one cue list per track
  // for the subtitle store. On-demand streams only.
  async importSubtitles(id) {
    const l = this.get(id);
    if (!l || l.kind !== 'hls' || l.live || !(l.subtitleRenditions || []).length) return [];
    const opts = { ...this.fetchOptions, headers: l.headers, timeoutMs: 15000 };
    const out = [];
    for (const r of l.subtitleRenditions.slice(0, 8)) {
      try {
        const pl = await safeFetch(r.uri, { ...opts, maxBytes: MAX_PLAYLIST_BYTES });
        const uris = pl.body.toString('utf8').split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#')).slice(0, 3000)
          .map((u) => new URL(u, pl.url).toString());
        const cues = [];
        let base = null;
        let total = 0;
        for (const u of uris) {
          const seg = await safeFetch(u, { ...opts, maxBytes: 512 * 1024 });
          total += seg.body.length;
          if (total > 5 * 1024 * 1024) break;
          const text = seg.body.toString('utf8');
          // X-TIMESTAMP-MAP ties a segment's cue times to the video's clock;
          // only differences between segments matter here.
          const m = /X-TIMESTAMP-MAP=([^\n]+)/.exec(text);
          let delta = 0;
          if (m) {
            const mpegts = /MPEGTS:(\d+)/.exec(m[1]);
            const local = /LOCAL:([\d:.]+)/.exec(m[1]);
            delta = (mpegts ? Number(mpegts[1]) / 90000 : 0) - (local ? Sub.parseStamp(local[1]) : 0);
          }
          if (base === null) base = delta;
          const shift = delta - base;
          for (const c of Sub.parse(text.replace(/X-TIMESTAMP-MAP=[^\n]*\n?/, '')).cues) cues.push({ start: c.start + shift, end: c.end + shift, text: c.text });
        }
        if (cues.length) out.push({ name: r.name, language: r.language, cues: Sub.repair(cues) });
      } catch (err) {
        this.log.warn(`[links] Couldn't import subtitles "${r.name}" for ${id}: ${err.code || err.message}`);
      }
    }
    return out;
  }

  publicInfo(l) {
    // expired: the stream's server refused it (D-134)
    const { id, title, kind, live, durationSeconds, encryption, variants, audio, subtitles, warnings, createdAt } = l;
    let host = '';
    try { host = new URL(l.finalUrl || l.url).hostname; } catch { /* keep */ }
    return { id, title, kind, live, durationSeconds, encryption, variants, audio, subtitles, warnings, createdAt, host, expired: !!l.expiredAt };
  }

  // ---- relay handlers (plain Node req/res) -----------------------------------------------
  async serveEntry(id, token, req, res) {
    const l = this.get(id);
    if (!l) return send(res, 404);
    if (l.kind === 'mp4') return this._stream(l, l.url, req, res, { limit: false });
    return this._servePlaylist(l, l.url, token, res);
  }

  async serveRelay(id, sig, payload, token, req, res) {
    const l = this.get(id);
    if (!l) return send(res, 404);
    const upstream = this.verifyRelay(id, sig, payload);
    if (!upstream) return send(res, 403);
    if (/\.m3u8?(\?|$)/i.test(upstream)) return this._servePlaylist(l, upstream, token, res);
    return this._stream(l, upstream, req, res, { limit: true, token });
  }

  async _servePlaylist(l, upstream, token, res) {
    try {
      const r = await safeFetch(upstream, { ...this.fetchOptions, headers: l.headers, maxBytes: MAX_PLAYLIST_BYTES, timeoutMs: 12000 });
      if (!isPlaylistText(r.body)) return send(res, 502);
      this._working(l);
      const body = rewritePlaylist(r.body.toString('utf8'), r.url, (u) => this.relayUrl(l.id, u, token));
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch (err) {
      this._refused(l, err);
      sendError(res, err);
    }
  }

  async _stream(l, upstream, req, res, { limit, token }) {
    // "bytes=0-" is the whole file (ffmpeg asks every segment so): fetched and answered whole,
    // so a disguised one can be cleaned (D-205). Any other range goes through as it is.
    const asked = req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : null;
    const range = asked && !(limit && /^bytes=0-$/.test(asked)) ? asked : null;
    const cacheKey = !range ? upstream : null;
    const hit = cacheKey && this.cache.get(cacheKey);
    if (hit) { res.writeHead(200, hit.headers); return res.end(hit.body); }
    let up;
    try {
      up = await safeOpen(upstream, { ...this.fetchOptions, headers: { ...l.headers, ...(range ? { Range: range } : {}) }, timeoutMs: 20000 });
    } catch (err) { this._refused(l, err); return sendError(res, err); }
    // A playlist served from an address without .m3u8: rewrite it too.
    if (/mpegurl/.test(up.type)) {
      up.res.resume();
      return this._servePlaylist(l, upstream, token, res);
    }
    if (/text\/html/.test(up.type)) { up.res.resume(); return send(res, 502); }
    const headers = { 'Content-Type': up.type || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes' };
    if (up.headers['content-length']) headers['Content-Length'] = up.headers['content-length'];
    if (up.headers['content-range']) headers['Content-Range'] = up.headers['content-range'];
    let n = 0;
    const keep = cacheKey && Number(up.headers['content-length']) <= CACHE_ITEM_MAX ? [] : null;
    // A segment's first bytes are held (a whole one asked for, not a range) until it's clear
    // whether it's disguised; then its stream from the real start (D-205).
    const checking = !range && limit;
    let head = checking ? [] : null; let headLen = 0; let started = false;
    const start = (first) => {
      started = true;
      let skip = 0;
      if (checking) { const b = Buffer.concat(head); skip = tsOffset(b); first = skip ? b.slice(skip) : b; head = null;
        if (skip) { headers['Content-Type'] = 'video/mp2t'; if (headers['Content-Length']) headers['Content-Length'] = String(Math.max(0, Number(headers['Content-Length']) - skip)); } }
      res.writeHead(up.status, headers);
      if (first && first.length) { if (keep) keep.push(first); res.write(first); }
    };
    if (!checking) start(null);
    up.res.on('data', (c) => {
      n += c.length;
      if (limit && n > MAX_SEGMENT_BYTES) { up.req.destroy(); res.destroy(); return; }
      if (!started) { head.push(c); headLen += c.length; if (headLen >= 4096) start(null); return; }
      if (keep) keep.push(c);
      if (!res.write(c)) { up.res.pause(); res.once('drain', () => up.res.resume()); }
    });
    up.res.on('end', () => {
      if (!started) start(null);
      res.end();
      if (keep) this.cache.set(cacheKey, { headers, body: Buffer.concat(keep) });
    });
    up.res.on('error', () => res.destroy());
    res.on('close', () => up.req.destroy());
  }
}

function send(res, status) { if (!res.headersSent) { res.writeHead(status); } res.end(); }
function sendError(res, err) {
  const status = err && err.code === 'http_status' && err.status ? (err.status === 404 || err.status === 410 ? 404 : 502) : err && err.code === 'private_address' ? 403 : 502;
  if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json', 'X-Link-Error': (err && err.code) || 'error' });
  res.end(JSON.stringify({ ok: false, error: (err && err.code) || 'error' }));
}

module.exports = { LinkStore, rewritePlaylist, parseAttrs, summarizeMaster, summarizeMedia, codecWarnings, cleanHeaders, tsOffset };
