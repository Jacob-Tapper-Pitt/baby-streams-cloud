// lib/worker/handlers.js — what the worker service does with each message
// (RFC 0001). Everything it needs is passed in (`ctx`), so the tests run the
// handlers with the fakes. ctx:
//   aws         lib/aws (media: S3, transcribe, sfn, translate)
//   llm         lib/subtitles/llm.js (the llm-proxy), or null
//   report(id, patch) → { state }   POST /internal/jobs/:id on core; core keeps the job
//   extend()    keep the SQS message hidden while a long job runs
//   sleep(ms)   (the tests make it instant)
const Sub = require('../../public/js/subtitle-core');
const LangPrefs = require('../../public/js/lang-prefs');

const BATCH = 30;
const strip = (t) => String(t || '').replace(/<[^>]+>/g, '').slice(0, 500);
const lang2 = (code) => { const c = String(code || '').toLowerCase(); return c.startsWith('zh') ? 'zh' : c.startsWith('en') ? 'en' : (c.slice(0, 2) || null); };

// "s3://bucket/key" or "https://s3.<region>.amazonaws.com/bucket/key" → key
function s3KeyOf(uri, bucket) {
  const s = String(uri || '');
  if (s.startsWith('s3://')) return s.slice(5 + bucket.length + 1);
  try { const u = new URL(s); const p = decodeURIComponent(u.pathname).replace(/^\/+/, ''); return u.hostname.startsWith(`${bucket}.`) ? p : p.slice(bucket.length + 1); } catch { return null; }
}

// Lines, our model first in batches of 30 with the lines before as context;
// any batch it can't do, Amazon Translate line by line. onBatch(outSoFar)
// after each; it returns false to stop (the job was cancelled).
async function translateLines({ cues, from, target, tenantId, llm, translate, onBatch }) {
  const out = []; let usedLlm = false;
  const useLlm = !!(llm && target === 'zh' && (await llm.ready().catch(() => ({ ok: false }))).ok);
  for (let i = 0; i < cues.length; i += BATCH) {
    const batch = cues.slice(i, i + BATCH);
    const texts = batch.map((c) => strip(c.text));
    let got = null;
    if (useLlm) {
      got = await llm.translate(texts, cues.slice(Math.max(0, i - 3), i).map((c) => strip(c.text)), { tenantId });
      if (got) usedLlm = true;
    }
    if (!got) {
      got = [];
      for (let k = 0; k < texts.length; k += 4) {
        const part = await Promise.all(texts.slice(k, k + 4).map((t) => (t.trim() ? translate.translate(t, from, target).catch(() => null) : Promise.resolve(t))));
        if (part.some((x) => x === null)) throw new Error('translation unavailable (the model and Amazon Translate both failed)');
        got.push(...part);
      }
    }
    batch.forEach((c, j) => out.push({ start: c.start, end: c.end, text: got[j] || c.text }));
    if ((await onBatch(out, usedLlm, (i + batch.length) / cues.length)) === false) return null;
  }
  return { cues: out, usedLlm };
}

async function translate(msg, ctx) {
  const { jobId, titleKey, trackId, target = 'zh', from = 'en', tenantId } = msg;
  const cues = await ctx.aws.media.getJson(`subs/${titleKey}/${trackId}.json`);
  if (!Array.isArray(cues) || !cues.length) return ctx.report(jobId, { state: 'failed', error: 'the subtitle track is empty or gone' });
  if ((await ctx.report(jobId, { state: 'running', stage: `translating ${cues.length} lines`, progress: 0 })).state === 'cancelled') return null;
  const r = await translateLines({ cues, from, target, tenantId, llm: ctx.llm, translate: ctx.aws.translate,
    onBatch: async (out, usedLlm, progress) => { ctx.extend(); const a = await ctx.report(jobId, { progress, cues: out, usedLlm }); return a.state !== 'cancelled'; } });
  if (!r) return null;
  return ctx.report(jobId, { state: 'done', cues: r.cues, usedLlm: r.usedLlm, result: `${r.cues.length} lines${r.usedLlm ? '' : ' (machine translation)'}` });
}

