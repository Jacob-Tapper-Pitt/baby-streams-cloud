// worker.js — the worker service (RFC 0001): long jobs, taken from SQS.
// "high" first (what a room is watching now), then "low". A message is
// deleted when its job is done (or answered as failed); if the worker dies
// mid-job, SQS hands it out again after its visibility timeout, and after
// 3 tries the queue's redrive policy moves it to the dead-letter queue (an
// alarm watches that). ECS scales this service on the queues' depth.
const { makeAws } = require('./lib/aws');
const { makeLlmTranslator } = require('./lib/subtitles/llm');
const { handle } = require('./lib/worker/handlers');

const aws = process.env.LOCAL_STUBS === '1' ? require('./lib/aws/local-stubs').applyLocalStubs(makeAws(), { devSecret: process.env.AUTH_DEV_SECRET || '' }) : makeAws(); // stubs: docker-compose only
const SECRET = process.env.INTERNAL_SECRET || '';
const CORE = (process.env.CORE_URL || 'http://core:3000').replace(/\/+$/, '');
const VISIBILITY = 300;
const llm = makeLlmTranslator({ url: process.env.LLM_URL || '', secret: SECRET });
let stopping = false;
let busy = false;

async function report(jobId, patch) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(`${CORE}/internal/jobs/${encodeURIComponent(jobId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BS-Internal': SECRET }, body: JSON.stringify(patch), signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.json();
      if (r.status === 404) return { state: 'cancelled' }; // core no longer knows it
    } catch { /* core restarting: try again */ }
    await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
  }
  throw new Error('core did not answer');
}

async function once(url, waitSeconds) {
  const [m] = await aws.sqs.receive(url, { max: 1, waitSeconds, visibilitySeconds: VISIBILITY });
  if (!m) return false;
  let lastExtend = Date.now();
  const ctx = {
    aws, llm, report, log: console, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    // A conversion's percentage, for the library (best effort).
    progress: (titleId, percent) => fetch(`${CORE}/internal/titles/${encodeURIComponent(titleId)}/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BS-Internal': SECRET }, body: JSON.stringify({ percent }), signal: AbortSignal.timeout(5000) }).catch(() => {}),
    extend: () => { if (Date.now() - lastExtend > 60000) { lastExtend = Date.now(); aws.sqs.extend(url, m.receipt, VISIBILITY).catch(() => {}); } },
  };
  const started = Date.now();
  busy = true;
  try {
    await handle(m.body, ctx);
    await aws.sqs.delete(url, m.receipt);
    console.log(JSON.stringify({ msg: 'job done', kind: m.body.kind, jobId: m.body.jobId, ms: Date.now() - started }));
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'job failed', kind: m.body.kind, jobId: m.body.jobId, try: m.receiveCount, error: err.message }));
    if (m.receiveCount >= 3 && m.body.jobId) await report(m.body.jobId, { state: 'failed', error: err.message.slice(0, 300) }).catch(() => {});
    // Not deleted: SQS gives it out again (or moves it to the dead-letter queue).
  } finally { busy = false; if (stopping) process.exit(0); }
  return true;
}

async function main() {
  const { high, low } = aws.cfg.queues;
  if (!high || !low) throw new Error('QUEUE_JOBS_HIGH and QUEUE_JOBS_LOW must be set');
  console.log(`[worker] taking jobs from ${high} and ${low}`);
  while (!stopping) {
    try {
      if (await once(high, 1)) continue;
      await once(low, 19);
    } catch (err) {
      console.error(`[worker] ${err.message}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

// ECS stops a task with SIGTERM: no new jobs; the current one is given out again if it doesn't finish.
process.on('SIGTERM', () => { stopping = true; if (!busy) process.exit(0); setTimeout(() => process.exit(0), 25000).unref(); });
process.on('SIGINT', () => process.exit(0));
main().catch((err) => { console.error(`[worker] ${err.stack || err.message}`); process.exit(1); });
