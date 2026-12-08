// End-to-end harness: runs the real HTTP app (lib/app.js — every route the
// server has), the real lib/realtime.js socket handlers (via a minimal
// socket.io-shaped shim over a raw WebSocket), the real stores on an
// in-memory database, and a fake Jellyfin 12. Adds optional artificial
// one-way latency + jitter to every socket message in both directions.
//
// Usage: node tests/e2e/harness-server.js <videosDir> <port> [latencyMs] [jitterMs]
// Prints a JSON line with the room id and URLs once ready.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { RoomStore } = require('../../lib/rooms');
const { AppTable } = require('../../lib/store/app-table');
const { HostAuth } = require('../../lib/auth');
const { TitleCache, History, Watchlist, HiddenTitles, Plans } = require('../../lib/history');
const { createApp } = require('../../lib/app');
const { VoiceStore } = require('../../lib/voice');
if (process.env.E2E_FAKE_OS === '1') require('../fixtures/fake-opensubtitles').createFakeOpenSubtitles({}).server.listen(4107, '127.0.0.1');
let upstreamRefuse = false;
const harnessJobs = new (require('../../lib/jobs').JobQueue)({ log: { warn: (m) => console.error(m) } });
const harnessSegments = new (require('../../lib/history').SegmentStore)({});
if (process.env.E2E_FAKE_WHISPER === '1') require('../fixtures/fake-whisper').createFakeWhisper({}).server.listen(4108, '127.0.0.1');
// E2E_FAKE_LLM=1: a stand-in language model. Chat (D-174): into Chinese it
// answers with Chinese, into English with no Chinese; E2E_FAKE_LLM_BAD=1
// makes it chat back ("Sure! …"), which the checks must refuse.
const harnessLlm = process.env.E2E_FAKE_LLM === '1' ? {
  model: 'fake-model', ready: async () => ({ ok: true }),
  translate: async (lines) => lines.map((l) => `[AI] ${l}`),
  chat: async (messages) => {
    const sys = messages[0].content; const last = messages[messages.length - 1].content;
    const text = (/<message>([\s\S]*)<\/message>/.exec(last) || [])[1] || '';
    if (process.env.E2E_FAKE_LLM_BAD === '1') return `Sure! Here is a great answer about ${text}, which I made up.`;
    return /Simplified Chinese/.test(sys) ? `（AI译文）这是：${text}` : `[AI-EN] ${text.replace(/\p{Script=Han}/gu, 'z')}`;
  },
} : null;
const harnessChatTranslator = new (require('../../lib/chat-translate').ChatTranslator)({ llm: harnessLlm, basic: (t, s, g) => (app && app.basicTranslate ? app.basicTranslate(t, s, g) : null) });
// E2E_MUSIC=1: the host's own music folder (D-176), generated once in /tmp/e2e/music.
let harnessLocalMusic = null;
if (process.env.E2E_MUSIC === '1') {
  const { spawnSync } = require('child_process');
  const md = '/tmp/e2e/music';
  if (!fs.existsSync(path.join(md, '.made'))) {
    fs.mkdirSync(path.join(md, 'Night'), { recursive: true });
    spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x6f8fff:s=300x300:d=1', '-frames:v', '1', path.join(md, 'cover.png')]);
    spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=330:d=20', '-i', path.join(md, 'cover.png'), '-map', '0:a', '-map', '1:v', '-c:v', 'png', '-disposition:v', 'attached_pic', '-metadata', 'title=Moonlight', '-metadata', 'artist=Mochi Band', '-metadata', 'album=Night', path.join(md, 'Night', '01 Moonlight.mp3')]);
    spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=20', path.join(md, 'Boba - Rainy Day.flac')]);
    fs.rmSync(path.join(md, 'cover.png'), { force: true });
    fs.writeFileSync(path.join(md, '.made'), '');
  }
  fs.rmSync('/tmp/e2e/music-cache', { recursive: true, force: true });
  harnessLocalMusic = new (require('../../lib/music-local').LocalMusic)({ dir: md, cacheDir: '/tmp/e2e/music-cache', log: { warn() {} }, onReady: (key) => { if (realtime) realtime.titleRefreshed(key); } });
  harnessLocalMusic.scan();
}
// E2E_FAKE_YT=1: a stand-in yt-dlp and YouTube's media, captions, thumbnails and SponsorBlock (D-159).
let harnessYouTube = null;
if (process.env.E2E_FAKE_YT === '1') {
  const { spawnSync } = require('child_process');
  if (!fs.existsSync('/tmp/ytmedia/.fragmented')) {
    fs.mkdirSync('/tmp/ytmedia', { recursive: true });
    spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-an', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '/tmp/ytmedia/v.mp4']);
    spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=20', '-c:a', 'aac', '-b:a', '96k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '/tmp/ytmedia/a.m4a']);
  fs.writeFileSync('/tmp/ytmedia/.fragmented', '');
  }
  require('../fixtures/fake-yt-media').createFakeYtMedia().listen(4113, '127.0.0.1');
  process.env.FAKE_YT_MEDIA = 'http://127.0.0.1:4113';
  process.env.YT_SEARCH_BASE = 'http://127.0.0.1:4113';
  process.env.YTM_SEARCH_BASE = 'http://127.0.0.1:4113';
  process.env.LRCLIB_BASE = 'http://127.0.0.1:4113'; process.env.NETEASE_BASE = 'http://127.0.0.1:4113'; process.env.KUGOU_BASE = 'http://127.0.0.1:4113';
  fs.rmSync('/tmp/e2e/youtube', { recursive: true, force: true });
  const { YtDlp } = require('../../lib/youtube/ytdlp');
  const { YouTube } = require('../../lib/youtube');
  harnessYouTube = new YouTube({
    dir: '/tmp/e2e/youtube', ytdlp: new YtDlp({ bin: path.join(__dirname, '../fixtures/fake-ytdlp.js') }),
    fetchText: async (u) => { const r = await fetch(u); return r.ok ? r.text() : null; },
    fetchBuffer: async (u) => { const r = await fetch(u); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; },
    thumbBase: 'http://127.0.0.1:4113', sponsorBase: 'http://127.0.0.1:4113', log: { warn() {}, info() {} },
    onProgress: (id, m) => { if (realtime) realtime.youtubeProgress(`yt-${id}`, { state: m.state, progress: m.progress, error: m.error || null }); },
    onReady: (id, m, o = {}) => { if (realtime) realtime.titleRefreshed(o.audio ? `${o.slot === 'karaoke' ? 'ytk' : 'yta'}-${id}` : `yt-${id}`); },
    onSubtitles: (key) => { if (realtime) realtime.subtitlesChangedFor(key); },
  });
}
// E2E_RADIO=1: a stand-in GitHub (the collection) and stand-in stations (D-149).
let harnessRadio = null; let harnessRadioBrowse = null; let harnessTuner = null;
if (process.env.E2E_RADIO === '1') {
  const { createIcyStation, makeMp3 } = require('../fixtures/fake-icy');
  const icyStation = createIcyStation({ mp3: makeMp3('/tmp/e2e/icy.mp3'), title: 'Mochi Band - Moonlight' });
  const frame = Buffer.alloc(417); frame[0] = 0xff; frame[1] = 0xfb; frame[2] = 0x90; frame[3] = 0x64;
  const mp3 = Buffer.concat(Array.from({ length: 40 }, () => frame));
  http.createServer((req, res) => {
    // A real, endless station with ICY titles (D-179): for the checker and the tuner alike.
    if (req.url.startsWith('/good')) return icyStation.emit('request', req, res);
    if (req.url.startsWith('/hang')) return;
    res.writeHead(404); res.end();
  }).listen(4111, '127.0.0.1');
  const st = (n) => `http://127.0.0.1:4111/${n}`;
  const m3u = (rows) => `#EXTM3U\n${rows.map(([n, u]) => `#EXTINF:-1,${n}\n${u}`).join('\n')}\n`;
  const files = {
    '+checked+/trance.m3u': m3u([['Trance One', st('good/1')], ['Trance Two', st('good/2')], ['Gone Trance', st('dead/1')]]),
    'jazz.m3u': m3u([['Late Jazz', st('good/3')], ['Trance One', st('good/1')], ['Quiet Jazz', st('hang/1')]]),
    'icecast/80s.m3u': m3u([['Eighties Gold', st('good/4')]]),
    '---everything-full.m3u': m3u([['From the giant file', st('good/99')]]),
  };
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/repos/test/radio/git/trees/main') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ tree: Object.keys(files).map((p) => ({ path: p, type: 'blob', sha: require('crypto').createHash('sha1').update(files[p]).digest('hex'), size: files[p].length })), truncated: false }));
    }
    // The whole collection as one archive (D-162).
    if (u.pathname === '/test/radio/tar.gz/refs/heads/main') { const gz = require('../fixtures/targz').tarGz(files, 'radio-main'); res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': gz.length }); return res.end(gz); }
    const m = u.pathname.match(/^\/test\/radio\/main\/(.+)$/);
    const name = m && decodeURIComponent(m[1]);
    if (name && files[name]) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(files[name]); }
    res.writeHead(404); res.end();
  }).listen(4112, '127.0.0.1');
  fs.rmSync('/tmp/e2e/radio.db', { force: true }); fs.rmSync('/tmp/e2e/radio.db-wal', { force: true }); fs.rmSync('/tmp/e2e/radio.db-shm', { force: true });
  const { RadioCatalog } = require('../../lib/radio/catalog');
  const { RadioBuilder } = require('../../lib/radio/builder');
  const { GitHubSource } = require('../../lib/radio/source');
  harnessRadio = new RadioBuilder({
    catalog: new RadioCatalog({ file: '/tmp/e2e/radio.db' }),
    source: (() => { process.env.RADIO_TARBALL_BASE = 'http://127.0.0.1:4112'; const g = new GitHubSource({ repo: 'test/radio', api: 'http://127.0.0.1:4112', raw: 'http://127.0.0.1:4112' }); g.useGit = false; return g; })(), // the archive route (no network for git here)
    allowPrivate: (ip) => ip === '127.0.0.1', batchFiles: 2, batchChecks: 3, readPauseMs: 0, retryMs: 1000,
  });
  setTimeout(() => harnessRadio.start(), 500);
  // Listening (D-179): the Radio tab's view and the tuner (loopback stations allowed here).
  harnessRadioBrowse = new (require('../../lib/radio/browse').RadioBrowse)({ file: '/tmp/e2e/radio.db' });
  harnessTuner = new (require('../../lib/radio/tuner').Tuner)({ dir: '/tmp/e2e/radio-live', allowPrivate: (ip) => ip === '127.0.0.1', idleMs: 5000,
    onReady: (id) => { if (realtime) realtime.titleRefreshed(`radio-${id}`); }, onNowPlaying: (id, t) => { if (realtime) realtime.radioNow(id, t); }, onFail: (id, w) => { if (realtime) realtime.radioFailed(id, w); } });
}
const harnessProblems = new (require('../../lib/status').Problems)();
harnessProblems.add('warn', ['[test] a sample warning with a token abcdefghijklmnopqrstuvwxyz0123456789']);
const voice = new VoiceStore({ log: { log() {}, warn() {}, error: console.error } });
const photos = new VoiceStore({ log: { log() {}, warn() {}, error: console.error }, kind: 'photo' });
const { Library } = require('../../lib/library');
const { attachRealtime } = require('../../lib/realtime');
const { MediaSigner } = require('../../lib/signing');
const { ReportStore } = require('../../lib/reports');
const { SubtitleStore } = require('../../lib/subtitles/store');
const { safeFetch } = require('../../lib/net/safe-fetch');
const { LinkStore } = require('../../lib/providers/links');
const { JellyfinClient, JellyfinProvider, setupJellyfin } = require('../../lib/providers/jellyfin');
const { createFakeJellyfin } = require('../fixtures/fake-jellyfin');
const os = require('os');

