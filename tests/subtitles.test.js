const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Sub = require('../public/js/subtitle-core');
const { decode } = require('../lib/subtitles/decode');
const { SubtitleStore } = require('../lib/subtitles/store');
const { AppTable } = require('../lib/store/app-table');
const { BlobStore } = require('../lib/store/blobs');
const { fakeS3, fakeDynamo } = require('./fixtures/fakeaws');
const { safeFetch, isPrivateAddress } = require('../lib/net/safe-fetch');

const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures/subs', n));
const quiet = { log() {}, warn() {}, error() {} };

test('encodings: GBK, Big5, UTF-16 and UTF-8-with-BOM all decode correctly', () => {
  for (const [file, enc, needle] of [['gbk.srt', 'gb18030', '我们现在'], ['big5.srt', 'big5', '我們現在'], ['utf16.srt', 'utf-16le', '我们现在'], ['utf8bom.srt', 'utf-8', '我们现在']]) {
    const r = decode(fx(file));
    assert.equal(r.encoding, enc, file);
    assert.ok(r.text.includes(needle), `${file}: ${r.text.slice(0, 40)}`);
    assert.ok(!r.text.includes('\uFFFD'), `${file} has replacement characters`);
  }
});

test('language and script detection', () => {
  assert.deepEqual(Sub.detectLanguage(Sub.parse(decode(fx('gbk.srt')).text).cues), { language: 'zh', script: 'Hans' });
  assert.deepEqual(Sub.detectLanguage(Sub.parse(decode(fx('big5.srt')).text).cues), { language: 'zh', script: 'Hant' });
  assert.equal(Sub.detectLanguage([{ text: 'Where are you going tonight?' }, { text: 'Nowhere special.' }]).language, 'en');
  assert.equal(Sub.defaultLabel({ language: 'zh', script: 'Hant' }), '中文（繁體）');
});

test('SRT/VTT parsing and repair of a messy file', () => {
  const { format, cues } = Sub.parse(fx('messy.vtt').toString());
  assert.equal(format, 'vtt');
  assert.equal(cues.length, 3, 'exact duplicate dropped');
  const long = cues.find((c) => c.text.includes('far too long'));
  assert.equal(long.end - long.start, 10, 'capped at 10 s');
  assert.equal(long.text, 'far too long <b>bold</b>', 'font tag removed, bold kept');
  const back = cues.find((c) => c.text.includes('backwards'));
  assert.ok(back.end > back.start, 'backwards time fixed');
  const shortStamp = cues.find((c) => c.text.includes('short stamp'));
  assert.equal(shortStamp.start, 62.5);
  assert.ok(!/script|alert\(1\)<|</.test(shortStamp.text.replace(/<\/?[ibu]>/g, '')) || !shortStamp.text.includes('<script>'), 'script tags never survive');
  assert.ok(!shortStamp.text.includes('<script>'));
});

test('ASS: overrides stripped, italics kept, drawings skipped, commas inside text kept', () => {
  const { format, cues } = Sub.parse(fx('styled.ass').toString());
  assert.equal(format, 'ass');
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Hello, <i>world</i>!\nSecond line');
  assert.equal(cues[0].start, 1.5);
  assert.equal(cues[1].text, 'Commas, inside, text');
});

test('bilingual files split into a Chinese and an English track', () => {
  const { cues } = Sub.parse(fx('bilingual.srt').toString());
  const s = Sub.splitBilingual(cues);
  assert.ok(s);
  assert.equal(s.zh[0].text, '我们走吧 0');
  assert.equal(s.en[0].text, "Let's go 0");
  assert.equal(Sub.splitBilingual(Sub.parse(decode(fx('gbk.srt')).text).cues), null, 'monolingual file is not split');
});

