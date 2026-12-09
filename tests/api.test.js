// The HTTP app (lib/app.js) over a real socket, and the real server.js
// booting end to end (spec A.2, 13.1–13.2, 16).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { AppTable } = require('../lib/store/app-table');
const { RoomStore } = require('../lib/rooms');
const { Identity } = require('../lib/identity');
const { Tenants } = require('../lib/tenants');
const { fakeCognito } = require('./fixtures/fakeaws');
const { TitleCache, History, Watchlist } = require('../lib/history');
const { Library } = require('../lib/library');
const { MediaSigner } = require('../lib/signing');
const { ReportStore } = require('../lib/reports');
const { SubtitleStore } = require('../lib/subtitles/store');
const { LinkStore } = require('../lib/providers/links');
const { attachRealtime } = require('../lib/realtime');
const { createApp } = require('../lib/app');
const { playerUrl } = require('../lib/origin');
const { MemoryCatalog } = require('../lib/catalog');

const quiet = { log() {}, warn() {}, error() {} };
const PUBLIC = path.join(__dirname, '..', 'public');

function fakeNamespace() {
  const sent = [];
  return { sent, sockets: new Map(), on() {}, to: (room) => ({ emit: (ev, data) => sent.push({ room, ev, data }) }) };
}

async function startApp({ extra } = {}) {
  const db = new AppTable();
  const videosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-videos-'));
  const signer = new MediaSigner(crypto.randomBytes(32));
  const titles = new TitleCache({ table: db });
  // The owner of the test titles (tenant t1), already signed up.
  const cognito = fakeCognito();
  cognito.addUser('host@example.com', 'a-long-password', 't1');
  cognito.addUser('b@example.com', 'b-long-password', 't2'); // another owner, with titles of their own
  const deps = {
    rooms: new RoomStore({ table: db, log: quiet }),
    library: new Library({ catalog: new MemoryCatalog([{ id: 'test-movie', tenantId: 't1', title: 'Test Movie', hls: '/media/t1/test-movie/master.m3u8', runtimeSeconds: 120 }, { id: 'b-movie', tenantId: 't2', title: 'B’s Movie', hls: '/media/t2/b-movie/master.m3u8', runtimeSeconds: 90 }]), titles, log: quiet }),
    signer, titles,
    reports: new ReportStore({ table: db, log: quiet }),
    subtitles: new SubtitleStore({ log: quiet }),
    links: new LinkStore({ macKey: crypto.randomBytes(32), log: quiet }),
    cognito, identity: new Identity({ devSecret: cognito.devSecret }),
    history: new History({ table: db }),
    watchlist: new Watchlist({ table: db }),
    publicOrigin: () => 'https://guest.example', playerUrl, publicDir: PUBLIC, log: quiet,
  };
  deps.library.attachLinks(deps.links);
  deps.tenants = new Tenants({ table: db, rooms: deps.rooms, log: quiet });
  const nsp = fakeNamespace();
  const realtime = attachRealtime(nsp, { ...deps, safetyBroadcastMs: 60_000 });
  const { Problems, collectStatus } = require('../lib/status');
  const problems = new Problems();
  problems.add('error', ['[test] failed with token', deps.tenants.permanentRoom('t1').guestToken]);
  deps.status = () => collectStatus({ ...deps, problems, table: db, dataDir: videosDir, version: 'test', presence: (id) => realtime.presence(id), lastGuestJoin: () => realtime.lastGuestJoin(), libraryConfigured: false, passwordConfigured: true, passwordShort: false });
  if (extra) extra(deps);
  const handle = createApp({ ...deps, getRealtime: () => realtime });
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, { body, headers = {} } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    return { status: r.status, headers: r.headers, json, text };
  };
  const signIn = async (email = 'host@example.com', password = 'a-long-password') => ({ Authorization: `Bearer ${(await call('POST', '/api/auth/login', { body: { email, password } })).json.idToken}` });
  return { signIn, handle, ...deps, nsp, server, base, call, close: () => new Promise((r) => server.close(r)) };
}