const [, , videosDir, portArg, latArg, jitArg] = process.argv;
const PORT = Number(portArg) || 4100;
const LATENCY = Number(latArg) || 0;
const JITTER = Number(jitArg) || 0;
const PUBLIC = path.join(__dirname, '../../public');
const quiet = { log() {}, warn() {}, error: console.error };
fs.rmSync('/tmp/e2e/uploads', { recursive: true, force: true }); fs.mkdirSync('/tmp/e2e/uploads', { recursive: true });
// Smooth copies (D-138): a real source for a library title (E2E_PREPARE_SOURCE).
fs.rmSync('/tmp/e2e/smooth', { recursive: true, force: true });
const harnessPrepared = new (require('../../lib/prepare').PreparedStore)({ root: '/tmp/e2e/smooth' });
const harnessUploads = new (require('../../lib/uploads').Uploads)({ dir: '/tmp/e2e/uploads', maxBytes: 200 * 1024 * 1024, freeBytes: 500 * 1024 ** 3, log: quiet });

const db = new AppTable();
const titles = new TitleCache({ table: db });
const history = new History({ table: db });
const watchlist = new Watchlist({ table: db });
const hidden = new HiddenTitles({ table: db });
const plans = new Plans({ table: db });
const auth = new HostAuth({ password: 'test', table: db, log: quiet });
const signer = new MediaSigner(crypto.randomBytes(32));
const library = new Library({ videosDir, log: quiet, titles, posterKey: signer.key });
library.prepared = harnessPrepared;
library.youtube = harnessYouTube; // D-159
library.localMusic = harnessLocalMusic; // D-176
library.radioTitles = require('../../lib/radio/titles').makeRadioTitles({ getBrowse: () => harnessRadioBrowse, getTuner: () => harnessTuner });
if (process.env.E2E_PREPARE_SOURCE) {
  const orig = library.mediaSource.bind(library);
  library.mediaSource = (id) => (id.startsWith('jf-') ? { input: process.env.E2E_PREPARE_SOURCE, streamIndex: null, language: null, durationSeconds: 10 } : orig(id));
}
const reports = new ReportStore({ table: db, log: quiet });
const subtitles = new SubtitleStore({ log: quiet });
if (harnessYouTube) { harnessYouTube.subtitles = subtitles; harnessYouTube.segments = harnessSegments; } // captions and skip segments (D-159)
// Links may use this harness's own /upstream/ files (127.0.0.1) as a stand-in
// for an external site; every other private address stays blocked.
const links = new LinkStore({ macKey: crypto.randomBytes(32), log: quiet, fetchOptions: { allowPrivate: (ip) => ip === '127.0.0.1' } });
library.attachLinks(links);
// The host's screen share (spec 11.2). When it ends (stopped, the host's
// page went away, or ffmpeg gave up), the room goes back to what it was
// playing before, paused where it was.
const screens = new (require('../../lib/live/screenshare').ScreenShares)({
  dir: fs.mkdtempSync(path.join(require('os').tmpdir(), 'e2e-live-')),
  onEnded(s, reason) {
    const room = rooms.get(s.roomId);
    if (!room || room.videoId !== `screen-${s.id}` || !realtime) return;
    if (reason === 'replaced') return;
    realtime.setTitle(room, s.previous ? s.previous.titleKey : null, { resume: false, resumeAt: s.previous ? s.previous.position : 0 });
  },
});
library.attachScreens(screens);
// A fake Jellyfin 12, so the library flows can be tested end to end.
let jellyfin = null;
// Test hook: hold the library back, to see rooms waiting for it (/api/test/library-online).
const DELAY_LIBRARY = process.env.E2E_LIBRARY_OFFLINE === '1';
// E2E_SERIES=1: Some Show gets a second episode (tests of what comes next).
const fakeJf = createFakeJellyfin({ segmentBytes: 8192, extraItems: process.env.E2E_SERIES === '1' ? [{ Id: 'ddd444', Name: 'Second', Type: 'Episode', SeriesName: 'Some Show', ParentIndexNumber: 1, IndexNumber: 2, RunTimeTicks: 25_000_000_000, DateCreated: '2026-10-04T10:00:00Z', ImageTags: {}, Path: '/media/downloads/Some.Show.S01E02.mkv', MediaStreams: [{ Type: 'Video', Index: 0, Width: 1280, Height: 720 }, { Type: 'Audio', Index: 1, Language: 'eng' }] }] : [] });
fakeJf.server.listen(0, '127.0.0.1', async () => {
  const client = new JellyfinClient({ baseUrl: `http://127.0.0.1:${fakeJf.server.address().port}` });
  const conn = await setupJellyfin(client, { adminUser: 'u', adminPassword: 'p', libraryPath: '/media/downloads', log: quiet });
  client.apiKey = conn.apiKey;
  jellyfin = new JellyfinProvider({ client, userId: conn.userId, macKey: crypto.randomBytes(32), log: quiet });
  library.attachJellyfin(jellyfin);
  if (!DELAY_LIBRARY) await jellyfin.refresh();
});
const origin = `http://127.0.0.1:${PORT}`;
const { playerUrl } = require('../../lib/addresses');
let realtime = null;
const rooms = new RoomStore({
  db, log: quiet,
  onEmpty: (room) => { voice.roomEmpty(room.id); photos.roomEmpty(room.id); },
  onOccupied: (room) => { voice.roomOccupied(room.id); photos.roomOccupied(room.id); },
  onProgress(room, position, { force }) {
    const v = library.describe(room.videoId);
    if (!v || v.pending || (v.link && v.link.live)) return;
    history.record(room.id, room.videoId, position, { duration: (realtime && realtime.durationOf(room.videoId)) || v.runtimeSeconds, force });
  },
});