test('timing: offsets, personal fine-tune, sync-to-line and two-point stretch', () => {
  const cues = [{ start: 10, end: 12, text: 'a' }, { start: 20, end: 22, text: 'b' }, { start: 3000, end: 3002, text: 'z' }];
  assert.deepEqual(Sub.activeCues(cues, 11, {}).map((c) => c.text), ['a']);
  assert.deepEqual(Sub.activeCues(cues, 11, { offsetMs: 2000 }).map((c) => c.text), [], 'shifted later');
  assert.deepEqual(Sub.activeCues(cues, 12.5, { offsetMs: 2000 }).map((c) => c.text), ['a']);
  assert.deepEqual(Sub.activeCues(cues, 12.5, { offsetMs: 1500, personalMs: 500 }).map((c) => c.text), ['a']);
  // Tapping cue 'b' while it's heard at 21.3 s → offset 1.3 s
  assert.equal(Sub.offsetForLine(cues[1], 21.3, {}), 1300);
  // A 25 fps subtitle on a 23.976 fps film drifts: two taps far apart fix it everywhere.
  const stretch = 25 / 23.976;
  const fix = Sub.solveTwoPoint({ cueStart: 20, mediaTime: 20 * stretch + 0.5 }, { cueStart: 3000, mediaTime: 3000 * stretch + 0.5 });
  assert.ok(Math.abs(fix.stretch - stretch) < 1e-5);
  assert.ok(Math.abs(fix.offsetMs - 500) <= 1);
  for (const u of [20, 1500, 3000]) {
    const t = u * stretch + 0.5;
    assert.ok(Math.abs(Sub.toCueTime(t, fix) - u) < 0.1, `error at ${u}`);
  }
  assert.equal(Sub.solveTwoPoint({ cueStart: 20, mediaTime: 20 }, { cueStart: 60, mediaTime: 61 }), null, 'points too close');
});

test('VTT and SRT output apply the timing', () => {
  const cues = [{ start: 1, end: 2, text: 'hi' }];
  assert.match(Sub.toVtt(cues, { offsetMs: 500 }), /00:00:01\.500 --> 00:00:02\.500/);
  assert.match(Sub.toSrt(cues, { offsetMs: -500 }), /00:00:00,500 --> 00:00:01,500/);
  assert.deepEqual(Sub.tokenize('<i>a</i> b\nc'), [[{ text: 'a', i: true, b: false, u: false }, { text: ' b', i: false, b: false, u: false }], [{ text: 'c', i: false, b: false, u: false }]]);
});

test('store: ingest, bilingual split, permissions, timing, removal, persistence', async () => {
  const table = new AppTable(); const blobs = new BlobStore();
  const store = new SubtitleStore({ table, blobs, log: quiet });
  const a = store.add('test-movie', { buffer: fx('gbk.srt'), fileName: 'movie.zh.srt', addedBy: 'guest' });
  assert.equal(a.ok, true);
  assert.equal(a.tracks[0].language, 'zh');
  assert.equal(a.tracks[0].encoding, 'gb18030');
  const b = store.add('test-movie', { buffer: fx('bilingual.srt'), fileName: 'both.srt', addedBy: 'host' });
  assert.equal(b.split, true);
  assert.equal(b.tracks.length, 2);
  assert.deepEqual(store.list('test-movie').map((m) => m.label), ['movie.zh', '中文（简体）', 'English']);
  assert.equal(store.add('test-movie', { buffer: Buffer.from('just some text'), fileName: 'x.txt' }).error, 'not_subtitle');
  assert.equal(store.add('../etc', { buffer: fx('gbk.srt') }).error, 'bad_video');
  const id = a.tracks[0].id;
  assert.equal(store.setTiming(id, 'guest', { offsetMs: 1200 }).ok, true, 'the person who added it can retime it');
  assert.equal(store.setTiming(b.tracks[0].id, 'guest', { offsetMs: 1 }).error, 'not_allowed');
  assert.equal(store.setTiming(id, 'host', { offsetMs: 0, stretch: 1.5 }).error, 'bad_stretch');
  const fresh = new SubtitleStore({ table, blobs, log: quiet });
  assert.equal(fresh.find(id).meta.offsetMs, 1200, 'persisted');
  assert.equal(fresh.find(id).cues, null, 'the lines are read from storage only when needed');
  assert.equal((await fresh.get(id)).cues.length, 3);
  assert.equal(fresh.remove(id, 'host').ok, true);
  assert.equal(fresh.find(id), null);
  assert.equal(fresh.list('test-movie').length, 2);
});

