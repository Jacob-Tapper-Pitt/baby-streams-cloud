// server.js — Baby Streams Cloud: the core service (rooms, sync, chat,
// Play, Learn, subtitles, the REST routes). Runs as one ECS task on
// Fargate behind an internal ALB (RFC 0001); everything else (the LLM
// service, the worker, the upload pipeline) is its own service.
//
// Phase A of the cloud port (docs/CLOUD-PORT.md): the removed features
// are gone; storage, sign-in, uploads and jobs are replaced in phases B–E.

const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const { makeAws } = require('./lib/aws');
const { AppTable } = require('./lib/store/app-table');
const { BlobStore } = require('./lib/store/blobs');
const { RoomStore } = require('./lib/rooms');
const { Identity } = require('./lib/identity');
const { Tenants } = require('./lib/tenants');
const { TitleCache, History, Watchlist, HiddenTitles, Plans, RoomKV } = require('./lib/history');
const { Library } = require('./lib/library');
const { TableCatalog } = require('./lib/store/catalog-table');
const { Uploads } = require('./lib/uploads');
const { attachRealtime } = require('./lib/realtime');
const { createApp } = require('./lib/app');
const { MediaSigner, loadOrCreateKey } = require('./lib/signing');
const { ReportStore } = require('./lib/reports');
const { SubtitleStore } = require('./lib/subtitles/store');
const { LinkStore } = require('./lib/providers/links');
const { VoiceStore } = require('./lib/voice');
const { Problems, collectStatus } = require('./lib/status');
const { OpenSubtitles } = require('./lib/subtitles/opensubtitles');
const { publicOriginFrom, playerUrl } = require('./lib/origin');

const APP_VERSION = require('./package.json').version;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || '').trim();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data'); // until DynamoDB and S3 (phase B)
const ROOM_IDLE_TTL_HOURS = Number(process.env.ROOM_IDLE_TTL_HOURS) || 48;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_GUEST_BITRATE = (Number(process.env.MAX_GUEST_BITRATE_KBPS) || 10000) * 1000;

// Every warning and error also goes to the status page (secrets masked).
const problems = new Problems().capture(console);
const publicOrigin = (headers) => publicOriginFrom({ configured: PUBLIC_ORIGIN, headers, port: PORT });

require('fs').mkdirSync(DATA_DIR, { recursive: true }); // scratch space: caches, live screen-share segments

// AWS: the real services; or, for the tests only, in-memory stand-ins kept in a folder.
const FAKE_AWS = !!process.env.BS_FAKE_AWS_DIR;
// Amazon Translate and Amazon Transcribe need AWS's paid plan (the free plan
// doesn't include them): off unless switched on.
const TRANSLATE_ON = process.env.TRANSLATE_ENABLED === '1' || process.env.LOCAL_STUBS === '1' || FAKE_AWS;
const TRANSCRIBE_ON = process.env.TRANSCRIBE_ENABLED === '1';
const AUTH_DEV_SECRET = process.env.AUTH_DEV_SECRET || (FAKE_AWS ? 'bs-fake-aws-dev-secret' : '');
const aws = FAKE_AWS ? require('./tests/fixtures/fakeaws').makeFakeAws({ dir: process.env.BS_FAKE_AWS_DIR, devSecret: AUTH_DEV_SECRET })
  : process.env.LOCAL_STUBS === '1' ? require('./lib/aws/local-stubs').applyLocalStubs(makeAws(), { devSecret: AUTH_DEV_SECRET }) // docker-compose only
    : makeAws();
// Owners: Cognito ID tokens (or API Gateway's word for them); dev tokens locally.
const identity = new Identity({ originSecret: process.env.ORIGIN_VERIFY_SECRET || '', userPoolId: aws.cfg.cognito.userPoolId, clientId: aws.cfg.cognito.clientId, devSecret: AUTH_DEV_SECRET });
const table = new AppTable({ dynamo: aws.app });
const blobs = new BlobStore({ s3: aws.media }); // the media bucket: subtitles, voice, photos

