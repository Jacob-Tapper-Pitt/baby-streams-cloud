// Background jobs (RFC 0001): kept in bs-app, sent through SQS, done by the
// worker, reported back to core.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Jobs } = require('../lib/jobs');
const { AppTable } = require('../lib/store/app-table');
const { handle, translateLines, s3KeyOf } = require('../lib/worker/handlers');
const { makeFakeAws, fakeSqs } = require('./fixtures/fakeaws');

const quiet = { log() {}, warn() {}, error() {} };

test('jobs: high queue for now, low for later; one at a time per thing; cancel, retry, an owner’s list', async () => {
  const sqs = fakeSqs(); const table = new AppTable();
  const jobs = new Jobs({ table, sqs, queues: { high: 'q-high', low: 'q-low' }, log: quiet });
  const a = await jobs.enqueue({ kind: 'translate', titleKey: 'up-a', tenantId: 't1', label: 'A', priority: 0, payload: { trackId: 'x', target: 'zh' }, dedupe: 'x>zh' });
  const again = await jobs.enqueue({ kind: 'translate', titleKey: 'up-a', tenantId: 't1', priority: 0, payload: {}, dedupe: 'x>zh' });
  assert.equal(again.id, a.id, 'the same work isn’t queued twice');
  const b = await jobs.enqueue({ kind: 'transcribe', titleKey: 'up-b', tenantId: 't2', label: 'B', priority: 5, payload: { s3Key: 'k' } });
  assert.equal(sqs.queues.get('q-high').length, 1); assert.equal(sqs.queues.get('q-low').length, 1);
  assert.deepEqual(sqs.queues.get('q-high')[0].body, { jobId: a.id, kind: 'translate', titleKey: 'up-a', tenantId: 't1', trackId: 'x', target: 'zh' });
  assert.equal(table.get('TITLE#up-a', `JOB#${a.id}`).state, 'queued');
  jobs.update(a.id, { state: 'running', stage: 'translating', progress: 0.5 });
  assert.equal(jobs.list('t1').running.id, a.id);
  assert.deepEqual(jobs.list('t1').queued, [], 'not another owner’s');
  assert.equal(jobs.cancel(a.id, 't2').error, 'not_found', 'another owner can’t cancel it');
  assert.ok(jobs.cancel(a.id, 't1').ok);
  assert.equal(jobs.update(a.id, { state: 'done' }).state, 'cancelled', 'finished stays finished');
  assert.deepEqual(jobs.getLog(a.id, 't1').lines.map((l) => l.text), ['queued', 'translating', 'cancelled']);
  const r = await jobs.retry(a.id, 't1'); assert.ok(r.ok); assert.notEqual(r.id, a.id);
  const waiting = jobs.wait(b); jobs.update(b.id, { state: 'failed', error: 'x' });
  assert.equal((await waiting).state, 'failed');
  // A restart reads the jobs back.
  assert.equal(new Jobs({ table, sqs, queues: {} }).get(b.id).error, 'x');
  // No queue set up: it fails at once, visibly.
  assert.equal((await new Jobs({ table: new AppTable(), sqs: null, queues: {} }).enqueue({ kind: 'voice', titleKey: 'v', payload: {} })).state, 'failed');
});

function workerCtx(aws, llm = null) {
  const reports = [];
  let cancelAfter = Infinity;
  return {
    reports, cancelAt: (n) => { cancelAfter = n; },
    ctx: { aws, llm, log: quiet, sleep: async () => {}, extend() {}, report: async (id, patch) => { reports.push(patch); return { state: reports.length > cancelAfter ? 'cancelled' : (patch.state || 'running') }; } },
  };
}