// --- minimal socket.io-shaped namespace ---------------------------------
class Delay {
  constructor() { this.last = 0; }
  run(fn) {
    const at = Math.max(this.last, Date.now() + LATENCY + Math.random() * JITTER);
    this.last = at;
    setTimeout(fn, at - Date.now());
  }
}
class FakeSocket {
  constructor(nsp, conn, req) {
    this.nsp = nsp; this.conn = conn; this.id = crypto.randomBytes(6).toString('hex');
    this.handshake = { headers: req.headers }; this.handlers = {}; this.rooms = new Set();
    this.out = new Delay(); this.inn = new Delay();
  }
  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
  emit(ev, ...args) { this.out.run(() => this.conn.send(JSON.stringify({ t: 'e', ev, args }))); }
  join(room) { this.rooms.add(room); if (!this.nsp.roomMap.has(room)) this.nsp.roomMap.set(room, new Set()); this.nsp.roomMap.get(room).add(this.id); }
  leave(room) { this.rooms.delete(room); const set = this.nsp.roomMap.get(room); if (set) set.delete(this.id); }
  to(room) { return { emit: (ev, ...args) => this.nsp.broadcast(room, this.id, ev, args) }; }
  disconnect() { this.out.run(() => this.conn.close()); } // after queued messages, like socket.io
  receive(msg) {
    this.inn.run(() => {
      const args = msg.args || [];
      if (msg.ack) args.push((...r) => this.out.run(() => this.conn.send(JSON.stringify({ t: 'a', id: msg.ack, args: r }))));
      for (const h of this.handlers[msg.ev] || []) h(...args);
    });
  }
  closed() {
    this.inn.run(() => {
      for (const r of this.rooms) this.leave(r);
      this.nsp.sockets.delete(this.id);
      for (const h of this.handlers.disconnect || []) h('transport close');
    });
  }
}
const nsp = {
  sockets: new Map(), roomMap: new Map(), handlers: [],
  on(ev, fn) { if (ev === 'connection') this.handlers.push(fn); },
  to(room) { return { emit: (ev, ...args) => this.broadcast(room, null, ev, args) }; },
  broadcast(room, except, ev, args) {
    for (const id of this.roomMap.get(room) || []) if (id !== except) { const s = this.sockets.get(id); if (s) s.emit(ev, ...args); }
  },
};
links.onExpired = (id, status) => { if (realtime) realtime.linkExpired(id, status); };
const harnessMusicLog = new (require('../../lib/history').MusicLog)({}); // one store for both (D-197)
const harnessPlacePhotos = new (require('../../lib/explore/photos').PlacePhotos)({ dir: '/tmp/e2e/place-photos' });
const harnessTourClips = new (require('../../lib/explore/photos').TourClips)({ dir: '/tmp/e2e/tour-clips' });
const harnessCedict = new (require('../../lib/learn/cedict').Cedict)({ dir: '/tmp/e2e/learn', url: 'http://127.0.0.1:4113/cedict.txt.gz' });
require('fs').rmSync('/tmp/e2e/learn', { recursive: true, force: true });
// Learn's voice (D-202): a stand-in Piper (makes a short tone), its two voices stand-in files.
require('fs').mkdirSync('/tmp/e2e/learn-voice', { recursive: true }); for (const f of ['zh.onnx', 'en.onnx']) require('fs').writeFileSync(`/tmp/e2e/learn-voice/${f}`, 'x');
const harnessVoice = new (require('../../lib/learn/tts').Voice)({ dir: '/tmp/e2e/learn', bin: require('path').join(__dirname, '../fixtures/fake-piper.sh'), voices: { zh: '/tmp/e2e/learn-voice/zh.onnx', en: '/tmp/e2e/learn-voice/en.onnx' }, auto: false });
// Learn's clock, moved by a test (days pass in a second): a control on 127.0.0.1:4198, the harness only.
let harnessLearnShift = 0;
require('http').createServer((req, res) => { const m = /^\/learn-shift\?ms=(-?\d+)/.exec(req.url); if (m) harnessLearnShift += Number(m[1]); res.writeHead(200); res.end(String(harnessLearnShift)); }).listen(4198, '127.0.0.1');
const harnessLearn = new (require('../../lib/learn/store').Learn)({ store: harnessMusicLog, now: () => Date.now() + harnessLearnShift });
const harnessGuide = new (require('../../lib/explore/guide').Guide)({ commons: 'http://127.0.0.1:4113', wiki: (lang) => `http://127.0.0.1:4113/wiki-${lang}` });
require('fs').rmSync('/tmp/e2e/map-tiles', { recursive: true, force: true });
realtime = attachRealtime(nsp, { rooms, library, playerUrl, publicOrigin: () => origin, signer, reports, subtitles, history, watchlist, voice, photos, hidden, plans, safetyBroadcastMs: 10000, chatTranslator: harnessChatTranslator, musicLog: harnessMusicLog, exploreGeo: new (require('../../lib/explore/geo').Geo)({ base: 'http://127.0.0.1:4113', store: harnessMusicLog }), placePhotos: harnessPlacePhotos, tourClips: harnessTourClips, duelPhotos: (lat, lon) => harnessGuide.photos(lat, lon), learn: harnessLearn, cedict: harnessCedict, learnVoice: harnessVoice, canTranscribe: process.env.E2E_FAKE_WHISPER === '1',
  workFor: (key) => { const l = harnessJobs.list(); const live = [l.running, ...l.queued].filter((j) => j && j.titleKey === key); const prep = live.find((j) => j.kind === 'prepare');
    return { chinese: live.some((j) => j.kind === 'transcribe') || (app && app.chineseBusy ? app.chineseBusy(key) : false), preparing: prep ? (prep.progress || 0) : null, canChinese: process.env.E2E_FAKE_WHISPER === '1' || subtitles.list(key).some((m) => /^en/.test(m.language || '')) }; },
  // Looked up when called: the app is created below.
  onVideoInUse: (id) => { if (harnessYouTube && id.startsWith('yt-')) harnessYouTube.add(id.slice(3)).catch(() => {}); if (harnessYouTube && id.startsWith('yta-')) harnessYouTube.addAudio(id.slice(4)).catch(() => {}); if (harnessYouTube && id.startsWith('ytk-')) { harnessYouTube.addKaraoke(id.slice(4)).catch(() => {}); harnessYouTube.add(id.slice(4), { wait: false }).catch(() => {}); } if (harnessLocalMusic && id.startsWith('local-')) harnessLocalMusic.ensure(id.slice(6)); if (harnessTuner && /^radio-\d+$/.test(id)) { const st = harnessRadioBrowse.get(Number(id.slice(6))); if (st) harnessTuner.tune(st, 'rooms').catch(() => {}); } try { app.autoPrepareNext(id); } catch { /* not yet */ } },
  prepareSong: (key, it) => { if (harnessYouTube && /^yt[ak]-/.test(key) && !harnessYouTube.get(key.slice(4))) harnessYouTube.addLazy(key.slice(4), it.title, it.duration); },
  renderKaraokeKey: (id, k) => harnessYouTube.renderKey(id, k),
  playGames: { duel: require('../../lib/play/games/duel'), wyr: require('../../lib/play/games/wyr'), draw: require('../../lib/play/games/draw'), canvas: require('../../lib/play/games/draw').canvas, knowme: require('../../lib/play/games/knowme'), gomoku: require('../../lib/play/games/boards').gomoku, connect4: require('../../lib/play/games/boards').connect4, reversi: require('../../lib/play/games/boards').reversi, chess: require('../../lib/play/games/boards').chess, xiangqi: require('../../lib/play/games/boards').xiangqi },
  musicRadio: (key) => (harnessYouTube ? harnessYouTube.mix(key.replace(/^yta-/, '')) : Promise.resolve([])),
  onSettingsChanged: (room, before, after) => { if (after.autoPrepareNext && !before.autoPrepareNext && room.videoId) app.autoPrepareNext(room.videoId); } });

