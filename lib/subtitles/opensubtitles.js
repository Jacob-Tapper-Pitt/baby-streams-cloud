// lib/subtitles/opensubtitles.js — OpenSubtitles.com (REST API v1), spec 9.10.
//
// Server-side only (the host's machine is outside China), with the host's
// free API key: OPENSUBTITLES_API_KEY; optionally OPENSUBTITLES_USERNAME and
// OPENSUBTITLES_PASSWORD for the larger download quota of a free account.
//
//   search({ hash, query, year, season, episode, languages }) → results
//   download(fileId) → { text, fileName, remaining }
//   movieHash(path) → 16 hex digits (size + 64 KiB head + 64 KiB tail)
//
// A hash match means subtitles made for this exact file (right timing), so
// they're always listed first and are the only ones picked automatically
// without a title match.

const fs = require('fs');

const BASE = 'https://api.opensubtitles.com/api/v1';
const USER_AGENT = 'BabyStreams v3.0';
const CHUNK = 64 * 1024;
// Our language codes ↔ OpenSubtitles' (zh-cn Simplified, zh-tw Traditional).
const TO_OS = { en: 'en', zh: 'zh-cn', 'zh-Hant': 'zh-tw' };
const FROM_OS = { en: 'en', 'zh-cn': 'zh', 'zh-tw': 'zh', ze: 'zh' };

// The OpenSubtitles hash: file size plus the sum of the first and last
// 64 KiB read as little-endian 64-bit words, modulo 2^64.
function movieHash(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < CHUNK * 2) return null;
    let sum = BigInt(size);
    const buf = Buffer.alloc(CHUNK);
    for (const at of [0, size - CHUNK]) {
      fs.readSync(fd, buf, 0, CHUNK, at);
      for (let i = 0; i < CHUNK; i += 8) sum = (sum + buf.readBigUInt64LE(i)) & 0xffffffffffffffffn;
    }
    return sum.toString(16).padStart(16, '0');
  } finally { fs.closeSync(fd); }
}

class OpenSubtitles {
  constructor({ apiKey = '', username = '', password = '', baseUrl = BASE, fetchImpl = globalThis.fetch, now = Date.now, log = console } = {}) {
    this.apiKey = apiKey;
    this.username = username;
    this.password = password;
    this.baseUrl = baseUrl;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.token = null;
    this.tokenAt = 0;
    this.cache = new Map(); // search key -> { at, results }
  }

  get configured() { return !!this.apiKey; }

  async _request(method, path, { query, body, auth = false } = {}) {
    const url = new URL(this.baseUrl + path);
    // Sorted, lower-case parameters: OpenSubtitles redirects otherwise.
    if (query) for (const k of Object.keys(query).sort()) if (query[k] !== undefined && query[k] !== null && query[k] !== '') url.searchParams.set(k, String(query[k]).toLowerCase());
    const headers = { 'Api-Key': this.apiKey, 'User-Agent': USER_AGENT, Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    const r = await this.fetch(url.toString(), { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'follow' });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!r.ok) {
      const err = new Error((data && (data.message || data.error)) || `OpenSubtitles ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  // A free account doubles the daily download quota; logged in once a day.
  async _login() {
    if (!this.username || !this.password) return;
    if (this.token && this.now() - this.tokenAt < 20 * 3600 * 1000) return;
    try {
      const d = await this._request('POST', '/login', { body: { username: this.username, password: this.password } });
      this.token = d && d.token;
      this.tokenAt = this.now();
      if (d && d.base_url && /^[a-z0-9.-]+$/i.test(d.base_url)) this.baseUrl = `https://${d.base_url}/api/v1`;
    } catch (err) {
      this.log.warn(`[opensubtitles] Login failed (${err.message}); continuing with the API key alone`);
    }
  }

  async search({ hash, query, year, season, episode, languages = ['en', 'zh'] } = {}) {
    if (!this.configured) throw Object.assign(new Error('not_configured'), { code: 'not_configured' });
    const langs = [...new Set(languages.map((l) => TO_OS[l] || l))].sort().join(',');
    const key = JSON.stringify({ hash, query, year, season, episode, langs });
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < 30 * 60 * 1000) return hit.results;
    const q = { languages: langs };
    if (hash) q.moviehash = hash;
    if (query) q.query = query;
    if (year) q.year = year;
    if (Number.isFinite(season)) q.season_number = season;
    if (Number.isFinite(episode)) q.episode_number = episode;
    if (Number.isFinite(season) || Number.isFinite(episode)) q.type = 'episode';
    const d = await this._request('GET', '/subtitles', { query: q });
    const results = ((d && d.data) || []).map((x) => {
      const a = x.attributes || {};
      const file = (a.files || [])[0] || {};
      const fd = a.feature_details || {};
      return {
        fileId: file.file_id, fileName: file.file_name || '', release: String(a.release || '').slice(0, 160),
        language: FROM_OS[a.language] || a.language, script: a.language === 'zh-tw' ? 'Hant' : (a.language === 'zh-cn' ? 'Hans' : undefined),
        downloads: a.download_count || 0, hashMatch: !!a.moviehash_match, hearingImpaired: !!a.hearing_impaired,
        machineTranslated: !!(a.machine_translated || a.ai_translated),
        title: fd.title || fd.movie_name || '', year: fd.year || null, season: fd.season_number ?? null, episode: fd.episode_number ?? null,
      };
    }).filter((x) => x.fileId)
      // Best first: exact file, then human-made, then most downloaded.
      .sort((a, b) => (b.hashMatch - a.hashMatch) || (a.machineTranslated - b.machineTranslated) || (b.downloads - a.downloads));
    this.cache.set(key, { at: this.now(), results });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
    return results;
  }

  async download(fileId) {
    if (!this.configured) throw Object.assign(new Error('not_configured'), { code: 'not_configured' });
    await this._login();
    const d = await this._request('POST', '/download', { body: { file_id: Number(fileId) }, auth: true });
    if (!d || !d.link) throw Object.assign(new Error('no_link'), { code: 'download_failed' });
    const r = await this.fetch(d.link, { headers: { 'User-Agent': USER_AGENT } });
    if (!r.ok) throw Object.assign(new Error(`download ${r.status}`), { code: 'download_failed' });
    const buffer = Buffer.from(await r.arrayBuffer());
    return { buffer, fileName: d.file_name || '', remaining: d.remaining ?? null };
  }
}

module.exports = { OpenSubtitles, movieHash, TO_OS, FROM_OS };
