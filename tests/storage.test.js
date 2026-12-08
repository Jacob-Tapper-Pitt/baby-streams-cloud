// Storage, sign-in, Our room, history and watchlist (spec 5.4, 13.1–13.5).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AppTable } = require('../lib/store/app-table');
const { RoomStore } = require('../lib/rooms');
const { TitleCache, History, Watchlist } = require('../lib/history');
const { ReportStore } = require('../lib/reports');
const { Library, parseEpisode } = require('../lib/library');
const { publicOriginFrom } = require('../lib/origin');
const { MemoryCatalog } = require('../lib/catalog');

const quiet = { log() {}, warn() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bs-'));
function clock(start = 1_000_000) { let t = start; return { now: () => t, advance: (ms) => { t += ms; } }; }

test('Our room: created once, survives restarts, never swept, starts with nothing playing', () => {
  const db = new AppTable();
  const c = clock();
  const store = new RoomStore({ table: db, now: c.now, idleTtlMs: 1000, log: quiet });
  const our = store.ensurePermanent();
  assert.equal(our.kind, 'permanent');
  assert.equal(our.videoId, null);
  assert.equal(store.ensurePermanent(), our);
  const temp = store.create('movie');
  c.advance(10_000);
  assert.equal(store.sweep(), 1);
  assert.ok(store.get(our.id));
  assert.equal(store.get(temp.id), null);
  store.saveNow();
  const reloaded = new RoomStore({ table: db, log: quiet });
  assert.equal(reloaded.ensurePermanent().id, our.id);
  assert.equal(reloaded.get(our.id).guestToken, our.guestToken);
});

test('resetting the guest link: new token works, old one is recognised as replaced', () => {
  const store = new RoomStore({ table: new AppTable(), log: quiet });
  const room = store.ensurePermanent();
  const old = room.guestToken;
  const fresh = store.resetGuestToken(room);
  assert.notEqual(fresh, old);
  assert.equal(store.checkToken(room, 'guest', old), false);
  assert.equal(store.checkToken(room, 'guest', fresh), true);
  assert.equal(store.isReplacedToken(room, 'guest', old), true);
  assert.equal(store.isReplacedToken(room, 'guest', 'something-else'), false);
  assert.equal(store.isReplacedToken(room, 'host', old), false);
});

test('switching titles: nothing playing, resume position, seq always grows', () => {
  const store = new RoomStore({ log: quiet });
  const room = store.create(null);
  const s1 = store.switchVideo(room, 'movie', { resumeAt: 120 });
  assert.equal(room.videoId, 'movie');
  assert.equal(s1.position, 120);
  assert.equal(s1.playing, false);
  const s2 = store.switchVideo(room, null);
  assert.equal(room.videoId, null);
  assert.ok(s2.seq > s1.seq);
});

test('settings: only known switches, defaults filled in', () => {
  const store = new RoomStore({ log: quiet });
  const room = store.create('x');
  assert.deepEqual(room.settings, { guestSwitchModes: false, autoSubtitles: true, guestControl: false, autoplayNext: true, guestBrowsesLibrary: false, waitForEachOther: false });
  const s = store.updateSettings(room, { guestBrowsesLibrary: true, evil: true, autoplayNext: 'yes' });
  assert.deepEqual(s, { guestSwitchModes: false, autoSubtitles: true, guestControl: false, autoplayNext: true, guestBrowsesLibrary: true, waitForEachOther: false });
});

test('progress hook fires on pauses, seeks and title changes', () => {
  const calls = [];
  // A fixed clock: with the real one, a millisecond under load made the position 5.001 (the old flake).
  const store = new RoomStore({ log: quiet, now: () => 1_000_000, onProgress: (room, pos, { force }) => calls.push({ id: room.videoId, pos, force }) });
  const room = store.create('movie');
  store.applyControl(room, 'host', { action: 'play', position: 5 });
  store.applyControl(room, 'host', { action: 'pause', position: 50 });
  store.switchVideo(room, 'other');
  assert.deepEqual(calls.map((c) => [c.id, c.pos, c.force]), [['movie', 5, false], ['movie', 50, true], ['movie', 50, true]]);
});

test('history: throttled, finished at 92%, resume rules, continue watching', () => {
  const c = clock();
  const h = new History({ table: new AppTable(), now: c.now });
  assert.ok(h.record('R', 'a', 100, { duration: 1000 }));
  assert.equal(h.record('R', 'a', 105), false, 'throttled');
  c.advance(11_000);
  assert.ok(h.record('R', 'a', 300));
  assert.equal(h.get('R', 'a').duration, 1000, 'length remembered');
  assert.equal(h.resumePosition('R', 'a'), 297);
  h.record('R', 'b', 10, { force: true });
  assert.equal(h.resumePosition('R', 'b'), 0, 'barely started: from the beginning');
  h.record('R', 'c', 950, { duration: 1000, force: true });
  assert.equal(h.get('R', 'c').finished, true);
  assert.equal(h.resumePosition('R', 'c'), 0, 'finished: from the beginning');
  assert.deepEqual(h.continueWatching('R').map((x) => x.titleKey), ['a']);
  assert.deepEqual([...h.watchedKeys('R')].sort(), ['a', 'b', 'c']);
  assert.deepEqual(h.continueWatching('other'), []);
});

test('watchlist: titles and free-text requests, no duplicates, reorder, remove', () => {
  const w = new Watchlist({ table: new AppTable() });
  const a = w.add('R', { titleKey: 'up-1', addedBy: 'host' });
  assert.ok(a.ok);
  assert.ok(w.add('R', { titleKey: 'up-1', addedBy: 'guest' }).duplicate);
  const req = w.add('R', { addedBy: 'guest', note: '  想看：千与千寻 \u200b ' });
  assert.equal(req.item.note, '想看：千与千寻');
  assert.equal(w.add('R', { addedBy: 'guest', note: '   ' }).error, 'empty');
  assert.equal(w.add('R', { addedBy: 'nobody', titleKey: 'x' }).error, 'bad_role');
  assert.deepEqual(w.list('R').map((x) => x.titleKey), ['up-1', null]);
  assert.ok(w.move('R', req.item.id, -1));
  assert.deepEqual(w.list('R').map((x) => x.titleKey), [null, 'up-1']);
  assert.equal(w.move('R', req.item.id, -1), false, 'already first');
  assert.ok(w.removeTitle('R', 'up-1'));
  assert.ok(w.remove('R', req.item.id));
  assert.deepEqual(w.list('R'), []);
});

test('device reports: kept in the table, newest first, 10 per room', () => {
  const c = clock(10);
  const table = new AppTable();
  const reports = new ReportStore({ table, now: c.now, log: quiet });
  assert.equal(reports.latest('R'), null);
  for (let i = 0; i < 12; i++) { c.advance(1); reports.add('R', 'guest', { items: [{ id: `n${i}`, status: 'ok' }] }); }
  assert.equal(reports.latest('R').items[0].id, 'n11');
  assert.equal(table.query('ROOM#R', 'REPORT#').length, 10, 'only the newest 10 are kept');
  assert.equal(new ReportStore({ table, log: quiet }).latest('R').items[0].id, 'n11', 'kept through a restart');
});
test('library shows: episodes recognised from file names and grouped', () => {
  assert.deepEqual(parseEpisode('Friends.S01E02.The.One.1080p.mkv'), { series: 'Friends', season: 1, episode: 2 });
  assert.deepEqual(parseEpisode('The Office 2x05.mp4'), { series: 'The Office', season: 2, episode: 5 });
  assert.deepEqual(parseEpisode('甄嬛传 第02集.mp4'), { series: '甄嬛传', season: null, episode: 2 });
  assert.equal(parseEpisode('Dune.Part.Two.2024.2160p.mkv'), null);
  assert.equal(parseEpisode('S01E01.mkv'), null);
  const cat = new MemoryCatalog();
  const add = (id, fileName) => cat.put({ id, tenantId: 't1', title: fileName.replace(/\.mkv$/, ''), fileName });
  add('up-3', 'Show.S01E10.mkv');
  add('up-1', 'Show.S01E02.mkv');
  add('up-2', 'Show.S02E01.mkv');
  add('up-9', 'Lonely.S01E01.mkv');
  add('up-5', 'Movie.2020.mkv');
  const lib = new Library({ catalog: cat, log: quiet });
  const d = lib.describe('up-3');
  assert.equal(d.series.title, 'Show');
  assert.deepEqual(d.series.episodes.map((e) => e.videoId), ['up-1', 'up-3', 'up-2']);
  assert.deepEqual(d.series.episodes.map((e) => e.title), ['S1E02', 'S1E10', 'S2E01']);
  assert.equal(d.series.episodeNumber, 2);
  assert.equal(lib.describe('up-9').series, null, 'a single episode is just a video');
  assert.equal(lib.describe('up-5').series, null);
  const listed = lib.catalogFor('t1').library;
  assert.equal(listed.find((x) => x.id === 'up-2').series.label, 'S2E01');
});

test('public origin: the configured CloudFront address wins; otherwise the request’s own host', () => {
  assert.equal(publicOriginFrom({ configured: 'https://d123.cloudfront.net/', headers: { host: 'x.example' } }), 'https://d123.cloudfront.net');
  assert.equal(publicOriginFrom({ configured: '', headers: { host: 'localhost:3000' } }), 'http://localhost:3000');
});
test('library shows: anime-style names, season folders with bare numbers, and no wrong online match', () => {
  const cat = new MemoryCatalog();
  const add = (id, fileName, folder, title) => cat.put({ id, tenantId: 't1', title: title || fileName, fileName, folder, hasPoster: true });
  add('up-a1', '[SubsPlease] Frieren - 02 (1080p) [AAAA].mkv', '', 'Some Wrong Movie');
  add('up-a2', '[SubsPlease] Frieren - 01 (1080p) [BBBB].mkv', '', 'Another Wrong Movie');
  add('up-b1', '01.mkv', 'The.Bear.S02.1080p.WEB-DL', 'Wrong 1');
  add('up-b2', '02.mkv', 'The.Bear.S02.1080p.WEB-DL', 'Wrong 2');
  add('up-b3', '10.mkv', 'The.Bear.S02.1080p.WEB-DL', 'Wrong 3');
  add('up-m1', 'Dune.Part.Two.2024.mkv', '', 'Dune: Part Two');
  add('up-m2', 'Movie - 2019.mkv', '', 'Movie');
  const lib = new Library({ catalog: cat, log: quiet });
  const f = lib.describe('up-a1');
  assert.equal(f.series.title, 'Frieren');
  assert.deepEqual(f.series.episodes.map((e) => e.videoId), ['up-a2', 'up-a1']);
  assert.equal(f.title, 'Frieren — Episode 2', 'the episode is named from the file name');
  const b = lib.describe('up-b3');
  assert.equal(b.series.title, 'The Bear');
  assert.deepEqual(b.series.episodes.map((e) => e.title), ['Episode 1', 'Episode 2', 'Episode 10'], 'natural order');
  assert.equal(lib.describe('up-m1').series, null);
  assert.equal(lib.describe('up-m1').title, 'Dune: Part Two', 'films keep their own title');
  assert.equal(lib.describe('up-m2').series, null, 'a year is not an episode number');
});

test('modes: switching pauses the one being left at its spot, comes back paused there; saved through a restart, colours too (D-154, D-142)', () => {
  let now = 1_000_000;
  const db = new AppTable();
  const store = new RoomStore({ table: db, log: quiet, now: () => now });
  const room = store.ensurePermanent();
  store.switchVideo(room, 'test-movie');
  store.applyControl(room, 'host', { action: 'play', position: 30, sentAt: now });
  now += 10_000; // ten seconds of the film
  const r = store.setMode(room, 'learn');
  assert.equal(r.ok, true); assert.equal(r.paused, true); assert.equal(r.from, 'cinema');
  assert.equal(room.playback.playing, false);
  assert.ok(Math.abs(room.modeState.cinema.position - 40) < 0.01, `kept at 40 s (${room.modeState.cinema.position})`);
  assert.equal(store.setMode(room, 'learn').changed, false, 'the same mode: nothing happens');
  assert.equal(store.setMode(room, 'disco').ok, false, 'only the three modes');
  store.setColor(room, 'guest', 'mint');
  store.saveNow();
  const again = new RoomStore({ table: db, log: quiet, now: () => now });
  const back = again.get(room.id);
  assert.equal(back.mode, 'learn', 'the mode survives a restart');
  assert.ok(Math.abs(back.modeState.cinema.position - 40) < 0.01);
  assert.equal(again.profiles(back).guest.color, 'mint', 'and the guest’s colour (it was lost before)');
  assert.equal(back.videoId, null, 'Music has its own title (none yet), not the film (D-170)');
  again.setMode(back, 'cinema');
  assert.equal(back.playback.playing, false, 'back in Cinema: paused');
  assert.equal(back.videoId, 'test-movie', 'the film is back');
  assert.ok(Math.abs(back.playback.position - 40) < 0.01, `at its spot (${back.playback.position})`);
});
