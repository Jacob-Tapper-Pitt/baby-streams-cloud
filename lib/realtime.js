// lib/realtime.js
//
// Socket.io event handlers for rooms: join, clock sync, playback controls
// and host reports, presence, what's playing, settings, the library and
// watchlist, chat and reactions. Takes the namespace as a parameter so the
// exact same code can be driven by a lightweight stand-in in the
// end-to-end tests.
//
// Client -> server (acks where a reply matters):
//   time(t0)                               ack(serverNow)        clock sync
//   join({roomId, role, token})            ack({ok, video|null, state, settings, peer, ...})
//   control({action, position, playing?, sentAt, startAt?})  ack({ok, state})
//   report({position, playing, stalled, seq, sentAt, duration?})  host only
//   status({phase, drift?, ...})           shown to the other side
//   title({titleKey|null, resume?, startNow?})  host only; `episode` is the 2.0 name
//   settings({guestControl?, autoplayNext?, guestBrowsesLibrary?})  host only
//   library()                              ack({ok, items, continueWatching, ...})
//   watchlist:add|remove|move              ack({ok}); broadcast `watchlist`
//   profile, media_token, subtitle:*, chat, typing, react
// Server -> client:
//   state, peer, title (+ episode for older pages), settings, watchlist,
//   chat, typing, react, subtitles, subtitle:timing, media_reload,
//   check_report, profile, kicked {reason: replaced | link-reset}

const crypto = require('crypto');
const { detectLang } = require('./chat-translate');
const { startLeadMs } = require('../public/js/sync-core');

const CHAT_MAX_LENGTH = 500;
const SAFETY_BROADCAST_MS = 10000; // backstop; normal updates are event-driven

