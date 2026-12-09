// lib/app.js — every HTTP route of Baby Streams, as one request handler on
// plain Node req/res (lib/http/kit.js). server.js wires it to a real
// http.Server and Socket.io; the end-to-end harness wires the very same
// handler to its test doubles.
//
// Who may call what (spec A.2):
//   anyone            /api/health, static files
//   the host          sign-in, catalog, links, rooms, "Our room", sessions
//                     (session header X-Host-Session; the password is still
//                     accepted, under the same lockout)
//   room members      subtitles, diagnostics, translation (room token)
//   signed URLs       media, posters, subtitle cues (lib/signing.js)
//
// This process is not a proxy: it fetches only Jellyfin (internal), the
// translate service (internal), and URLs the host added (lib/net/safe-fetch).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { HttpError, sendJson, readRaw, readJson, clientIp, RateLimiter, Router, createStatic, setSecurityHeaders } = require('./http/kit');
const { safeFetch } = require('./net/safe-fetch');
const { MAX_BYTES: SUBTITLE_MAX_BYTES } = require('./subtitles/store');
const { toVtt } = require('../public/js/subtitle-core');
const { MAX_BYTES: VOICE_MAX_BYTES } = require('./voice');
const QualityCore = require('../public/js/quality-core');

const CHAT_MAX_LENGTH = 500;
const LANGS = new Set(['en', 'zh']);

