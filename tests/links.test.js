const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { LinkStore, rewritePlaylist, summarizeMedia } = require('../lib/providers/links');

const quiet = { log() {}, warn() {}, error() {} };
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('playlist rewriting: bare URIs, URI attributes, relative and absolute; data: left alone', () => {
  const src = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x1\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="data:text/plain;base64,AAAA"\n#EXTINF:2,\nseg1.ts\n#EXTINF:2,\nhttps://cdn.example.com/a/seg2.ts?x=1\n#EXT-X-ENDLIST\n';
  const out = rewritePlaylist(src, 'https://media.example.com/show/index.m3u8', (u) => `R(${u})`);
  assert.match(out, /URI="R\(https:\/\/media\.example\.com\/show\/key\.bin\)"/);
  assert.match(out, /URI="R\(https:\/\/media\.example\.com\/show\/init\.mp4\)"/);
  assert.match(out, /URI="data:text\/plain;base64,AAAA"/);
  assert.match(out, /^R\(https:\/\/media\.example\.com\/show\/seg1\.ts\)$/m);
  assert.match(out, /^R\(https:\/\/cdn\.example\.com\/a\/seg2\.ts\?x=1\)$/m);
  assert.equal(summarizeMedia(src).encryption, 'aes-128');
  assert.equal(summarizeMedia('#EXTM3U\n#EXTINF:4,\na.ts\n').live, true);
});