test('owners: sign up, confirm, log in through core to Cognito; the token does what the password did; wrong ones refused', async (t) => {
  const app = await startApp();
  t.after(app.close);
  assert.equal((await app.call('GET', '/api/videos')).status, 401, 'not signed in');
  assert.equal((await app.call('POST', '/api/auth/signup', { body: { email: 'not-an-email', password: 'long-enough-1' } })).json.error, 'bad_email');
  const up = await app.call('POST', '/api/auth/signup', { body: { email: 'New@Example.com', password: 'long-enough-1' } });
  assert.equal(up.status, 200); assert.equal(up.json.confirm, true);
  assert.equal((await app.call('POST', '/api/auth/signup', { body: { email: 'new@example.com', password: 'long-enough-1' } })).status, 409, 'once');
  assert.equal((await app.call('POST', '/api/auth/login', { body: { email: 'new@example.com', password: 'long-enough-1' } })).json.error, 'not_confirmed');
  assert.equal((await app.call('POST', '/api/auth/confirm', { body: { email: 'new@example.com', code: '000000' } })).json.error, 'bad_code');
  assert.equal((await app.call('POST', '/api/auth/confirm', { body: { email: 'new@example.com', code: '123456' } })).status, 200);
  assert.equal((await app.call('POST', '/api/auth/login', { body: { email: 'new@example.com', password: 'wrong' } })).status, 401);
  const ok = await app.call('POST', '/api/auth/login', { body: { email: 'new@example.com', password: 'long-enough-1' } });
  assert.equal(ok.status, 200); assert.ok(ok.json.idToken && ok.json.refreshToken && ok.json.accessToken);
  const S = { Authorization: `Bearer ${ok.json.idToken}` };
  const me = (await app.call('GET', '/api/auth/me', { headers: S })).json;
  assert.equal(me.signedIn, true); assert.equal(me.email, 'new@example.com');
  const home = await app.call('GET', '/api/home', { headers: S });
  assert.equal(home.status, 200); assert.match(home.json.ourRoom.roomId, /^[A-Z2-9]{6}$/, 'their own room, made on first sign-in');
  assert.notEqual(home.json.ourRoom.roomId, app.tenants.permanentRoom('t1').id, 'not the other owner’s');
  assert.deepEqual((await app.call('GET', '/api/videos', { headers: S })).json.library, [], 'a new owner sees none of another owner’s uploads');
  assert.equal((await app.call('GET', '/api/videos', { headers: { Authorization: `Bearer ${ok.json.idToken}x` } })).status, 401, 'a changed token is refused');
  const r = await app.call('POST', '/api/auth/refresh', { body: { refreshToken: ok.json.refreshToken } });
  assert.equal(r.status, 200); assert.ok(r.json.idToken);
  assert.equal((await app.call('POST', '/api/auth/logout', { body: { accessToken: ok.json.accessToken } })).status, 200);
  assert.equal((await app.call('POST', '/api/auth/refresh', { body: { refreshToken: ok.json.refreshToken } })).status, 401, 'signed out everywhere');
});

test('Our room: home shows it, picking a title tells the room, resetting the link kicks the old guest', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const S = await app.signIn();
  const home = await app.call('GET', '/api/home', { headers: S });
  assert.equal(home.status, 200);
  const our = home.json.ourRoom;
  assert.ok(our.guestUrl.startsWith('https://guest.example/player.html?room='));
  assert.ok(our.hostUrl.startsWith(app.base));
  assert.equal(our.nowPlaying, null);
  const room = app.rooms.get(our.roomId);

  assert.equal((await app.call('POST', `/api/rooms/${our.roomId}/title`, { body: { titleKey: 'nope' }, headers: S })).json.error, 'unknown_video_id');
  const pick = await app.call('POST', `/api/rooms/${our.roomId}/title`, { body: { titleKey: 'test-movie' }, headers: S });
  assert.equal(pick.status, 200);
  assert.equal(room.videoId, 'test-movie');
  const ev = app.nsp.sent.find((m) => m.ev === 'title');
  assert.equal(ev.room, our.roomId);
  assert.equal(ev.data.video.title, 'Test Movie');
  assert.equal((await app.call('GET', '/api/home', { headers: S })).json.ourRoom.nowPlaying.title, 'Test Movie');

  // Reset the guest link.
  const oldToken = room.guestToken;
  const kicked = [];
  app.nsp.sockets.set('guest-socket', { emit: (ev, d) => kicked.push([ev, d]), disconnect() {} });
  room.seats.guest = 'guest-socket';
  const reset = await app.call('POST', '/api/our-room/reset-guest', { headers: S });
  assert.equal(reset.status, 200);
  assert.notEqual(room.guestToken, oldToken);
  assert.ok(reset.json.guestUrl.includes(encodeURIComponent(room.guestToken)));
  assert.deepEqual(kicked, [['kicked', { reason: 'link-reset' }]]);
  assert.equal(room.seats.guest, null);
  assert.equal(app.rooms.isReplacedToken(room, 'guest', oldToken), true);
  // Only the host can do any of this.
  assert.equal((await app.call('POST', '/api/our-room/reset-guest')).status, 401);
  assert.equal((await app.call('POST', `/api/rooms/${our.roomId}/title`, { body: { titleKey: 'test-movie' } })).status, 401);
});

test('static files: security headers, revalidation, no way out of public/', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const page = await app.call('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const etag = page.headers.get('etag');
  const again = await fetch(`${app.base}/`, { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  for (const p of ['/../server.js', '/%2e%2e/server.js', '/..%2fserver.js', '/js/../../package.json', '/%00']) {
    assert.equal((await app.call('GET', p)).status, 404, p);
  }
  assert.equal((await app.call('GET', '/api/nothing-here')).json.error, 'not_found');
  assert.equal((await app.call('DELETE', '/api/health')).status, 405);
  const sw = await app.call('GET', '/sw.js');
  assert.equal(sw.headers.get('service-worker-allowed'), '/');
});

test('bodies are size-limited and malformed JSON is refused cleanly', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const big = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'x'.repeat(40_000) }) });
  assert.equal(big.status, 413);
  const bad = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
  assert.equal(bad.status, 400);
});