async function main() {
await Promise.all([table.load(), identity.init()]);
const signer = new MediaSigner(loadOrCreateKey({ envKey: process.env.MEDIA_SIGNING_KEY, filePath: path.join(DATA_DIR, 'media-signing.key') }));
const titles = new TitleCache({ table });
const history = new History({ table });
const watchlist = new Watchlist({ table });
const kv = new RoomKV({ table });
const hidden = new HiddenTitles({ kv });
const plans = new Plans({ kv });
const catalog = new TableCatalog({ table }); // the owners' uploads (TITLE#<id>/META)
const uploads = new Uploads({ s3: aws.media, catalog, table, maxBytes: (Number(process.env.UPLOAD_MAX_GB) || 50) * 1024 ** 3 });
// CloudFront signed cookies for /media/<tenant>/*: the key pair id and private key (Secrets Manager).
const cdn = process.env.CF_KEY_PAIR_ID && process.env.CF_PRIVATE_KEY ? { keyPairId: process.env.CF_KEY_PAIR_ID, privateKey: process.env.CF_PRIVATE_KEY.replace(/\\n/g, '\n') } : null;
// The local stack has no CloudFront: a key made for this run, for core's own /media check.
const localCdn = !cdn && process.env.MEDIA_LOCAL === '1' ? { keyPairId: 'LOCAL', privateKey: require('crypto').generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey } : null;
const library = new Library({ catalog, titles });
const reports = new ReportStore({ table });
const subtitles = new SubtitleStore({ table, blobs });
const openSubtitles = new OpenSubtitles({ apiKey: process.env.OPENSUBTITLES_API_KEY || '', username: process.env.OPENSUBTITLES_USERNAME || '', password: process.env.OPENSUBTITLES_PASSWORD || '' });

// Background jobs: kept in bs-app, done by the worker service (SQS).
// Their progress goes to the rooms on that title, at most twice a second.
const progressSent = new Map();
const jobs = new (require('./lib/jobs').Jobs)({
  table, sqs: aws.sqs, queues: aws.cfg.queues,
  onChange: (job) => {
    if (!realtime || !job) return;
    const last = progressSent.get(job.id) || 0;
    if (job.state === 'running' && Date.now() - last < 500) return;
    progressSent.set(job.id, Date.now());
    if (progressSent.size > 1000) progressSent.delete(progressSent.keys().next().value);
    realtime.jobProgress(job.titleKey, { kind: job.kind, state: job.state, progress: job.progress, stage: job.stage, error: job.error });
  },
});

const links = new LinkStore({ table, macKey: signer.key });
const voice = new VoiceStore({ table, blobs });
const photos = new VoiceStore({ table, blobs, kind: 'photo' });
library.attachLinks(links);

// The host's screen share (spec 11.2). When it ends, the room goes back to
// what it was playing before, paused where it was.
const screens = new (require('./lib/live/screenshare').ScreenShares)({
  dir: path.join(DATA_DIR, 'live'),
  onEnded(s, reason) {
    const room = rooms.get(s.roomId);
    if (!room || room.videoId !== `screen-${s.id}` || !realtime) return;
    if (reason === 'replaced') return;
    if (reason !== 'stopped') realtime.shareEnded(room.id, { reason, detail: s.lastError || '' });
    realtime.setTitle(room, s.previous ? s.previous.titleKey : null, { resume: false, resumeAt: s.previous ? s.previous.position : 0 });
  },
});
library.attachScreens(screens);
let screenSelfTest = null;
setTimeout(() => screens.selfTest().then((r) => {
  screenSelfTest = r;
  if (r.ok) console.log(`[screen] Self-test passed (${r.encoder}, ${r.ms} ms)`);
  else console.warn(`[screen] Self-test FAILED (${r.encoder}): ${r.error}`);
}), 8000).unref();

let realtime = null; // assigned once Socket.io is attached below

// Progress for "Continue watching" (spec 13.5). Live titles have no
// position worth keeping.
function recordProgress(room, position, { force }) {
  const v = library.describe(room.videoId);
  if (!v || v.pending || (v.link && v.link.live)) return;
  const duration = (realtime && realtime.durationOf(room.videoId)) || v.runtimeSeconds || null;
  history.record(room.id, room.videoId, position, { duration, force });
  const h = history.get(room.id, room.videoId);
  if (h && h.finished && watchlist.removeTitle(room.id, room.videoId) && realtime) realtime.watchlistChanged(room.id);
}
const rooms = new RoomStore({
  table,
  idleTtlMs: ROOM_IDLE_TTL_HOURS * 3600 * 1000,
  onProgress: recordProgress,
});
const tenants = new Tenants({ table, rooms }); // each owner's space and permanent room, made on first sign-in

// Translation: chat and subtitles by our own model (the llm-proxy), Amazon Translate when it can't.
const llmClient = process.env.LLM_URL ? require('./lib/subtitles/llm').makeLlmTranslator({ url: process.env.LLM_URL, secret: process.env.INTERNAL_SECRET || '', model: process.env.LLM_MODEL || 'vLLM' }) : null; // the llm-proxy (Service Connect)
const chatTranslator = new (require('./lib/chat-translate').ChatTranslator)({ llm: llmClient, basic: (text, source, target) => handle.basicTranslate(text, source, target) });
const learnCedict = new (require('./lib/learn/cedict').Cedict)({ dir: path.join(DATA_DIR, 'learn'), url: process.env.CEDICT_URL || undefined });
const learnVoice = process.env.LEARN_VOICE === '0' ? null : new (require('./lib/learn/tts').Voice)({ polly: aws.polly, blobs }); // Learn's voice: Polly, cached in S3
const musicLog = kv; // the rooms' key–value store (Play, Learn, the Daily Question)
const learnStore = new (require('./lib/learn/store').Learn)({ store: musicLog });

const LOCAL_ORIGIN = `http://${!HOST || HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}`;
const responsiveness = new (require('./lib/responsiveness').Responsiveness)({
  whatsRunning: () => '',
});
const handle = createApp({
  localOrigin: LOCAL_ORIGIN,
  rooms, library, signer, reports, subtitles, links, history, watchlist, titles, voice, photos,
  identity, tenants, cognito: aws.cognito,
  uploads, cdn: cdn || localCdn, blobs, internalSecret: process.env.INTERNAL_SECRET || '',
  localPipeline: process.env.LOCAL_PIPELINE === '1',
  pollConversions: true, // the pipeline writes DynamoDB; core looks every 15 s // the local stack: the worker converts uploads (Step Functions + MediaConvert in AWS)
  localGateway: process.env.LOCAL_GATEWAY === '1', llmUrl: process.env.LLM_URL || '', originSecret: process.env.ORIGIN_VERIFY_SECRET || '', // the local stack: API Gateway's part for the llm-proxy
  localMedia: process.env.MEDIA_LOCAL === '1', // the local stack: /media/* checked and served here (CloudFront's job in AWS)
  getRealtime: () => realtime,
  publicOrigin, playerUrl, publicOriginConfigured: !!PUBLIC_ORIGIN,
  publicDir: PUBLIC_DIR,
  hlsDist: path.join(__dirname, 'node_modules', 'hls.js', 'dist'),
  onGuestLinkReset: () => {},
  screens,
  openSubtitles,
  learn: learnStore, learnVoice,
  jobs,
  llm: llmClient, chatTranslator, translator: TRANSLATE_ON ? aws.translate : null, // our model first, Amazon Translate when it can't (paid plan)
  transcribeOn: TRANSCRIBE_ON, voiceTranscripts: TRANSCRIBE_ON,
  awaitEmbedded: async () => {},
  status: (tenantId) => collectStatus({
    tenantId,
    rooms, library, reports, table, problems, dataDir: DATA_DIR, version: APP_VERSION,
    presence: (id) => (realtime ? realtime.presence(id) : null),
    lastGuestJoin: () => (realtime ? realtime.lastGuestJoin() : null),
      screenSelfTest: () => screenSelfTest,
    getResponsiveness: () => responsiveness,
    openSubtitlesConfigured: openSubtitles.configured,
    translatorConfigured: TRANSLATE_ON, jobsConfigured: !!aws.cfg.queues.high, transcribeOn: TRANSCRIBE_ON,
    jobs,
    llm: llmClient,
  }),
});
const server = http.createServer((req, res) => { handle(req, res); });
server.keepAliveTimeout = 65_000; // longer than the ALB's 60 s idle timeout, so it never reuses a closed connection
server.headersTimeout = 70_000;
server.requestTimeout = 0;        // relayed video responses can legitimately run for hours

const io = new Server(server, {
  path: '/socket.io',
  cors: { origin: false },
  // Detect a silently dropped phone connection in ~25s instead of ~45s.
  pingInterval: 10000,
  pingTimeout: 15000,
  maxHttpBufferSize: 64 * 1024,
});
// A pasted link's server refusing it: the rooms playing it are told (D-134).
links.onExpired = (id, status) => { if (realtime) realtime.linkExpired(id, status); };
realtime = attachRealtime(io.of('/ws'), {
  rooms, library, playerUrl, publicOrigin, signer, reports, subtitles, history, watchlist, voice, photos, hidden, plans,
  onVideoInUse: () => null,
  learn: learnStore, cedict: learnCedict, learnVoice, canTranscribe: false, // Learn's speaking cards: a stretch goal (docs/CLOUD-PORT.md E5b)
  playGames: { wyr: require('./lib/play/games/wyr'), draw: require('./lib/play/games/draw'), canvas: require('./lib/play/games/draw').canvas, knowme: require('./lib/play/games/knowme'), gomoku: require('./lib/play/games/boards').gomoku, connect4: require('./lib/play/games/boards').connect4, reversi: require('./lib/play/games/boards').reversi, chess: require('./lib/play/games/boards').chess, xiangqi: require('./lib/play/games/boards').xiangqi }, // Play's games (D-193, D-194)
  chatTranslator,
  musicLog,
  // What's being made for a title right now, for its title page (D-141).
  workFor: (key) => {
    const live = jobs.forTitle(key);
    const canChinese = openSubtitles.configured || !!(TRANSCRIBE_ON && aws.cfg.queues.high && library.mediaSource(key) && library.mediaSource(key).s3Key) || subtitles.list(key).some((m) => /^en/.test(m.language || ''));
    return { chinese: live.some((j) => j.kind === 'transcribe' || j.kind === 'translate') || handle.chineseBusy(key), preparing: null, canChinese };
  },
  maxKbps: { host: 20000, guest: MAX_GUEST_BITRATE / 1000 },
});

server.listen(PORT, HOST, () => {
  console.log(`[startup] Baby Streams ${APP_VERSION} listening on http://${HOST}:${PORT}`);
  console.log(`[startup] ${rooms.rooms.size} room(s), ${table.partitions('TENANT#').length} owner(s)`);
});

// ECS stops a task with SIGTERM and 30 s to go: save the rooms, write what
// the table still has queued to DynamoDB, then exit.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return; stopping = true;
  console.log(`[shutdown] ${signal} — saving and closing`);
  try { rooms.saveNow(); } catch { /* best effort */ }
  try { screens.close(); } catch { /* best effort */ }
  io.close();
  server.close();
  const done = (await Promise.all([table.flush({ timeoutMs: 20000 }), blobs.flush({ timeoutMs: 20000 })]).catch(() => [false])).every(Boolean);
  if (!done) console.error('[shutdown] Some changes could not be written to DynamoDB');
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => { console.error(`[startup] Could not start: ${err.stack || err.message}`); process.exit(1); });
