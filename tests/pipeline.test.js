// The upload pipeline (RFC 0001): probe → MediaConvert job → registered.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ffprobeArgs, summarize, extractSubtitleArgs } = require('../lib/media/probe');
const { registered, failed, parseEvent } = require('../lambda/pipeline/register');

const has = (bin) => spawnSync(bin, ['-version']).status === 0;

test('probe: a real file — its length, picture, audio tracks with languages, text subtitles (extracted as SRT)', { skip: !(has('ffmpeg') && has('ffprobe')) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  const srt = path.join(dir, 'in.srt'); fs.writeFileSync(srt, '1\n00:00:00,500 --> 00:00:01,500\nHello\n');
  const mkv = path.join(dir, 'film.mkv');
  const mk = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24:duration=2', '-f', 'lavfi', '-i', 'sine=f=440:duration=2', '-f', 'lavfi', '-i', 'sine=f=660:duration=2', '-i', srt,
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=jpn', '-metadata:s:a:1', 'title=Japanese', '-metadata:s:s:0', 'language=eng', mkv]);
  assert.equal(mk.status, 0, String(mk.stderr));
  const out = spawnSync('ffprobe', ffprobeArgs(mkv));
  const p = summarize(JSON.parse(out.stdout));
  assert.ok(Math.abs(p.durationSeconds - 2) < 0.2);
  assert.deepEqual(p.video, { width: 1280, height: 720, codec: 'h264' });
  assert.deepEqual(p.audio.map((a) => [a.track, a.lang3, a.lang, a.label]), [[1, 'eng', 'en', ''], [2, 'jpn', 'ja', 'Japanese']]);
  assert.equal(p.subtitles.length, 1); assert.equal(p.subtitles[0].text, true); assert.equal(p.subtitles[0].lang, 'en');
  const outSrt = path.join(dir, 'sub.srt');
  assert.equal(spawnSync('ffmpeg', extractSubtitleArgs(mkv, p.subtitles[0].stream, outSrt)).status, 0);
  assert.match(fs.readFileSync(outSrt, 'utf8'), /Hello/);
});

test('register: the catalog fields for a converted upload, and for a failed one', () => {
  const r = registered({ tenantId: 't1', id: 'up-abcdefghijkl', probe: { durationSeconds: 5400, video: { height: 800 }, audio: [{ track: 1, lang: 'it', label: '' }], embeddedSubs: [{ key: 'uploads/t1/up-abcdefghijkl/subtitles/2.srt', lang: 'en', label: 'English' }] } });
  assert.equal(r.state, 'ready');
  assert.equal(r.hls, '/media/t1/up-abcdefghijkl/master.m3u8');
  assert.equal(r.poster, '/media/t1/up-abcdefghijkl/poster.0000001.jpg');
  assert.equal(registered({ tenantId: 't', id: 'up-x', probe: { durationSeconds: 8 } }).poster, '/media/t/up-x/poster.0000000.jpg', 'a short clip: the first frame');
  assert.deepEqual(r.audio, [{ index: 1, lang: 'it', label: '' }]);
  assert.deepEqual(r.embeddedSubs, [{ key: 'uploads/t1/up-abcdefghijkl/subtitles/2.srt', language: 'en', label: 'English' }]);
  const f = failed({ error: { Error: 'MediaConvert.Error', Cause: 'Unsupported codec' } });
  assert.equal(f.state, 'failed'); assert.equal(f.error, 'Unsupported codec');
});

test('S3 events: only an upload’s original starts the pipeline', () => {
  const ev = (key) => ({ detail: { bucket: { name: 'bs-media' }, object: { key } } });
  assert.deepEqual(parseEvent(ev('uploads/t-1/up-abcdefghijkl/source.mkv')), { bucket: 'bs-media', key: 'uploads/t-1/up-abcdefghijkl/source.mkv', tenantId: 't-1', id: 'up-abcdefghijkl' });
  assert.equal(parseEvent(ev('uploads/t-1/up-abcdefghijkl/subtitles/2.srt')), null, 'the probe’s own files');
  assert.equal(parseEvent(ev('media/t-1/up-abcdefghijkl/master.m3u8')), null);
  assert.equal(parseEvent(ev('uploads/../up-abcdefghijkl/source.mkv')), null);
});