// --- minimal WebSocket server --------------------------------------------
function wsConn(sock, onMessage, onClose) {
  let buf = Buffer.alloc(0);
  let open = true;
  const close = () => { if (!open) return; open = false; try { sock.end(Buffer.from([0x88, 0])); } catch {} sock.destroy(); onClose(); };
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f; const masked = buf[1] & 0x80; let len = buf[1] & 0x7f; let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let payload = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) { const k = buf.subarray(off, off + 4); payload = Buffer.from(payload.map((b, i) => b ^ k[i % 4])); }
      buf = buf.subarray(need);
      if (op === 8) return close();
      if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
      if (op === 1) onMessage(payload.toString('utf8'));
    }
  });
  sock.on('close', close);
  sock.on('error', close);
  return {
    send(str) {
      if (!open) return;
      const p = Buffer.from(str);
      let head;
      if (p.length < 126) head = Buffer.from([0x81, p.length]);
      else if (p.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(p.length, 2); }
      else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(p.length), 2); }
      sock.write(Buffer.concat([head, p]));
    },
    close,
  };
}

// --- HTTP: the real app, plus a few test-only routes ---------------------
function sendJson(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
const app = createApp({
  localOrigin: `http://127.0.0.1:${PORT}`, // its jobs read a link through its own relay (D-205)
  rooms, library, signer, reports, subtitles, links, auth, history, watchlist, titles, voice, photos,
  getJellyfin: () => jellyfin, getRealtime: () => realtime,
  publicOrigin: () => origin, playerUrl, publicDir: PUBLIC, log: quiet,
  screens,
  status: () => require('../../lib/status').collectStatus({
    rooms, library, reports, table: db, problems: harnessProblems, dataDir: os.tmpdir(), domain: '', version: 'test',
    quickOrigin: () => null, presence: (id) => realtime.presence(id), lastGuestJoin: () => realtime.lastGuestJoin(),
    getJellyfin: () => jellyfin, libraryConfigured: true, jellyfinVersion: () => '12.0.0 (fake)', passwordConfigured: true, passwordShort: true,
    jobs: harnessJobs, prepared: harnessPrepared, library, getRadio: () => harnessRadio, youtube: harnessYouTube, transcriber: process.env.E2E_FAKE_WHISPER === '1' ? require('../../lib/subtitles/whisper').makeTranscriber({ url: 'http://127.0.0.1:4108' }) : null,
  }),
  // Stand-in for LibreTranslate.
  fetchImpl: async (_url, opts) => { const b = JSON.parse(opts.body); return { ok: true, json: async () => ({ translatedText: Array.isArray(b.q) ? b.q.map((x) => `[${b.target}] ${x}`) : `[${b.target}] ${b.q}` }) }; },
  // Test-only: subtitle links may point at the harness's own "external site".
  fetchOptions: process.env.E2E_ALLOW_PRIVATE_SUBS === '1' ? { allowPrivate: true } : undefined,
  // A stand-in language model (E2E_FAKE_LLM=1): prefixes lines with [AI].
  llm: harnessLlm || undefined,
  chatTranslator: harnessChatTranslator,
  // A stand-in transcription server (E2E_FAKE_WHISPER=1), on port 4108.
  transcriber: process.env.E2E_FAKE_WHISPER === '1' ? require('../../lib/subtitles/whisper').makeTranscriber({ url: 'http://127.0.0.1:4108' }) : undefined,
  jobs: harnessJobs,
  segmentStore: harnessSegments,
  uploads: harnessUploads,
  prepared: harnessPrepared, prepareEncoder: 'libx264', prepareSkipSpaceCheck: true, // the test sandbox's disk is small
  getRadio: () => harnessRadio,
  youtube: harnessYouTube,
  lyrics: new (require('../../lib/music-lyrics').Lyrics)({ cacheDir: fs.mkdtempSync(path.join(require('os').tmpdir(), 'lyr-')), fetchJson: async (u) => (await fetch(u)).json(), translateLines: async (lines, from, to) => { await new Promise((r) => setTimeout(r, 300)); return lines.map((l) => (to === 'zh' ? `（译）${l}` : `[EN] ${l}`)); } }),
  takes: new (require('../../lib/karaoke-takes').Takes)({ dir: '/tmp/e2e/karaoke-takes' }),
  guide: harnessGuide, learn: harnessLearn, learnVoice: harnessVoice, imageCache: new (require('../../lib/explore/photos').ImageCache)({ dir: '/tmp/e2e/map-images' }), imageHosts: /^http:\/\/127\.0\.0\.1:4113\//, placePhotos: harnessPlacePhotos, tourClips: harnessTourClips,
  tiles: new (require('../../lib/explore/tiles').TileCache)({ dir: '/tmp/e2e/map-tiles', url: 'http://127.0.0.1:4113/tiles/{z}/{x}/{y}.png' }), weather: new (require('../../lib/explore/weather').Weather)({ base: 'http://127.0.0.1:4113' }),
  localMusic: harnessLocalMusic, getRadioBrowse: () => harnessRadioBrowse, getRadioTuner: () => harnessTuner,
  // A stand-in OpenSubtitles (E2E_FAKE_OS=1), on port 4107.
  openSubtitles: process.env.E2E_FAKE_OS === '1' ? new (require('../../lib/subtitles/opensubtitles').OpenSubtitles)({ apiKey: 'test-key', baseUrl: 'http://127.0.0.1:4107/api/v1' }) : undefined,
});

async function testRoutes(req, res, pathname) {
  const url = new URL(req.url, origin);
  if (pathname === '/socket.io/socket.io.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end(fs.readFileSync(path.join(__dirname, 'fake-io-client.js')));
    return true;
  }
  if (pathname === '/vendor/hls/hls.min.js' && process.env.E2E_HLS_STUB === '1') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end(fs.readFileSync(path.join(__dirname, 'stubs', 'hls-stub.js')));
    return true;
  }
  // A stand-in "external site": unauthenticated files, with ranges.
  // A stream server that starts refusing (an expired link, D-134).
  if (pathname === '/api/test/upstream-refuse' && req.method === 'POST') { upstreamRefuse = !upstreamRefuse; sendJson(res, 200, { ok: true, refusing: upstreamRefuse }); return true; }
  if (pathname.startsWith('/upstream/') && upstreamRefuse && !pathname.includes('fresh')) { res.writeHead(403); res.end(); return true; }
  if (pathname.startsWith('/upstream-fresh/')) { pathname = pathname.replace('/upstream-fresh/', '/upstream/'); }
  if (pathname.startsWith('/upstream/')) {
    const name = path.basename(pathname);
    const f = name === 'movie.mp4' ? path.join(videosDir, 'prepared', 'test-movie', 'off.mp4') : path.join(videosDir, 'upstream', name);
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return true; }
    const buf = fs.readFileSync(f);
    const type = name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('.ts') ? 'video/mp2t' : name.endsWith('.mp4') ? 'video/mp4' : 'text/html';
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) { const s0 = Number(m[1]); const e0 = m[2] ? Number(m[2]) : buf.length - 1; res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${s0}-${e0}/${buf.length}`, 'Content-Length': e0 - s0 + 1, 'Accept-Ranges': 'bytes' }); res.end(buf.subarray(s0, e0 + 1)); return true; }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Accept-Ranges': 'bytes' });
    res.end(buf);
    return true;
  }
  let lm;
  // Treat a link as live, to exercise the live timeline without a real live stream.
  if ((lm = /^\/api\/test\/mark-live\/([^/]+)$/.exec(pathname))) {
    const l = links.get(lm[1]); if (l) l.live = true;
    sendJson(res, l ? 200 : 404, { ok: !!l });
    return true;
  }
  // Add a subtitle track to a title, and tell its rooms (D-126 tests).
  if (pathname === '/api/test/add-subtitle' && req.method === 'POST') {
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      const b = JSON.parse(body || '{}');
      const r = subtitles.add(b.video, { buffer: Buffer.from(b.text), fileName: b.name || 'test.srt', addedBy: 'host', origin: 'upload', language: b.language || null });
      if (r.ok && realtime) realtime.subtitlesChangedFor(b.video);
      sendJson(res, 200, r);
    });
    return true;
  }
  // Detected intros/credits for a title (tests of the skip button, D-121).
  if (pathname === '/api/test/segments' && req.method === 'POST') {
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => { const b = JSON.parse(body || '{}'); harnessSegments.set(b.video, b.segments || []); sendJson(res, 200, { ok: true }); });
    return true;
  }
  // How many lines each subtitle track of a title has (made in pieces, D-118).
  if (pathname === '/api/test/subtitle-counts') {
    const v = new URL(req.url, 'http://x').searchParams.get('video');
    const counts = {};
    for (const m of subtitles.list(v)) { const e = subtitles.find(m.id); counts[m.label] = e ? e.cues.length : 0; }
    sendJson(res, 200, { ok: true, counts });
    return true;
  }
  // How many voice clips are on disk (spec 12.5: none once both have left).
  if (pathname === '/api/test/voice-files') {
    const walk = (d) => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [e.name]) : [];
    sendJson(res, 200, { ok: true, files: walk(voice.dir).length, photos: walk(photos.dir).length });
    return true;
  }
  // Let the (held back) library come online now.
  if (pathname === '/api/test/library-online') {
    await jellyfin.refresh();
    realtime.libraryReady();
    sendJson(res, 200, { ok: jellyfin.online });
    return true;
  }
  // What the title cache would hold after a restart: { id, title }.
  if (pathname === '/api/test/remember-title' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    const b = JSON.parse(body);
    titles.remember({ id: b.id, title: b.title, variants: [{ id: 'auto', label: 'Off', offsetSeconds: 0 }], jellyfin: true, link: null, series: null });
    sendJson(res, 200, { ok: true });
    return true;
  }
  // Rooms for a test: { videoId } (or nothing for an empty room).
  if (pathname === '/api/test/room' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    const b = body ? JSON.parse(body) : {};
    const room = rooms.create(b.videoId || null);
    sendJson(res, 200, { ok: true, roomId: room.id, host: playerUrl(origin, room, 'host'), guest: playerUrl(origin, room, 'guest') });
    return true;
  }
  return false;
}
const server = http.createServer((req, res) => { app(req, res, testRoutes); });

server.on('upgrade', (req, sock) => {
  if (!req.url.startsWith('/fake-ws')) return sock.destroy();
  const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let socket = null;
  const conn = wsConn(sock, (text) => socket.receive(JSON.parse(text)), () => socket && socket.closed());
  socket = new FakeSocket(nsp, conn, req);
  nsp.sockets.set(socket.id, socket);
  for (const h of nsp.handlers) h(socket);
});

server.listen(PORT, '127.0.0.1', () => {
  const movie = rooms.create('test-movie');
  const show = rooms.create('show-ep01');
  const our = rooms.ensurePermanent();
  console.log(JSON.stringify({
    ready: true,
    our: { id: our.id, host: playerUrl(origin, our, 'host'), guest: playerUrl(origin, our, 'guest') },
    movie: { host: playerUrl(origin, movie, 'host'), guest: playerUrl(origin, movie, 'guest') },
    show: { host: playerUrl(origin, show, 'host'), guest: playerUrl(origin, show, 'guest') },
  }));
});
// To try it by hand: point it at a folder laid out like ./videos (it
// expects a "test-movie" and a "show-ep01" entry), then open the printed
// host and guest URLs in two browser windows.