function attachRealtime(ws, { rooms, library, playerUrl, publicOrigin, signer, reports, subtitles = null, history = null, watchlist = null, voice = null, photos = null, hidden = null, plans = null, onSettingsChanged = null, workFor = null, playGames = null, learn = null, cedict = null, learnVoice = null, canTranscribe = false, chatTranslator = null, musicLog = null, onVideoInUse = () => {}, safetyBroadcastMs = SAFETY_BROADCAST_MS, maxKbps = { host: 20000, guest: 10000 } }) {
  const durations = new Map(); // titleKey -> seconds, as the host's player reports it
  let lastGuestJoin = null;   // for the status page (18.3)
  const describeTitle = (key) => (key ? library.describe(key) : null);
  // A title as one room may see it: only its own owner's (RFC 0001); a screen
  // share only in the room that started it. Anything else looks unknown.
  const describeFor = (r, key) => {
    const v = describeTitle(key);
    if (!v || !r) return null;
    if (String(key).startsWith('screen-')) { const sh = library.screens && library.screens.get(String(key).slice(7)); return sh && sh.roomId === r.id ? v : null; }
    return r.tenantId && library.tenantOf(key) === r.tenantId ? v : null;
  };
  const trackList = (videoId) => (subtitles ? subtitles.list(videoId) : []);
  const presence = new Map(); // roomId -> { host: status|null, guest: status|null }
  function presenceFor(roomId) {
    if (!presence.has(roomId)) presence.set(roomId, { host: null, guest: null });
    return presence.get(roomId);
  }
  function makeLimiter(max, windowMs) {
    let hits = [];
    return () => {
      const now = Date.now();
      hits = hits.filter((t) => now - t < windowMs);
      if (hits.length >= max) return false;
      hits.push(now);
      return true;
    };
  }

  const PHASES = new Set(['idle', 'loading', 'blocked', 'buffering', 'playing', 'paused', 'held']);
  function sanitizeStatus(s) {
    if (!s || typeof s !== 'object' || !PHASES.has(s.phase)) return null;
    const out = { phase: s.phase };
    if (s.sd === true) out.sd = true; // the guest is showing the direct screen picture (D-140)
    if (typeof s.tz === 'string' && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(s.tz) && s.tz.length < 40) out.tz = s.tz;
    if (typeof s.drift === 'number' && Number.isFinite(s.drift)) out.drift = Math.round(Math.max(-3600, Math.min(3600, s.drift)) * 100) / 100;
    if (typeof s.muted === 'boolean') out.muted = s.muted;
    // The guest's round trip to the server, so the host can time a
    // synchronized start (spec 8.12.2).
    if (typeof s.rtt === 'number' && Number.isFinite(s.rtt)) out.rtt = Math.round(Math.max(0, Math.min(10000, s.rtt)));
    if (typeof s.takeover === 'boolean') out.takeover = s.takeover;
    if (typeof s.liveLatency === 'number' && Number.isFinite(s.liveLatency)) out.liveLatency = Math.round(Math.max(0, Math.min(600, s.liveLatency)) * 10) / 10;
    if (typeof s.buffer === 'number' && Number.isFinite(s.buffer)) out.buffer = Math.round(Math.max(0, Math.min(600, s.buffer)) * 10) / 10;
    if (typeof s.quality === 'string' && /^[0-9a-z+]{1,8}$/i.test(s.quality)) out.quality = s.quality;
    return out;
  }

  ws.on('connection', (socket) => {
    let room = null;
    let role = null;
    const allow = {
      chat: makeLimiter(12, 10000),
      report: makeLimiter(30, 10000),
      control: makeLimiter(40, 10000),
      status: makeLimiter(20, 10000),
      react: makeLimiter(15, 10000),
      typing: makeLimiter(20, 10000),
    };
    const reply = (ack) => (typeof ack === 'function' ? ack : () => {});
    // True only while this socket still holds its seat: a replaced socket
    // stays connected briefly while it's told why, and must not be able
    // to change anything in that window.
    const seated = () => !!room && room.seats[role] === socket.id;

    socket.on('time', (_t0, ack) => reply(ack)(Date.now()));

    socket.on('join', (msg, ack) => {
      const done = reply(ack);
      const { roomId, role: wantRole, token } = msg || {};
      const target = rooms.get(roomId);
      if (!target) return done({ ok: false, error: 'room_not_found' });
      if (wantRole !== 'host' && wantRole !== 'guest') return done({ ok: false, error: 'invalid_role' });
      if (!rooms.checkToken(target, wantRole, token)) {
        return done({ ok: false, error: rooms.isReplacedToken(target, wantRole, token) ? 'link_replaced' : 'invalid_token' });
      }
      // A room always opens, even when its title is gone or still loading:
      // the player explains instead of refusing the room.
      const video = describeTitle(target.videoId);

      if (room && (room !== target || role !== wantRole)) {
        socket.leave(room.id);
        if (rooms.unseat(room, role, socket.id)) socket.to(room.id).emit('peer', { role, connected: false });
      }

      const displaced = rooms.seat(target, wantRole, socket.id);
      if (displaced) kick(displaced, 'replaced');
      room = target;
      role = wantRole;
      socket.join(room.id);
      socket.join(`${room.id}:${role}`); // this seat's own room: what's for one player only (Play's views, D-193)

      const other = role === 'host' ? 'guest' : 'host';
      const pres = presenceFor(room.id);
      pres[role] = null;
      if (role === 'guest') lastGuestJoin = { at: Date.now(), roomId: room.id, host: String(socket.handshake.headers['x-forwarded-host'] || socket.handshake.headers.host || '?').slice(0, 100) };
      if (video && !video.pending) onVideoInUse(room.videoId);
      done({
        ok: true,
        role,
        roomId: room.id,
        roomKind: room.kind,
        serverNow: Date.now(),
        video,
        titleMissing: !!(target.videoId && !video),
        state: rooms.snapshot(room),
        settings: { ...room.settings },
        mode: room.mode || 'cinema',
        peer: { role: other, connected: !!room.seats[other], status: pres[other] },
        profiles: rooms.profiles(room),
        subtitles: video ? trackList(room.videoId) : [],
        watchlist: watchlistFor(room),
        // The most this viewer's library stream may use (spec 7.8).
        maxKbps: maxKbps[role] || maxKbps.guest,
        plan: plans ? plans.get(room.id) : null,
        media: signer ? signer.issue(room.id, role) : null,
        lastCheck: role === 'host' && reports ? reports.latest(room.id) : undefined,
        guestUrl: role === 'host' ? playerUrl(publicOrigin(socket.handshake.headers), room, 'guest') : undefined,
      });
      socket.to(room.id).emit('peer', { role, connected: true, status: null });
    });

    socket.on('control', (msg, ack) => {
      const done = reply(ack);
      if (!seated()) return done({ ok: false, error: 'not_joined' });
      if (!allow.control()) return done({ ok: false, error: 'rate_limited' });
      const r = rooms.applyControl(room, role, msg);
      if (!r.ok) return done(r);
      done({ ok: true, state: r.state });
      socket.to(room.id).emit('state', { ...r.state, cause: 'control', action: r.action });
    });

    socket.on('report', (msg) => {
      if (!seated() || role !== 'host' || !allow.report()) return;
      const d = msg && msg.duration;
      if (room.videoId && typeof d === 'number' && Number.isFinite(d) && d > 1 && d < 100 * 3600) {
        durations.set(room.videoId, d);
        if (durations.size > 2000) durations.delete(durations.keys().next().value); // bounded
      }
      const r = rooms.applyReport(room, msg);
      if (r.accepted && r.changed) socket.to(room.id).emit('state', { ...r.state, cause: 'report' });
    });

    socket.on('status', (msg) => {
      if (!seated() || !allow.status()) return;
      const status = sanitizeStatus(msg);
      if (!status) return;
      const pres = presenceFor(room.id);
      if (role === 'guest') {
        if (status.phase === 'buffering') { if (!pres.guestBufferingSince) pres.guestBufferingSince = Date.now(); } else pres.guestBufferingSince = null;
      }
      pres[role] = status;
      socket.to(room.id).emit('peer', { role, connected: true, status });
    });

    // What's playing (spec 13.6). `episode` is the 2.0 name for the same thing.
    socket.on('title', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'host') return done({ ok: false, error: 'not_allowed' });
      if (!allow.control()) return done({ ok: false, error: 'rate_limited' });
      const r = setTitle(room, msg && msg.titleKey, { resume: !msg || msg.resume !== false, startNow: !!(msg && msg.startNow) });
      // The acknowledgement carries the room's resulting title and state, so
      // the host can never be left on the old one if it missed the broadcast.
      done(r.ok ? { ...r, video: describeTitle(room.videoId), state: rooms.snapshot(room), subtitles: room.videoId ? trackList(room.videoId) : [] } : r);
    });
    socket.on('episode', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'host') return done({ ok: false, error: 'not_allowed' });
      const r = setTitle(room, msg && msg.videoId, { resume: false });
      done(r.ok ? { ok: true } : r);
    });

    // The in-room library (spec 13.3). The host sees everything; the guest
    // sees what you've watched together — or everything, when the host
    // allows browsing.
    socket.on('library', (_msg, ack) => {
      const done = reply(ack);
      if (!seated() || !allow.status()) return done({ ok: false, error: 'not_allowed' });
      const full = role === 'host' || room.settings.guestBrowsesLibrary === true;
      let items = full ? catalogItems(room) : watchedItems(room);
      // Hidden titles: the host sees them marked; the guest doesn't see them at all.
      if (hidden) items = role === 'host' ? items.map((it) => (hidden.has(room.id, it.id) ? { ...it, hidden: true } : it)) : items.filter((it) => !hidden.has(room.id, it.id));
      done({
        ok: true,
        full,
        items,
        continueWatching: history ? history.continueWatching(room.id).filter((h) => describeTitle(h.titleKey)).map((h) => ({ id: h.titleKey, position: h.position, duration: h.duration })) : [],
        libraryOnline: true,
      });
    });

    // A title page (spec 13.3): details, subtitle languages, episodes, and
    // where you left off. The guest may only open what it may see.
    socket.on('title:info', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !allow.status()) return done({ ok: false, error: 'not_allowed' });
      const key = msg && msg.titleKey;
      const v = typeof key === 'string' ? describeFor(room, key) : null;
      if (!v) return done({ ok: false, error: 'unknown_video_id' });
      if (role === 'guest') {
        const isHidden = hidden && hidden.has(room.id, v.id);
        const visible = room.videoId === v.id || room.settings.guestBrowsesLibrary === true || (history && history.watchedKeys(room.id).has(v.id)) || (watchlist && watchlist.list(room.id).some((w) => w.titleKey === v.id));
        if (isHidden || !visible) return done({ ok: false, error: 'not_allowed' });
      }
      const tracks = trackList(v.id).filter((tr) => tr.status !== 'failed');
      const langs = [...new Set(tracks.map((tr) => tr.language).filter(Boolean))];
      const h = history ? history.get(room.id, v.id) : null;
      let series = v.series || null;
      if (series && role === 'guest' && hidden) series = { ...series, episodes: series.episodes.filter((e) => !hidden.has(room.id, e.videoId)) };
      done({
        ok: true,
        title: {
          id: v.id, title: v.title, poster: v.poster || null, year: v.year || null, runtimeSeconds: v.runtimeSeconds || null,
          overview: v.overview || '', kind: v.library ? 'library' : v.link ? 'link' : 'video', live: !!(v.link && v.link.live), pending: !!v.pending,
          series, subtitleLanguages: langs, hasChinese: langs.some((l) => /^zh/.test(l)),
          progress: h && !h.finished && h.position >= 30 ? { position: h.position, duration: h.duration } : null,
          hidden: role === 'host' && hidden ? hidden.has(room.id, v.id) : undefined,
          onWatchlist: !!(watchlist && watchlist.list(room.id).some((w) => w.titleKey === v.id)),
          playing: room.videoId === v.id,
          // The title page's extras (D-141): genres, its smooth copy, and
          // work under way (Chinese subtitles being made, a copy being made).
          genres: Array.isArray(v.genres) ? v.genres : [], prepared: !!v.prepared,
          work: workFor ? workFor(v.id) : null,
        },
      });
    });
    socket.on('title:hide', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'host' || !hidden) return done({ ok: false, error: 'not_allowed' });
      const key = msg && msg.titleKey;
      if (typeof key !== 'string' || !describeTitle(key)) return done({ ok: false, error: 'unknown_video_id' });
      if (!hidden.hide(room.id, key, msg.hidden !== false)) return done({ ok: false, error: 'too_many' });
      done({ ok: true, hidden: hidden.has(room.id, key) });
      ws.to(room.id).emit('library_changed', {});
    });

    // The shared watchlist and requests (spec 13.4).
    socket.on('watchlist:add', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !watchlist || !allow.status()) return done({ ok: false, error: 'not_allowed' });
      const titleKey = msg && typeof msg.titleKey === 'string' ? msg.titleKey : null;
      if (titleKey && !describeTitle(titleKey)) return done({ ok: false, error: 'unknown_video_id' });
      const r = watchlist.add(room.id, { titleKey, addedBy: role, note: msg && msg.note });
      if (!r.ok) return done(r);
      done({ ok: true, duplicate: !!r.duplicate });
      broadcastWatchlist(room);
    });
    socket.on('watchlist:remove', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !watchlist) return done({ ok: false, error: 'not_allowed' });
      const item = watchlist.list(room.id).find((w) => w.id === (msg && msg.id));
      if (!item) return done({ ok: false, error: 'not_found' });
      if (role !== 'host' && item.addedBy !== role) return done({ ok: false, error: 'not_allowed' });
      watchlist.remove(room.id, item.id);
      done({ ok: true });
      broadcastWatchlist(room);
    });
    socket.on('watchlist:move', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !watchlist || role !== 'host') return done({ ok: false, error: 'not_allowed' });
      const ok = watchlist.move(room.id, msg && msg.id, msg && msg.dir < 0 ? -1 : 1);
      done({ ok });
      if (ok) broadcastWatchlist(room);
    });

    // ---- Play (D-193): the engine on the server; each seat its own view ----------
    const playOk = () => seated() && room.mode === 'play' && (role === 'host' || room.settings.modeGuestEqual !== false);
    // The full view (with a drawing's strokes) for a page that's (re)connecting.
    socket.on('play:get', (msg, ack) => { const done = reply(ack); if (!seated() || !playEngine) return done({ ok: false }); done({ ok: true, ...playEngine.view(room, role, { full: true }) }); });
    // A drawing's strokes (D-194): kept by the game, passed straight to the other player.
    socket.on('play:stroke', (msg) => {
      if (!playOk() || !playEngine) return;
      const out = playEngine.stream(room, role, msg);
      if (out) socket.to(`${room.id}:${role === 'host' ? 'guest' : 'host'}`).emit('play_stroke', { gid: msg.gid, ...out });
    });
    // The gallery and "our words" (D-194).
    socket.on('play:gallery', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !musicLog) return done({ ok: false });
      if (msg && msg.id && (msg.fav !== undefined || msg.remove)) musicLog.drawingUpdate(room.id, String(msg.id), { fav: !!msg.fav, remove: !!msg.remove });
      done({ ok: true, list: musicLog.drawings(room.id).slice().reverse() });
    });
    socket.on('play:ourwords', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !musicLog) return done({ ok: false });
      if (msg && Array.isArray(msg.list)) { musicLog.setOurWords(room.id, msg.list); socket.to(room.id).emit('play_ourwords', { list: musicLog.ourWords(room.id) }); } // shared: the other page too
      done({ ok: true, list: musicLog.ourWords(room.id) });
    });
    socket.on('play:start', async (msg, ack) => {
      const done = reply(ack);
      if (!playOk() || !playEngine || !msg) return done({ ok: false, error: 'not_allowed' });
      const opts = { ...(msg.opts || {}) };
      if (musicLog && ['wyr', 'draw', 'knowme'].includes(msg.kind)) opts.seen = musicLog.recentlySeen(room.id, msg.kind);
      if (musicLog && msg.kind === 'draw') opts.ours = musicLog.ourWords(room.id);
      done(playEngine.start(room, role, String(msg.kind || ''), opts));
    });
    socket.on('play:act', (msg, ack) => {
      const done = reply(ack);
      if (!playOk() || !playEngine || !msg) return done({ ok: false, error: 'not_allowed' });
      const r = playEngine.act(room, role, msg);
      // Refused as stale: the page gets the current state.
      if (!r.ok && r.error === 'stale') socket.emit('play_state', playEngine.view(room, role));
      done(r);
    });
    socket.on('play:end', (msg, ack) => { const done = reply(ack); if (!playOk() || !playEngine) return done({ ok: false, error: 'not_allowed' }); done(playEngine.end(room, role, { keep: !!(msg && msg.keep) })); });
    // A board game set aside, resumed (D-195).
    socket.on('play:resume', (msg, ack) => { const done = reply(ack); if (!playOk() || !playEngine || !msg) return done({ ok: false, error: 'not_allowed' }); done(playEngine.resume(room, role, String(msg.id || ''))); });
    // The Daily Question (D-195): tz is minutes behind UTC (Date#getTimezoneOffset).
    socket.on('play:daily', async (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !daily) return done({ ok: false });
      const tz = Number(msg && msg.tz);
      if (msg && typeof msg.answer === 'string') {
        const r = await daily.answer(room.id, role, msg.answer, tz);
        if (!r.ok) return done(r);
        // Both pages: "answered", or the reveal.
        for (const seat of ['host', 'guest']) ws.to(`${room.id}:${seat}`).emit('play_daily', daily.view(room.id, seat, seat === role ? tz : undefined));
        return done({ ok: true, ...daily.view(room.id, role, tz) });
      }
      if (msg && msg.history) return done({ ok: true, list: daily.history(room.id).slice(0, 60) });
      done(daily.view(room.id, role, tz));
    });
    // ---- Learn (D-201) ------------------------------------------------------------------
    const learnStats = () => ({ host: learn ? learn.stats(room.id, 'host') : null, guest: learn ? learn.stats(room.id, 'guest') : null });
    const learnTell = () => ws.to(room.id).emit('learn_stats', learnStats());
    socket.on('learn:get', (msg, ack) => {
      const done = reply(ack); if (!seated() || !learn) return done({ ok: false });
      if (cedict && !cedict.ready) cedict.load();
      if (learnVoice) learnVoice.install(); // fetched once, in the background
      done({ ok: true, me: learn.learner(room.id, role), stats: learnStats(), suggestions: learn.suggestions(room.id, role), dictionary: !!(cedict && cedict.ready), voice: learnVoice ? learnVoice.status() : null, speak: !!canTranscribe });
    });
    socket.on('learn:setup', (msg, ack) => { const done = reply(ack); if (!seated() || !learn || !msg) return done({ ok: false }); const l = learn.setLearner(room.id, role, msg); learnTell(); done({ ok: true, me: l }); });
    socket.on('learn:session', (msg, ack) => { const done = reply(ack); if (!seated() || !learn) return done({ ok: false }); const s = learn.session(room.id, role, { speak: !!canTranscribe }); done(s ? { ok: true, ...s, voice: learnVoice ? learnVoice.status() : null } : { ok: false, error: 'no_learner' }); });
    socket.on('learn:review', (msg, ack) => {
      const done = reply(ack); if (!seated() || !learn || !msg) return done({ ok: false });
      const r = learn.review(room.id, role, String(msg.id || ''), Number(msg.rating)); if (!r) return done({ ok: false, error: 'gone' });
      done({ ok: true, ...r }); learnTell();
    });
    // ---- L4 (D-204) --------------------------------------------------------------------
    // A correction of the other's message (it's in my language: they're practising it).
    socket.on('chat:correct', (msg, ack) => {
      const done = reply(ack); if (!seated() || !msg || !allow.chat()) return done({ ok: false });
      const id = String(msg.id || ''); const original = String(msg.original || '').slice(0, CHAT_MAX_LENGTH); const text = String(msg.text || '').trim().slice(0, CHAT_MAX_LENGTH); const note = String(msg.note || '').trim().slice(0, 300);
      if (!/^[\w-]{1,16}$/.test(id) || !text || text === original.trim()) return done({ ok: false, error: 'nothing_changed' });
      const c = { id, by: role, original, text, note, at: Date.now() };
      ws.to(room.id).emit('chat_correction', c); done({ ok: true });
    });
    // Today's word for the other (one a day by the sender's day; its meaning translated if left out).
    socket.on('learn:gift', async (msg, ack) => {
      const done = reply(ack); if (!seated() || !learn || !msg) return done({ ok: false });
      const other = role === 'host' ? 'guest' : 'host'; const them = learn.learner(room.id, other);
      if (!them) return done({ ok: false, error: 'not_learning' });
      const w = String(msg.w || '').trim(); let m = String(msg.m || '').trim(); const ex = String(msg.ex || '').trim();
      if (!w) return done({ ok: false, error: 'empty' });
      if (!m && chatTranslator) { try { const r = await chatTranslator.translate(w, { target: them.target === 'zh' ? 'en' : 'zh' }); m = typeof r === 'string' ? r : (r && r.text) || ''; } catch { m = ''; } }
      if (!m) return done({ ok: false, error: 'need_meaning' });
      const day = require('./play/daily').dayKey(Date.now(), Number(msg.tz) || 0);
      const rd = them.target === 'zh' && /\p{Script=Han}/u.test(w) ? require('./pinyin').toPinyin(w) : '';
      const r = learn.gift(room.id, role, { w, r: rd, m, ex }, day); if (!r.ok) return done(r);
      learn.suggest(room.id, other, [{ w, r: rd, m, ex, lang: them.target, src: 'gift' }]);
      ws.to(`${room.id}:${other}`).emit('learn_gift', { from: role, w, r: rd, m }); ws.to(`${room.id}:${other}`).emit('learn_suggestions', { list: learn.suggestions(room.id, other) });
      done({ ok: true, ...learn.gifts(room.id, role, day) }); learnTell();
    });
    socket.on('learn:giftState', (msg, ack) => { const done = reply(ack); if (!seated() || !learn) return done({ ok: false }); done({ ok: true, ...learn.gifts(room.id, role, require('./play/daily').dayKey(Date.now(), Number(msg && msg.tz) || 0)) }); });
    socket.on('learn:weeks', (msg, ack) => { const done = reply(ack); if (!seated() || !learn) return done({ ok: false }); done({ ok: true, host: learn.learner(room.id, 'host') ? learn.weeks(room.id, 'host') : null, guest: learn.learner(room.id, 'guest') ? learn.weeks(room.id, 'guest') : null }); });
    // The language swap: half the time in one language, half in the other; for both pages, kept by the room.
    socket.on('langswap:get', (msg, ack) => { const done = reply(ack); if (!seated()) return done({ ok: false }); done({ ok: true, swap: swapState(room) }); });
    socket.on('langswap:start', (msg, ack) => {
      const done = reply(ack); if (!seated() || !msg) return done({ ok: false });
      const each = [10, 15, 20].includes(Number(msg.minutes)) ? Number(msg.minutes) : 10;
      room.langSwap = { start: Date.now(), each: each * 60000, first: msg.first === 'en' ? 'en' : 'zh', by: role };
      clearTimeout(swapTimers.get(room.id)); swapTimers.set(room.id, setTimeout(() => endSwap(room, true), each * 2 * 60000));
      ws.to(room.id).emit('lang_swap', swapState(room)); done({ ok: true });
    });
    socket.on('langswap:stop', (msg, ack) => { const done = reply(ack); if (!seated() || !room.langSwap) return done({ ok: false }); endSwap(room, false); done({ ok: true }); });
    socket.on('learn:tones', (msg, ack) => { const done = reply(ack); if (!seated() || !learn || !msg) return done({ ok: false }); done({ ok: learn.recordTones(room.id, role, Number(msg.right), Number(msg.of)) }); learnTell(); });
    socket.on('learn:decide', (msg, ack) => { const done = reply(ack); if (!seated() || !learn || !msg) return done({ ok: false }); learn.decide(room.id, role, String(msg.id || ''), !!msg.accept); done({ ok: true, suggestions: learn.suggestions(room.id, role) }); learnTell(); });
    socket.on('learn:add', (msg, ack) => {
      const done = reply(ack); if (!seated() || !learn || !msg) return done({ ok: false });
      const me = learn.learner(room.id, role); if (!me) return done({ ok: false, error: 'no_learner' });
      const w = String(msg.w || '').trim().slice(0, 80); let m = String(msg.m || '').trim().slice(0, 200); let rd = '';
      if (me.target === 'zh' && /\p{Script=Han}/u.test(w)) { rd = require('./pinyin').toPinyin(w); if (!m && cedict && cedict.ready) { const e = cedict.lookup(w); if (e) m = e.defs[0]; } }
      if (me.target === 'en' && !m && cedict && cedict.ready) { const e = cedict.reverse(w); if (e) m = e.simp; }
      if (!w || !m) return done({ ok: false, error: 'need_meaning' });
      learn.addWord(room.id, role, { w, r: rd, m }); done({ ok: true }); learnTell();
    });
    // ---- Modes (spec 22.3, D-154) ---------------------------------------------
    // The host switches; the guest asks (or switches, with guestSwitchModes).
    const doSwitch = (mode) => {
      const r = rooms.setMode(room, mode);
      if (!r.ok || !r.changed) return r;
      ws.to(room.id).emit('mode', { mode: r.mode, from: r.from });
      // The mode's own title (or none), paused at its spot (D-170).
      const video = room.videoId ? describeTitle(room.videoId) : null;
      if (video && !video.pending) onVideoInUse(video.id);
      ws.to(room.id).emit('title', { video, state: r.state, subtitles: video ? trackList(video.id) : [], cause: 'mode' });
      return r;
    };
    socket.on('mode:set', (msg, ack) => {
      const done = reply(ack);
      if (!seated()) return done({ ok: false, error: 'not_joined' });
      if (role !== 'host' && !room.settings.guestSwitchModes) return done({ ok: false, error: 'ask_host' });
      const r = doSwitch(msg && msg.mode);
      done(r.ok ? { ok: true, mode: r.mode } : r);
    });
    socket.on('mode:request', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'guest') return done({ ok: false, error: 'not_allowed' });
      const mode = msg && msg.mode;
      if (!require('./rooms').MODES.includes(mode) || mode === room.mode) return done({ ok: false, error: 'bad_mode' });
      const now = Date.now();
      if (room.modeRequest && now - room.modeRequest.at < 30000) return done({ ok: false, error: 'pending' });
      if (room.lastModeRequestAt && now - room.lastModeRequestAt < 15000) return done({ ok: false, error: 'too_soon' });
      room.modeRequest = { mode, at: now };
      room.lastModeRequestAt = now;
      socket.to(room.id).emit('mode_request', { mode });
      done({ ok: true });
    });
    socket.on('mode:answer', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'host') return done({ ok: false, error: 'not_allowed' });
      const req = room.modeRequest;
      room.modeRequest = null;
      if (!req || Date.now() - req.at > 30000) return done({ ok: false, error: 'expired' });
      const accepted = !!(msg && msg.accept);
      if (accepted) doSwitch(req.mode);
      ws.to(room.id).emit('mode_answer', { mode: req.mode, accepted });
      done({ ok: true });
    });

    // Talk while watching (D-111): WebRTC signalling, relayed to the other
    // person in the room only. ring / accept / decline / offer / answer /
    // ice / hangup; small messages, rate-limited.
    // sc-*: the screen share's own direct connection (D-113), separate from calls.
    const RTC_TYPES = new Set(['ring', 'accept', 'decline', 'offer', 'answer', 'ice', 'hangup', 'media', 'sc-offer', 'sc-answer', 'sc-ice', 'sc-stop']);
    const rtcAllow = makeLimiter(120, 10000);
    socket.on('rtc', (msg) => {
      if (!seated() || !msg || !RTC_TYPES.has(msg.type) || !rtcAllow()) return;
      const out = { type: msg.type, from: role };
      if ((msg.type === 'offer' || msg.type === 'answer' || msg.type === 'sc-offer' || msg.type === 'sc-answer') && typeof msg.sdp === 'string' && msg.sdp.length < 20000) out.sdp = msg.sdp;
      else if ((msg.type === 'ice' || msg.type === 'sc-ice') && msg.candidate && typeof msg.candidate === 'object') {
        const c = msg.candidate;
        if (typeof c.candidate === 'string' && c.candidate.length < 1000) out.candidate = { candidate: c.candidate, sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 16) : null, sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null };
        else return;
      } else if (msg.type === 'ring' || msg.type === 'media') { out.video = !!msg.video; out.mic = msg.mic !== false; }
      else if (['offer', 'answer', 'sc-offer', 'sc-answer'].includes(msg.type)) return;
      socket.to(room.id).emit('rtc', out);
    });

    // Plan a time (D-107): the host sets when; both see it in their own time.
    socket.on('plan', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'host' || !plans) return done({ ok: false, error: 'not_allowed' });
      const at = msg && Number(msg.at);
      if (msg && msg.at === null) plans.set(room.id, null);
      else if (!Number.isFinite(at) || at < Date.now() - 60_000 || at > Date.now() + 60 * 24 * 3600 * 1000) return done({ ok: false, error: 'bad_time' });
      else plans.set(room.id, { at, note: typeof msg.note === 'string' ? msg.note.slice(0, 80) : '', by: 'host' });
      const plan = plans.get(room.id);
      ws.to(room.id).emit('plan', { plan });
      done({ ok: true, plan });
    });

    socket.on('settings', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || role !== 'host') return done({ ok: false, error: 'not_allowed' });
      const before = { ...room.settings };
      const settings = rooms.updateSettings(room, msg || {});
      done({ ok: true, settings });
      ws.to(room.id).emit('settings', settings);
      // Switching on "prepare the next episode" acts now, for what's playing (D-139).
      if (onSettingsChanged) { try { onSettingsChanged(room, before, settings); } catch { /* best effort */ } }
    });

    socket.on('profile', (msg, ack) => {
      const done = reply(ack);
      if (!seated()) return done({ ok: false, error: 'not_joined' });
      if (!allow.status()) return done({ ok: false, error: 'rate_limited' });
      // A name, a colour, or both (D-142).
      let r = null;
      if (msg && typeof msg.name === 'string') { r = rooms.setName(room, role, msg.name); if (!r.ok) return done(r); }
      if (msg && typeof msg.color === 'string') { r = rooms.setColor(room, role, msg.color); if (!r.ok) return done(r); }
      if (!r) return done({ ok: false, error: 'bad_profile' });
      done({ ok: true, profiles: r.profiles });
      socket.to(room.id).emit('profile', { profiles: r.profiles });
    });

    socket.on('media_token', (_msg, ack) => {
      const done = reply(ack);
      if (!seated() || !signer) return done({ ok: false });
      done({ ok: true, media: signer.issue(room.id, role) });
    });

    // Shared subtitle timing and removal (spec 9.5–9.6). Only the person who
    // added a track, or the host, may change it.
    socket.on('subtitle:timing', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !subtitles || !allow.control()) return done({ ok: false, error: 'not_allowed' });
      const entry = subtitles.find(msg && msg.trackId);
      if (!entry || entry.meta.videoId !== room.videoId) return done({ ok: false, error: 'not_found' });
      const r = subtitles.setTiming(msg.trackId, role, { offsetMs: msg.offsetMs, stretch: msg.stretch });
      if (!r.ok) return done(r);
      done({ ok: true, meta: r.meta });
      socket.to(room.id).emit('subtitle:timing', { trackId: r.meta.id, offsetMs: r.meta.offsetMs, stretch: r.meta.stretch, by: role });
    });

    socket.on('subtitle:remove', (msg, ack) => {
      const done = reply(ack);
      if (!seated() || !subtitles) return done({ ok: false, error: 'not_allowed' });
      const entry = subtitles.find(msg && msg.trackId);
      if (!entry || entry.meta.videoId !== room.videoId) return done({ ok: false, error: 'not_found' });
      const r = subtitles.remove(msg.trackId, role);
      if (!r.ok) return done(r);
      done({ ok: true });
      ws.to(room.id).emit('subtitles', { videoId: room.videoId, tracks: trackList(room.videoId) });
    });

    // Chat (spec 12.1–12.2). Relayed, never stored (D-07). A message may
    // carry a moment (the video position when it was sent), a reply quote,
    // or a voice clip uploaded over HTTP first.
    socket.on('chat', (msg, ack) => {
      const done = reply(ack);
      if (!seated()) return done({ ok: false, error: 'not_joined' });
      if (!allow.chat()) return done({ ok: false, error: 'rate_limited' });
      const m = msg || {};
      const message = { id: crypto.randomBytes(6).toString('base64url'), role, kind: 'text', at: Date.now() };
      if (m.kind === 'photo') {
        const pic = photos && photos.get(m.mediaId);
        if (!pic || pic.roomId !== room.id || pic.by !== role) return done({ ok: false, error: 'no_photo' });
        message.kind = 'photo';
        message.mediaId = pic.id;
        const dim = (x) => (Number.isInteger(x) && x > 0 && x <= 4000 ? x : null);
        message.width = dim(m.width);
        message.height = dim(m.height);
      } else if (m.kind === 'voice') {
        const clip = voice && voice.get(m.mediaId);
        if (!clip || clip.roomId !== room.id || clip.by !== role) return done({ ok: false, error: 'no_clip' });
        message.kind = 'voice';
        message.mediaId = clip.id;
        message.duration = clip.duration;
        if (clip.transcript) message.transcript = clip.transcript; // ready already (D-133)
      } else {
        const text = typeof m.text === 'string' ? m.text.trim().slice(0, CHAT_MAX_LENGTH) : '';
        if (!text) return done({ ok: false, error: 'empty' });
        message.text = text;
        // Its language, from the text itself (D-174): not who sent it.
        message.lang = detectLang(text);
      }
      if (m.mediaPos && typeof m.mediaPos === 'object' && room.videoId && m.mediaPos.titleKey === room.videoId
          && typeof m.mediaPos.position === 'number' && Number.isFinite(m.mediaPos.position) && m.mediaPos.position >= 0 && m.mediaPos.position < 1e6) {
        message.mediaPos = { titleKey: room.videoId, position: Math.round(m.mediaPos.position * 10) / 10 };
      }
      if (m.replyTo && typeof m.replyTo === 'object' && typeof m.replyTo.id === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(m.replyTo.id)) {
        message.replyTo = {
          id: m.replyTo.id,
          role: m.replyTo.role === 'host' ? 'host' : 'guest',
          kind: ['photo', 'voice'].includes(m.replyTo.kind) ? m.replyTo.kind : 'text',
          text: typeof m.replyTo.text === 'string' ? Array.from(m.replyTo.text).slice(0, 80).join('') : '',
        };
      }
      rooms.touch(room);
      done({ ok: true, id: message.id, at: message.at, mediaPos: message.mediaPos || null, lang: message.lang || null });
      socket.to(room.id).emit('chat', message);
      if (message.kind === 'text') translateChat(room, message);
    });

    // "Seen" (spec 12.1): the other person's chat has been on screen since
    // this message arrived.
    socket.on('seen', (msg) => {
      if (!seated() || !allow.typing()) return;
      const upTo = msg && msg.upTo;
      if (typeof upTo !== 'string' || !/^[A-Za-z0-9_-]{1,16}$/.test(upTo)) return;
      socket.to(room.id).emit('seen', { role, upTo });
    });

    // The host's "next episode in 10 s" countdown, shown to the guest too.
    socket.on('upnext', (msg) => {
      if (!seated() || role !== 'host' || !allow.status()) return;
      if (msg && msg.state === 'start' && typeof msg.titleKey === 'string') {
        const v = describeFor(room, msg.titleKey);
        if (!v) return;
        socket.to(room.id).emit('upnext', { state: 'start', titleKey: v.id, title: v.title, seconds: Math.min(15, Math.max(1, Number(msg.seconds) || 10)) });
      } else {
        socket.to(room.id).emit('upnext', { state: 'cancel' });
      }
    });

    socket.on('typing', (isTyping) => {
      if (!seated() || !allow.typing()) return;
      socket.to(room.id).emit('typing', { role, typing: isTyping === true });
    });

    socket.on('react', (msg) => {
      if (!seated() || !allow.react()) return;
      const kind = msg && msg.kind;
      if (!['heart', 'laugh', 'wow', 'cry'].includes(kind)) return;
      socket.to(room.id).emit('react', { role, kind });
    });

    socket.on('disconnect', () => {
      if (!room) return;
      if (rooms.unseat(room, role, socket.id)) {
        presenceFor(room.id)[role] = null;
        socket.to(room.id).emit('peer', { role, connected: false });
      }
    });
  });

  // Backstop broadcast. Normal sync is event-driven (controls immediately,
  // host reports every couple of seconds); this only matters if a client
  // somehow missed an update.
  const backstop = setInterval(() => {
    for (const r of rooms.rooms.values()) {
      if (rooms.isEmpty(r)) continue;
      ws.to(r.id).emit('state', { ...rooms.snapshot(r), cause: 'backstop' });
    }
  }, safetyBroadcastMs);
  if (backstop.unref) backstop.unref();

  // Wait for each other (spec 8.12.1): hold the room while the guest buffers.
  const holdLoop = setInterval(() => {
    for (const r of rooms.rooms.values()) {
      if (rooms.isEmpty(r)) continue;
      const pres = presenceFor(r.id);
      const lead = startLeadMs(((pres.host && pres.host.rtt) || 300) + ((pres.guest && pres.guest.rtt) || 300));
      const change = rooms.evaluateHold(r, pres.guest, pres.guestBufferingSince || null, lead);
      if (change) ws.to(r.id).emit('state', { ...rooms.snapshot(r), cause: 'hold' });
    }
  }, 500);
  if (holdLoop.unref) holdLoop.unref();

  // ---- helpers shared by sockets and HTTP -------------------------------------
  function kick(socketId, reason) {
    const old = ws.sockets.get(socketId);
    if (!old) return;
    old.emit('kicked', { reason });
    // Let the notice arrive before the connection closes, so the old page
    // explains why instead of reconnecting and fighting for the seat.
    setTimeout(() => old.disconnect(true), 300);
  }

  function watchlistFor(r) {
    if (!watchlist) return [];
    return watchlist.list(r.id).map((w) => {
      const v = w.titleKey ? describeTitle(w.titleKey) : null;
      return { ...w, title: v ? v.title : null, poster: v ? v.poster || null : null, missing: !!(w.titleKey && !v) };
    });
  }
  function broadcastWatchlist(r) { ws.to(r.id).emit('watchlist', { items: watchlistFor(r) }); }

  function itemFromDescription(v) {
    return { id: v.id, title: v.title, poster: v.poster || null, year: v.year || null, runtimeSeconds: v.runtimeSeconds || null, kind: v.library ? 'library' : v.link ? 'link' : 'video', live: !!(v.link && v.link.live), series: v.series ? { title: v.series.title, episodeNumber: v.series.episodeNumber } : null };
  }
  function catalogItems(r) {
    const c = library.catalogFor(r.tenantId || null);
    const out = [];
    for (const it of c.library || []) out.push({ id: it.id, title: it.title, poster: it.poster || null, year: it.year || null, runtimeSeconds: it.runtimeSeconds || null, addedAt: it.addedAt || 0, kind: 'library', series: it.series || null });
    for (const l of c.links || []) out.push({ id: l.id, title: l.title, poster: null, kind: 'link', live: !!l.live, addedAt: l.addedAt || 0, runtimeSeconds: l.durationSeconds || null });
    for (const v of c.videos || []) out.push({ id: v.id, title: v.title, poster: null, kind: 'video', addedAt: 0 });
    for (const s of c.series || []) for (const ep of s.episodes) out.push({ id: ep.videoId, title: `${s.title} — ${ep.title}`, poster: null, kind: 'video', addedAt: 0, series: { title: s.title, episodeNumber: ep.episodeNumber } });
    return out;
  }
  function watchedItems(r) {
    if (!history) return [];
    return history.list(r.id, 100).map((h) => describeFor(r, h.titleKey)).filter((v) => v && !v.pending).map(itemFromDescription);
  }

  // Changes what a room plays — from the watch page or the start page.
  // ---- Chat translation (D-174): once, on the server, for the whole room ------
  // English into Chinese, Chinese into English, anything else into both; the
  // last few messages go with it as context (kept in memory only: chat
  // isn't stored).
  function translateChat(r, message) {
    r.chatContext = r.chatContext || [];
    const prof = rooms.profiles(r);
    const who = (role) => (prof[role] && prof[role].name) || (role === 'host' ? 'Host' : 'Guest');
    const context = r.chatContext.slice(-6);
    r.chatContext.push({ who: who(message.role), text: message.text });
    if (r.chatContext.length > 12) r.chatContext.splice(0, r.chatContext.length - 12);
    if (!chatTranslator || !message.lang) return;
    const targets = message.lang === 'zh' ? ['en'] : message.lang === 'en' ? ['zh'] : ['en', 'zh'];
    const names = [prof.host && prof.host.name, prof.guest && prof.guest.name].filter(Boolean);
    learnFromChat(r, message);
    for (const target of targets) {
      chatTranslator.translate(message.text, { source: message.lang, target, context, names, tenantId: r.tenantId })
        .then((res) => ws.to(r.id).emit('chat_translation', res ? { id: message.id, target, text: res.text, by: res.by } : { id: message.id, target, failed: true }))
        .catch(() => ws.to(r.id).emit('chat_translation', { id: message.id, target, failed: true }));
    }
  }

  // ---- Learn (D-201): their own words, from chats, games and places ------------------
  const STOP = new Set('the a an and or but if then so to of in on at for with from by is are was were be been am i you he she it we they me him her us them my your his its our their this that these those what who how why when where do does did have has had will would can could should not no yes ok okay just very really too also here there now then hi hey lol haha yeah'.split(' '));
  function learnSuggest(r, items) {
    if (!learn) return;
    let n = 0; for (const role of ['host', 'guest']) n += learn.suggest(r.id, role, items);
    if (n) for (const role of ['host', 'guest']) ws.to(`${r.id}:${role}`).emit('learn_suggestions', { list: learn.suggestions(r.id, role) });
  }
  // The language swap's state, and its end (minutes kept for both learners' progress) (D-204).
  // Its timers here, not on the room (a timer can't be serialised).
  const swapTimers = new Map();
  function swapState(r) { return r.langSwap ? { ...r.langSwap, now: Date.now() } : null; }
  function endSwap(r, finished) {
    if (!r.langSwap) return;
    const mins = Math.min(r.langSwap.each * 2, Date.now() - r.langSwap.start) / 60000;
    if (learn) for (const role of ['host', 'guest']) if (learn.learner(r.id, role)) learn.recordSwap(r.id, role, mins);
    clearTimeout(swapTimers.get(r.id)); swapTimers.delete(r.id); r.langSwap = null;
    ws.to(r.id).emit('lang_swap', null); ws.to(r.id).emit('lang_swap_end', { finished, minutes: Math.round(mins) });
  }
  function learnFromChat(r, message) {
    if (!learn || !cedict || !message || !message.text) return;
    if (!cedict.ready) { cedict.load(); return; }
    const text = String(message.text).slice(0, 400); const items = [];
    if (/\p{Script=Han}/u.test(text)) {
      for (const w of cedict.segment(text)) { if ([...w].length < 2) continue; const e = cedict.lookup(w); if (e) items.push({ w, r: e.py, m: e.defs[0], lang: 'zh', src: 'chat', ex: text }); if (items.length >= 5) break; }
    } else {
      for (const raw of text.toLowerCase().match(/[a-z][a-z']{2,}/g) || []) { if (STOP.has(raw)) continue; const e = cedict.reverse(raw); if (e) items.push({ w: raw, m: e.simp, lang: 'en', src: 'chat', ex: text }); if (items.length >= 5) break; }
    }
    if (items.length) learnSuggest(r, items);
  }

  // Play (D-193): the engine, its views sent to each seat, its deadlines kept.
  // A finished drawing's word: a suggestion for each learner (it has both languages) (D-201).
  const playStore = musicLog ? Object.assign(Object.create(musicLog), { playSave(roomId, kind, it) { musicLog.playSave(roomId, kind, it); const r = rooms.rooms.get(roomId); if (r && it && it.word && it.word.en && it.word.zh) learnSuggest(r, [{ w: it.word.zh, r: require('./pinyin').toPinyin(it.word.zh), m: it.word.en, lang: 'zh', src: 'draw' }, { w: it.word.en, m: it.word.zh, lang: 'en', src: 'draw' }]); } }) : null;
  const playEngine = playGames ? new (require('./play/engine').PlayEngine)({ games: playGames, store: playStore, onChange: (r) => { rooms._markDirty(r); sendPlay(r); } }) : null;
  function sendPlay(r) {
    if (!playEngine) return;
    // To each seat's own room (works with any socket layer; a socket id as a room didn't with the in-project one).
    for (const seat of ['host', 'guest']) if (r.seats && r.seats[seat]) ws.to(`${r.id}:${seat}`).emit('play_state', playEngine.view(r, seat));
  }
  // Deadlines; a live clock waits while the player to move isn't here (D-195).
  const playTicker = playEngine ? setInterval(() => { for (const r of rooms.rooms.values()) if (r.mode === 'play' || (r.modeState && r.modeState.play && r.modeState.play.extra && r.modeState.play.extra.game)) playEngine.tick(r, { present: (role) => !!(r.seats && r.seats[role]) }); }, 500) : null;
  // The Daily Question (D-195): answers kept back until both are in; translated at the reveal.
  const daily = musicLog && musicLog._get ? new (require('./play/daily').Daily)({ store: musicLog, translate: chatTranslator ? (text, o) => chatTranslator.translate(text, o) : null }) : null;
  if (daily) daily.onTranslated = (roomId) => { ws.to(`${roomId}:host`).emit('play_daily', daily.view(roomId, 'host')); ws.to(`${roomId}:guest`).emit('play_daily', daily.view(roomId, 'guest')); };
  if (playTicker && playTicker.unref) playTicker.unref();

  function setTitle(r, titleKey, { resume = true, startNow = false, resumeAt: forcedAt = null } = {}) {
    let video = null;
    if (titleKey) {
      video = describeFor(r, titleKey);
      if (!video) return { ok: false, error: 'unknown_video_id' };
    }
    const live = !!(video && video.link && video.link.live);
    const resumeAt = Number.isFinite(forcedAt) ? forcedAt : video && resume && history && !live ? history.resumePosition(r.id, video.id) : 0;
    const state = rooms.switchVideo(r, video ? video.id : null, { resumeAt });
    if (video && !video.pending) onVideoInUse(video.id);
    // "Play now" on a title that isn't ready yet: remembered, and it starts
    // by itself once ready (it used to wait paused, reported) (D-167).
    r.startWhenReady = video && video.pending && startNow ? video.id : null;
    const payload = { video, state, subtitles: video ? trackList(video.id) : [], startNow: !!startNow, resumed: resumeAt > 0 };
    ws.to(r.id).emit('title', payload);
    if (video) ws.to(r.id).emit('episode', { video, state, subtitles: payload.subtitles });
    return { ok: true, resumedAt: resumeAt };
  }

  return {
    setTitle,
    presence: (roomId) => presence.get(roomId) || null,
    lastGuestJoin: () => lastGuestJoin,
    durationOf: (key) => durations.get(key) || null,
    // The host replaced the guest link: whoever holds the old one is told so.
    guestLinkReset(r) {
      const sid = r.seats.guest;
      if (!sid) return;
      r.seats.guest = null;
      presenceFor(r.id).guest = null;
      ws.to(r.id).emit('peer', { role: 'guest', connected: false });
      kick(sid, 'link-reset');
    },
    // A YouTube title became playable (its first segments exist), D-159.
    titleRefreshed(videoId) {
      for (const r of rooms.withVideo(videoId)) {
        if (rooms.isEmpty(r)) continue;
        const video = describeTitle(videoId);
        if (!video || video.pending) continue;
        const startNow = r.startWhenReady === videoId;
        r.startWhenReady = null;
        ws.to(r.id).emit('title', { video, state: rooms.snapshot(r), subtitles: trackList(videoId), available: true, startNow });
      }
    },
    watchlistChanged(roomId) { const r = rooms.get(roomId); if (r) broadcastWatchlist(r); },
    libraryChanged(roomId) { ws.to(roomId).emit('library_changed', {}); },
    subtitleJob(roomId, info) { ws.to(roomId).emit('subtitle_job', info); },
    voiceTranscript(roomId, info) { ws.to(roomId).emit('voice_transcript', info); },
    shareEnded(roomId, info) { ws.to(roomId).emit('share_ended', { reason: String(info.reason || ''), detail: String(info.detail || '').slice(0, 200) }); },
    // A pasted link was replaced: everyone watching it reloads at the same spot.
    jobProgress(videoId, info) {
      for (const r of rooms.withVideo(videoId)) ws.to(r.id).emit('job_progress', { videoId, ...info });
    },
    linkExpired(videoId, status) {
      for (const r of rooms.withVideo(videoId)) ws.to(r.id).emit('link_expired', { videoId, status });
    },
    reloadVideo(videoId) {
      for (const r of rooms.withVideo(videoId)) ws.to(r.id).emit('media_reload', { videoId });
    },
    subtitlesChangedFor(videoId) {
      for (const r of rooms.withVideo(videoId)) ws.to(r.id).emit('subtitles', { videoId, tracks: trackList(videoId) });
    },
    broadcastSubtitles(roomId, videoId) {
      ws.to(roomId).emit('subtitles', { videoId, tracks: trackList(videoId) });
    },
    // A diagnostics report arrived over HTTP; show it to the host live.
    notifyCheck(roomId, report) {
      ws.to(roomId).emit('check_report', report);
    },
    prunePresence() {
      for (const id of presence.keys()) if (!rooms.get(id)) presence.delete(id);
    },
  };
}

module.exports = { attachRealtime, CHAT_MAX_LENGTH };
