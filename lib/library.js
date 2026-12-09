// lib/library.js — the titles a room can play (cloud version).
//
// Clients only ever refer to titles by id. Three sources:
//   1. The owner's uploads (lib/catalog.js): ids "up-…", converted to HLS
//      by the upload pipeline and played from CloudFront (/media/…).
//   2. Pasted links (lib/providers/links.js): ids "link-…", played through
//      this server's relay.
//   3. The host's live screen share (lib/live/screenshare.js): "screen-…".
//
// Episodes are found from uploaded file names ("Show.S01E02.mkv", a season
// folder of "01.mkv", "第02集"…) and grouped into shows per owner, so the
// next episode plays on by itself as it did with the laptop library.

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

// movies (D-39), so episodes are recognised from their file names —
// "Show.Name.S01E02…", "Show 1x02", "Show - EP02", "剧名 第02集".
const EPISODE_PATTERNS = [
  // Anime-style releases: "[Group] Show Name - 03 (1080p) [ABCD1234].mkv"
  /^(?:\[[^\]]*\]\s*)?(?<series>.+?)\s+-\s+(?<episode>\d{1,3})(?:v\d)?(?=\s*(?:[([]|$|\.|END\b))/i,
  // Underscores separate words in file names too ("2_broke_girls_s01e03"):
  // `\b` treats them as part of a word, so explicit edges are used instead.
  /^(?<series>.+?)[\s._-]*(?<![a-z0-9])s(?<season>\d{1,2})[\s._-]*e(?<episode>\d{1,3})(?![0-9])/i,
  /^(?<series>.+?)[\s._-]+(?<season>\d{1,2})x(?<episode>\d{1,3})(?![0-9])/i,
  /^(?<series>.+?)[\s._-]*第\s*(?<episode>\d{1,4})\s*[集话話]/,
  /^(?<series>.+?)[\s._-]+(?:ep?|episode)[\s._-]*(?<episode>\d{1,3})(?![0-9])/i,
];
// "Show.Name.S01.1080p.WEB-DL" → "Show Name" (for season folders).
function cleanShowName(s) {
  return String(s || '').replace(/^\[[^\]]*\]\s*/, '').replace(/[._]+/g, ' ')
    .replace(/\b(s\d{1,2}|season\s*\d+|complete|\d{3,4}p|web[- ]?(dl|rip)?|bluray|hdtv|x26[45]|h\.?26[45]|hevc|aac\d?(\.\d)?|ddp?\d?(\.\d)?|10bit)\b.*$/i, '')
    .replace(/[\s\-–—[(]+$/g, '').replace(/\s+/g, ' ').trim();
}
// A bare number or "Episode 3" / "E03" / "第3集" (files inside a season folder).
function bareEpisodeNumber(name) {
  const base = String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/^\[[^\]]*\]\s*/, '');
  const m = /^(?:(?:ep?|episode)[\s._-]*)?(\d{1,4})\b/i.exec(base) || /^第\s*(\d{1,4})\s*[集话話]/.exec(base) || /\b(?:ep?|episode)[\s._-]*(\d{1,4})\b/i.exec(base) || /\bs\d{1,2}[\s._-]*e(\d{1,4})\b/i.exec(base);
  return m ? Number(m[1]) : null;
}