test('subtitle upload needs a room token and something playing', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const empty = app.rooms.create(null);
  const upload = (room, role, token, text) => fetch(`${app.base}/api/subtitles/upload`, { method: 'POST', headers: { 'X-Room-Id': room.id, 'X-Role': role, 'X-Token': token, 'X-File-Name': 'a.srt' }, body: text });
  assert.equal((await upload(empty, 'guest', 'wrong', 'x')).status, 403);
  assert.equal((await (await upload(empty, 'guest', empty.guestToken, '1\n00:00:01,000 --> 00:00:02,000\nHi\n')).json()).error, 'nothing_playing');
  const room = app.rooms.create('test-movie', { tenantId: 't1' });
  const r = await (await upload(room, 'guest', room.guestToken, '1\n00:00:01,000 --> 00:00:02,000\nHi\n')).json();
  assert.equal(r.ok, true);
  assert.equal(app.nsp.sent.filter((m) => m.ev === 'subtitles').length, 1);
});

test('the real server.js boots; an owner signs up and gets their room; it’s kept across restarts', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-data-'));
  // A 2.0 rooms file, to see the migration happen on first start.
  fs.writeFileSync(path.join(dataDir, 'rooms.json'), JSON.stringify({ rooms: [{ id: 'OLDRM2', videoId: 'gone', hostToken: 'h'.repeat(32), guestToken: 'g'.repeat(32), playback: { position: 3 } }] }));
  // A port that's free right now (a random one could collide with something).
  const port = await new Promise((resolve) => { const probe = http.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, BS_FAKE_AWS_DIR: path.join(dataDir, 'aws'), HOST_PASSWORD: 'boot-test-password', NODE_PATH: path.join(__dirname, 'fixtures', 'stub-modules'), JELLYFIN_URL: '', QUICK_TUNNEL_LOG_PATH: '' };
  async function boot() {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    // Generous: a loaded machine can take several seconds to start Node.
    for (let i = 0; i < 300 && !/listening on/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
    assert.match(out, /listening on/, out);
    return { child, log: () => out };
  }
  const stop = (child) => new Promise((r) => { child.on('exit', r); child.kill('SIGTERM'); });

  const first = await boot();
  t.after(() => first.child.kill('SIGKILL'));
  const base = `http://127.0.0.1:${port}`;
  assert.equal((await (await fetch(`${base}/api/health`)).json()).ok, true);
  const post = async (p, body) => (await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  assert.ok((await post('/api/auth/signup', { email: 'boot@example.com', password: 'boot-test-password' })).ok);
  assert.ok((await post('/api/auth/confirm', { email: 'boot@example.com', code: '123456' })).ok);
  const login = await post('/api/auth/login', { email: 'boot@example.com', password: 'boot-test-password' });
  assert.ok(login.ok);
  const H = { Authorization: `Bearer ${login.idToken}` };
  const home = await (await fetch(`${base}/api/home`, { headers: H })).json();
  const roomId = home.ourRoom.roomId;
  assert.match(roomId, /^[A-Z2-9]{6}$/);
  assert.match(first.log(), new RegExp(`A new owner: room ${roomId}`));
  await stop(first.child);
  assert.match(first.log(), /saving and closing/);
  assert.ok(fs.existsSync(path.join(dataDir, 'aws', 'bs-app.json')), 'the rooms were written to (fake) DynamoDB');

  const second = await boot();
  t.after(() => second.child.kill('SIGKILL'));
  const home2 = await (await fetch(`${base}/api/home`, { headers: H })).json();
  assert.equal(home2.ourRoom.roomId, roomId, 'same room after a restart');
  assert.equal(home2.ourRoom.guestUrl, home.ourRoom.guestUrl, 'same guest link after a restart');
  await stop(second.child);
});

test('status page: host only, every card, and the debug report carries no secrets', async (t) => {
  const app = await startApp();
  t.after(app.close);
  assert.equal((await app.call('GET', '/api/status')).status, 401);
  const S = await app.signIn();
  const r = await app.call('GET', '/api/status', { headers: S });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cards.map((c) => c.id), ['guest', 'library', 'translate', 'rooms', 'problems', 'resources', 'versions']);
  assert.ok(['ok', 'warn', 'fail'].includes(r.json.overall));
  const our = app.tenants.permanentRoom('t1');
  for (const secret of [our.guestToken, our.hostToken, 'a-long-password']) assert.ok(!JSON.stringify(r.json).includes(secret), 'no token or password anywhere');
  assert.match(r.json.report, /\[(OK|WARN|FAIL)\] Library/);
});

test('removing a link removes it from Continue watching, the watchlist and the cache (reported)', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const S = await app.signIn();
  const our = app.tenants.permanentRoom('t1');
  const link = { id: 'link-abc123', title: 'A stream', kind: 'hls', live: false, durationSeconds: 3000, tenantId: 't1' };
  app.links.links = app.links.links || new Map();
  const realGet = app.links.get.bind(app.links);
  let present = true;
  app.links.get = (id) => (id === link.id && present ? link : realGet(id));
  app.links.remove = (id) => { if (id === link.id && present) { present = false; return true; } return false; };
  app.history.record(our.id, link.id, 600, { duration: 3000, force: true });
  app.watchlist.add(our.id, { titleKey: link.id, addedBy: 'host' });
  app.library.describe(link.id); // into the title cache
  let home = (await app.call('GET', '/api/home', { headers: S })).json;
  assert.deepEqual(home.continueWatching.map((c) => c.id), [link.id]);
  assert.equal((await app.call('POST', `/api/links/${link.id}/delete`, { headers: S })).json.ok, true);
  home = (await app.call('GET', '/api/home', { headers: S })).json;
  assert.deepEqual(home.continueWatching, [], 'gone from Continue watching');
  assert.deepEqual(home.watchlist, [], 'gone from the watchlist');
  assert.equal(app.titles.get(link.id), null, 'gone from the cache');
  assert.equal(app.history.get(our.id, link.id), null, 'history forgotten');
});

