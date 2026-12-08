// Screen sharing (spec 11.2): WebM chunks in, live H.264/AAC HLS out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ScreenShares, ffmpegArgs } = require('../lib/live/screenshare');

const quiet = { log() {}, warn() {}, error() {} };
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// What MediaRecorder produces: WebM with VP8 video and Opus audio.
function makeWebm(seconds) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'webm-')), 'cap.webm');
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=s=640x360:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=f=440:d=${seconds}`,
    '-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', '-c:a', 'libopus', '-shortest', out]);
  assert.equal(r.status, 0, String(r.stderr));
  return fs.readFileSync(out);
}

test('ffmpeg arguments: 1 s segments with keyframes, date stamps, H.264 + AAC under the preset limits', () => {
  const a = ffmpegArgs({ encoder: 'libx264', preset: 'text', dir: '/x', gen: 2 }).join(' ');
  assert.match(a, /-hls_time 1 /);
  assert.ok(!/zerolatency/.test(a), 'quality-first encoding (D-94)');
  assert.match(a, /program_date_time/);
  assert.match(a, /-force_key_frames expr:gte\(t,n_forced\*1\)/);
  assert.match(a, /-fps_mode vfr/);
  assert.ok(!/fps=\d/.test(a), 'no fixed-rate resampling (films are 24 fps)');
  assert.match(a, /min\(1080,ih\)/);
  assert.match(a, /-c:a aac/);
  assert.match(a, /seg-2-%05d\.ts/);
  assert.match(a, /-analyzeduration 1000000 /, 'starts after 1 s of input, not 5');
  assert.ok(!/nobuffer/.test(a), 'never drops the first keyframe');
  assert.match(ffmpegArgs({ encoder: 'h264_nvenc', preset: 'movie', dir: '/x', gen: 1 }).join(' '), /h264_nvenc .* -b:v 6000k/);
});

test('a share becomes a live HLS stream; gaps restart cleanly; stopping cleans up', { skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  process.env.SCREEN_ENCODER = 'libx264'; // no GPU in the test sandbox
  const ended = [];
  const shares = new ScreenShares({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'live-')), log: quiet, onEnded: (s, why) => ended.push(why) });
  t.after(() => shares.close());
  const s = shares.start('ROOM22', { preset: 'movie' });
  assert.equal(s.encoder, 'libx264');
  const webm = makeWebm(6);
  const chunks = [];
  for (let i = 0; i < webm.length; i += 48 * 1024) chunks.push(webm.subarray(i, i + 48 * 1024));
  for (let i = 0; i < chunks.length; i++) {
    const r = shares.chunk(s.id, s.gen, i, chunks[i]);
    assert.ok(r.ok, JSON.stringify(r));
    await sleep(20);
  }
  const playlist = path.join(s.dir, 'index.m3u8');
  let text = '';
  for (let i = 0; i < 100; i++) { if (fs.existsSync(playlist)) { text = fs.readFileSync(playlist, 'utf8'); if ((text.match(/#EXTINF/g) || []).length >= 3) break; } await sleep(100); }
  assert.ok((text.match(/#EXTINF:1\.0/g) || []).length >= 3, `1 s segments:\n${text}`);
  assert.match(text, /#EXT-X-PROGRAM-DATE-TIME:/, 'date stamps for exact live sync');
  assert.ok(!/#EXT-X-ENDLIST/.test(text), 'live, no end');

  // Serving: segment URIs carry the token; files outside the share are refused.
  const res = { headers: null, body: '', writeHead(c, h) { this.code = c; this.headers = h; }, end(b) { this.body = b || ''; } };
  await shares.serve(s.id, 'index.m3u8', { url: '/live/x/index.m3u8?t=TOK' }, res);
  assert.equal(res.code, 200);
  assert.match(res.body, /seg-1-\d{5}\.ts\?t=TOK/);
  const bad = { writeHead(c) { this.code = c; }, end() {} };
  await shares.serve(s.id, '../../etc/passwd', { url: '/' }, bad);
  assert.equal(bad.code, 404);

  // A chunk from an old recording or a gap: "restart" with the new generation.
  const gap = shares.chunk(s.id, s.gen, chunks.length + 5, chunks[1]);
  assert.equal(gap.error, 'restart');
  assert.equal(gap.gen, 2);
  assert.equal(shares.chunk(s.id, 1, 0, chunks[0]).error, 'restart', 'old generation');
  assert.ok(shares.chunk(s.id, 2, 0, chunks[0]).ok, 'the new recording starts at 0');

  const dir = s.dir;
  shares.stop(s.id, 'stopped');
  assert.deepEqual(ended, ['stopped']);
  assert.equal(shares.get(s.id), null);
  await sleep(3300);
  assert.equal(fs.existsSync(dir), false, 'files removed');
});

test('ffmpeg killed mid-share: a new recording continues the same playlist within 5 s', { skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  process.env.SCREEN_ENCODER = 'libx264';
  const shares = new ScreenShares({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'live-')), log: quiet });
  t.after(() => shares.close());
  const s = shares.start('ROOM33');
  const webm = makeWebm(4);
  const feed = async (gen) => {
    for (let i = 0, seq = 0; i < webm.length; i += 48 * 1024, seq++) {
      const r = shares.chunk(s.id, gen, seq, webm.subarray(i, i + 48 * 1024));
      if (!r.ok) return r;
      await sleep(15);
    }
    return { ok: true };
  };
  assert.ok((await feed(1)).ok);
  const list = path.join(s.dir, 'index.m3u8');
  for (let i = 0; i < 100 && !(fs.existsSync(list) && /seg-1-/.test(fs.readFileSync(list, 'utf8'))); i++) await sleep(100);
  assert.match(fs.readFileSync(list, 'utf8'), /seg-1-/, 'the first recording is streaming');
  const t0 = Date.now();
  s.proc.kill('SIGKILL');
  await sleep(300);
  const r = shares.chunk(s.id, 1, 999, webm.subarray(0, 1000));
  assert.equal(r.error, 'restart');
  assert.equal(r.gen, 2, 'the host is told to start a new recording');
  assert.ok((await feed(2)).ok);
  let text = '';
  for (let i = 0; i < 60; i++) { text = fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : ''; if (/seg-2-\d{5}\.ts/.test(text)) break; await sleep(100); }
  assert.match(text, /seg-2-\d{5}\.ts/, 'new segments in the same playlist');
  assert.match(text, /#EXT-X-DISCONTINUITY/, 'marked as a discontinuity for the player');
  assert.ok(Date.now() - t0 < 5000, `recovered in ${Date.now() - t0} ms`);
});

test('the self-test converts a synthetic recording with the real encoder command; "alive" keeps a still share open', { skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  process.env.SCREEN_ENCODER = 'libx264';
  let now = 1_000_000;
  const shares = new ScreenShares({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'live-')), log: quiet, now: () => now });
  t.after(() => shares.close());
  const r = await shares.selfTest();
  assert.equal(r.ok, true, r.error);
  assert.ok(r.segments >= 1);
  const s = shares.start('ROOM44');
  now += 14_000; assert.ok(shares.alive(s.id));
  now += 14_000; shares._sweep();
  assert.ok(shares.get(s.id), 'a still screen (no chunks) stays shared while the host is there');
  now += 16_000; shares._sweep();
  assert.equal(shares.get(s.id), null, 'gone once the host’s page stops checking in');
});