test('links: probe, relay chain, signatures, ranges, cache, headers, DRM and private addresses', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hls-'));
  const run = (args) => assert.equal(spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dir }).status, 0);
  run(['-f', 'lavfi', '-i', 'testsrc=duration=8:size=320x240:rate=10', '-f', 'lavfi', '-i', 'sine=duration=8', '-c:v', 'libx264', '-c:a', 'aac',
    '-hls_time', '2', '-hls_playlist_type', 'vod', '-master_pl_name', 'master.m3u8', '-hls_segment_filename', 'seg_%03d.ts', 'index.m3u8']);
  fs.mkdirSync(path.join(dir, 'enc'));
  fs.writeFileSync(path.join(dir, 'enc', 'key.bin'), crypto.randomBytes(16));
  fs.writeFileSync(path.join(dir, 'enc', 'keyinfo'), `key.bin\n${path.join(dir, 'enc', 'key.bin')}\n`);
  run(['-f', 'lavfi', '-i', 'testsrc=duration=4:size=160x120:rate=10', '-c:v', 'libx264', '-hls_time', '2', '-hls_playlist_type', 'vod',
    '-hls_key_info_file', path.join(dir, 'enc', 'keyinfo'), '-hls_segment_filename', path.join(dir, 'enc', 'e_%03d.ts'), path.join(dir, 'enc', 'index.m3u8')]);
  run(['-f', 'lavfi', '-i', 'testsrc=duration=3:size=160x120:rate=10', '-c:v', 'libx264', '-movflags', '+faststart', 'movie.mp4']);
  fs.writeFileSync(path.join(dir, 'live.m3u8'), '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:7\n#EXTINF:2,\nseg_000.ts\n#EXTINF:2,\nseg_001.ts\n');
  fs.writeFileSync(path.join(dir, 'drm.m3u8'), '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXTINF:2,\nseg_000.ts\n#EXT-X-ENDLIST\n');

  const hits = {};
  let lastReferer = null;
  const origin = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    hits[p] = (hits[p] || 0) + 1;
    lastReferer = req.headers.referer || null;
    if (p === '/page.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>'); }
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    const buf = fs.readFileSync(f);
    const type = f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : f.endsWith('.ts') ? 'video/mp2t' : f.endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream';
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      const s = Number(m[1]); const e = m[2] ? Number(m[2]) : buf.length - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${s}-${e}/${buf.length}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' });
      return res.end(buf.subarray(s, e + 1));
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Accept-Ranges': 'bytes' });
    res.end(buf);
  });
  await new Promise((r) => origin.listen(0, '127.0.0.1', r));
  const up = `http://127.0.0.1:${origin.address().port}`;

  const store = new LinkStore({ macKey: crypto.randomBytes(32), log: quiet, fetchOptions: { allowPrivate: (ip) => ip === '127.0.0.1' } });
  const relay = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const token = u.searchParams.get('t');
    let m;
    if ((m = /^\/link\/([^/]+)\/(index\.m3u8|media)$/.exec(u.pathname))) return store.serveEntry(m[1], token, req, res);
    if ((m = /^\/link\/([^/]+)\/r\/([^/]+)\/([^/]+)\/[^/]*$/.exec(u.pathname))) return store.serveRelay(m[1], m[2], m[3], token, req, res);
    res.writeHead(404); res.end();
  });
  await new Promise((r) => relay.listen(0, '127.0.0.1', r));
  const rb = `http://127.0.0.1:${relay.address().port}`;
  try {
    // Probe + add an HLS master playlist, with a Referer the source requires.
    const a = await store.add({ url: `${up}/master.m3u8`, title: 'Test stream', headers: { Referer: 'https://site.example/', Cookie: 'nope' } });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.link.kind, 'hls');
    assert.equal(a.link.live, false);
    assert.ok(a.link.durationSeconds >= 7 && a.link.durationSeconds <= 9, `duration ${a.link.durationSeconds}`);
    assert.equal(a.link.variants.length, 1);
    assert.equal(lastReferer, 'https://site.example/', 'stored Referer sent upstream');
    assert.deepEqual(Object.keys(store.get(a.link.id).headers), ['referer'], 'only allowed headers are kept');

    // Follow the chain through the relay: master -> media playlist -> segment.
    const master = await (await fetch(`${rb}/link/${a.link.id}/index.m3u8?t=TOKEN`)).text();
    const mediaUrl = master.split('\n').find((l) => l.startsWith('/link/'));
    assert.ok(mediaUrl && mediaUrl.includes('?t=TOKEN'), 'variant URI rewritten to the relay, carrying the viewer token');
    assert.ok(!master.includes('127.0.0.1'), 'no upstream address leaks to the client');
    const media = await (await fetch(rb + mediaUrl)).text();
    const segUrl = media.split('\n').find((l) => l.startsWith('/link/'));
    const seg = Buffer.from(await (await fetch(rb + segUrl)).arrayBuffer());
    assert.deepEqual(seg, fs.readFileSync(path.join(dir, 'seg_000.ts')), 'segment bytes identical to the source');

    // Shared cache: the second viewer's request doesn't hit the source again.
    const before = hits['/seg_000.ts'];
    await (await fetch(rb + segUrl)).arrayBuffer();
    assert.equal(hits['/seg_000.ts'], before, 'served from cache');

    // Tampering: change the signed URL, or reuse a signature for another link.
    const parts = segUrl.split('/');
    const forged = Buffer.from(`${up}/movie.mp4`).toString('base64url');
    assert.equal((await fetch(`${rb}/link/${a.link.id}/r/${parts[4]}/${forged}/x`)).status, 403, 'arbitrary upstream URL refused');
    const b = await store.add({ url: `${up}/movie.mp4`, title: 'Movie' });
    assert.equal(b.ok, true);
    assert.equal(b.link.kind, 'mp4');
    assert.equal((await fetch(rb + segUrl.replace(a.link.id, b.link.id))).status, 403, 'signature bound to its own link');

    // MP4 links stream with byte ranges.
    const r = await fetch(`${rb}/link/${b.link.id}/media?t=T`, { headers: { Range: 'bytes=0-99' } });
    assert.equal(r.status, 206);
    assert.equal(Buffer.from(await r.arrayBuffer()).length, 100);

    // AES-128 is fine (key relayed too); SAMPLE-AES/DRM is refused clearly; live is detected.
    const e = await store.add({ url: `${up}/enc/index.m3u8` });
    assert.equal(e.ok && e.link.encryption, 'aes-128');
    const encList = await (await fetch(`${rb}/link/${e.link.id}/index.m3u8?t=T`)).text();
    const keyUri = /URI="([^"]+)"/.exec(encList)[1];
    assert.ok(keyUri.startsWith('/link/'), 'key URI rewritten');
    assert.deepEqual(Buffer.from(await (await fetch(rb + keyUri)).arrayBuffer()), fs.readFileSync(path.join(dir, 'enc', 'key.bin')));
    assert.equal((await store.add({ url: `${up}/drm.m3u8` })).error, 'drm');
    assert.equal((await store.add({ url: `${up}/live.m3u8` })).link.live, true);

    // The stream's own subtitles: two WebVTT segments with timestamp maps, aligned into one track.
    fs.mkdirSync(path.join(dir, 'subs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'subs', 's0.vtt'), 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n\n00:00:01.000 --> 00:00:02.000\n你好\n');
    fs.writeFileSync(path.join(dir, 'subs', 's1.vtt'), 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:1260000,LOCAL:00:00:00.000\n\n00:00:00.500 --> 00:00:01.500\n再见\n');
    fs.writeFileSync(path.join(dir, 'subs', 'zh.m3u8'), '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\ns0.vtt\n#EXTINF:4,\ns1.vtt\n#EXT-X-ENDLIST\n');
    const ms = fs.readFileSync(path.join(dir, 'master.m3u8'), 'utf8').replace('#EXT-X-STREAM-INF', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="中文",LANGUAGE="zh",URI="subs/zh.m3u8"\n#EXT-X-STREAM-INF');
    fs.writeFileSync(path.join(dir, 'with-subs.m3u8'), ms);
    const ws = await store.add({ url: `${up}/with-subs.m3u8` });
    assert.equal(ws.link.subtitles.length, 1);
    const imported = await store.importSubtitles(ws.link.id);
    assert.equal(imported.length, 1);
    assert.deepEqual(imported[0].cues.map((c) => [c.text, c.start]), [['你好', 1], ['再见', 4.5]], 'second segment shifted by its timestamp map (4 s)');

    // Not media; gone; private addresses (with the normal, strict fetcher).
    fs.writeFileSync(path.join(dir, 'empty.m3u8'), '#EXTM3U\n#EXT-X-VERSION:3\n');
    assert.equal((await store.add({ url: `${up}/empty.m3u8` })).error, 'empty_playlist', 'an empty playlist is not mistaken for live');
    assert.equal((await store.add({ url: `${up}/page.html` })).error, 'not_media');
    assert.equal((await store.add({ url: `${up}/nope.m3u8` })).error, 'http_status');
    const strict = new LinkStore({ macKey: crypto.randomBytes(32), log: quiet });
    assert.equal((await strict.add({ url: `${up}/master.m3u8` })).error, 'private_address');
    assert.equal((await strict.add({ url: 'http://10.0.0.1/x.m3u8' })).error, 'private_address');
  } finally {
    origin.closeAllConnections(); origin.close(); relay.closeAllConnections(); relay.close();
  }
});

// D-205: a host like the ones that failed ("Invalid data"): it refuses ffmpeg's own
// identity and a missing Referer, and disguises its segments (.jpg, a PNG header first).