test('the service worker is served with a cache version stamped from the app’s files (D-84)', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const r = await app.call('GET', '/sw.js');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal(r.headers.get('service-worker-allowed'), '/');
  assert.match(r.text, /const VERSION = 'bs-shell-[0-9a-f]{12}';/);
  assert.match(r.text, /network first/i, 'code is fetched network-first');
});

test('the basic translator is Amazon Translate (en and zh as they are); a failure is no translation, not an error', async (t) => {
  const sent = []; let fail = false;
  const translator = { translate: async (text, source, target) => { sent.push({ text, source, target }); if (fail) throw Object.assign(new Error('throttled'), { name: 'ThrottlingException' }); return `[${target}] ${text}`; } };
  const db = new AppTable();
  const deps = {
    rooms: new RoomStore({ table: db, log: quiet }), library: new Library({ log: quiet }),
    signer: new MediaSigner(crypto.randomBytes(32)), reports: new ReportStore({ table: db, log: quiet }), subtitles: null, links: null,
    history: new History({ table: db }), watchlist: new Watchlist({ table: db }),
    publicOrigin: () => '', playerUrl, publicDir: PUBLIC, log: quiet, translator,
  };
  const handle = createApp(deps);
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const room = deps.rooms.create(null, { tenantId: 't1' });
  const ask = async (h = { 'X-Room-Id': room.id, 'X-Role': 'guest', 'X-Token': room.guestToken }) => (await fetch(`http://127.0.0.1:${server.address().port}/api/translate`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ text: 'hello', source: 'en', target: 'zh' }) })).json();
  assert.equal((await ask({})).ok, false, 'not from a room: refused (it would spend an owner’s AI)');
  const d = await ask();
  assert.equal(d.ok, true);
  assert.deepEqual(sent[0], { text: 'hello', source: 'en', target: 'zh' });
  fail = true;
  assert.equal((await ask()).ok, false);
});
test('Traditional → Simplified: a converted copy, labelled, Simplified, with OpenCC (D-108)', async (t) => {
  const conv = require('../lib/subtitles/convert');
  conv._set(require('./fixtures/stub-modules/opencc-js').Converter({ from: 'hk', to: 'cn' }));
  t.after(() => conv._set(null));
  const app = await startApp();
  t.after(app.close);
  const S = await app.signIn();
  const key = 'test-movie';
  const add = app.subtitles.add(key, { buffer: Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n這個電影們說漢語嗎\n'), fileName: 'film.zh-Hant.vtt', addedBy: 'host', origin: 'upload', language: 'zh', script: 'Hant' });
  assert.ok(add.ok);
  const r = await app.call('POST', `/api/titles/${key}/subtitles/convert`, { headers: S, body: { trackId: add.tracks[0].id } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const made = app.subtitles.list(key).find((m) => m.origin === 'converted');
  assert.equal(made.language, 'zh'); assert.equal(made.script, 'Hans');
  assert.match(made.label, /简体/);
  assert.match(app.subtitles.find(made.id).cues[0].text, /这个电影们说汉语吗/);
});

test('calls: ICE servers — STUN always; the host’s TURN, or Cloudflare TURN credentials per call; room members only (D-111)', async () => {
  const mk = async (env, fetchImpl) => {
    const db = new AppTable();
    const rooms = new RoomStore({ table: db, log: quiet });
    const deps = { rooms, library: new Library({ log: quiet }), signer: new MediaSigner(crypto.randomBytes(32)), reports: new ReportStore({ table: db, log: quiet }),
      history: new History({ table: db }), watchlist: new Watchlist({ table: db }), publicOrigin: () => '', playerUrl, publicDir: PUBLIC, log: quiet, env, fetchImpl };
    const server = http.createServer(createApp(deps));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const room = rooms.ensurePermanent();
    const call = (h) => fetch(`http://127.0.0.1:${server.address().port}/api/rtc/ice`, { headers: h }).then(async (r) => ({ status: r.status, json: await r.json() }));
    return { call, room, close: () => new Promise((r) => server.close(r)) };
  };
  let a = await mk({});
  const H = (room) => ({ 'X-Room-Id': room.id, 'X-Role': 'guest', 'X-Token': room.guestToken });
  assert.equal((await a.call({})).status, 403);
  let r = (await a.call(H(a.room))).json;
  assert.ok(r.iceServers[0].urls.some((u) => u.startsWith('stun:')));
  assert.equal(r.turn, false);
  await a.close();
  a = await mk({ TURN_URLS: 'turn:turn.example.com:3478?transport=udp, turns:turn.example.com:5349', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'p' });
  r = (await a.call(H(a.room))).json;
  assert.equal(r.turn, true);
  assert.deepEqual(r.iceServers[1], { urls: ['turn:turn.example.com:3478?transport=udp', 'turns:turn.example.com:5349'], username: 'u', credential: 'p' });
  await a.close();
  let asked = null;
  a = await mk({ CLOUDFLARE_TURN_KEY_ID: 'k1', CLOUDFLARE_TURN_API_TOKEN: 'tok' }, async (url, opts) => { asked = { url, auth: opts.headers.Authorization }; return { ok: true, json: async () => ({ iceServers: { urls: ['turn:turn.cloudflare.com:3478'], username: 'x', credential: 'y' } }) }; });
  r = (await a.call(H(a.room))).json;
  assert.match(asked.url, /\/turn\/keys\/k1\/credentials\/generate-ice-servers$/);
  assert.equal(asked.auth, 'Bearer tok');
  assert.equal(r.turn, true);
  assert.deepEqual(r.iceServers[1].urls, ['turn:turn.cloudflare.com:3478']);
  await a.close();
});

test('chat translation uses the AI translator when it’s ready, the basic one otherwise or when it’s slow (D-132)', async (t) => {
  let aiCalls = 0; let aiAnswer = '我们走吧！😊';
  const llm = { model: 'fake', ready: async () => ({ ok: true }), translateText: async (text, from, to) => { aiCalls++; return aiAnswer; }, translate: async () => null };
  let tenant = null;
  llm.translateText = async (text, from, to, o) => { aiCalls++; tenant = o && o.tenantId; return aiAnswer; };
  const app = await startApp({ extra: (deps) => { deps.llm = llm; } });
  t.after(app.close);
  const room = app.tenants.permanentRoom('t1');
  const g = { 'X-Room-Id': room.id, 'X-Role': 'guest', 'X-Token': room.guestToken };
  let r = await app.call('POST', '/api/translate', { headers: g, body: { text: "Let's go! 😊", source: 'en', target: 'zh' } });
  assert.equal(r.json.translatedText, '我们走吧！😊'); assert.equal(r.json.by, 'ai'); assert.equal(aiCalls, 1);
  assert.equal(tenant, 't1', 'the room’s owner’s tokens');
  aiAnswer = null; // too slow / failed: the basic translator answers
  r = await app.call('POST', '/api/translate', { headers: g, body: { text: 'Hello', source: 'en', target: 'zh' } });
  assert.notEqual(r.json.by, 'ai');
});


test('tenants: one owner can reach nothing of another’s — titles, rooms, subtitles, links, through any door', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const A = await app.signIn();
  const B = await app.signIn('b@example.com', 'b-long-password');
  const roomA = (await app.call('GET', '/api/home', { headers: A })).json.ourRoom.roomId;
  const roomB = (await app.call('GET', '/api/home', { headers: B })).json.ourRoom.roomId;
  assert.notEqual(roomA, roomB);
  // Each sees only their own library.
  assert.deepEqual((await app.call('GET', '/api/videos', { headers: A })).json.library.map((x) => x.id), ['test-movie']);
  assert.deepEqual((await app.call('GET', '/api/videos', { headers: B })).json.library.map((x) => x.id), ['b-movie']);
  // B can't play A's title in B's room, nor touch A's room.
  assert.equal((await app.call('POST', `/api/rooms/${roomB}/title`, { headers: B, body: { titleKey: 'test-movie' } })).json.error, 'unknown_video_id');
  assert.equal((await app.call('POST', `/api/rooms/${roomA}/title`, { headers: B, body: { titleKey: 'b-movie' } })).status, 404);
  assert.equal((await app.call('POST', `/api/rooms/${roomB}/title`, { headers: B, body: { titleKey: 'b-movie' } })).status, 200, 'their own: fine');
  // …nor make a room for A's title, nor add subtitles to it.
  assert.equal((await app.call('POST', '/api/room/create', { headers: B, body: { videoId: 'test-movie' } })).json.error, 'unknown_video_id');
  assert.equal((await app.call('POST', '/api/titles/test-movie/subtitles/url', { headers: B, body: { url: 'https://example.com/a.srt' } })).status, 404);
  assert.equal((await app.call('GET', '/api/titles/test-movie/subtitles/search', { headers: B })).status, 404);
  // A's room's host token doesn't open B's titles either.
  const rA = app.rooms.get(roomA);
  const asRoomA = { 'X-Room-Id': roomA, 'X-Role': 'host', 'X-Token': rA.hostToken };
  assert.equal((await app.call('GET', '/api/titles/b-movie/subtitles/search', { headers: asRoomA })).status, 404);
  // A's subtitle track can't be read with a media token from B's room.
  const tr = app.subtitles.add('test-movie', { buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n'), fileName: 'a.srt', addedBy: 'host' });
  const id = tr.tracks[0].id;
  const tokB = app.signer.issue(roomB, 'guest').token;
  const tokA = app.signer.issue(roomA, 'guest').token;
  assert.equal((await app.call('GET', `/api/subtitles/${id}?t=${encodeURIComponent(tokB)}`)).status, 404);
  assert.equal((await app.call('GET', `/api/subtitles/${id}?t=${encodeURIComponent(tokA)}`)).status, 200, 'its own room: fine');
  // A's link can't be removed by B.
  const link = { id: 'link-aaaa111111', title: 'A’s stream', kind: 'hls', live: false, tenantId: 't1' };
  app.links.links.set(link.id, link);
  assert.equal((await app.call('POST', `/api/links/${link.id}/delete`, { headers: B })).status, 404);
  assert.ok(app.links.get(link.id), 'still there');
  // The status page is each owner's own (their room, not the other's).
  const st = await app.call('GET', '/api/status', { headers: B });
  assert.equal(st.status, 200);
  assert.ok(!JSON.stringify(st.json).includes(rA.guestToken) && !JSON.stringify(st.json).includes(rA.hostToken));
});

test('uploads and media access through the API: the owner’s only; cookies scoped to the room’s owner; the pipeline’s call needs its secret', async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const { fakeS3 } = require('./fixtures/fakeaws');
  const { Uploads } = require('../lib/uploads');
  const { TableCatalog } = require('../lib/store/catalog-table');
  const { allows } = require('../lib/cdn-cookies');
  const { AppTable } = require('../lib/store/app-table');
  const s3 = fakeS3('bs-media');
  const localSqs = require('./fixtures/fakeaws').fakeSqs();
  let table;
  const app = await startApp({ extra: (deps) => {
    table = new AppTable();
    const catalog = new TableCatalog({ table });
    deps.library.attachCatalog(catalog);
    deps.uploads = new Uploads({ s3, catalog, table, log: quiet });
    deps.cdn = { keyPairId: 'K2TEST', privateKey };
    deps.internalSecret = 'internal-secret-value';
    deps.jobs = new (require('../lib/jobs').Jobs)({ table, sqs: localSqs, queues: { high: 'q-high', low: 'q-low' }, log: quiet });
    deps.localPipeline = true;
  } });
  t.after(app.close);
  const A = await app.signIn(); const B = await app.signIn('b@example.com', 'b-long-password');
  assert.equal((await app.call('POST', '/api/uploads', { body: { fileName: 'a.mp4', size: 10 } })).status, 401);
  const up = await app.call('POST', '/api/uploads', { headers: A, body: { fileName: 'Holiday.mp4', size: 1000, contentType: 'video/mp4' } });
  assert.equal(up.status, 200);
  assert.equal((await app.call('POST', `/api/uploads/${up.json.id}/parts`, { headers: B, body: { numbers: [1] } })).status, 404, 'not B’s');
  const urls = await app.call('POST', `/api/uploads/${up.json.id}/parts`, { headers: A, body: { numbers: [1] } });
  assert.match(urls.json.urls['1'], /^https:/);
  const uploadId = table.get(`TITLE#${up.json.id}`, 'UPLOAD').uploadId;
  const etag = s3.multipart._uploadPart(uploadId, 1, Buffer.alloc(1000));
  const done = await app.call('POST', `/api/uploads/${up.json.id}/complete`, { headers: A, body: { parts: [{ n: 1, etag }] } });
  assert.equal(done.json.state, 'processing');
  // The local stack: a conversion job for the worker…
  const conv = localSqs.queues.get('q-high').find((m) => m.body.kind === 'localconvert').body;
  assert.equal(conv.titleKey, up.json.id); assert.equal(conv.s3Key, `uploads/t1/${up.json.id}/source.mp4`);
  // Media access: the room's guest gets cookies for the room's owner's /media.
  const roomA = app.tenants.permanentRoom('t1');
  const g = { 'X-Room-Id': roomA.id, 'X-Role': 'guest', 'X-Token': roomA.guestToken };
  const ma = await app.call('POST', `/api/rooms/${roomA.id}/media-access`, { headers: g });
  assert.equal(ma.status, 200); assert.equal(ma.json.base, '/media/t1/');
  const set = ma.headers.getSetCookie();
  assert.equal(set.length, 3); assert.ok(set.every((c) => c.includes('Path=/media/t1/') && c.includes('HttpOnly')));
  const cookies = Object.fromEntries(set.map((c) => c.split(';')[0].split(/=(.*)/s).slice(0, 2)));
  assert.ok(allows(cookies, 'https://guest.example/media/t1/x/master.m3u8', publicKey));
  assert.ok(!allows(cookies, 'https://guest.example/media/t2/x/master.m3u8', publicKey));
  assert.equal((await app.call('POST', `/api/rooms/${roomA.id}/media-access`, { headers: B })).status, 404, 'B is not this room’s owner');
  assert.equal((await app.call('POST', `/api/rooms/${roomA.id}/media-access`, { headers: { ...g, 'X-Token': 'wrong' } })).status, 401);
  // The pipeline registered the title: core reads it again (with the secret only).
  assert.equal((await app.call('POST', `/internal/titles/${up.json.id}/changed`)).status, 403);
  // The conversion's progress shows in the library (the worker reports it; the secret again).
  assert.equal((await app.call('POST', `/internal/titles/${up.json.id}/progress`, { body: { percent: 40 } })).status, 403);
  assert.equal((await app.call('POST', `/internal/titles/${up.json.id}/progress`, { headers: { 'X-BS-Internal': 'internal-secret-value' }, body: { percent: 42.4 } })).status, 200);
  assert.equal((await app.call('GET', '/api/videos', { headers: A })).json.library[0].progress, 42);
  // …whose answer makes it ready (as the pipeline's register step does in AWS).
  const fin = await app.call('POST', `/internal/jobs/${conv.jobId}`, { headers: { 'X-BS-Internal': 'internal-secret-value' }, body: { state: 'done', fields: { state: 'ready', hls: `/media/t1/${up.json.id}/master.m3u8`, poster: `/media/t1/${up.json.id}/poster.0000000.jpg`, runtimeSeconds: 3 } } });
  assert.equal(fin.json.state, 'done');
  const ch = await app.call('POST', `/internal/titles/${up.json.id}/changed`, { headers: { 'X-BS-Internal': 'internal-secret-value' } });
  assert.equal(ch.status, 200); assert.equal(ch.json.state, 'ready');
  assert.deepEqual((await app.call('GET', '/api/videos', { headers: A })).json.library.map((x) => [x.id, x.state]), [[up.json.id, 'ready']]);
  assert.deepEqual((await app.call('GET', '/api/videos', { headers: B })).json.library, []);
  // Without being told: the register step wrote "ready" to the table; core's check sees it.
  const up2 = await app.call('POST', '/api/uploads', { headers: A, body: { fileName: 'Second.mkv', size: 100 } });
  s3.multipart._uploadPart(table.get(`TITLE#${up2.json.id}`, 'UPLOAD').uploadId, 1, Buffer.alloc(100));
  await app.call('POST', `/api/uploads/${up2.json.id}/complete`, { headers: A, body: {} });
  table.put({ ...table.get(`TITLE#${up2.json.id}`, 'META'), state: 'ready', hls: `/media/t1/${up2.json.id}/master.m3u8` });
  await app.handle.checkConverting();
  assert.equal((await app.call('GET', '/api/videos', { headers: A })).json.library.find((x) => x.id === up2.json.id).state, 'ready');
  // The local stack's /media: the same cookies open the owner's files, and nothing else.
  const blobs = new (require('../lib/store/blobs').BlobStore)();
  blobs.put(`media/t1/${up.json.id}/master.m3u8`, '#EXTM3U\n');
  blobs.put('media/t2/up-other/master.m3u8', '#EXTM3U\n');
  const app2 = await startApp({ extra: (deps) => { deps.cdn = { keyPairId: 'K2TEST', privateKey }; deps.blobs = blobs; deps.localMedia = true; } });
  t.after(app2.close);
  const cookie = { Cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
  const ok = await app2.call('GET', `/media/t1/${up.json.id}/master.m3u8`, { headers: { ...cookie, Host: 'guest.example' } });
  assert.equal(ok.status, 200); assert.equal(ok.text, '#EXTM3U\n');
  // Ranges (a video that plays as it is seeks by them).
  blobs.put(`media/t1/${up.json.id}/source.mp4`, Buffer.alloc(1000, 7));
  const part = await app2.call('GET', `/media/t1/${up.json.id}/source.mp4`, { headers: { ...cookie, Host: 'guest.example', Range: 'bytes=100-199' } });
  assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), 'bytes 100-199/1000');
  assert.equal((await app2.call('GET', '/media/t2/up-other/master.m3u8', { headers: { ...cookie, Host: 'guest.example' } })).status, 403, 'another owner’s');
  assert.equal((await app2.call('GET', `/media/t1/${up.json.id}/master.m3u8`)).status, 403, 'no cookies');
});

test('jobs through core: the worker’s reports make the tracks — a translation grows; a transcription then queues Chinese; cancelling stops the worker', async (t) => {
  const { Jobs } = require('../lib/jobs');
  const { AppTable } = require('../lib/store/app-table');
  const { fakeSqs } = require('./fixtures/fakeaws');
  const sqs = fakeSqs();
  const app = await startApp({ extra: (deps) => { deps.jobs = new Jobs({ table: new AppTable(), sqs, queues: { high: 'q-high', low: 'q-low' }, log: quiet }); deps.internalSecret = 'isecret'; } });
  t.after(app.close);
  const I = { 'X-BS-Internal': 'isecret' };
  const room = app.tenants.permanentRoom('t1'); app.rooms.switchVideo(room, 'test-movie');
  const g = { 'X-Room-Id': room.id, 'X-Role': 'guest', 'X-Token': room.guestToken };
  const en = app.subtitles.add('test-movie', { buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n'), fileName: 'en.srt', addedBy: 'host' }).tracks[0];
  const q = await app.call('POST', '/api/titles/test-movie/subtitles/translate', { headers: g, body: { trackId: en.id, target: 'zh' } });
  assert.equal(q.status, 202);
  const msg = sqs.queues.get('q-high')[0].body;
  assert.equal(msg.kind, 'translate'); assert.equal(msg.trackId, en.id); assert.equal(msg.tenantId, 't1');
  assert.equal((await app.call('POST', `/internal/jobs/${msg.jobId}`, { body: { state: 'running' } })).status, 403, 'the secret');
  // First batch: the track appears.
  await app.call('POST', `/internal/jobs/${msg.jobId}`, { headers: I, body: { progress: 0.5, cues: [{ start: 1, end: 2, text: '你好' }], usedLlm: true } });
  const zh = app.subtitles.list('test-movie').find((m) => m.language === 'zh');
  assert.equal(zh.label, '中文（AI 翻译）'); assert.equal(zh.cueCount, 1);
  // Done: it has every line, the same track.
  const done = await app.call('POST', `/internal/jobs/${msg.jobId}`, { headers: I, body: { state: 'done', cues: [{ start: 1, end: 2, text: '你好' }, { start: 3, end: 4, text: '再见' }], usedLlm: true } });
  assert.equal(done.json.state, 'done');
  assert.equal(app.subtitles.list('test-movie').filter((m) => m.language === 'zh').length, 1);
  assert.equal(app.subtitles.find(zh.id).meta.cueCount, 2);
  // Transcription: an upload's original in S3 → a track, then Chinese queued.
  app.library.catalog.put({ id: 'test-movie', sourceKey: 'uploads/t1/test-movie/source.mkv' });
  const tr = await app.call('POST', '/api/titles/test-movie/subtitles/transcribe', { headers: await app.signIn(), body: { chinese: true } });
  assert.equal(tr.status, 202);
  const tmsg = sqs.queues.get('q-high').find((m) => m.body.kind === 'transcribe').body;
  assert.equal(tmsg.s3Key, 'uploads/t1/test-movie/source.mkv');
  await app.call('POST', `/internal/jobs/${tmsg.jobId}`, { headers: I, body: { state: 'done', vtt: 'WEBVTT\n\n00:00:05.000 --> 00:00:06.000\nSpoken words\n', language: 'en' } });
  const spoken = app.subtitles.list('test-movie').find((m) => m.origin === 'transcribed');
  assert.equal(spoken.label, 'English (AI transcription)');
  assert.ok(sqs.queues.get('q-high').some((m) => m.body.kind === 'translate' && m.body.trackId === spoken.id), 'then Chinese, for the guest');
  // Cancelled: the worker's next report hears it.
  const S = await app.signIn();
  const next = sqs.queues.get('q-high').find((m) => m.body.trackId === spoken.id).body;
  assert.equal((await app.call('POST', `/api/jobs/${next.jobId}/cancel`, { headers: await app.signIn('b@example.com', 'b-long-password') })).status, 404, 'not B’s job');
  assert.equal((await app.call('POST', `/api/jobs/${next.jobId}/cancel`, { headers: S })).status, 200);
  assert.equal((await app.call('POST', `/internal/jobs/${next.jobId}`, { headers: I, body: { progress: 0.1 } })).json.state, 'cancelled');
});

test('the local stack’s gateway: Explain from a room is forwarded with the room’s owner, streamed; usage for the owner; nobody else', async (t) => {
  const seen = [];
  const llm = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    seen.push({ path: req.url, tenant: req.headers['x-bs-tenant'], verify: req.headers['x-bs-origin-verify'], body });
    if (req.url === '/api/v1/usage') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: true, used: 5, quota: 100 })); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"t": "This "}\n\n'); setTimeout(() => { res.write('data: {"t": "means hi."}\n\n'); res.end('data: {"done": true}\n\n'); }, 20);
  });
  await new Promise((r) => llm.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => llm.close(r)));
  const app = await startApp({ extra: (deps) => { deps.localGateway = true; deps.llmUrl = `http://127.0.0.1:${llm.address().port}`; deps.originSecret = 'gw-secret'; } });
  t.after(app.close);
  const room = app.tenants.permanentRoom('t1');
  const g = { 'X-Room-Id': room.id, 'X-Role': 'guest', 'X-Token': room.guestToken };
  const r = await app.call('POST', '/api/v1/llm/explain', { headers: g, body: { line: '你好', context: [], target: 'en' } });
  assert.equal(r.status, 200);
  assert.match(r.text, /This .*means hi\./s, 'streamed through');
  assert.deepEqual([seen[0].path, seen[0].tenant, seen[0].verify], ['/api/v1/llm/explain', 't1', 'gw-secret']);
  assert.equal(JSON.parse(seen[0].body).line, '你好');
  assert.equal((await app.call('POST', '/api/v1/llm/explain', { headers: { ...g, 'X-Token': 'nope' }, body: { line: 'x' } })).status, 401);
  const u = await app.call('GET', '/api/v1/usage', { headers: await app.signIn('b@example.com', 'b-long-password') });
  assert.equal(u.json.used, 5); assert.equal(seen[seen.length - 1].tenant, 't2', 'the owner’s own');
  assert.equal((await app.call('GET', '/api/v1/usage', { headers: g })).status, 401, 'usage is the owner’s page');
});

test('the host’s link uses the configured public address, never the Host the request arrived with (behind the ALB it’s the ALB’s)', async (t) => {
  const app = await startApp({ extra: (deps) => { deps.publicOriginConfigured = true; deps.publicOrigin = () => 'https://dxyz.cloudfront.net'; } });
  t.after(app.close);
  const r = await app.call('GET', '/api/home', { headers: { ...(await app.signIn()), Host: 'internal-bs-internal-1.us-east-1.elb.amazonaws.com', 'X-Forwarded-Proto': 'https' } });
  assert.equal(r.status, 200);
  assert.match(r.json.ourRoom.hostUrl, /^https:\/\/dxyz\.cloudfront\.net\/player\.html\?room=/);
  assert.match(r.json.ourRoom.guestUrl, /^https:\/\/dxyz\.cloudfront\.net\/player\.html\?room=/);
});