test('store: the lines go to S3 (subs/<title>/<track>.json) and come back after a restart', async () => {
  const s3 = fakeS3('bs-media'); const dyn = fakeDynamo('bs-app');
  const t1 = new AppTable({ dynamo: dyn, flushMs: 5, log: quiet }); const b1 = new BlobStore({ s3, flushMs: 5, log: quiet });
  const a = new SubtitleStore({ table: t1, blobs: b1, log: quiet }).add('up-film', { buffer: fx('gbk.srt'), fileName: 'film.zh.srt', addedBy: 'host' });
  await Promise.all([t1.flush(), b1.flush()]);
  const id = a.tracks[0].id;
  assert.ok(await s3.head(`subs/up-film/${id}.json`));
  const t2 = new AppTable({ dynamo: dyn, log: quiet }); await t2.load();
  const back = new SubtitleStore({ table: t2, blobs: new BlobStore({ s3, log: quiet }), log: quiet });
  assert.equal(back.list('up-film').length, 1);
  assert.equal((await back.get(id)).cues.length, 3);
});

test('safe fetch: private addresses refused — literal IPs, names, and redirects', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.5', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '104.16.0.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
  await assert.rejects(safeFetch('http://169.254.169.254/latest/meta-data'), (e) => e.code === 'private_address', 'literal IPv4');
  await assert.rejects(safeFetch('http://[::1]:8080/'), (e) => e.code === 'private_address', 'literal IPv6');
  const toPrivate = (host, opts, cb) => cb(null, [{ address: '10.0.0.5', family: 4 }]);
  await assert.rejects(safeFetch('http://sneaky.test/', { lookup: toPrivate }), (e) => e.code === 'private_address', 'name resolving to a private address');
  await assert.rejects(safeFetch('file:///etc/passwd'), (e) => e.code === 'bad_scheme');
  await assert.rejects(safeFetch('http://user:pw@example.test/'), (e) => e.code === 'bad_url');

  // Redirect, size and type checks against a local server (loopback is
  // allowed only inside this helper, which the app never uses).
  const srv = http.createServer((req, res) => {
    if (req.url === '/sub.srt') { res.writeHead(200, { 'Content-Type': 'application/x-subrip' }); return res.end('1\n00:00:01,000 --> 00:00:02,000\nhi\n'); }
    if (req.url === '/to-private') { res.writeHead(302, { Location: 'http://10.0.0.9/secret' }); return res.end(); }
    if (req.url === '/big') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(Buffer.alloc(4096)); }
    if (req.url === '/html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>'); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const sf = require('../lib/net/safe-fetch');
  try {
    await sf.__withLoopbackAllowed(async () => {
      const ok = await sf.safeFetch(`${base}/sub.srt`, { timeoutMs: 3000 });
      assert.ok(ok.body.toString().includes('hi'));
      await assert.rejects(sf.safeFetch(`${base}/to-private`, { timeoutMs: 3000 }), (e) => e.code === 'private_address', 'redirect to a private address');
      await assert.rejects(sf.safeFetch(`${base}/big`, { maxBytes: 1024, timeoutMs: 3000 }), (e) => e.code === 'too_large');
      await assert.rejects(sf.safeFetch(`${base}/html`, { allowTypes: ['text/plain', 'application/'], timeoutMs: 3000 }), (e) => e.code === 'bad_type');
    });
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});