// Amazon Transcribe on an S3 object: started once (a retried message finds
// it running), then checked every 15 s until it finishes.
async function runTranscribe(ctx, { name, key, language, outputKey, subtitles, onWait }) {
  const bucket = ctx.aws.media.bucket;
  try { await ctx.aws.transcribe.start({ name, bucket, key, language, outputBucket: bucket, outputKey, subtitles }); } catch (err) { if (err.name !== 'ConflictException') throw err; }
  for (let i = 0; i < 960; i++) { // up to 4 hours
    const st = await ctx.aws.transcribe.status(name);
    if (st.state === 'completed') return st;
    if (st.state === 'failed') throw new Error(`Transcribe: ${st.error || 'failed'}`);
    ctx.extend();
    if (onWait && (await onWait(i)) === false) return null;
    await ctx.sleep(15000);
  }
  throw new Error('Transcribe took too long');
}

async function transcribe(msg, ctx) {
  const { jobId, titleKey, s3Key, language = null } = msg;
  if ((await ctx.report(jobId, { state: 'running', stage: 'Amazon Transcribe is listening' })).state === 'cancelled') return null;
  const st = await runTranscribe(ctx, { name: `bs-${jobId}`, key: s3Key, language, outputKey: `transcripts/${titleKey}/${jobId}.json`, subtitles: true,
    onWait: async (i) => (i % 4 === 3 ? (await ctx.report(jobId, { stage: `Amazon Transcribe is listening (${Math.round((i + 1) / 4)} min)` })).state !== 'cancelled' : true) });
  if (!st) return null;
  const vttKey = s3KeyOf(st.subtitles[0], ctx.aws.media.bucket);
  const vtt = vttKey ? await ctx.aws.media.getText(vttKey) : null;
  if (!vtt || !Sub.parse(vtt).cues.length) return ctx.report(jobId, { state: 'failed', error: 'no speech was found' });
  return ctx.report(jobId, { state: 'done', vtt, language: lang2(st.language) || language, result: 'subtitles from speech' });
}

async function voice(msg, ctx) {
  const { jobId, key } = msg;
  await ctx.report(jobId, { state: 'running', stage: 'Amazon Transcribe is listening' });
  const st = await runTranscribe(ctx, { name: `bs-${jobId}`, key, language: null, outputKey: `transcripts/voice/${jobId}.json`, subtitles: false });
  if (!st) return null;
  const tKey = s3KeyOf(st.transcript, ctx.aws.media.bucket);
  const t = tKey ? await ctx.aws.media.getJson(tKey) : null;
  const text = t && t.results && t.results.transcripts && t.results.transcripts[0] ? String(t.results.transcripts[0].transcript || '').trim() : '';
  return ctx.report(jobId, { state: 'done', text: text.slice(0, 1000), language: lang2(st.language), result: text ? 'written out' : 'no words heard' });
}

// An upload converted for smooth playback (lib/media/convert.js). In AWS the
// upload pipeline asks (Step Functions, with a task token: the answer goes
// back to it); on the local stack core asks (LOCAL_PIPELINE=1: the answer goes
// to core, as a job's).
async function convert(msg, ctx) {
  const { convertUpload } = require('../media/convert');
  try {
    const fields = await convertUpload({ s3: ctx.aws.media, upload: msg.upload, log: ctx.log || console, heartbeat: () => { ctx.extend(); ctx.aws.sfn.heartbeat(msg.taskToken).catch(() => {}); }, // SQS keeps it hidden; Step Functions knows it's alive
      onProgress: (pct) => (ctx.progress ? ctx.progress(msg.upload.id, pct) : null) });
    await ctx.aws.sfn.succeed(msg.taskToken, { fields });
  } catch (err) {
    await ctx.aws.sfn.fail(msg.taskToken, err.code || 'ConvertFailed', err.message);
  }
}
async function localconvert(msg, ctx) {
  const { convertUpload } = require('../media/convert');
  const { jobId, titleKey: id, tenantId, s3Key } = msg;
  await ctx.report(jobId, { state: 'running', stage: 'converting for smooth playback' });
  try {
    const fields = await convertUpload({ s3: ctx.aws.media, upload: { tenantId, id, key: s3Key }, log: ctx.log || console, heartbeat: () => ctx.extend(), onProgress: (pct) => (ctx.progress ? ctx.progress(id, pct) : null) });
    return ctx.report(jobId, { state: 'done', fields, result: 'converted' });
  } catch (err) {
    return ctx.report(jobId, { state: 'failed', error: err.message });
  }
}

const HANDLERS = { translate, transcribe, voice, convert, localconvert };
async function handle(msg, ctx) {
  const h = HANDLERS[msg && msg.kind];
  if (!h) throw new Error(`unknown job kind: ${msg && msg.kind}`);
  return h(msg, ctx);
}

module.exports = { handle, translateLines, s3KeyOf, lang2, HANDLERS, LangPrefs };