test('the state machine: every step leads somewhere that exists; failures end in Failed', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'pipeline', 'state-machine.asl.json'), 'utf8');
  for (const ph of ['parse_arn', 'convert_queue_url', 'register_arn', 'fail_arn']) assert.ok(raw.includes(`\${${ph}}`), ph);
  const sm = JSON.parse(raw);
  const names = new Set(Object.keys(sm.States));
  assert.ok(names.has(sm.StartAt));
  for (const [n, st] of Object.entries(sm.States)) {
    if (st.Next) assert.ok(names.has(st.Next), `${n} → ${st.Next}`);
    for (const c of st.Choices || []) assert.ok(names.has(c.Next));
    if (st.Default) assert.ok(names.has(st.Default));
    for (const c of st.Catch || []) assert.equal(c.Next, 'Failed', n);
    if (st.Type === 'Task' && !['Parse', 'Failed'].includes(n)) assert.ok(st.Catch, `${n} catches`);
  }
  assert.equal(sm.States.Convert.Resource, 'arn:aws:states:::sqs:sendMessage.waitForTaskToken', 'the worker converts; Step Functions waits for its answer');
  assert.equal(sm.States.Register.Parameters.Payload['fields.$'], '$.convert.fields');
});

test('the local pipeline’s copy of register.js matches the Lambda’s', () => {
  const a = require('../lambda/pipeline/register'); const b = require('../lib/media/register');
  const probe = { durationSeconds: 100, video: { height: 720 }, audio: [{ track: 1, lang: 'en', label: '' }], embeddedSubs: [] };
  const strip = (r) => ({ ...r, readyAt: 0 });
  assert.deepEqual(strip(b.registered({ tenantId: 't', id: 'up-x', probe })), strip(a.registered({ tenantId: 't', id: 'up-x', probe })));
  const body = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/^(\/\/[^\n]*\n)+/, '');
  assert.equal(body('lib/media/register.js'), body('lambda/pipeline/register.js'), 'edit both (only the header comment differs)');
});

test('convert: every audio language becomes a rendition the player can switch to; text subtitles out of the file; a poster', { skip: !(has('ffmpeg') && has('ffprobe')) }, async () => {
  const { convertUpload, ffmpegArgs } = require('../lib/media/convert');
  const { fakeS3 } = require('./fixtures/fakeaws');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-'));
  const srt = path.join(dir, 'a.srt'); fs.writeFileSync(srt, '1\n00:00:00,200 --> 00:00:01,500\n你好\n');
  const mkv = path.join(dir, 'film.mkv');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24:duration=3', '-f', 'lavfi', '-i', 'sine=f=440:duration=3', '-f', 'lavfi', '-i', 'sine=f=660:duration=3', '-i', srt,
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=ita', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'language=chi', mkv]).status, 0);
  const s3 = fakeS3('bs-media'); await s3.put('uploads/t1/up-abcdefghijkl/source.mkv', fs.readFileSync(mkv));
  const seen = [];
  const f = await convertUpload({ s3, upload: { tenantId: 't1', id: 'up-abcdefghijkl', key: 'uploads/t1/up-abcdefghijkl/source.mkv' }, log: { warn() {} }, onProgress: (p) => seen.push(p) });
  assert.ok(seen.length >= 1 && seen.every((p) => p >= 0 && p <= 99), `progress reported: ${seen}`);
  assert.equal(f.state, 'ready'); assert.equal(f.hls, '/media/t1/up-abcdefghijkl/master.m3u8'); assert.equal(f.sourceHeight, 720);
  assert.deepEqual(f.audio.map((a) => a.lang), ['it', 'en']);
  const master = await s3.getText('media/t1/up-abcdefghijkl/master.m3u8');
  assert.match(master, /TYPE=AUDIO[^\n]*DEFAULT=YES[^\n]*LANGUAGE="ita"/); assert.match(master, /TYPE=AUDIO[^\n]*LANGUAGE="eng"/);
  assert.match(master, /AUDIO="group_aud"\nv\.m3u8/);
  assert.equal(f.embeddedSubs.length, 1); assert.equal(f.embeddedSubs[0].language, 'zh');
  assert.match(await s3.getText(f.embeddedSubs[0].key), /你好/);
  assert.ok(await s3.head('media/t1/up-abcdefghijkl/poster.0000000.jpg'));
  // No audio at all: a video-only package.
  assert.ok(ffmpegArgs('in', '/o', { audio: [] }).includes('v:0,name:v'));
});