test('worker, translate: our model in batches of 30 with context; a batch it can’t do goes to Amazon Translate; reported as it grows; stops when cancelled', async () => {
  const aws = makeFakeAws();
  const cues = Array.from({ length: 70 }, (_, i) => ({ start: i, end: i + 1, text: `Line ${i}` }));
  await aws.media.put('subs/up-a/tr1.json', JSON.stringify(cues));
  const asked = [];
  const llm = { ready: async () => ({ ok: true }), translate: async (texts, context, o) => { asked.push({ n: texts.length, ctx: context.length, tenant: o.tenantId }); return asked.length === 2 ? null : texts.map((t) => `中${t}`); } };
  const w = workerCtx(aws, llm);
  await handle({ kind: 'translate', jobId: 'j1', titleKey: 'up-a', trackId: 'tr1', target: 'zh', from: 'en', tenantId: 't1' }, w.ctx);
  assert.deepEqual(asked.map((a) => a.n), [30, 30, 10]);
  assert.deepEqual(asked.map((a) => a.ctx), [0, 3, 3], 'the lines before, as context');
  assert.equal(asked[0].tenant, 't1');
  const last = w.reports[w.reports.length - 1];
  assert.equal(last.state, 'done'); assert.equal(last.cues.length, 70);
  assert.equal(last.cues[0].text, '中Line 0'); assert.equal(last.cues[30].text, '[zh] Line 30', 'the second batch: Amazon Translate');
  assert.equal(w.reports.filter((r) => r.cues).length, 4, 'three batches, then done');
  // Cancelled after the first batch: no more work.
  const w2 = workerCtx(aws, { ready: async () => ({ ok: true }), translate: async (t) => t.map((x) => `中${x}`) });
  w2.cancelAt(2);
  await handle({ kind: 'translate', jobId: 'j2', titleKey: 'up-a', trackId: 'tr1', target: 'zh' }, w2.ctx);
  assert.ok(!w2.reports.some((r) => r.state === 'done'));
  // Nothing to translate: failed, plainly.
  const w3 = workerCtx(aws); await handle({ kind: 'translate', jobId: 'j3', titleKey: 'up-a', trackId: 'nope' }, w3.ctx);
  assert.equal(w3.reports[0].state, 'failed');
});

test('worker, transcribe and voice: Amazon Transcribe on the S3 object, checked until done; the VTT or the text reported', async () => {
  const aws = makeFakeAws(); aws.transcribe.polls = 3;
  const w = workerCtx(aws);
  const run = handle({ kind: 'transcribe', jobId: 'j9', titleKey: 'up-a', s3Key: 'uploads/t1/up-a/source.mkv', tenantId: 't1' }, w.ctx);
  // Transcribe writes its files where it was told.
  await aws.media.put('transcripts/up-a/j9.vtt', 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello there\n');
  await run;
  const started = aws.transcribe.jobs.get('bs-j9');
  assert.equal(started.key, 'uploads/t1/up-a/source.mkv'); assert.equal(started.outputKey, 'transcripts/up-a/j9.json');
  const done = w.reports[w.reports.length - 1];
  assert.equal(done.state, 'done'); assert.match(done.vtt, /Hello there/); assert.equal(done.language, 'en');
  // A retried message finds the job already started (no second one).
  await handle({ kind: 'transcribe', jobId: 'j9', titleKey: 'up-a', s3Key: 'uploads/t1/up-a/source.mkv' }, workerCtx(aws).ctx);
  // A voice message: the words.
  const wv = workerCtx(aws);
  const v = handle({ kind: 'voice', jobId: 'jv', key: 'voice/ABC234/x.webm' }, wv.ctx);
  aws.transcribe.jobs.get('bs-jv') || null;
  await aws.media.put('transcripts/voice/jv.json', JSON.stringify({ results: { transcripts: [{ transcript: ' see you soon ' }] } }));
  await v;
  assert.equal(wv.reports[wv.reports.length - 1].text, 'see you soon');
  assert.equal(aws.transcribe.jobs.get('bs-jv').subtitles, false, 'no subtitle file for a voice message');
  assert.equal(s3KeyOf('https://s3.us-east-1.amazonaws.com/bs-media/transcripts/a/b.vtt', 'bs-media'), 'transcripts/a/b.vtt');
  assert.equal(s3KeyOf('s3://bs-media/transcripts/a/b.vtt', 'bs-media'), 'transcripts/a/b.vtt');
  assert.equal(s3KeyOf('https://bs-media.s3.amazonaws.com/transcripts/a%20b.vtt', 'bs-media'), 'transcripts/a b.vtt');
});

test('worker, convert (the AWS pipeline): the answer goes back to Step Functions, success or failure, never to core', { skip: require('child_process').spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cvw-')); const mp4 = path.join(dir, 'in.mp4'); const wav = path.join(dir, 'a.wav');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=24:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', mp4]).status, 0);
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', wav]).status, 0);
  const aws = makeFakeAws(); const w = workerCtx(aws);
  await aws.media.put('uploads/t1/up-aaaaaaaaaaaa/source.mp4', fs.readFileSync(mp4));
  await aws.media.put('uploads/t1/up-bbbbbbbbbbbb/source.wav', fs.readFileSync(wav));
  await handle({ kind: 'convert', taskToken: 'tok-1', upload: { tenantId: 't1', id: 'up-aaaaaaaaaaaa', key: 'uploads/t1/up-aaaaaaaaaaaa/source.mp4' } }, w.ctx);
  await handle({ kind: 'convert', taskToken: 'tok-2', upload: { tenantId: 't1', id: 'up-bbbbbbbbbbbb', key: 'uploads/t1/up-bbbbbbbbbbbb/source.wav' } }, w.ctx);
  assert.deepEqual(aws.sfn.answers.map((a) => [a.token, a.ok, a.error || null]), [['tok-1', true, null], ['tok-2', false, 'not_video']]);
  assert.equal(aws.sfn.answers[0].output.fields.hls, '/media/t1/up-aaaaaaaaaaaa/master.m3u8');
  assert.deepEqual(w.reports, []);
  await assert.rejects(handle({ kind: 'nope' }, w.ctx), /unknown job kind/);
});
test('translateLines: both translators failing is an error, not a half-translated track', async () => {
  await assert.rejects(translateLines({ cues: [{ start: 0, end: 1, text: 'a' }], from: 'en', target: 'zh', llm: null, translate: { translate: async () => { throw new Error('down'); } }, onBatch: async () => true }), /translation unavailable/);
});