function createApp(deps) {
  const {
    rooms, library, signer, reports, subtitles, links, history, watchlist, titles,
    identity, tenants, cognito = null,
    getRealtime = () => null,
    publicOrigin, playerUrl,
    publicDir, hlsDist = null, log = console,
    fetchImpl = globalThis.fetch,
  } = deps;

  const limits = new RateLimiter();
  // A short fingerprint of the page code (sizes and times of public/), for
  // the service worker's cache version.
  let stamp = null;
  function shellStamp() {
    if (stamp) return stamp;
    const h = crypto.createHash('sha256');
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else { const st = fs.statSync(p); h.update(`${p}:${st.size}:${Math.floor(st.mtimeMs)}`); }
      }
    };
    try { walk(publicDir); } catch { h.update(String(Date.now())); }
    stamp = h.digest('hex').slice(0, 12);
    return stamp;
  }
  const router = new Router();
  const serveStatic = createStatic(publicDir);
  const serveHls = hlsDist && fs.existsSync(hlsDist) ? createStatic(hlsDist) : null;

  // ---- helpers ---------------------------------------------------------------
  const limited = (name, max) => (req, res) => {
    if (limits.allow(name, clientIp(req), max)) return false;
    sendJson(res, 429, { ok: false, error: 'rate_limited' }, { 'Retry-After': '60' });
    return true;
  };
  const requestOrigin = (req) => {
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    return `${proto}://${req.headers.host || 'localhost'}`;
  };
  const query = (req) => new URL(req.url, 'http://x').searchParams;
  const mediaClaims = (req) => {
    const claims = signer.verify(query(req).get('t'));
    return claims && rooms.get(claims.roomId) ? claims : null;
  };
  // An owner's check (RFC 0001): sends the refusal itself and returns false
  // when not allowed; on success, req.owner = { tenantId, email, via }.
  function isHost(req, res, body = {}) {
    // Inside a room, its host token proves its owner too (the watch page
    // doesn't need to have signed in on the start page).
    if (req.headers['x-role'] === 'host' && typeof req.headers['x-room-id'] === 'string' && typeof req.headers['x-token'] === 'string') {
      const room = rooms.get(req.headers['x-room-id']);
      if (room && room.tenantId && rooms.checkToken(room, 'host', req.headers['x-token'])) { req.owner = { tenantId: room.tenantId, email: '', via: 'room' }; return true; }
    }
    const who = identity && identity.owner(req);
    if (who) { req.owner = who; if (tenants) tenants.ensure(who.tenantId, who.email); return true; }
    sendJson(res, 401, { ok: false, error: 'sign_in_required' });
    return false;
  }
  // A title the caller may use: its owner's (another owner's looks unknown).
  const ownedTitle = (req, key) => {
    const v = library.describe(key);
    const t = req.owner ? req.owner.tenantId : null;
    return v && t && library.tenantOf(key) === t ? v : null;
  };
  const ownedRoom = (req, room) => !!(room && req.owner && room.tenantId === req.owner.tenantId);
  const roomMember = (roomId, role, token) => {
    const room = rooms.get(roomId);
    return room && (role === 'host' || role === 'guest') && rooms.checkToken(room, role, token) ? room : null;
  };
  // A title as lists show it: live description, else the cached one.
  const describeTitle = (key) => library.describe(key) || (titles && titles.get(key)) || null;
  const roomLinks = (req, room) => ({
    // The configured public address (CloudFront) when there is one: behind
    // API Gateway and the ALB, the request's own Host is the private ALB's.
    hostUrl: playerUrl(deps.publicOriginConfigured ? publicOrigin(req.headers) : requestOrigin(req), room, 'host'),
    guestUrl: playerUrl(publicOrigin(req.headers), room, 'guest'),
  });

  // ---- health, sign-in ---------------------------------------------------------
  router.get('/api/health', (req, res) => sendJson(res, 200, { ok: true, features: { transcribe: deps.transcribeOn !== false && !!jobs, speech: !!(deps.transcriber && deps.transcriber.transcribeText), subtitlesOnline: !!(deps.openSubtitles && deps.openSubtitles.configured) } }));

  // Owners' accounts (RFC 0001): the start page's form goes through here to
  // Cognito, so the browser never talks to Cognito itself (the CSP stays
  // 'self'; nothing new has to be reachable from China).
  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
  const authError = (res, r) => {
    const map = { NotAuthorizedException: [401, 'wrong_password'], UserNotFoundException: [401, 'wrong_password'], UserNotConfirmedException: [403, 'not_confirmed'],
      UsernameExistsException: [409, 'exists'], InvalidPasswordException: [400, 'weak_password'], InvalidParameterException: [400, 'bad_request'],
      CodeMismatchException: [400, 'bad_code'], ExpiredCodeException: [400, 'code_expired'], LimitExceededException: [429, 'rate_limited'], TooManyRequestsException: [429, 'rate_limited'] };
    const [status, error] = map[r.error] || [502, 'auth_unavailable'];
    sendJson(res, status, { ok: false, error });
  };
  const authBody = async (req, res, fields) => {
    if (!cognito) { sendJson(res, 503, { ok: false, error: 'auth_unavailable' }); return null; }
    if (limited('login', 30)(req, res)) return null;
    const body = await readJson(req);
    for (const f of fields) if (typeof body[f] !== 'string' || !body[f] || body[f].length > 2048) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return null; }
    if (fields.includes('email') && !EMAIL_RE.test(body.email)) { sendJson(res, 400, { ok: false, error: 'bad_email' }); return null; }
    return body;
  };
  const signedIn = (res, r) => {
    const who = identity && identity.fromToken(r.idToken);
    if (who && tenants) tenants.ensure(who.tenantId, who.email);
    sendJson(res, 200, { ok: true, idToken: r.idToken, accessToken: r.accessToken, refreshToken: r.refreshToken || undefined, expiresIn: r.expiresIn });
  };
  router.post('/api/auth/signup', async (req, res) => {
    const body = await authBody(req, res, ['email', 'password']); if (!body) return;
    const r = await cognito.signUp(body.email.trim().toLowerCase(), body.password);
    if (!r.ok) return authError(res, r);
    sendJson(res, 200, { ok: true, confirm: !r.confirmed });
  });
  router.post('/api/auth/confirm', async (req, res) => {
    const body = await authBody(req, res, ['email', 'code']); if (!body) return;
    const r = await cognito.confirm(body.email.trim().toLowerCase(), body.code.trim());
    if (!r.ok) return authError(res, r);
    sendJson(res, 200, { ok: true });
  });
  router.post('/api/auth/login', async (req, res) => {
    const body = await authBody(req, res, ['email', 'password']); if (!body) return;
    const r = await cognito.login(body.email.trim().toLowerCase(), body.password);
    if (!r.ok) return authError(res, r);
    signedIn(res, r);
  });
  router.post('/api/auth/refresh', async (req, res) => {
    const body = await authBody(req, res, ['refreshToken']); if (!body) return;
    const r = await cognito.refresh(body.refreshToken);
    if (!r.ok) return authError(res, r);
    signedIn(res, r);
  });
  // Signs out every device (Cognito's global sign-out).
  router.post('/api/auth/logout', async (req, res) => {
    const body = await authBody(req, res, ['accessToken']); if (!body) return;
    const r = await cognito.signOutEverywhere(body.accessToken);
    if (!r.ok && r.error !== 'NotAuthorizedException') return authError(res, r);
    sendJson(res, 200, { ok: true });
  });
  router.get('/api/auth/me', (req, res) => {
    const who = identity && identity.owner(req);
    sendJson(res, 200, { ok: true, signedIn: !!who, email: who ? who.email : null, tenantId: who ? who.tenantId : null });
  });

  // ---- the host's home: Our room, continue watching, watchlist -----------------
  function titleCard(key) {
    const v = describeTitle(key);
    if (!v) return null;
    return { id: v.id, title: v.title, poster: v.poster || null, runtimeSeconds: v.runtimeSeconds || null, kind: v.library ? 'library' : v.link ? 'link' : 'video', live: !!(v.link && v.link.live) };
  }
  function continueList(roomId) {
    return history.continueWatching(roomId).filter((h) => library.describe(h.titleKey)).map((h) => {
      const card = titleCard(h.titleKey);
      return card ? { ...card, position: h.position, duration: h.duration, updatedAt: h.updatedAt } : null;
    }).filter(Boolean);
  }
  router.get('/api/home', (req, res) => {
    if (limited('home', 120)(req, res)) return;
    if (!isHost(req, res)) return;
    const room = tenants.permanentRoom(req.owner.tenantId);
    const v = room.videoId ? describeTitle(room.videoId) : null;
    sendJson(res, 200, {
      ok: true,
      ourRoom: { roomId: room.id, ...roomLinks(req, room), nowPlaying: v ? { id: v.id, title: v.title } : null, guestHere: !!room.seats.guest, hostHere: !!room.seats.host },
      continueWatching: continueList(room.id),
      // Everything watched together, newest first (D-107).
      watchedTogether: history.list(room.id, 60).map((h) => {
        const card = describeTitle(h.titleKey);
        if (!card) return null;
        return { id: h.titleKey, title: card.title, finished: h.finished, percent: h.duration ? Math.min(100, Math.round((h.position / h.duration) * 100)) : null, at: h.updatedAt };
      }).filter(Boolean),
      watchlist: watchlist.list(room.id).map((w) => ({ ...w, title: w.titleKey ? (titleCard(w.titleKey) || { title: '' }).title : null })),
    });
  });
  router.post('/api/our-room/reset-guest', async (req, res) => {
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    const room = tenants.permanentRoom(req.owner.tenantId);
    rooms.resetGuestToken(room);
    const rt = getRealtime();
    if (rt) rt.guestLinkReset(room);
    if (deps.onGuestLinkReset) deps.onGuestLinkReset();
    sendJson(res, 200, { ok: true, ...roomLinks(req, room) });
  });
  // Pick what a room plays, from the start page (the watch page uses the
  // socket for the same thing).
  router.post('/api/rooms/:id/title', async (req, res, p) => {
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    const room = rooms.get(p.id);
    if (!ownedRoom(req, room)) return sendJson(res, 404, { ok: false, error: 'room_not_found' });
    const rt = getRealtime();
    if (!rt) return sendJson(res, 503, { ok: false, error: 'not_ready' });
    const r = rt.setTitle(room, body.titleKey || null, { resume: body.resume !== false, startNow: body.startNow === true });
    sendJson(res, r.ok ? 200 : 400, r.ok ? { ok: true, ...roomLinks(req, room) } : r);
  });

  // ---- catalog and library -------------------------------------------------------
  // The catalog lists the host's files (the Downloads folder), so only the
  // host may see it (spec 13.3).
  router.get('/api/videos', (req, res) => {
    if (limited('catalog', 120)(req, res)) return;
    if (!isHost(req, res)) return;
    const c = library.catalogFor(req.owner.tenantId);
    for (const it of c.library) if (it.state === 'processing' && conversionProgress.has(it.id)) it.progress = conversionProgress.get(it.id);
    sendJson(res, 200, c);
  });

  // ---- uploads (RFC 0001): the owner's browser → S3, multipart and resumable --------
  const uploads = deps.uploads || null;
  const uploadsOn = (res) => { if (uploads) return true; sendJson(res, 503, { ok: false, error: 'uploads_unavailable' }); return false; };
  const answer = (res, r, okStatus = 200) => sendJson(res, r.ok ? okStatus : ({ not_found: 404, too_large: 413, not_video: 415, missing_parts: 409 }[r.error] || 400), r);
  router.get('/api/uploads', (req, res) => {
    if (!isHost(req, res) || !uploadsOn(res)) return;
    sendJson(res, 200, { ok: true, uploads: uploads.list(req.owner.tenantId) });
  });
  router.post('/api/uploads', async (req, res) => {
    if (limited('upload', 30)(req, res)) return;
    const body = await readJson(req);
    if (!isHost(req, res, body) || !uploadsOn(res)) return;
    answer(res, await uploads.start(req.owner.tenantId, { fileName: body.fileName, size: body.size, contentType: body.contentType, folder: body.folder, direct: body.direct === true, durationSeconds: body.durationSeconds, height: body.height }));
  });
  router.get('/api/uploads/:id', async (req, res, p) => {
    if (!isHost(req, res) || !uploadsOn(res)) return;
    answer(res, await uploads.status(req.owner.tenantId, p.id));
  });
  router.post('/api/uploads/:id/parts', async (req, res, p) => {
    if (limited('upload-parts', 600)(req, res)) return;
    const body = await readJson(req);
    if (!isHost(req, res, body) || !uploadsOn(res)) return;
    answer(res, await uploads.partUrls(req.owner.tenantId, p.id, body.numbers));
  });
  router.post('/api/uploads/:id/complete', async (req, res, p) => {
    const body = await readJson(req, 2 * 1024 * 1024);
    if (!isHost(req, res, body) || !uploadsOn(res)) return;
    const r = await uploads.complete(req.owner.tenantId, p.id, body.parts);
    // The local stack has no Step Functions: the worker converts it (LOCAL_PIPELINE=1).
    if (r.ok && r.state === 'processing' && deps.localPipeline && jobs) {
      const it = library.catalog.get(p.id);
      if (it) await jobs.enqueue({ kind: 'localconvert', titleKey: p.id, tenantId: it.tenantId, label: `${it.title}: converting`, priority: 1, payload: { s3Key: it.sourceKey } }).catch(() => {});
    }
    answer(res, r);
    if (r.ok) { const rt = getRealtime(); if (rt) for (const room of rooms.rooms.values()) if (room.tenantId === req.owner.tenantId) rt.libraryChanged(room.id); }
  });
  // A title out of the owner's library (and its files out of S3).
  router.post('/api/titles/:id/remove', async (req, res, p) => {
    if (!isHost(req, res) || !uploads) return;
    const r = await uploads.remove(req.owner.tenantId, p.id);
    if (r.ok) { const rt = getRealtime(); if (rt) for (const room of rooms.rooms.values()) if (room.tenantId === req.owner.tenantId) rt.libraryChanged(room.id); }
    sendJson(res, r.ok ? 200 : 404, r);
  });
  router.post('/api/uploads/:id/abort', async (req, res, p) => {
    const body = await readJson(req);
    if (!isHost(req, res, body) || !uploadsOn(res)) return;
    answer(res, await uploads.abort(req.owner.tenantId, p.id));
  });

  // ---- playback of uploads: CloudFront signed cookies (RFC 0001) -----------------------
  // For a room's two people (its tokens) or its owner: cookies that open
  // /media/<the room's owner>/* for 6 hours. The player asks again before then.
  router.post('/api/rooms/:id/media-access', async (req, res, p) => {
    if (limited('media-access', 120)(req, res)) return;
    const body = await readJson(req);
    let room = roomMember(p.id, req.headers['x-role'], req.headers['x-token']);
    if (!room) {
      if (!isHost(req, res, body)) return;
      room = rooms.get(p.id);
      if (!ownedRoom(req, room)) return sendJson(res, 404, { ok: false, error: 'room_not_found' });
    }
    if (!room.tenantId) return sendJson(res, 404, { ok: false, error: 'room_not_found' });
    const cdn = deps.cdn || null;
    if (!cdn) return sendJson(res, 503, { ok: false, error: 'media_unavailable' });
    const ttl = 6 * 3600;
    const expiresAt = Math.floor(Date.now() / 1000) + ttl;
    const origin = publicOrigin(req.headers);
    const { signedCookies, cookieHeaders } = require('./cdn-cookies');
    const cookies = signedCookies({ resource: `${origin}/media/${room.tenantId}/*`, expiresAt, keyPairId: cdn.keyPairId, privateKey: cdn.privateKey });
    res.setHeader('Set-Cookie', cookieHeaders(cookies, { path: `/media/${room.tenantId}/`, maxAgeSeconds: ttl, secure: origin.startsWith('https:') }));
    sendJson(res, 200, { ok: true, expiresAt: expiresAt * 1000, base: `/media/${room.tenantId}/` });
  });

  // ---- /media/* on the local stack only (MEDIA_LOCAL=1) --------------------------------------
  // In AWS, CloudFront serves /media/* from S3 and checks the signed cookies.
  // Locally there is no CloudFront: this does the same check (the cookies'
  // policy and signature, with the public half of the same key) and reads MinIO.
  if (deps.localMedia && deps.cdn && deps.blobs) {
    const { allows, parseCookies } = require('./cdn-cookies');
    const publicKey = require('crypto').createPublicKey(deps.cdn.privateKey);
    const TYPES = { m3u8: 'application/vnd.apple.mpegurl', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4s: 'video/iso.segment', cmfv: 'video/mp4', cmfa: 'audio/mp4', jpg: 'image/jpeg', vtt: 'text/vtt' };
    router.get('/media/:tenant/:id/:file', async (req, res, p) => {
      const url = `${publicOrigin(req.headers)}/media/${p.tenant}/${p.id}/${p.file}`;
      if (!/^[\w.-]{1,120}$/.test(p.file) || !allows(parseCookies(req.headers.cookie), url, publicKey)) { res.writeHead(403); return res.end(); }
      const buf = await deps.blobs.get(`media/${p.tenant}/${p.id}/${p.file}`).catch(() => null);
      if (!buf) { res.writeHead(404); return res.end(); }
      const ext = p.file.split('.').pop();
      sendBuffer(req, res, buf, TYPES[ext] || 'application/octet-stream', ext === 'm3u8' ? 'no-cache' : 'private, max-age=86400');
    });
  }

  // ---- the llm-proxy's public routes on the local stack (LOCAL_GATEWAY=1) --------------------
  // In AWS, API Gateway checks who's calling and the ALB sends /api/v1/llm/*
  // and /api/v1/usage to the llm service. Locally there's no gateway: this
  // does its part — the caller (a room's member, or its owner) → X-BS-Tenant.
  if (deps.localGateway && deps.llmUrl) {
    const forward = async (req, res, tenantId, path) => {
      const body = req.method === 'POST' ? await readRaw(req, 64 * 1024) : undefined;
      let r;
      try { r = await fetch(`${deps.llmUrl.replace(/\/+$/, '')}${path}`, { method: req.method, headers: { 'Content-Type': 'application/json', 'X-BS-Tenant': tenantId, 'X-BS-Origin-Verify': deps.originSecret || '' }, body }); }
      catch { return sendJson(res, 503, { ok: false, error: 'model_unavailable' }); }
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-cache' });
      if (!r.body) return res.end();
      for await (const chunk of r.body) res.write(chunk);
      res.end();
    };
    router.post('/api/v1/llm/explain', async (req, res) => {
      if (limited('explain', 60)(req, res)) return;
      const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
      if (room && room.tenantId) return forward(req, res, room.tenantId, '/api/v1/llm/explain');
      if (!isHost(req, res)) return;
      forward(req, res, req.owner.tenantId, '/api/v1/llm/explain');
    });
    router.get('/api/v1/usage', (req, res) => { if (isHost(req, res)) forward(req, res, req.owner.tenantId, '/api/v1/usage'); });
  }

  // ---- the worker's reports (RFC 0001): core keeps the job and makes the tracks --------------
  // Internal: never routed by CloudFront or API Gateway; the shared secret too.
  const internalOk = (req) => {
    const secret = deps.internalSecret || ''; const given = String(req.headers['x-bs-internal'] || '');
    return !!secret && given.length === secret.length && require('crypto').timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  };
  // A conversion's progress (the worker, every few seconds): the library shows it.
  const progressNotified = new Map();
  const conversionProgress = new Map(); // title id -> percent (the worker's reports)
  router.post('/internal/titles/:id/progress', async (req, res, p) => {
    if (!internalOk(req)) { res.writeHead(403); return res.end(); }
    const body = await readJson(req);
    const it = library.catalog && library.catalog.get(p.id);
    if (!it) return sendJson(res, 404, { ok: false });
    const pct = Math.max(0, Math.min(99, Math.round(Number(body.percent) || 0)));
    if (it.state === 'processing' && pct !== conversionProgress.get(it.id)) {
      conversionProgress.set(it.id, pct); // memory only: core never writes a title the pipeline is about to
      const rt = getRealtime();
      const last = progressNotified.get(it.id) || 0;
      if (rt && Date.now() - last > 15000) { progressNotified.set(it.id, Date.now()); for (const room of rooms.rooms.values()) if (room.tenantId === it.tenantId) rt.libraryChanged(room.id); }
    }
    sendJson(res, 200, { ok: true });
  });
  router.get('/internal/jobs/:id', (req, res, p) => {
    if (!internalOk(req)) { res.writeHead(403); return res.end(); }
    const job = jobs && jobs.get(p.id);
    if (!job) return sendJson(res, 404, { ok: false, error: 'not_found' });
    sendJson(res, 200, { ok: true, state: job.state });
  });
  router.post('/internal/jobs/:id', async (req, res, p) => {
    if (!internalOk(req)) { res.writeHead(403); return res.end(); }
    const job = jobs && jobs.get(p.id);
    if (!job) return sendJson(res, 404, { ok: false, error: 'not_found' });
    const body = await readJson(req, 8 * 1024 * 1024);
    if (job.state === 'cancelled') return sendJson(res, 200, { ok: true, state: 'cancelled' });
    const patch = {};
    for (const k of ['state', 'stage', 'progress', 'error', 'result', 'note']) if (body[k] !== undefined) patch[k] = body[k];
    if (patch.state && !['running', 'done', 'failed'].includes(patch.state)) delete patch.state;
    const pay = job.payload || {};
    try {
      if (job.kind === 'translate' && Array.isArray(body.cues) && body.cues.length) {
        // The track appears with the first batch and grows with each next one (D-118).
        const cues = body.cues.slice(0, 20000);
        let trackId = job.resultTrackId && subtitles.find(job.resultTrackId) ? job.resultTrackId : null;
        if (!trackId) {
          const label = pay.target === 'zh' ? (body.usedLlm ? '中文（AI 翻译）' : '中文（机器翻译）') : 'English (machine-translated)';
          const r = subtitles.add(job.titleKey, { buffer: Buffer.from(toVtt(cues)), fileName: '', label, addedBy: pay.by === 'guest' ? 'guest' : 'host', origin: 'translated', language: pay.target, script: pay.target === 'zh' ? 'Hans' : null });
          if (r.ok) patch.resultTrackId = r.tracks[0].id;
        } else subtitles.replaceCues(trackId, cues);
        subtitlesChanged(job.titleKey);
      }
      if (job.kind === 'transcribe' && body.state === 'done' && typeof body.vtt === 'string') {
        const lang = L.normalize(body.language) || null;
        const r = subtitles.add(job.titleKey, { buffer: Buffer.from(body.vtt), fileName: '', label: lang ? `${L.label(lang, 'en')} (AI transcription)` : 'AI transcription', addedBy: pay.by === 'guest' ? 'guest' : 'host', origin: 'transcribed', language: lang });
        if (!r.ok) { patch.state = 'failed'; patch.error = r.error; } else {
          patch.resultTrackId = r.tracks[0].id;
          subtitlesChanged(job.titleKey);
          // Then Chinese, for the guest.
          if (pay.thenChinese && lang !== 'zh') await translateJob(job.titleKey, r.tracks[0], 'zh', { by: pay.by, roomId: job.roomId, priority: job.priority });
        }
      }
      if (job.kind === 'localconvert' && (body.state === 'done' || body.state === 'failed') && library.catalog && library.catalog.put) {
        const fields = body.state === 'done' && body.fields && typeof body.fields === 'object' ? body.fields : { state: 'failed', error: String(body.error || 'conversion failed').slice(0, 300) };
        const { hls, poster, runtimeSeconds, sourceHeight, audio, embeddedSubs, state, error } = fields;
        library.catalog.put({ id: job.titleKey, hls, poster, runtimeSeconds, sourceHeight, audio, embeddedSubs, state: state === 'ready' ? 'ready' : 'failed', error: error || null, readyAt: Date.now() });
        const rt = getRealtime();
        if (rt) { rt.titleRefreshed(job.titleKey); for (const room of rooms.rooms.values()) if (room.tenantId === job.tenantId) rt.libraryChanged(room.id); }
      }
      if (job.kind === 'voice' && body.state === 'done' && typeof body.text === 'string' && body.text && job.roomId) {
        const target = pay.by === 'guest' ? 'en' : 'zh';
        const from = body.language === 'zh' || body.language === 'en' ? body.language : (target === 'en' ? 'zh' : 'en');
        const translated = from !== target ? await translateMessage(body.text, from, target) : null;
        const transcript = { text: body.text.slice(0, 1000), language: from, translated: translated ? translated.slice(0, 1000) : null };
        if (deps.voice && deps.voice.setTranscript) deps.voice.setTranscript(pay.voiceId, transcript);
        const rt = getRealtime();
        if (rt) rt.voiceTranscript(job.roomId, { mediaId: pay.voiceId, ...transcript });
      }
    } catch (err) {
      log.warn(`[jobs] ${job.id}: ${err.message}`);
      patch.state = 'failed'; patch.error = err.message.slice(0, 300);
    }
    const next = jobs.update(job.id, patch);
    if (job.roomId && next && (patch.state === 'done' || patch.state === 'failed') && job.kind !== 'voice') {
      const rt = getRealtime();
      if (rt) rt.subtitleJob(job.roomId, { titleKey: job.titleKey, ok: patch.state === 'done', error: patch.error, stage: 'done' });
    }
    sendJson(res, 200, { ok: true, state: next ? next.state : job.state });
  });

  // ---- the pipeline told us a title changed (lambda/pipeline, RFC 0001) -------------------
  // Internal: never routed by CloudFront or API Gateway; a shared secret too.
  // A title the pipeline finished (or failed): its subtitles in, the rooms told.
  async function afterTitleChange(item) {
    // Text subtitles found in the file by the probe: imported once.
    if (item.state === 'ready' && Array.isArray(item.embeddedSubs) && item.embeddedSubs.length && !item.subsImported && deps.blobs) {
      let n = 0;
      for (const sub of item.embeddedSubs.slice(0, 20)) {
        const buffer = await deps.blobs.get(String(sub.key || '')).catch(() => null);
        if (!buffer) continue;
        const r = subtitles.add(item.id, { buffer, fileName: '', label: String(sub.label || '').slice(0, 40), addedBy: 'host', origin: 'embedded', language: sub.language || null });
        if (r.ok) n += r.tracks.length;
      }
      library.catalog.put({ id: item.id, subsImported: true });
      if (n) subtitlesChanged(item.id);
    }
    conversionProgress.delete(item.id);
    const rt = getRealtime();
    if (rt) {
      rt.titleRefreshed(item.id);
      for (const room of rooms.rooms.values()) if (room.tenantId === item.tenantId) rt.libraryChanged(room.id);
    }
  }
  router.post('/internal/titles/:id/changed', async (req, res, p) => {
    if (!internalOk(req)) { res.writeHead(403); return res.end(); }
    const catalog = library.catalog;
    if (!catalog || !catalog.refresh) return sendJson(res, 503, { ok: false });
    const item = await catalog.refresh(p.id);
    if (!item) return sendJson(res, 404, { ok: false, error: 'not_found' });
    await afterTitleChange(item);
    sendJson(res, 200, { ok: true, state: item.state });
  });
  // The pipeline's register step writes the title to DynamoDB and needn't
  // reach core (so its Lambdas aren't in the VPC): core looks every 15 s at
  // the titles still converting. Core doesn't write them meanwhile, so the
  // pipeline's answer is never overwritten.
  async function checkConverting() {
    const catalog = library.catalog;
    if (!catalog || !catalog.refresh) return;
    for (const it of catalog.list()) {
      if (it.state !== 'processing' || it.direct) continue;
      try {
        const fresh = await catalog.refresh(it.id);
        if (fresh && fresh.state !== 'processing') await afterTitleChange(fresh);
      } catch (err) { log.warn(`[pipeline] ${it.id}: ${err.message}`); }
    }
  }
  if (deps.pollConversions) setInterval(() => { checkConverting().catch(() => {}); }, 15000).unref();

  // ---- rooms ------------------------------------------------------------------------
  // Extra, temporary rooms (testing, a one-off). Forgotten after 48 h empty.
  router.post('/api/room/create', async (req, res) => {
    if (limited('room', 20)(req, res)) return;
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    const video = body.videoId ? ownedTitle(req, body.videoId) : null;
    if (body.videoId && !video) return sendJson(res, 400, { ok: false, error: 'unknown_video_id' });
    const room = rooms.create(video ? video.id : null, { tenantId: req.owner.tenantId });
    sendJson(res, 200, { ok: true, roomId: room.id, title: video ? video.title : '', ...roomLinks(req, room), createdAt: room.createdAt });
  });

  // ---- chat translation (self-hosted LibreTranslate) ------------------------------------
  // LibreTranslate's code for Simplified Chinese has changed between
  // versions ('zh' in older ones, 'zh-Hans' in newer ones): ask it once and
  // use what it has (D-91).
  // Amazon Translate takes en and zh as they are (LibreTranslate wanted its own codes).
  async function translateCode(lang) { return lang; }

  // The AI translator's readiness, checked at most every 30 s (D-132).
  let llmReady = { at: 0, ok: false };
  async function llmUsable() {
    if (!deps.llm) return false;
    if (Date.now() - llmReady.at > 30000) llmReady = { at: Date.now(), ok: (await deps.llm.ready().catch(() => ({ ok: false }))).ok };
    return llmReady.ok;
  }
  // One message: the chat translator (D-174) where there is one, else as before.
  async function translateMessage(text, source, target) {
    if (deps.chatTranslator) { const r = await deps.chatTranslator.translate(text, { source, target }).catch(() => null); return r ? r.text : null; }
    if (await llmUsable()) {
      const ai = await deps.llm.translateText(text, source, target, { tenantId }).catch(() => null);
      if (ai) return ai;
    }
    return basicTranslate(text, source, target);
  }
  // The basic translator alone: Amazon Translate (RFC 0001), when our own model can't.
  async function basicTranslate(text, source, target) {
    if (!deps.translator) return null;
    try { return (await deps.translator.translate(String(text).slice(0, 3000), source, target)) || null; } catch (err) {
      log.warn(`[translate] Amazon Translate: ${err.name || 'error'}: ${err.message}`);
      return null;
    }
  }
  router.post('/api/translate', async (req, res) => {
    if (limited('translate', 90)(req, res)) return;
    const { text, source, target } = await readJson(req);
    // Only a room's two people (or its owner): it spends that owner's AI tokens.
    const member = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!member && !isHost(req, res)) return;
    const tenantId = member ? member.tenantId : req.owner.tenantId;
    if (typeof text !== 'string' || !text.trim()) return sendJson(res, 400, { ok: false, error: 'empty_text' });
    if (!LANGS.has(source) || !LANGS.has(target) || source === target) return sendJson(res, 400, { ok: false, error: 'unsupported_language' });
    // The AI translator first when it's on and ready: far more natural chat.
    // If it's slow (warming up, or busy with a subtitle job), the basic one.
    if (await llmUsable()) {
      const ai = await deps.llm.translateText(text, source, target, { tenantId }).catch(() => null);
      if (ai) return sendJson(res, 200, { ok: true, translatedText: ai, by: 'ai' });
    }
    const basic = await basicTranslate(text.slice(0, 2000), source, target); // chat messages ≤ 500 characters; overviews longer
    if (basic) return sendJson(res, 200, { ok: true, translatedText: basic, by: 'basic' });
    sendJson(res, 503, { ok: false, error: 'translate_unavailable' });
  });

  // ---- prepared video files ------------------------------------------------------------
  function streamVideoFile(req, res, absPath) {
    let stat;
    try { stat = fs.statSync(absPath); } catch { res.writeHead(404); return res.end(); }
    const size = stat.size;
    const headers = {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
      // Prepared files are never modified in place once published.
      'Cache-Control': 'private, max-age=604800', 'Last-Modified': stat.mtime.toUTCString(),
    };
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m || (m[1] === '' && m[2] === '')) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      if (m[1] === '') start = Math.max(0, size - parseInt(m[2], 10));
      else {
        start = parseInt(m[1], 10);
        // Per RFC 9110 an end past the file is clamped, not an error.
        if (m[2] !== '') end = Math.min(parseInt(m[2], 10), size - 1);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(absPath, { start, end });
    // Without this, a dropped phone connection would crash the process.
    stream.on('error', (err) => { log.error('[video] stream error:', err.message); res.destroy(); });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  // A file held in memory, with ranges (Safari insists on them for audio).
  function sendBuffer(req, res, buf, type, cacheControl = 'private, no-store') {
    const size = buf.length; let start = 0; let end = size - 1;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': cacheControl };
    if (m && (m[1] !== '' || m[2] !== '')) {
      if (m[1] === '') start = Math.max(0, size - Number(m[2])); else { start = Number(m[1]); if (m[2] !== '') end = Math.min(Number(m[2]), size - 1); }
      if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    } else res.writeHead(200, { ...headers, 'Content-Length': size });
    res.end(req.method === 'HEAD' ? undefined : buf.subarray(start, end + 1));
  }

  // ---- diagnostics (/check) ----------------------------------------------------------------
  router.get('/api/check/blob', (req, res) => {
    if (limited('blob', 30)(req, res)) return;
    if (!mediaClaims(req)) { res.writeHead(403); return res.end(); }
    const size = Math.min(Math.max(Number(query(req).get('bytes')) || 1048576, 1024), 8 * 1048576);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    const chunk = crypto.randomBytes(65536);
    let sent = 0;
    const pump = () => {
      while (sent < size) {
        const n = Math.min(chunk.length, size - sent);
        sent += n;
        if (!res.write(n === chunk.length ? chunk : chunk.subarray(0, n))) return res.once('drain', pump);
      }
      res.end();
    };
    pump();
  });
  // A media token and a sample video without joining the room (joining
  // would take over a seat open in another tab).
  router.post('/api/check/start', async (req, res) => {
    if (limited('check', 20)(req, res)) return;
    const { roomId, role, token } = await readJson(req);
    const room = roomMember(roomId, role, token);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    const video = room.videoId ? library.describe(room.videoId) : null;
    const prepared = video && video.library && !video.pending ? video : library.anyPrepared(); // C3: the room's tenant
    sendJson(res, 200, { ok: true, media: signer.issue(room.id, role), sample: prepared ? { videoId: prepared.id, variantId: prepared.variants[0].id } : null });
  });
  router.post('/api/check/report', async (req, res) => {
    if (limited('report', 10)(req, res)) return;
    const { roomId, role, token, report } = await readJson(req);
    const room = roomMember(roomId, role, token);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    const saved = reports.add(room.id, role, report);
    if (!saved) return sendJson(res, 400, { ok: false, error: 'bad_report' });
    const rt = getRealtime();
    if (rt) rt.notifyCheck(room.id, saved);
    sendJson(res, 200, { ok: true });
  });

  // ---- pasted links (spec 7.5) ------------------------------------------------------------
  router.post('/api/links', async (req, res) => {
    if (limited('room', 20)(req, res)) return;
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    const result = await links.add({ url: body.url, title: body.title, headers: body.headers, tenantId: req.owner.tenantId });
    // Subtitle links given with the stream (D-101): fetched now, so they're
    // ready when it plays; the answer says how each one went.
    if (result.ok && Array.isArray(body.subtitles) && body.subtitles.length) {
      result.subtitles = [];
      for (const u of body.subtitles.slice(0, 10)) {
        if (typeof u !== 'string' || !u.trim()) continue;
        const r = await addSubtitleFromUrl(result.link.id, u);
        result.subtitles.push(r.ok ? { url: u, ok: true, languages: (r.tracks || []).map((tr) => tr.language) } : { url: u, ok: false, error: r.error });
      }
      subtitlesChanged(result.link.id);
    }
    sendJson(res, result.ok ? 200 : 400, result);
    if (result.ok && result.link.subtitles && result.link.subtitles.length) importStreamSubtitles(result.link.id);
  });
  // The stream's own subtitle tracks become ordinary tracks (spec 9.3), in
  // the background so adding a link never waits for them.
  async function importStreamSubtitles(linkId) {
    try {
      const tracks = await links.importSubtitles(linkId);
      for (const tr of tracks) subtitles.add(linkId, { buffer: Buffer.from(toVtt(tr.cues)), fileName: '', label: tr.name || tr.language || '', addedBy: 'host', origin: 'stream' });
      const rt = getRealtime();
      if (tracks.length && rt) rt.subtitlesChangedFor(linkId);
    } catch (err) {
      log.warn(`[links] Subtitle import failed for ${linkId}: ${err.message}`);
    }
  }
  router.post('/api/links/:id/replace', async (req, res, p) => {
    if (limited('room', 20)(req, res)) return;
    const body = await readJson(req);
    // The host from the player (its room, playing this link) or signed in (D-134).
    const hostRoom = req.headers['x-role'] === 'host' ? roomMember(req.headers['x-room-id'], 'host', req.headers['x-token']) : null;
    if (!(hostRoom && hostRoom.videoId === p.id) && !isHost(req, res, body)) return;
    if (!hostRoom && !ownedTitle(req, p.id)) return sendJson(res, 404, { ok: false, error: 'not_found' });
    const result = await links.replaceUrl(p.id, String(body.url || ''));
    sendJson(res, result.ok ? 200 : 400, result);
    const rt = getRealtime();
    if (result.ok && rt) rt.reloadVideo(p.id);
  });
  router.post('/api/links/:id/delete', async (req, res, p) => {
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    if (!ownedTitle(req, p.id)) return sendJson(res, 404, { ok: false, error: 'not_found' });
    const ok = links.remove(p.id);
    // A removed link is gone everywhere: Continue watching, the watchlist,
    // the cached details (reported: it stayed in Continue watching).
    if (ok) {
      history.forgetTitle(p.id);
      watchlist.removeTitleEverywhere(p.id);
      if (titles) titles.forget(p.id);
      const rt = getRealtime();
      if (rt) for (const r of rooms.rooms.values()) { rt.watchlistChanged(r.id); rt.libraryChanged(r.id); }
    }
    sendJson(res, 200, { ok });
  });
  // The relay: only for room members (signed token), and only for URLs the
  // server itself wrote into that link's playlists (HMAC per URL).
  const linkEntry = (req, res, p) => {
    if (limited('video', 1200)(req, res)) return;
    if (!mediaClaims(req)) { res.writeHead(403); return res.end(); }
    links.serveEntry(p.id, query(req).get('t'), req, res);
  };
  router.get('/link/:id/index.m3u8', linkEntry);
  router.get('/link/:id/media', linkEntry);
  router.get('/link/:id/r/:sig/:payload/:name', (req, res, p) => {
    if (limited('video', 1200)(req, res)) return;
    if (!mediaClaims(req)) { res.writeHead(403); return res.end(); }
    links.serveRelay(p.id, p.sig, p.payload, query(req).get('t'), req, res);
  });

  // ---- calls: ICE servers (D-111) -------------------------------------------------------------------
  // STUN always (Cloudflare's, free). TURN, which mobile networks in China
  // often need, from the host's own server (TURN_URLS / TURN_USERNAME /
  // TURN_CREDENTIAL) or Cloudflare's TURN service (CLOUDFLARE_TURN_KEY_ID /
  // CLOUDFLARE_TURN_API_TOKEN, short-lived credentials made per call).
  router.get('/api/rtc/ice', async (req, res) => {
    if (limited('room', 20)(req, res)) return;
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    const env = deps.env || process.env;
    const iceServers = [{ urls: ['stun:stun.miwifi.com:3478', 'stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]; // the first answers from mainland China
    let turn = false;
    if (env.TURN_URLS) { iceServers.push({ urls: env.TURN_URLS.split(',').map((u) => u.trim()).filter(Boolean), username: env.TURN_USERNAME || undefined, credential: env.TURN_CREDENTIAL || undefined }); turn = true; }
    else if (env.CLOUDFLARE_TURN_KEY_ID && env.CLOUDFLARE_TURN_API_TOKEN) {
      try {
        const r = await fetchImpl(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CLOUDFLARE_TURN_KEY_ID)}/credentials/generate-ice-servers`, { method: 'POST', headers: { Authorization: `Bearer ${env.CLOUDFLARE_TURN_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 86400 }) });
        const d = r.ok ? await r.json() : null;
        const list = d && (d.iceServers ? (Array.isArray(d.iceServers) ? d.iceServers : [d.iceServers]) : []);
        if (list && list.length) { iceServers.push(...list); turn = true; }
      } catch { /* STUN only */ }
    }
    sendJson(res, 200, { ok: true, iceServers, turn });
  });

  // ---- subtitles for any title, by the host (D-101) -------------------------------------------
  // From a link or a file, for a library title, a link or a prepared video —
  // not only for what's playing in a room.
  async function addSubtitleFromUrl(titleKey, url, addedBy = 'host') {
    if (typeof url !== 'string' || url.length > 2000) return { ok: false, error: 'bad_url' };
    try {
      const r = await safeFetch(url.trim(), { maxBytes: SUBTITLE_MAX_BYTES, timeoutMs: 15000, allowTypes: ['text/', 'application/'], ...(deps.fetchOptions || {}) });
      let name = '';
      try { name = decodeURIComponent((new URL(r.url).pathname.split('/').pop() || '').slice(0, 80)); } catch { name = ''; }
      return subtitles.add(titleKey, { buffer: r.body, fileName: name, addedBy, origin: 'link' });
    } catch (err) { return { ok: false, error: err.code || 'fetch_failed' }; }
  }
  const subtitlesChanged = (titleKey) => { const rt = getRealtime(); if (rt) rt.subtitlesChangedFor(titleKey); };
  router.post('/api/titles/:key/subtitles/url', async (req, res, p) => {
    if (limited('subtitle', 30)(req, res)) return;
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    if (!ownedTitle(req, p.key)) return sendJson(res, 404, { ok: false, error: 'unknown_video_id' });
    const r = await addSubtitleFromUrl(p.key, body.url);
    if (r.ok) subtitlesChanged(p.key);
    sendJson(res, r.ok ? 200 : 400, r.ok ? { ok: true, tracks: r.tracks, encoding: r.encoding } : r);
  });
  router.post('/api/titles/:key/subtitles/file', async (req, res, p) => {
    if (limited('subtitle', 30)(req, res)) return;
    if (!isHost(req, res)) return;
    if (!ownedTitle(req, p.key)) return sendJson(res, 404, { ok: false, error: 'unknown_video_id' });
    const buffer = await readRaw(req, SUBTITLE_MAX_BYTES + 1024);
    let fileName = '';
    try { fileName = decodeURIComponent(req.headers['x-file-name'] || ''); } catch { fileName = ''; }
    const r = subtitles.add(p.key, { buffer, fileName, addedBy: 'host', origin: 'upload' });
    if (r.ok) subtitlesChanged(p.key);
    sendJson(res, r.ok ? 200 : 400, r.ok ? { ok: true, tracks: r.tracks, encoding: r.encoding } : r);
  });

  // ---- OpenSubtitles.com (spec 9.10, D-103) -------------------------------------------------------
  const os = deps.openSubtitles || null;
  const { movieHash } = require('./subtitles/opensubtitles');
  const hashCache = new Map();
  function fileHash(facts) {
    if (!facts || !facts.path) return null;
    if (hashCache.has(facts.path)) return hashCache.get(facts.path);
    let h = null;
    try { h = movieHash(facts.path); } catch { h = null; }
    hashCache.set(facts.path, h);
    return h;
  }
  // The host for any title; a room member for what's playing in their room.
  function subtitleActor(req, res, key, body = {}) {
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    let who = null;
    if (room && (req.headers['x-role'] === 'host' || room.videoId === key)) { req.owner = room.tenantId ? { tenantId: room.tenantId, email: '', via: 'room' } : null; who = { room, role: req.headers['x-role'] }; }
    else if (room) { sendJson(res, 403, { ok: false, error: 'not_playing' }); return null; }
    // Otherwise the owner signed in (start page); isHost answers if it fails.
    else if (isHost(req, res, body)) who = { room: null, role: 'host' };
    else return null;
    // Only the owner's own titles (another owner's look unknown).
    if (!ownedTitle(req, key)) { sendJson(res, 404, { ok: false, error: 'unknown_video_id' }); return null; }
    return who;
  }
  async function osSearch(key, { languages, query } = {}) {
    const facts = library.subtitleFacts(key);
    if (!facts) return { ok: false, error: 'unknown_video_id' };
    const hash = fileHash(facts);
    const base = { query: query || facts.query, year: query ? null : facts.year, season: query ? null : facts.season, episode: query ? null : facts.episode, languages };
    // By the file's hash and by name together; hash matches sort first.
    const lists = await Promise.all([
      hash ? os.search({ ...base, hash, query: undefined, year: undefined }).catch(() => []) : [],
      os.search(base),
    ]);
    const seen = new Set();
    const results = [...lists[0], ...lists[1]].filter((r) => (seen.has(r.fileId) ? false : seen.add(r.fileId)));
    results.sort((a, b) => (b.hashMatch - a.hashMatch) || (a.machineTranslated - b.machineTranslated) || (b.downloads - a.downloads));
    return { ok: true, hash: !!hash, query: base.query, results: results.slice(0, 30) };
  }
  async function osAdd(key, result, addedBy) {
    const d = await os.download(result.fileId);
    const label = `${result.language === 'zh' ? (result.script === 'Hant' ? '繁體中文' : '中文') : 'English'} · OpenSubtitles${result.hashMatch ? ' ✓' : ''}`;
    const r = subtitles.add(key, { buffer: d.buffer, fileName: d.fileName, label, addedBy, origin: 'opensubtitles', language: result.language, script: result.script || null });
    if (r.ok) subtitlesChanged(key);
    return { ...r, remaining: d.remaining };
  }
  router.get('/api/titles/:key/subtitles/search', async (req, res, p) => {
    if (limited('subsearch', 20)(req, res)) return;
    if (!subtitleActor(req, res, p.key)) return;
    if (!os || !os.configured) return sendJson(res, 200, { ok: false, error: 'not_configured' });
    const q = query(req);
    const languages = (q.get('langs') || 'zh,en').split(',').filter((l) => ['zh', 'en', 'zh-Hant'].includes(l));
    try { sendJson(res, 200, await osSearch(p.key, { languages, query: (q.get('q') || '').slice(0, 120) || undefined })); } catch (err) { sendJson(res, 502, { ok: false, error: err.status === 401 || err.status === 403 ? 'bad_api_key' : 'search_failed', detail: err.message }); }
  });
  router.post('/api/titles/:key/subtitles/opensubtitles', async (req, res, p) => {
    if (limited('subtitle', 30)(req, res)) return;
    const body = await readJson(req);
    const who = subtitleActor(req, res, p.key, body);
    if (!who) return;
    if (!os || !os.configured) return sendJson(res, 200, { ok: false, error: 'not_configured' });
    const result = { fileId: Number(body.fileId), language: body.language === 'zh' ? 'zh' : 'en', script: body.script === 'Hant' ? 'Hant' : (body.language === 'zh' ? 'Hans' : null), hashMatch: !!body.hashMatch };
    if (!Number.isFinite(result.fileId)) return sendJson(res, 400, { ok: false, error: 'bad_request' });
    try { sendJson(res, 200, await osAdd(p.key, result, who.role)); } catch (err) { sendJson(res, 502, { ok: false, error: err.status === 406 || /quota|limit/i.test(err.message) ? 'quota' : 'download_failed', detail: err.message }); }
  });

  // ---- subtitles from the speech: Amazon Transcribe, by the worker (RFC 0001) -------------------
  const jobs = deps.jobs || null;
  const L = require('../public/js/lang-prefs');
  const SubCore = require('../public/js/subtitle-core');
  // Transcribe an upload (Transcribe reads its original in S3); optionally
  // translate into Chinese afterwards. Returns { job } or { error }.
  async function transcribeJob(key, { roomId = null, thenChinese = false, by = 'host', priority = 0 } = {}) {
    if (!jobs || deps.transcribeOn === false) return { error: 'not_configured' };
    const src = library.mediaSource(key);
    if (!src || !src.s3Key) return { error: 'no_source' };
    const v = library.describe(key);
    const job = await jobs.enqueue({ kind: 'transcribe', titleKey: key, tenantId: library.tenantOf(key), label: `${v ? v.title : key}: subtitles from speech`, roomId, priority,
      payload: { s3Key: src.s3Key, language: src.language || null, thenChinese, by } });
    return { job };
  }
  // A track, translated by the worker (our own model; Amazon Translate when it can't).
  async function translateJob(titleKey, meta, target, { by = 'host', roomId = null, priority = 0 } = {}) {
    if (!jobs) return { error: 'not_configured' };
    const v = library.describe(titleKey);
    const job = await jobs.enqueue({ kind: 'translate', titleKey, tenantId: library.tenantOf(titleKey), label: `${v ? v.title : titleKey}: ${target === 'zh' ? 'Chinese' : 'English'} subtitles`, roomId, priority,
      dedupe: `${meta.id}>${target}`, payload: { trackId: meta.id, from: L.normalize(meta.language) === 'zh' ? 'zh' : 'en', target, by } });
    return { job };
  }
  // ---- job controls (D-136): the host's status page --------------------------------------------
  router.post('/api/jobs/:id/cancel', async (req, res, p) => {
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    if (!jobs) return sendJson(res, 404, { ok: false, error: 'no_jobs' });
    const r = jobs.cancel(p.id, req.owner.tenantId);
    sendJson(res, r.ok ? 200 : 404, r);
  });
  router.post('/api/jobs/:id/retry', async (req, res, p) => {
    const body = await readJson(req);
    if (!isHost(req, res, body)) return;
    if (!jobs) return sendJson(res, 404, { ok: false, error: 'no_jobs' });
    const r = await jobs.retry(p.id, req.owner.tenantId);
    sendJson(res, r.ok ? 200 : 404, r);
  });
  router.get('/api/jobs/:id/log', async (req, res, p) => {
    if (!isHost(req, res, {})) return;
    const l = jobs && jobs.getLog(p.id, req.owner.tenantId);
    if (!l) return sendJson(res, 404, { ok: false, error: 'not_found' });
    sendJson(res, 200, { ok: true, ...l });
  });
  // ---- Learn L2 (D-202): a phrase in the server's voice; a spoken answer heard ----
  router.get('/api/learn/say', async (req, res) => {
    const claims = mediaClaims(req); const q = query(req);
    const lang = q.get('lang') === 'zh' ? 'zh' : q.get('lang') === 'en' ? 'en' : null;
    const audio = claims && lang && deps.learnVoice ? await deps.learnVoice.say(q.get('text') || '', lang) : null;
    if (!audio) { res.writeHead(404); return res.end(); }
    sendBuffer(req, res, audio, 'audio/mpeg', 'private, max-age=31536000');
  });
  router.post('/api/learn/speak', async (req, res) => {
    if (limited('voice', 40)(req, res)) return;
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room || !deps.learn || !deps.transcriber || !deps.transcriber.transcribeText) return sendJson(res, 403, { ok: false, error: 'no_speech' });
    const role = req.headers['x-role'];
    const card = deps.learn.card(room.id, role, String(query(req).get('card') || ''));
    const me = deps.learn.learner(room.id, role);
    if (!card || !me) return sendJson(res, 404, { ok: false, error: 'gone' });
    const body = await readRaw(req, 2 * 1024 * 1024);
    if (!body || body.length < 600) return sendJson(res, 400, { ok: false, error: 'empty' });
    const tmp = path.join(require('os').tmpdir(), `speak-${crypto.randomBytes(6).toString('hex')}.webm`);
    try {
      fs.writeFileSync(tmp, body);
      const { text } = await deps.transcriber.transcribeText(tmp, { language: me.target, prompt: card.w });
      const r = require('./learn/store').compareSpoken(card, text, me.target, require('./pinyin').toPinyin);
      sendJson(res, 200, { ok: true, heard: text, heardReading: me.target === 'zh' && /\p{Script=Han}/u.test(text) ? require('./pinyin').toPinyin(text) : '', ...r });
    } catch (err) { sendJson(res, 502, { ok: false, error: 'not_heard' }); }
    finally { fs.rmSync(tmp, { force: true }); }
  });
  router.post('/api/titles/:key/subtitles/transcribe', async (req, res, p) => {
    if (limited('subtitle', 10)(req, res)) return;
    const body = await readJson(req);
    const who = subtitleActor(req, res, p.key, body);
    if (!who) return;
    if (!jobs || deps.transcribeOn === false) return sendJson(res, 200, { ok: false, error: 'not_configured' });
    const r = await transcribeJob(p.key, { roomId: who.room ? who.room.id : null, thenChinese: body.chinese === true, by: who.role });
    if (r.error) return sendJson(res, 400, { ok: false, error: r.error });
    sendJson(res, 202, { ok: true, jobId: r.job.id, position: jobs.list(r.job.tenantId).queued.length });
  });

  // Chinese for the guest, by itself (spec 9.10): in order, OpenSubtitles
  // Chinese (exact file first, then a title match), OpenSubtitles English
  // translated, the title's own English translated. One job per title.
  const autoJobs = new Map(); // titleKey -> promise
  async function autoChinese(key, roomId) {
    const say = (stage, extra = {}) => { const rt = getRealtime(); if (rt && roomId) rt.subtitleJob(roomId, { titleKey: key, stage, ...extra }); };
    if (deps.awaitEmbedded) await deps.awaitEmbedded(key); // subtitles inside the file come first
    const L = require('../public/js/lang-prefs');
    const has = (lang) => subtitles.list(key).some((m) => L.normalize(m.language) === lang);
    const zhTracks = subtitles.list(key).filter((m) => L.normalize(m.language) === 'zh');
    if (zhTracks.some((m) => m.script !== 'Hant')) return say('done', { ok: true, source: 'existing' });
    // Only Traditional: the guest reads Simplified (D-108).
    if (zhTracks.length) {
      const r = convertTrack(key, await subtitles.get(zhTracks[0].id), 'host');
      return say('done', { ok: !!r.ok, source: r.ok ? 'converted' : 'existing' });
    }
    const pick = (results, lang) => results.find((r) => r.language === lang && r.hashMatch) || results.find((r) => r.language === lang && !r.machineTranslated && r.downloads >= 50) || null;
    if (os && os.configured) {
      try {
        say('searching');
        const s = await osSearch(key, { languages: ['zh', 'en'] });
        const zh = s.ok ? pick(s.results, 'zh') : null;
        if (zh) { const r = await osAdd(key, zh, 'host'); if (r.ok) return say('done', { ok: true, source: zh.hashMatch ? 'opensubtitles_exact' : 'opensubtitles' }); }
        if (!has('en')) {
          const en = s.ok ? pick(s.results, 'en') : null;
          if (en) await osAdd(key, en, 'host');
        }
      } catch (err) { say('search_failed', { detail: err.message }); }
    }
    let en = subtitles.list(key).find((m) => L.normalize(m.language) === 'en');
    // Nothing to translate: the speech written out first (Amazon Transcribe), then translated.
    if (!en && jobs && !subtitles.list(key).length) {
      const r = await transcribeJob(key, { roomId, thenChinese: true });
      if (r.job) return say('transcribing', { jobId: r.job.id });
    }
    if (!en) return say('done', { ok: false, source: 'none' });
    const r = await translateJob(key, en, 'zh', { roomId });
    if (r.job) return say('translating', { jobId: r.job.id });
    return say('done', { ok: false, source: 'none' });
  }
  // Make Chinese subtitles for any title, from its title page (D-141): the
  // same chain as the guest's automatic ones.
  router.post('/api/titles/:key/chinese', async (req, res, p) => {
    if (limited('subtitle', 30)(req, res)) return;
    const body = await readJson(req);
    const hostRoom = req.headers['x-role'] === 'host' ? roomMember(req.headers['x-room-id'], 'host', req.headers['x-token']) : null;
    if (!hostRoom && !isHost(req, res, body)) return;
    if (hostRoom) req.owner = { tenantId: hostRoom.tenantId, email: '', via: 'room' };
    if (!ownedTitle(req, p.key)) return sendJson(res, 404, { ok: false, error: 'unknown_video_id' });
    if (!autoJobs.has(p.key)) {
      const job = autoChinese(p.key, hostRoom && hostRoom.videoId === p.key ? hostRoom.id : null).catch(() => {}).finally(() => setTimeout(() => autoJobs.delete(p.key), 60 * 1000));
      autoJobs.set(p.key, job);
    }
    sendJson(res, 200, { ok: true });
  });
  router.post('/api/titles/:key/subtitles/auto', async (req, res, p) => {
    if (limited('subtitle', 30)(req, res)) return;
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room || room.videoId !== p.key) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    if (room.settings.autoSubtitles === false) return sendJson(res, 200, { ok: false, error: 'off' });
    if (!autoJobs.has(p.key)) {
      const job = autoChinese(p.key, room.id).catch(() => {}).finally(() => setTimeout(() => autoJobs.delete(p.key), 10 * 60 * 1000));
      autoJobs.set(p.key, job);
      return sendJson(res, 200, { ok: true, started: true });
    }
    sendJson(res, 200, { ok: true, started: false });
  });

  // ---- Traditional → Simplified (D-108) ------------------------------------------------------------
  const zhConvert = deps.zhConvert || require('./subtitles/convert');
  function convertTrack(key, entry, addedBy) {
    if (!zhConvert.available()) return { ok: false, error: 'not_available' };
    const out = (entry.cues || []).map((c) => ({ start: c.start, end: c.end, text: zhConvert.toSimplified(c.text) }));
    const r = subtitles.add(key, { buffer: Buffer.from(toVtt(out)), fileName: '', label: '简体中文（自动转换）', addedBy, origin: 'converted', language: 'zh', script: 'Hans' });
    if (r.ok) subtitlesChanged(key);
    return r;
  }
  router.post('/api/titles/:key/subtitles/convert', async (req, res, p) => {
    if (limited('subtitle', 20)(req, res)) return;
    const body = await readJson(req);
    const who = subtitleActor(req, res, p.key, body);
    if (!who) return;
    const entry = await subtitles.get(body.trackId);
    if (!entry || entry.meta.videoId !== p.key) return sendJson(res, 404, { ok: false, error: 'not_found' });
    const r = convertTrack(p.key, entry, who.role);
    sendJson(res, r.ok ? 200 : 400, r.ok ? { ok: true, tracks: r.tracks } : r);
  });

  // ---- translated subtitles (D-102): a job for the worker -------------------------------------
  router.post('/api/titles/:key/subtitles/translate', async (req, res, p) => {
    if (limited('subtitle', 10)(req, res)) return;
    const body = await readJson(req);
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    if (!room.tenantId || library.tenantOf(p.key) !== room.tenantId) return sendJson(res, 404, { ok: false, error: 'not_found' });
    const entry = await subtitles.get(body.trackId);
    if (!entry || entry.meta.videoId !== p.key) return sendJson(res, 404, { ok: false, error: 'not_found' });
    const target = body.target === 'en' ? 'en' : 'zh';
    const r = await translateJob(p.key, entry.meta, target, { by: req.headers['x-role'], roomId: room.id });
    if (r.error) return sendJson(res, 200, { ok: false, error: r.error });
    sendJson(res, 202, { ok: true, started: r.job.state === 'queued', jobId: r.job.id, busy: r.job.state === 'running' });
  });

  // ---- subtitles (spec 9) ---------------------------------------------------------------------
  function subtitleAdded(room, result) {
    const rt = getRealtime();
    if (rt) rt.broadcastSubtitles(room.id, room.videoId);
    return { ok: true, tracks: result.tracks, split: result.split, encoding: result.encoding };
  }
  router.post('/api/subtitles/upload', async (req, res) => {
    if (limited('subtitle', 30)(req, res)) return;
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    if (!room.videoId) return sendJson(res, 400, { ok: false, error: 'nothing_playing' });
    const buffer = await readRaw(req, SUBTITLE_MAX_BYTES + 1024);
    let fileName = '';
    try { fileName = decodeURIComponent(req.headers['x-file-name'] || ''); } catch { fileName = ''; }
    const result = subtitles.add(room.videoId, { buffer, fileName, addedBy: req.headers['x-role'], origin: 'upload' });
    if (!result.ok) return sendJson(res, 400, result);
    sendJson(res, 200, subtitleAdded(room, result));
  });
  router.post('/api/subtitles/fetch', async (req, res) => {
    if (limited('subtitle', 30)(req, res)) return;
    const { roomId, role, token, url } = await readJson(req);
    const room = roomMember(roomId, role, token);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    if (!room.videoId) return sendJson(res, 400, { ok: false, error: 'nothing_playing' });
    if (typeof url !== 'string' || url.length > 2000) return sendJson(res, 400, { ok: false, error: 'bad_url' });
    try {
      const r = await safeFetch(url, { maxBytes: SUBTITLE_MAX_BYTES, timeoutMs: 15000, allowTypes: ['text/', 'application/'], ...(deps.fetchOptions || {}) });
      let name = '';
      try { name = decodeURIComponent((new URL(r.url).pathname.split('/').pop() || '').slice(0, 80)); } catch { name = ''; }
      const result = subtitles.add(room.videoId, { buffer: r.body, fileName: name, addedBy: role, origin: 'link' });
      if (!result.ok) return sendJson(res, 400, result);
      sendJson(res, 200, subtitleAdded(room, result));
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.code || 'fetch_failed' });
    }
  });
  router.get('/api/subtitles/:id', async (req, res, p) => {
    const claims = mediaClaims(req);
    if (!claims) { res.writeHead(403); return res.end(); }
    const entry = await subtitles.get(p.id);
    // Only a track of the room's own owner's titles.
    const room = rooms.get(claims.roomId);
    if (!entry || !room || !room.tenantId || library.tenantOf(entry.meta.videoId) !== room.tenantId) return sendJson(res, 404, { ok: false, error: 'not_found' });
    // The original ASS file, for the full renderer (JASSUB, D-135).
    if (query(req).get('raw') === '1') {
      const text = await subtitles.original(p.id);
      if (!text) return sendJson(res, 404, { ok: false, error: 'no_original' });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff' });
      return res.end(text);
    }
    sendJson(res, 200, { ok: true, meta: entry.meta, cues: entry.cues }, { 'Cache-Control': 'private, no-cache' });
  });

  // ---- screen sharing (spec 11.2) ----------------------------------------------------------------
  // The host's page records the screen and posts it here in 500 ms chunks;
  // the host is on localhost, so this never goes through Cloudflare.
  const screenHost = (req) => {
    const room = roomMember(req.headers['x-room-id'], 'host', req.headers['x-token']);
    return room && req.headers['x-role'] === 'host' ? room : null;
  };
  router.post('/api/screen/start', async (req, res) => {
    if (limited('screen', 20)(req, res)) return;
    const room = screenHost(req);
    if (!room) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    const shares = deps.screens;
    const rt = getRealtime();
    if (!shares || !rt) return sendJson(res, 503, { ok: false, error: 'not_available' });
    const body = await readJson(req);
    // Where to come back to when the share ends (paused there).
    const wasScreen = room.videoId && room.videoId.startsWith('screen-');
    const previous = wasScreen ? (shares.get(room.videoId.slice(7)) || {}).previous || null : (room.videoId ? { titleKey: room.videoId, position: rooms.positionAt(room) } : null);
    const s = shares.start(room.id, { preset: body.preset, previous, source: body.source === 'obs' ? 'obs' : 'browser' });
    rt.setTitle(room, `screen-${s.id}`, { resume: false });
    sendJson(res, 200, { ok: true, id: s.id, gen: s.gen, encoder: s.encoder, preset: s.preset,
      // What to paste into OBS (Settings → Stream → Custom) (D-143).
      obs: s.obs ? { server: `rtmp://127.0.0.1:${shares.rtmpPort || 1935}/live`, key: s.obs.key } : null });
  });
  router.post('/api/screen/:id/chunk', async (req, res, p) => {
    const room = screenHost(req);
    const s = deps.screens && deps.screens.get(p.id);
    if (!room || !s || s.roomId !== room.id) { req.resume(); return sendJson(res, 403, { ok: false, error: 'invalid_token' }); }
    const buffer = await readRaw(req, 4 * 1024 * 1024 + 1024);
    const q = query(req);
    sendJson(res, 200, deps.screens.chunk(p.id, Number(q.get('gen')), Number(q.get('seq')), buffer));
  });
  router.post('/api/screen/:id/backup', async (req, res, p) => {
    const room = screenHost(req);
    const s = deps.screens && deps.screens.get(p.id);
    if (!room || !s || s.roomId !== room.id) return sendJson(res, 404, { ok: false, error: 'no_session' });
    const body = await readJson(req);
    sendJson(res, 200, body.paused ? deps.screens.pauseBackup(p.id) : deps.screens.resumeBackup(p.id));
  });
  router.post('/api/screen/:id/alive', (req, res, p) => {
    const room = screenHost(req);
    const s = deps.screens && deps.screens.get(p.id);
    if (!room || !s || s.roomId !== room.id) return sendJson(res, 404, { ok: false, error: 'no_session' });
    sendJson(res, 200, { ok: deps.screens.alive(p.id) });
  });
  router.post('/api/screen/:id/stop', async (req, res, p) => {
    const room = screenHost(req);
    const s = deps.screens && deps.screens.get(p.id);
    if (!room || !s || s.roomId !== room.id) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    deps.screens.stop(p.id, 'stopped'); // onEnded puts the room back on what was playing
    sendJson(res, 200, { ok: true });
  });
  router.get('/live/:id/:file', (req, res, p) => {
    if (limited('video', 1200)(req, res)) return;
    const claims = mediaClaims(req);
    const s = deps.screens && deps.screens.get(p.id);
    if (!claims || !s || s.roomId !== claims.roomId) { res.writeHead(403); return res.end(); }
    deps.screens.serve(p.id, p.file, req, res);
  });

  // ---- status page (spec 18.3) ----------------------------------------------------------------
  router.get('/api/status', async (req, res) => {
    if (limited('status', 60)(req, res)) return;
    if (!isHost(req, res)) return;
    if (!deps.status) return sendJson(res, 503, { ok: false, error: 'not_available' });
    const s = await deps.status(req.owner.tenantId);
    sendJson(res, 200, { ...s, report: require('./status').debugReport(s) });
  });

  // ---- voice messages (spec 12.2) ----------------------------------------------------------
  router.post('/api/voice', async (req, res) => {
    if (limited('voice', 20)(req, res)) return;
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room || room.seats[req.headers['x-role']] === null) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    if (!deps.voice) return sendJson(res, 503, { ok: false, error: 'not_available' });
    const buffer = await readRaw(req, VOICE_MAX_BYTES + 1024);
    const r = deps.voice.add(room.id, { buffer, duration: Number(req.headers['x-duration']), by: req.headers['x-role'] });
    sendJson(res, r.ok ? 200 : 400, r);
    // Its words, written out (Amazon Transcribe) and translated for the other person (D-133).
    if (r.ok && jobs && deps.voiceTranscripts !== false) {
      const clip = deps.voice.get(r.id);
      if (clip) await jobs.enqueue({ kind: 'voice', titleKey: `voice-${r.id}`, tenantId: room.tenantId, label: 'Voice message', roomId: room.id, priority: 1,
        payload: { key: deps.voice._key(clip), voiceId: r.id, by: req.headers['x-role'] } }).catch(() => {});
    }
  });
  // Signed like media, and only for the room the clip belongs to.
  router.get('/api/voice/:id', (req, res, p) => {
    const claims = mediaClaims(req);
    const item = deps.voice && deps.voice.get(p.id);
    if (!claims || !item || item.roomId !== claims.roomId) { res.writeHead(404); return res.end(); }
    deps.voice.serve(item, req, res);
  });

  // ---- chat photos (spec 12.1): same rules as voice messages -------------------------------------
  router.post('/api/photos', async (req, res) => {
    if (limited('photo', 20)(req, res)) return;
    const room = roomMember(req.headers['x-room-id'], req.headers['x-role'], req.headers['x-token']);
    if (!room || room.seats[req.headers['x-role']] === null) return sendJson(res, 403, { ok: false, error: 'invalid_token' });
    if (!deps.photos) return sendJson(res, 503, { ok: false, error: 'not_available' });
    const buffer = await readRaw(req, deps.photos.maxBytes + 1024);
    const r = deps.photos.add(room.id, { buffer, by: req.headers['x-role'] });
    sendJson(res, r.ok ? 200 : 400, r);
  });
  router.get('/api/photos/:id', (req, res, p) => {
    const claims = mediaClaims(req);
    const item = deps.photos && deps.photos.get(p.id);
    if (!claims || !item || item.roomId !== claims.roomId) { res.writeHead(404); return res.end(); }
    deps.photos.serve(item, req, res);
  });

  // ---- the handler ---------------------------------------------------------------------------------
  // `extra` lets the test harness add its own test-only routes first.
  const handleFn = async function handle(req, res, extra = null) {
    setSecurityHeaders(res);
    let pathname;
    try { pathname = new URL(req.url, 'http://x').pathname; } catch { res.writeHead(400); return res.end(); }
    try {
      if (extra && (await extra(req, res, pathname))) return;
      const m = router.match(req.method, pathname);
      if (m && m.route) return await m.route.handler(req, res, m.params);
      if (m && m.methodNotAllowed) return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
      if (pathname.startsWith('/api/')) return sendJson(res, 404, { ok: false, error: 'not_found' });
      if (pathname === '/sw.js' && (req.method === 'GET' || req.method === 'HEAD')) {
        // From the root, uncached, so updates reach installed apps on their
        // next launch; its cache version is stamped from the app's own files,
        // so every update replaces the cache by itself (D-84).
        const text = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = 'bs-shell-${shellStamp()}';`);
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
        return res.end(req.method === 'HEAD' ? undefined : text);
      }
      // hls.js is installed with the image and served from our own origin —
      // never a CDN, which could be blocked in China.
      if (serveHls && pathname.startsWith('/vendor/hls/') && serveHls(req, res, pathname.slice('/vendor/hls'.length))) return;
      if (serveStatic(req, res, pathname)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { ok: false, error: err.code });
      log.error(`[http] ${req.method} ${pathname}: ${err.stack || err.message}`);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'server_error' });
      else res.destroy();
    }
  };
  handleFn.basicTranslate = (text, source, target) => basicTranslate(text, source, target);
  handleFn.subtitlesChanged = subtitlesChanged;
  handleFn.chineseBusy = (key) => autoJobs.has(key);
  handleFn.checkConverting = checkConverting; // the tests call it; the server's timer runs it
  return handleFn;
}

module.exports = { createApp, CHAT_MAX_LENGTH };