function parseEpisode(name) {
  if (typeof name !== 'string' || !name) return null;
  const base = name.replace(/\.[a-z0-9]{2,4}$/i, '');
  for (const re of EPISODE_PATTERNS) {
    const m = re.exec(base);
    if (!m) continue;
    let series = m.groups.series.replace(/[._]+/g, ' ').replace(/[\s\-–—[(]+$/g, '').replace(/\s+/g, ' ').trim();
    if (!series || /^\d+$/.test(series)) continue;
    // "2 broke girls" (an all-lowercase file name) → "2 Broke Girls"; names with capitals stay as written.
    if (/[a-z]/.test(series) && series === series.toLowerCase()) series = series.replace(/(^|\s)([a-z])/g, (_, a, b) => a + b.toUpperCase());
    return { series, season: m.groups.season ? Number(m.groups.season) : null, episode: Number(m.groups.episode) };
  }
  return null;
}
const seriesId = (title) => `ser-${title.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)}`;

class Library {
  constructor({ catalog = null, titles = null, log = console } = {}) {
    this.catalog = catalog;
    this.titles = titles;
    this.log = log;
    this.links = null;
    this.screens = null;
    this._seriesCache = new Map(); // tenantId -> { version, byItem, shows }
  }

  attachLinks(links) { this.links = links; }
  attachScreens(shares) { this.screens = shares; }
  attachCatalog(catalog) { this.catalog = catalog; this._seriesCache.clear(); }

  // Where a title's audio can be read, for transcription: an upload's
  // original in S3 (Transcribe reads it there), or a link's stream.
  mediaSource(id) {
    const v = this.describe(id);
    if (!v) return null;
    if (v.link && this.links) {
      const l = this.links.get(id);
      if (!l || l.live) return null;
      return { input: l.url, headers: l.headers || null, streamIndex: null, language: null, durationSeconds: l.durationSeconds || null, link: { id, kind: l.kind } };
    }
    const it = this.catalog && this.catalog.get(id);
    if (!it || !it.sourceKey) return null;
    const tracks = Array.isArray(it.audio) ? it.audio : [];
    const LangPrefs = require('../public/js/lang-prefs');
    const idx = tracks.length > 1 ? LangPrefs.chooseAudio(tracks, 'host') : null;
    const tr = tracks.find((x) => x.index === idx) || tracks[0];
    return { s3Key: it.sourceKey, streamIndex: tracks.length > 1 ? idx : null, language: tr && /^[a-z]{2}$/.test(tr.lang) ? tr.lang : null, durationSeconds: it.runtimeSeconds || null };
  }

  // What OpenSubtitles needs to find subtitles for a title (spec 9.10): a
  // title, year, season and episode (and the original's S3 key, for its hash).
  subtitleFacts(id) {
    const v = this.describe(id);
    if (!v) return null;
    const out = { query: v.title, year: v.year || null, season: null, episode: null, s3Key: null };
    const it = this.catalog && this.catalog.get(id);
    if (it) {
      out.s3Key = it.sourceKey || null;
      const s = this._series(it.tenantId);
      const info = s.byItem.get(id);
      if (info) {
        const show = s.shows.get(info.seriesId);
        out.query = show ? show.title : out.query;
        out.season = Number.isFinite(info.season) ? info.season : 1;
        out.episode = Number.isFinite(info.episode) ? info.episode : null;
        out.year = null;
      }
    }
    // A link's or file's title is often a file name: clean it for searching.
    out.query = String(out.query || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ').replace(/\b(19|20)\d\d\b.*$/, (m) => { if (!out.year) out.year = Number(m.slice(0, 4)); return ''; }).trim();
    return out;
  }

  // The host's live screen share (spec 11): a live HLS title while it lasts.
  _screenAsVideo(id) {
    const s = this.screens && this.screens.get(id.slice('screen-'.length));
    if (!s) return null;
    return { id, title: 'Host’s screen', series: null, episodeNumber: null, variants: [{ id: 'live', label: 'Off', offsetSeconds: 0 }], link: { kind: 'hls', live: true }, screen: true };
  }

  // An owner's uploads grouped into shows. Rebuilt when the catalog changes.
  _series(tenantId) {
    const empty = { byItem: new Map(), shows: new Map() };
    if (!this.catalog) return empty;
    const key = tenantId || '';
    const cached = this._seriesCache.get(key);
    if (cached && cached.version === this.catalog.version) return cached;
    const items = this.catalog.list(tenantId || null);
    const shows = new Map();
    const byItem = new Map();
    // Files in the same folder (a season folder) are one show, even when
    // their names say nothing but "01.mkv" (D-65).
    const byFolder = new Map();
    for (const it of items) if (it.folder) byFolder.set(it.folder, (byFolder.get(it.folder) || 0) + 1);
    for (const it of items) {
      const name = it.fileName || it.title || '';
      let ep = parseEpisode(name);
      if (it.folder && byFolder.get(it.folder) >= 2) {
        const folderName = cleanShowName(it.folder.split('/').filter(Boolean).pop());
        const n = ep ? ep.episode : bareEpisodeNumber(name);
        if (folderName) ep = { series: ep && ep.series && cleanShowName(ep.series) ? cleanShowName(ep.series) : folderName, season: ep ? ep.season : null, episode: Number.isFinite(n) ? n : null, natural: name };
      }
      if (!ep) continue;
      const sid = seriesId(ep.series);
      if (!shows.has(sid)) shows.set(sid, { id: sid, title: ep.series, episodes: [] });
      shows.get(sid).episodes.push({ videoId: it.id, season: ep.season, episode: ep.episode, natural: ep.natural || name, sortKey: (ep.season || 0) * 10000 + (Number.isFinite(ep.episode) ? ep.episode : 9999) });
    }
    for (const [sid, show] of shows) {
      if (show.episodes.length < 2) { shows.delete(sid); continue; } // one file is just a video
      show.episodes.sort((a, b) => a.sortKey - b.sortKey || String(a.natural).localeCompare(String(b.natural), undefined, { numeric: true }));
      show.episodes.forEach((e, i) => {
        e.episodeNumber = i + 1;
        e.title = e.season && Number.isFinite(e.episode) ? `S${e.season}E${String(e.episode).padStart(2, '0')}` : `Episode ${Number.isFinite(e.episode) ? e.episode : i + 1}`;
        byItem.set(e.videoId, { seriesId: sid, ...e });
      });
    }
    const out = { version: this.catalog.version, byItem, shows };
    this._seriesCache.set(key, out);
    return out;
  }

  _catalogAsVideo(id) {
    const it = this.catalog && this.catalog.get(id);
    if (!it) return null;
    return {
      id: it.id, title: it.title, tenantId: it.tenantId || null, series: null, episodeNumber: null,
      variants: [{ id: 'auto', label: 'Off', offsetSeconds: 0 }],
      library: true,
      hls: it.hls || null,
      file: it.file || null, // an upload that plays as it is
      progress: Number.isFinite(it.progress) ? it.progress : null,
      state: it.state || 'ready',
      poster: it.poster || null,
      runtimeSeconds: it.runtimeSeconds || null,
      year: it.year || null,
      overview: it.overview || '',
      genres: Array.isArray(it.genres) ? it.genres : [],
      seriesInfo: this._series(it.tenantId).byItem.get(it.id) || null,
      sourceHeight: it.sourceHeight || null,
      audioTracks: Array.isArray(it.audio) && it.audio.length ? it.audio : null,
      imageSubtitles: Array.isArray(it.imageSubs) && it.imageSubs.length ? it.imageSubs : null,
    };
  }

  _linkAsVideo(id) {
    const l = this.links && this.links.get(id);
    if (!l) return null;
    return {
      id: l.id, title: l.title, series: null, episodeNumber: null,
      variants: [{ id: 'stream', label: 'Off', offsetSeconds: 0 }],
      link: { kind: l.kind, live: !!l.live },
      runtimeSeconds: l.durationSeconds || null,
    };
  }

  // Whose a title is: an upload's or a link's owner; a screen share's room's.
  // A room plays only its own owner's titles (RFC 0001).
  tenantOf(id) {
    if (typeof id !== 'string' || !id) return null;
    if (id.startsWith('screen-')) { const sh = this.screens && this.screens.get(id.slice('screen-'.length)); return sh ? (sh.tenantId || null) : null; }
    if (id.startsWith('link-')) { const l = this.links && this.links.get(id); return l ? (l.tenantId || null) : null; }
    const it = this.catalog && this.catalog.get(id);
    return it ? (it.tenantId || null) : null;
  }

  get(id) {
    if (typeof id !== 'string' || !id) return null;
    if (id.startsWith('screen-')) return this._screenAsVideo(id);
    if (id.startsWith('link-')) return this._linkAsVideo(id);
    return this._catalogAsVideo(id);
  }

  // Public shape for a title, never exposing storage keys. An upload that is
  // still being converted comes back marked `pending: 'processing'`.
  describe(id) {
    const v = this.get(id);
    if (!v) return null;
    const out = {
      id: v.id,
      title: v.title,
      variants: v.variants.map(({ id: vid, label, offsetSeconds }) => ({ id: vid, label, offsetSeconds })),
      link: v.link || null,
      library: v.library ? true : undefined,
      hls: v.hls || undefined,
      file: v.file || undefined,
      screen: v.screen || undefined,
      poster: v.poster || null,
      runtimeSeconds: v.runtimeSeconds || null,
      year: v.year || null,
      overview: v.overview || '',
      genres: Array.isArray(v.genres) ? v.genres : [],
      series: null,
    };
    if (v.seriesInfo) {
      const show = this._series(v.tenantId).shows.get(v.seriesInfo.seriesId);
      if (show) {
        out.series = { id: show.id, title: show.title, episodeNumber: v.seriesInfo.episodeNumber, episodes: show.episodes.map((e) => ({ videoId: e.videoId, episodeNumber: e.episodeNumber, title: e.title })) };
        out.title = `${show.title} — ${v.seriesInfo.title}`;
      }
    }
    if (v.library && v.state === 'processing') out.pending = 'processing';
    if (v.library && v.state === 'failed') out.pending = 'failed';
    if (v.sourceHeight) out.sourceHeight = v.sourceHeight;
    if (v.audioTracks) out.audioTracks = v.audioTracks;
    if (v.imageSubtitles) out.imageSubtitles = v.imageSubtitles; // picture subtitles, drawn in per viewer (D-130)
    if (this.titles && !out.screen) this.titles.remember(out);
    return out;
  }

  // Any ready upload of this owner (the diagnostics page plays one to test playback).
  anyPrepared(tenantId = null) {
    if (!this.catalog) return null;
    const it = this.catalog.list(tenantId).find((x) => x.state === 'ready' && (x.hls || x.file));
    return it ? this.describe(it.id) : null;
  }

  // The owner's library page: uploads (with their shows) and pasted links.
  catalogFor(tenantId = null) {
    const s = this._series(tenantId);
    const library = this.catalog ? this.catalog.list(tenantId).map((x) => {
      const ep = s.byItem.get(x.id);
      const show = ep && s.shows.get(ep.seriesId);
      const item = { id: x.id, title: x.title, addedAt: x.createdAt || 0, state: x.state || 'ready', progress: Number.isFinite(x.progress) ? x.progress : null, poster: x.poster || null, runtimeSeconds: x.runtimeSeconds || null, year: x.year || null, series: show ? { id: show.id, title: show.title, episodeNumber: ep.episodeNumber, label: ep.title } : null };
      if (show) { item.title = `${show.title} — ${ep.title}`; item.year = null; }
      return item;
    }) : [];
    return { videos: [], series: [], links: this.links ? this.links.list(tenantId) : [], library, libraryOnline: true };
  }
}

module.exports = { Library, slugify, parseEpisode, cleanShowName, bareEpisodeNumber };