test('worker, localconvert (the local stack’s pipeline): the original → HLS and a poster under media/<tenant>/<id>/, the catalog’s fields back', { skip: require('child_process').spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-'));
  const mp4 = path.join(dir, 'in.mp4');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=3', '-f', 'lavfi', '-i', 'sine=duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', mp4]).status, 0);
  const aws = makeFakeAws();
  await aws.media.put('uploads/t1/up-aaaaaaaaaaaa/source.mp4', fs.readFileSync(mp4));
  const w = workerCtx(aws);
  await handle({ kind: 'localconvert', jobId: 'jc', titleKey: 'up-aaaaaaaaaaaa', tenantId: 't1', s3Key: 'uploads/t1/up-aaaaaaaaaaaa/source.mp4' }, w.ctx);
  const done = w.reports[w.reports.length - 1];
  assert.equal(done.state, 'done', JSON.stringify(done));
  assert.equal(done.fields.hls, '/media/t1/up-aaaaaaaaaaaa/master.m3u8');
  assert.equal(done.fields.poster, '/media/t1/up-aaaaaaaaaaaa/poster.0000000.jpg', 'a 3 s clip: the first frame');
  assert.ok(Math.abs(done.fields.runtimeSeconds - 3) < 0.3);
  const keys = (await aws.media.list('media/t1/up-aaaaaaaaaaaa/')).map((o) => o.key.split('/').pop());
  for (const f of ['master.m3u8', 'v.m3u8', 'a1.m3u8', 'init_v.mp4', 'poster.0000000.jpg']) assert.ok(keys.includes(f), `${f} in ${keys}`);
  assert.ok(keys.some((k) => /^v_\d{5}\.m4s$/.test(k)), 'segments');
  assert.match(await aws.media.getText('media/t1/up-aaaaaaaaaaaa/master.m3u8'), /#EXT-X-STREAM-INF[^\n]*\nv\.m3u8/);
});
