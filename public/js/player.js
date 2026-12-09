// public/js/player.js — the watch page.
//
// Sync model (see lib/rooms.js and js/sync-core.js for the details):
//   * The HOST is the single source of truth. Its player is never moved by
//     the sync system. It tells the server about every deliberate action
//     (play / pause / seek) and reports where it really is every couple of
//     seconds, so the shared timeline tracks reality — including when the
//     host is buffering.
//   * The GUEST follows: it estimates the server clock, works out where the
//     shared timeline is right now, and closes any gap — leaving tiny gaps
//     alone, nudging playback speed for small ones, and seeking (leading the
//     target by how long seeks take on this connection) for big ones.
//   * Changes this page makes to the <video> itself never get broadcast.
//     Only real user intent does: our own controls, keyboard shortcuts,
//     lock-screen/headset media keys, and — detected separately — the
//     browser's own native controls (e.g. iPhone full screen).
//
// No framework, no build step; plain scripts so it loads from anywhere.

(function () {
  'use strict';

  const { ClockSync, FollowController, expectedPosition, startLeadMs, clamp } = window.SyncCore;
  const Compat = window.Compat;
  const I18N = window.I18N;
  const t = I18N.t;
  const $ = (id) => document.getElementById(id);

  // --- Elements --------------------------------------------------------------
  const vid = $('video');
  const el = {
    app: $('app'), banner: $('browserBanner'), bannerText: $('browserBannerText'), bannerClose: $('browserBannerClose'),
    invite: $('inviteBtn'), lang: $('langToggle'), watch: $('watch'), player: $('player'),
    gesture: $('gestureLayer'), rippleL: $('rippleLeft'), rippleR: $('rippleRight'),
    osd: $('osd'), reactions: $('reactionLayer'), floatChat: $('floatChat'), unmute: $('unmutePill'),
    coverTitle: $('coverTitle'), coverSub: $('coverSub'), coverActions: $('coverActions'),
    start: $('startBtn'), startText: $('startBtnText'), startSub: $('startBtnSub'),
    controls: $('controls'), timeline: $('timeline'), tlBuffered: $('tlBuffered'), tlPlayed: $('tlPlayed'),
    tlPeer: $('tlPeer'), tlThumb: $('tlThumb'), tlTip: $('tlTip'),
    play: $('playBtn'), back10: $('back10Btn'), fwd10: $('fwd10Btn'), next: $('nextBtn'),
    mute: $('muteBtn'), vol: $('volSlider'), timeCur: $('timeCur'), timeDur: $('timeDur'),
    syncChip: $('syncChip'), syncChipText: $('syncChipText'), react: $('reactBtn'), cc: $('ccBtn'),
    chatToggle: $('chatToggleBtn'), chatBadge: $('chatBadge'), theater: $('theaterBtn'), fs: $('fsBtn'),
    menu: $('variantMenu'), menuItems: $('variantMenuItems'), picker: $('reactionPicker'),
    drawer: $('chatDrawer'), drawerClose: $('drawerClose'), drawerSlot: $('drawerSlot'),
    title: $('videoTitle'), sub: $('videoSub'), orbs: $('orbs'), who: $('togetherWho'), whoState: $('togetherState'),
    chips: $('variantChips'), guestControlRow: $('guestControlRow'), guestControl: $('guestControlToggle'),
    tabChat: $('tabChat'), tabChatBadge: $('tabChatBadge'), tabNext: $('tabNext'), tabNextBadge: $('tabNextBadge'), tabLibrary: $('tabLibrary'),
    chatPanel: $('chatPanel'), chatHome: $('chatHome'), chatScroll: $('chatScroll'), chatEmpty: $('chatEmpty'),
    chatList: $('chatList'), typing: $('typing'), chatForm: $('chatForm'), chatInput: $('chatInput'), send: $('sendBtn'),
    quickReact: $('quickReact'), episodeList: $('episodeList'),
    nextPanel: $('nextPanel'), libraryPanel: $('libraryPanel'), episodesBlock: $('episodesBlock'),
    watchList: $('watchList'), watchEmpty: $('watchEmpty'), requestForm: $('requestForm'), requestInput: $('requestInput'),
    libSearch: $('libSearch'), libState: $('libState'), libContinue: $('libContinue'), libContinueBlock: $('libContinueBlock'),
    libList: $('libList'), libAllBlock: $('libAllBlock'), libAllHeading: $('libAllHeading'),
    upnext: $('upnextCard'), upnextText: $('upnextText'), upnextTitle: $('upnextTitle'),
  };

  // --- Room link -------------------------------------------------------------
  const params = new URLSearchParams(location.search);
  const roomId = (params.get('room') || '').toUpperCase();
  const role = params.get('role') === 'host' ? 'host' : 'guest';
  const otherRole = role === 'host' ? 'guest' : 'host';
  const token = params.get('token') || '';

  I18N.init(role === 'guest' ? 'zh' : 'en');
  document.body.classList.add(role === 'host' ? 'is-host' : 'is-guest');

  const prefs = {
    get(k, d) { const v = I18N.storageGet(`bs.${k}`); if (v === null) return d; try { return JSON.parse(v); } catch { return d; } },
    set(k, v) { I18N.storageSet(`bs.${k}`, JSON.stringify(v)); },
  };

  // --- State -----------------------------------------------------------------
  // A monotonic local clock: Date.now() can jump when the OS adjusts time.
  const localClock = () => performance.timeOrigin + performance.now();
  const clock = new ClockSync({ now: localClock });
  // Sync style (D-97, D-98). Gentle where a speed change hitches the
  // picture; precise where it doesn't. Decided in this order:
  //  1. the guest's own choice (Settings → Sync style);
  //  2. learned on this device: the picture froze right after our speed
  //     changes, twice (remembered for this browser);
  //  3. known kinds: Safari anywhere (Mac, iPhone, iPad — including iPads
  //     that say they're Macs), every Android browser (Chrome, Samsung,
  //     Firefox, Huawei, WeChat, UC, Quark…), HarmonyOS, any touch screen;
  //  4. otherwise precise (desktop Chrome, Edge, Firefox handle it well).
  const pitchPreserved = (() => { const v = document.createElement('video'); return 'preservesPitch' in v || 'webkitPreservesPitch' in v || 'mozPreservesPitch' in v; })();
  function syncAutoReason() {
    if (prefs.get('syncLearnedGentle', false) === true) return 'learned';
    return Compat ? Compat.gentleSyncReason(navigator.userAgent, { maxTouchPoints: navigator.maxTouchPoints, coarsePointer: window.matchMedia('(pointer: coarse)').matches }) : null;
  }
  function syncModeNow() {
    const choice = prefs.get('syncMode', 'auto');
    if (choice === 'smooth') return { gentle: true, reason: 'your choice' };
    if (choice === 'precise') return { gentle: false, reason: 'your choice' };
    const r = syncAutoReason();
    return { gentle: !!r, reason: r ? { learned: 'learned on this device', safari: 'Safari', mobile: 'phone or tablet browser', touch: 'touch screen' }[r] : 'desktop browser' };
  }
  let syncMode = syncModeNow();
  const follow = new FollowController({ gentle: syncMode.gentle, pitchPreserved });
  // Learned earlier on this device: speed changes freeze the picture (D-114).
  const noSpeedHere = () => (follow.rateIneffective || 0) >= 2;
  if (prefs.get('syncNoSpeed', false) === true && syncMode.gentle) follow.rateIneffective = 2;
  function applySyncMode() {
    syncMode = syncModeNow();
    follow.setGentle(syncMode.gentle);
    renderSyncChips();
  }

  let socket = null;
  let joinedOnce = false;
  let fatal = false;
  let guestUrl = null;

  let currentVideo = null;   // { id, title, variants, series }
  let variant = null;
  let shared = null;         // last known room state { position, playing, stalled, updatedAt, seq, by }
  let settings = { guestControl: false, autoplayNext: true, guestBrowsesLibrary: false };
  let watchItems = [];       // the room's watchlist (spec 13.4)
  let titleMissing = false;  // the room's title was deleted from the library
  let autoStart = null;      // { at } — start playing once both are loaded ("Watch together now")
  let peer = { connected: false, status: null };
  let call = null;          // talk while watching (D-111)
  let prepState = null;     // a smooth copy being made for this title (D-138)
  let modes = null;         // the room's modes (D-154)
  let musicUI = null;       // Music's screen (D-171)
  let karaokeUI = null;     // singing in Karaoke (D-184)
  let playUI = null;        // Play's games (D-193)
  let exploreUI = null;     // Explore's map (D-197)
  let learnUI = null;       // Learn (D-201)
  let langSwap = null;      // the language swap (D-204)
  let karaokeKeyLoaded = 0; // the key of the karaoke track loaded (D-190)
  let prepFor = null;
  const earlyTranscripts = new Map(); // voice transcripts that arrived before their message (D-133)
  function showTranscript(tx, m) {
    const mine = !!tx.closest('.mine');
    tx.textContent = '';
    const main = document.createElement('p'); main.className = 'vt-main';
    main.textContent = mine || !m.translated ? m.text : m.translated;
    tx.appendChild(main);
    if (!mine && m.translated && m.translated !== m.text) {
      const orig = document.createElement('p'); orig.className = 'vt-orig'; orig.textContent = m.text;
      tx.appendChild(orig);
    }
    tx.hidden = false;
  }
  const wideLayout = window.matchMedia('(min-width: 821px)');
  function placeCallStrip() {
    const bar = $('callBar');
    if (!bar) return;
    if (wideLayout.matches) { const side = $('side'); if (bar.parentElement !== side) side.insertBefore(bar, side.firstChild); }
    else { const row = document.querySelector('#details .info-row'); if (row && bar.previousElementSibling !== row) row.after(bar); }
  }
  wideLayout.addEventListener('change', placeCallStrip);
  let rtcScreen = null;     // the host's screen over a direct connection (D-113)
  // An image subtitle drawn into this viewer's picture (D-130); per title.
  let burnIndex = null; let burnFor = null;
  function chooseBurn(index) {
    if (!currentVideo) return;
    const ok = index === null || (currentVideo.imageSubtitles || []).some((x) => x.index === index);
    if (!ok || (burnIndex === index && burnFor === currentVideo.id)) return;
    burnIndex = index; burnFor = currentVideo.id;
    if (loaded || variant) warmThenReload();
  }
  let callVolume = null;    // the film's volume before a call ducked it
  let profiles = { host: { name: '' }, guest: { name: '' } };
  let mediaToken = '';       // signed token appended to every media URL (spec 16.3)
  let lastCheck = null;      // host: latest diagnostics report from /check
  let subs = null;           // subtitle UI (js/subtitles.js), created at boot
  let explainUI = null;      // "Explain this line" (js/explain.js)
  let engineName = 'mp4';    // which playback engine is in use (7.3)
  let connectFailures = 0;
  let unreachableShown = false;
  // Adaptive quality for library streams (spec 7.8, js/quality-core.js).
  const QC = window.QualityCore || null;
  const localViewer = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  let maxKbps = role === 'host' ? 20000 : 4500;
  let qLadder = null;
  let qCtrl = null;
  let qLevel = null;          // ladder index of the stream in use
  let qSavedAt = 0;
  // Mute state: the person's own choice this visit, and whether the browser
  // forced a muted start (D-83).
  let sessionMuted = false;
  let autoMuted = false;
  const qThroughput = QC ? new QC.Throughput() : null;
  const env = Compat ? Compat.parse(navigator.userAgent) : {};
  const feat = Compat ? Compat.features(window) : {};

  // Host-only
  let hostSeq = 0;           // seq of the latest state the host has applied
  let hostIntent = false;    // does the host want to be playing?
  let hostTruth = null;      // host's own timeline (server time base) — used while its video is reloading
  let hostStalled = false;
  let hostStallTimer = null;
  let hostRealign = false;   // jump to hostTruth once playback actually starts
  let pendingStart = null;   // { startAt, timer } while waiting for a synchronized start (spec 8.12.2)
  let hostSeekStall = false; // the host's own seek is fetching video; resume with a synchronized start

  // Playback element bookkeeping
  let loaded = false;        // current source has metadata
  let switching = false;     // a source change is in flight
  let blocked = false;       // the browser wants a tap before it will play
  let playPending = false;
  let held = false;          // guest paused "for me only"
  let buffering = false;
  let ownSeek = null;        // { target, issuedAt, measure, landed, awaitPlaying }
  let ownUntil = 0;          // native play/pause/seek events before this time are ours
  let lastDrift = 0;
  let mediaErrorRetries = 0;
  let hasPlayedOnce = false; // browsers only allow a delayed play() after a first real one
  let takeover = false;      // the browser moved the video into its own player
  let guestStartTimer = null;
  let guestStartFor = null;

  // In Music the guest is an equal by default (D-171), as on the server.
  // In Music and Karaoke the guest is an equal by default (D-171, D-187: Karaoke was left out).
  const canControl = () => role === 'host' || settings.guestControl === true || (['music', 'karaoke'].includes(document.body.dataset.mode) && settings.musicGuestEqual !== false);
  // Live streams (spec 8.10): the shared timeline is wall-clock seconds.
  // liveZero is the wall-clock time of this player's local time 0 — from the
  // stream's own date stamps when it has them (exact), otherwise by taking
  // the live edge as "now" on the server clock (both viewers then hold the
  // same distance from the edge).
  let liveZero = null;
  let liveZeroExact = false;
  const isLive = () => !!(currentVideo && currentVideo.link && currentVideo.link.live);
  const isRadio = () => !!(currentVideo && currentVideo.radio);
  // The host's screen share (spec 11): the guest just plays it live at a
  // small fixed delay; there is no shared timeline to follow.
  const isScreen = () => !!(currentVideo && currentVideo.screen);
  const offset = () => (isLive() ? (liveZero !== null ? -liveZero : 0)
    : (variant && Number.isFinite(variant.offsetSeconds) ? variant.offsetSeconds : 0));
  const toCanonical = (local) => local - offset();
  const toLocal = (canon) => canon + offset();
  const canonicalNow = () => toCanonical(vid.currentTime || 0);
  const durationCanonical = () => (Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration - offset() : NaN);
  const sharedExpected = () => expectedPosition(shared, clock.serverNow(), durationCanonical());
  const hostExpected = () => expectedPosition(hostTruth, clock.serverNow(), durationCanonical());
  // Display names, editable by each person (spec 13.2); role words as fallback.
  const nameOf = (r) => (profiles[r] && profiles[r].name) || t(`role_${r}`);

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  // ===========================================================================
  // Low-level playback (never broadcast anything)
  // ===========================================================================

  function markOwn(ms = 1500) { ownUntil = Math.max(ownUntil, performance.now() + ms); }

  function seekToCanonical(pos, { measure = false, buffered = false } = {}) {
    let target = Math.max(0, toLocal(pos));
    if (Number.isFinite(vid.duration)) target = Math.min(target, Math.max(0, vid.duration - 0.1));
    // Live: only what's still in the stream's rewind window is reachable.
    if (isLive() && vid.seekable.length) target = clamp(target, vid.seekable.start(0), Math.max(vid.seekable.start(0), vid.seekable.end(vid.seekable.length - 1) - 1));
    ownSeek = { target, issuedAt: performance.now(), measure, buffered, landed: false, awaitPlaying: false };
    markOwn(2000);
    try { vid.currentTime = target; } catch { ownSeek = null; }
  }

  function pauseLocal() {
    if (vid.paused) return;
    markOwn();
    vid.pause();
  }

  function setRate(r) {
    if (Math.abs(vid.playbackRate - r) <= 0.004) return;
    vid.preservesPitch = true; vid.webkitPreservesPitch = true; vid.mozPreservesPitch = true;
    vid.playbackRate = r;
    lastOwnRateAt = performance.now();
    // An engine that rejects speeds outright: the controller switches to
    // small jumps for this session (D-98).
    if (r !== 1 && Math.abs(vid.playbackRate - r) > 0.004) follow.rateIneffective = 2;
  }
  let lastOwnRateAt = -Infinity;

  // Tries to play; if the browser insists on a tap, first tries muted
  // playback (allowed nearly everywhere) so the guest still starts in sync,
  // and only shows the big "tap to start" button if even that is refused.
  async function playLocal({ gesture = false } = {}) {
    if (!vid.paused || playPending) return;
    if (blocked && !gesture) return;
    playPending = true;
    markOwn(3000);
    try {
      await vid.play();
      setBlocked(false);
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        if (!vid.muted) {
          vid.muted = true;
          try {
            markOwn(3000);
            await vid.play();
            // Muted only because the browser insisted: the first tap or key
            // press anywhere turns the sound on (D-83).
            autoMuted = true;
            el.unmute.hidden = false;
            setBlocked(false);
          } catch {
            vid.muted = sessionMuted;
            setBlocked(true);
          }
        } else {
          setBlocked(true);
        }
      }
      // AbortError & co. are transient (interrupted by a seek or source
      // change); the follow loop simply tries again.
    } finally {
      playPending = false;
      renderPlayButton();
    }
  }

  function setBlocked(b) {
    if (blocked === b) return;
    blocked = b;
    el.start.hidden = !b;
    if (b) {
      el.startText.textContent = role === 'guest' ? t('tapToWatch') : t('tapToResume');
      el.startSub.textContent = role === 'guest' ? t('tapToWatchSub', nameOf('host').toLowerCase()) : '';
      showControls();
    }
    sendStatus(true);
  }

  function unmuteFromGesture() {
    vid.muted = false;
    sessionMuted = false;
    autoMuted = false;
    el.unmute.hidden = true;
    renderVolume();
  }
  // The browser made us start muted: any real interaction with the page
  // brings the sound back (YouTube does the same).
  for (const ev of ['pointerdown', 'keydown', 'touchend']) {
    document.addEventListener(ev, () => { if (autoMuted && !vid.paused) unmuteFromGesture(); }, { capture: true, passive: true });
  }

  function isBufferedAt(localTime) {
    const b = vid.buffered;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= localTime && b.end(i) - 0.5 >= localTime) return true;
    return false;
  }

  function bufferedAhead() {
    const tNow = vid.currentTime;
    const b = vid.buffered;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) <= tNow + 0.25 && b.end(i) >= tNow) return b.end(i) - tNow;
    }
    return 0;
  }

  function setBuffering(b) {
    buffering = b;
    el.player.classList.toggle('buffering', b && !blocked);
  }

  // ===========================================================================
  // Sources: variants (subtitle/audio versions) and episodes
  // ===========================================================================

  function variantUrl(v, startLocal) {
    const link = currentVideo.link;
    const tq = mediaToken ? `?t=${encodeURIComponent(mediaToken)}` : '';
    // The master playlist carries the stream's codecs and size, which some
    // phone browsers need before they'll play a live stream (D-72).
    if (currentVideo.screen) return `/live/${encodeURIComponent(currentVideo.screen.id)}/master.m3u8${tq}`;
    // An upload (RFC 0001): its HLS package, or the file itself when it plays as
    // it is, from CloudFront; the signed cookies open both.
    if (currentVideo.hls) return currentVideo.hls;
    if (currentVideo.file) return currentVideo.file;
    if (link && link.kind === 'hls') return `/link/${encodeURIComponent(currentVideo.id)}/index.m3u8${tq}`;
    if (link) return startLocal > 0.5 ? `/link/${encodeURIComponent(currentVideo.id)}/media${tq}#t=${startLocal.toFixed(2)}` : `/link/${encodeURIComponent(currentVideo.id)}/media${tq}`;
    return currentVideo.hls || '';
  }

  function loadVariant(v, startCanonical) {
    variant = v;
    loaded = false;
    switching = true;
    ownSeek = null;
    setRate(1);
    setBuffering(true);
    markOwn(4000);
    const startLocal = Math.max(0, toLocal(startCanonical || 0));
    destroyHls();
    liveZero = null;
    liveZeroExact = false;
    el.player.dataset.live = isLive() ? 'true' : 'false';
    sourceChangedAt = performance.now();
    hlsMediaRecoveries = 0;
    if (currentVideo && burnFor !== currentVideo.id) { burnIndex = null; burnFor = currentVideo.id; }
    loadSegments();
    if (currentVideo && prepFor !== currentVideo.id) { prepFor = currentVideo.id; prepState = null; }
    renderPrepare();
    if (!currentVideo || !currentVideo.audioTracks) hlsAudio = [];
    setTimeout(renderAudio, 0);
    if (!isScreen()) { screenRetries = 0; clearTimeout(screenRetryTimer); screenRetryTimer = null; }
    document.body.classList.toggle('screen-mode', isScreen());
    if (vid.srcObject && !(isScreen() && (share || rtcScreen))) { vid.srcObject = null; vid.muted = sessionMuted; }
    // The guest: the direct picture when there is one (well under a second behind).
    if (isScreen() && role === 'guest' && rtcScreen) {
      destroyHls();
      engineName = 'webrtc';
      vid.removeAttribute('src');
      vid.srcObject = rtcScreen;
      vid.muted = sessionMuted;
      vid.play().catch(() => {});
      return;
    }
    if (isScreen() && role === 'host' && share && share.stream) {
      // The host sees its own screen live, not the delayed stream.
      engineName = 'capture';
      vid.removeAttribute('src');
      vid.srcObject = share.stream;
      vid.muted = true; // no echo of the shared tab's sound
      vid.play().catch(() => {});
      renderVariants();
      return;
    }
    const url = variantUrl(v, startLocal);
    if (currentVideo.hls) {
      // The cookies first (they last 6 hours; renewed well before).
      if (mediaAccessFresh()) loadHls(url, startLocal);
      else ensureMediaAccess().finally(() => { if (currentVideo && currentVideo.hls === url) loadHls(url, startLocal); });
    } else if (currentVideo.file) {
      // Plays as it is (an MP4 or WebM upload): the browser's own player, after the cookies.
      engineName = 'mp4';
      const go = () => { if (currentVideo && currentVideo.file === url) { vid.src = url; vid.load(); } };
      if (mediaAccessFresh()) go(); else ensureMediaAccess().finally(go);
    } else if (currentVideo.screen || (currentVideo.link && currentVideo.link.kind === 'hls')) {
      loadHls(url, startLocal);
    } else {
      engineName = 'mp4';
      vid.src = url;
      vid.load();
    }
    renderVariants();
    renderQuality();
  }

  // A pasted link stopped working (expired token, removed stream).
  // The owner's sign-in from the start page (public/js/auth.js, RFC 0001).
  function hostSession() { return window.BSAuth && window.BSAuth.signedIn() ? 'signed-in' : ''; }


  function linkFailed() {
    if (role !== 'host') {
      return showFatal(t('cantPlayTitle'), t('askHostForNewLink', nameOf('host')), [{ label: t('reload'), primary: true, onClick: () => location.reload() }], 'error');
    }
    showFatal(t('cantPlayTitle'), t('err_link_failed'), [
      { label: t('pasteNewLink'), primary: true, onClick: replaceLink },
      { label: t('reload'), onClick: () => location.reload() },
    ], 'error');
  }
  async function replaceLink() {
    const url = window.prompt(t('pasteNewLinkPrompt'));
    if (!url) return;
    const session = hostSession();
    try {
      const r = await fetch(`/api/links/${encodeURIComponent(currentVideo.id)}/replace`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token, ...(session ? { ...(window.BSAuth ? window.BSAuth.headers() : {}) } : {}) }, body: JSON.stringify({ url: url.trim() }) });
      const d = await r.json().catch(() => ({}));
      if (!d.ok) return osd(t('linkReplaceFailed'));
      // The server tells everyone in the room to reload (media_reload).
    } catch { osd(t('linkReplaceFailed')); }
  }

  // ---- HLS (spec 7.3): hls.js where the browser has MediaSource (Chrome,
  // Huawei ArkWeb, Xiaomi…), the browser's own HLS on iPhone; each falls
  // back to the other. hls.js is served from our own address, never a CDN.
  let hls = null;
  let hlsScript = null;
  function loadScript(src) {
    if (!hlsScript) {
      hlsScript = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = src;
        sc.onload = resolve;
        sc.onerror = () => { hlsScript = null; reject(new Error('load failed')); };
        document.head.appendChild(sc);
      });
    }
    return hlsScript;
  }
  function destroyHls() {
    if (hls) { try { hls.destroy(); } catch { /* ignore */ } hls = null; }
  }
  function nativeHls(url, startLocal) {
    engineName = 'native-hls';
    vid.src = url;
    vid.load();
    if (startLocal > 0.5) vid.addEventListener('loadedmetadata', () => { try { vid.currentTime = startLocal; } catch { /* ignore */ } }, { once: true });
  }
  async function loadHls(url, startLocal) {
    const pref = Compat ? Compat.preferredHlsEngine(env, feat) : 'hlsjs';
    if (pref === 'native' && feat.nativeHls) return nativeHls(url, startLocal);
    let ok = false;
    if (feat.mse || feat.mms) {
      try { await loadScript('/vendor/hls/hls.min.js'); ok = !!(window.Hls && window.Hls.isSupported()); } catch { ok = false; }
    }
    if (!ok) {
      if (feat.nativeHls) return nativeHls(url, startLocal);
      setBuffering(false);
      return showFatal(t('cantPlayTitle'), t('err_hls_unsupported'), [{ label: t('reload'), primary: true, onClick: () => location.reload() }], 'error');
    }
    engineName = feat.mse ? 'hls.js' : 'hls.js (managed)';
    const phoneBuffers = !!window.ManagedMediaSource || window.matchMedia('(pointer: coarse)').matches || !!(env.ios || env.android || env.harmony);
    // WebKit only uses Managed Media Source when AirPlay is turned off for the element.
    if (!feat.mse && feat.mms) vid.disableRemotePlayback = true;
    const Hls = window.Hls;
    let recoveries = 0;
    hls = new Hls({
      startPosition: startLocal > 0.5 ? startLocal : -1,
      // Phones (and Safari's Managed Media Source) get phone-sized buffers:
      // 60 s ahead plus 60 s behind at 1080p is well over 100 MB, and the
      // browser then evicts and the player refetches (D-99).
      maxBufferLength: phoneBuffers ? 30 : 60,
      maxMaxBufferLength: phoneBuffers ? 60 : 180,
      backBufferLength: phoneBuffers ? 15 : 60,
      // Gap handling stays at hls.js's defaults (as Jellyfin's own web player
      // uses). A larger hole allowance made the player visibly jump over up
      // to half a second (reported: "small skips") (D-88, replacing D-64's
      // hls.js tuning).
      startFragPrefetch: true,
      capLevelToPlayerSize: true,
      abrEwmaFastVoD: 4,
      abrEwmaSlowVoD: 15,
      fragLoadPolicy: { default: { maxTimeToFirstByteMs: 20000, maxLoadTimeMs: 60000, timeoutRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 16000 }, errorRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 16000 } } },
      lowLatencyMode: !!(currentVideo.link && currentVideo.link.live) && !currentVideo.screen && !currentVideo.radio,
      // A station: 8 s behind its live edge, where the shared moment is (D-179).
      // A station (D-186): well behind its live edge, with a long buffer: a
      // slow phone has room; the shared moment is now − 20 s.
      ...(currentVideo.radio ? { liveSyncDuration: 10, liveMaxLatencyDuration: 90, maxBufferLength: 20, maxMaxBufferLength: 40, maxLiveSyncPlaybackRate: 1 } : {}),
      // Close to live: 2 s behind, catching up gently (up to 10% faster) if
      // it falls further behind (D-94).
      ...(currentVideo.screen ? { liveSyncDuration: 2, liveMaxLatencyDuration: 5, maxLiveSyncPlaybackRate: 1.1, maxBufferLength: 6, manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 12000, maxLoadTimeMs: 20000, timeoutRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 4000 }, errorRetry: { maxNumRetry: 8, retryDelayMs: 1000, maxRetryDelayMs: 4000 } } } } : {}),
    });
    hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => {
      if (!isLive() || !data || !data.details) return;
      const f = data.details.fragments && data.details.fragments[0];
      if (f && f.programDateTime) {
        liveZero = f.programDateTime / 1000 - f.start;
        liveZeroExact = true;
      } else if (liveZero === null && Number.isFinite(data.details.edge) && clock.isReady()) {
        liveZero = clock.serverNow() / 1000 - data.details.edge;
      }
    });
    // Each downloaded segment is a throughput sample for the quality
    // controller. Time to first byte is left out: with live transcoding it
    // measures the encoder, not the connection.
    // hls.js picks the playlist's DEFAULT track itself once the stream starts,
    // after the handler below: the chosen one is applied again then (D-188).
    const enforceAudio = () => {
      if (!hls || !currentVideo || !(!currentVideo.audioTracks || usingPrepared()) || hlsAudio.length < 2) return;
      const want = chosenAudio();
      if (want !== null && hls.audioTrack !== want) hls.audioTrack = want;
    };
    hls.on(Hls.Events.MANIFEST_PARSED, () => setTimeout(enforceAudio, 0));
    let enforcedOnce = false;
    hls.on(Hls.Events.FRAG_BUFFERED, () => { if (!enforcedOnce) { enforcedOnce = true; enforceAudio(); } });
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => renderAudio());
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, data) => {
      const list = (data && data.audioTracks) || hls.audioTracks || [];
      hlsAudio = list.map((tr, i) => ({ index: i, lang: window.LangPrefs ? LangPrefs.normalize(tr.lang, tr.name) : (tr.lang || ''), label: tr.name || '', isDefault: !!tr.default }));
      if (currentVideo && (!currentVideo.audioTracks || usingPrepared()) && hlsAudio.length > 1) {
        const want = chosenAudio();
        if (want !== null && hls.audioTrack !== want) hls.audioTrack = want;
      }
      renderAudio();
      if (subs) subs.autoSelect();
    });
    hls.on(Hls.Events.FRAG_CHANGED, (_e, data) => {
      if (data && data.frag && Number.isFinite(data.frag.start)) { segmentEdges.push(data.frag.start); if (segmentEdges.length > 40) segmentEdges.shift(); }
    });
    hls.on(Hls.Events.FRAG_LOADED, (_e, data) => {
      const st = data && data.frag && data.frag.stats;
      if (!st || !qThroughput) return;
      const l = st.loading || {};
      qThroughput.add(st.loaded || st.total || 0, (l.end || 0) - (l.first > 0 ? l.first : (l.start || 0)));
    });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      // Non-fatal: hls.js nudged over a gap or stalled. Counted for the stats.
      if (!data.fatal) {
        if (data.details === 'bufferNudgeOnStall' || data.details === 'bufferSeekOverHole') skipTimes.push(performance.now());
        else if (data.details === 'bufferStalledError') stallTimes.push(performance.now());
        return;
      }
      // A screen share is live and may still be starting: keep trying.
      if (isScreen()) return screenRetry();
      if (recoveries++ >= 4) {
        destroyHls();
        if (feat.nativeHls) return nativeHls(url, canonicalNow());
        return linkFailed();
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
      else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      else { destroyHls(); if (feat.nativeHls) nativeHls(url, canonicalNow()); }
    });
    hls.loadSource(url);
    hls.attachMedia(vid);
  }

  // ---- Adaptive quality (spec 7.8) -------------------------------------------
  // The guest always; the host only when it isn't watching on the server's
  // own machine (there it gets the full-quality stream).
  function adaptiveActive() {
    // A smooth copy has its own qualities: hls.js switches between them (D-138).
    return !!(QC && qLadder && currentVideo && currentVideo.jellyfin && !currentVideo.pending && !usingPrepared() && !(role === 'host' && localViewer));
  }
  function setupQuality(kbps) {
    if (!QC) return;
    if (Number.isFinite(kbps) && kbps > 0) maxKbps = kbps;
    qLadder = QC.ladderFor(maxKbps, currentVideo && currentVideo.sourceHeight);
    if (qCtrl) { fitLadder(); return; }
    const choice = prefs.get('quality', 'auto');
    const fixedIdx = qLadder.findIndex((l) => l.id === choice);
    const start = fixedIdx >= 0 ? fixedIdx : QC.startLevel(qLadder, { throughputKbps: prefs.get('lastThroughputKbps', null), inChina: QC.inChinaTime() });
    qCtrl = new QC.Controller(qLadder, { level: start });
    if (fixedIdx >= 0) qCtrl.setFixed(fixedIdx, Date.now());
    qLevel = qCtrl.level;
  }
  // Switching quality or version (spec 8.8): hold the current picture on
  // screen until the new stream plays, instead of black and a spinner.
  let freezeTimer = null;
  function freezeFrame() {
    const c = $('freezeFrame');
    if (!vid.videoWidth || vid.readyState < 2) return;
    try {
      c.width = vid.videoWidth;
      c.height = vid.videoHeight;
      c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height);
      c.hidden = false;
    } catch { c.hidden = true; return; }
    clearTimeout(freezeTimer);
    freezeTimer = setTimeout(unfreezeFrame, 20000);
  }
  function unfreezeFrame() { clearTimeout(freezeTimer); $('freezeFrame').hidden = true; }

  // Connection probe (spec 20.0 idea 4): one 1.5 MB download right after
  // joining measures the real throughput. Video starts at once at the usual
  // level; if the probe shows the link can't carry it, Auto steps down
  // straight away instead of discovering it by buffering. Only downwards,
  // never over a quality chosen by hand.
  let probeDone = false;
  let probeBeforeStart = false;
  let probeStartedAt = 0;
  async function probeConnection() {
    if (probeDone || role !== 'guest' || !QC || !mediaToken) return;
    probeDone = true;
    probeStartedAt = performance.now();
    const bytes = 1536 * 1024;
    const t0 = performance.now();
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch(`/api/check/blob?bytes=${bytes}&t=${encodeURIComponent(mediaToken)}`, { cache: 'no-store', signal: ctl.signal });
      const buf = await r.arrayBuffer();
      clearTimeout(timer);
      const ms = performance.now() - t0;
      if (!r.ok || buf.byteLength < bytes / 2 || ms <= 0) return;
      const kbps = Math.round((buf.byteLength * 8) / ms);
      prefs.set('lastThroughputKbps', kbps);
      if (!qCtrl || qCtrl.fixed || qLevel === null || !adaptiveActive()) return;
      const fit = QC.startLevel(qLadder, { throughputKbps: kbps, inChina: false });
      // Down whenever the link can't carry it; up only near the start of
      // playback (a reload then costs nothing), so a fast link gets 1080p
      // within seconds instead of after a minute (reported: "I want 1080p").
      const early = performance.now() - probeStartedAt < 15000;
      // Before the first load: just set the level (nothing to switch yet).
      if (probeBeforeStart && !loaded) { if (fit !== qLevel) { qCtrl.level = fit; qLevel = fit; qCtrl.lastChangeAt = Date.now(); renderQuality(); } return; }
      if (fit < qLevel || (fit > qLevel && early)) { qCtrl.level = fit; qCtrl.lastChangeAt = Date.now(); switchQuality(fit, { auto: true }); }
    } catch { /* no probe: the normal controller still adapts */ }
  }

  // A new title may have a different source resolution: offer only what it has.
  function fitLadder() {
    if (!QC || !qCtrl) return;
    const prevLabel = qLevel !== null && qLadder[qLevel] ? qLadder[qLevel].label : null;
    qLadder = QC.ladderFor(maxKbps, currentVideo && currentVideo.sourceHeight);
    qCtrl.ladder = qLadder;
    let idx = prevLabel ? qLadder.findIndex((l) => l.label === prevLabel) : -1;
    if (idx < 0) idx = Math.min(qCtrl.level, qLadder.length - 1);
    qCtrl.level = idx;
    qLevel = idx;
  }

  // Seamless switches (spec 8.8, D-109): the new stream is started and its
  // first segments fetched while the old one keeps playing; then the switch
  // loads the same (warmed) stream, whose segments are already in the
  // browser's cache. Only the latest request counts; at most ~8 s of warming.
  let warmToken = 0;
  let commitNext = false;
  async function warmThenReload() {
    if (!(currentVideo && currentVideo.jellyfin && hls)) return reloadHere();
    const my = ++warmToken;
    const base = variantUrl(variant, 0);
    const deadline = performance.now() + 8000;
    const get = async (u) => { if (performance.now() > deadline || my !== warmToken) throw new Error('late'); const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); return r; };
    try {
      const master = await (await get(`${base}&warm=1`)).text();
      const mediaUri = master.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
      const mediaUrl = new URL(mediaUri, new URL(base, location.href)).toString();
      const media = await (await get(mediaUrl)).text();
      const at = (vid.currentTime || 0) + 4; // where playback will be by the switch
      let t = 0; let dur = 0; let mapUri = null; const segs = [];
      for (const raw of media.split('\n')) {
        const l = raw.trim();
        const m = /^#EXT-X-MAP:.*URI="([^"]+)"/.exec(l);
        if (m) mapUri = m[1];
        else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
        else if (l && !l.startsWith('#')) { segs.push({ start: t, uri: l }); t += dur; }
      }
      let i = segs.findIndex((sg, k) => sg.start <= at && (k === segs.length - 1 || segs[k + 1].start > at));
      if (i < 0) i = 0;
      const abs = (u) => new URL(u, mediaUrl).toString();
      if (mapUri) await (await get(abs(mapUri))).arrayBuffer();
      for (const sg of segs.slice(i, i + 2)) await (await get(abs(sg.uri))).arrayBuffer();
    } catch { /* warming is a bonus: the switch happens anyway */ }
    if (my !== warmToken) return;
    commitNext = true;
    reloadHere();
  }

  // A switch that doesn't come back (D-188): after 12 s a fresh stream (no
  // warm-up); after 12 more, the last track again, said; never buffering
  // forever until a refresh (reported).
  let switchTimer = 0;
  function switchWatch(previousAudio) {
    clearTimeout(switchTimer);
    const id = currentVideo && currentVideo.id;
    const playingAgain = () => vid.readyState >= 3 && (!hostIntentOrShared() || !vid.paused);
    switchTimer = setTimeout(() => {
      if (!currentVideo || currentVideo.id !== id || playingAgain()) return;
      warmToken++; commitNext = false; reloadHere(); // a fresh stream
      switchTimer = setTimeout(() => {
        if (!currentVideo || currentVideo.id !== id || playingAgain()) return;
        if (previousAudio !== null && previousAudio !== undefined) prefs.set(audioKey(), previousAudio);
        osd(t('audioSwitchFailed'));
        renderAudio(); reloadHere();
      }, 12000);
    }, 12000);
  }
  const hostIntentOrShared = () => (role === 'host' ? hostIntent : !!(shared && shared.playing));

  // Reload the same title here, at the current spot (quality or track change).
  function reloadHere() {
    freezeFrame();
    if (role === 'guest') reloadSettle = 'armed';
    // The guest waits while the host's stream is replaced (it went on alone,
    // reported): the browser sends no "waiting" for a replaced stream.
    if (role === 'host' && hostIntent) { clearTimeout(hostStallTimer); hostStallTimer = setTimeout(() => { if (vid.readyState < 3 || vid.paused) { hostStalled = true; hostReport(); } }, 1200); }
    let start;
    if (role === 'host') {
      hostTruth = { position: loaded ? canonicalNow() : hostExpected(), playing: hostIntent, stalled: false, updatedAt: clock.serverNow() };
      start = hostTruth.position;
    } else {
      start = shared ? sharedExpected() + (shared.playing ? follow.seekCost : 0) : 0;
    }
    loadVariant(variant, start);
  }
  function switchQuality(idx, { auto }) {
    if (idx === qLevel || !qLadder[idx]) return;
    const lower = qLevel !== null && idx < qLevel;
    qLevel = idx;
    if (adaptiveActive() && variant) warmThenReload();
    if (auto) osd(t(lower ? 'qualityLower' : 'qualityHigher', qLadder[idx].label));
    renderQuality();
    sendStatus(true);
  }
  let lastBadge = '';
  function qualityTick() {
    // The badge follows what's really on screen; some browsers (Safari)
    // don't reliably announce size changes (reported: always "720p").
    if (adaptiveActive() && qLevel !== null) {
      const now = playingLabel() || '';
      if (now !== lastBadge) { lastBadge = now; renderQuality(); }
    }
    if (!adaptiveActive() || !qCtrl) return;
    const est = qThroughput.estimate();
    if (Number.isFinite(est) && Date.now() - qSavedAt > 30000) { qSavedAt = Date.now(); prefs.set('lastThroughputKbps', Math.round(est)); }
    if (!loaded || switching) return;
    const r = qCtrl.tick({ nowMs: Date.now(), bufferAhead: bufferedAhead(), throughputKbps: est });
    if (r !== null) switchQuality(r, { auto: true });
  }
  // What's actually on screen, as a menu label: the size that counts is the
  // larger of the height and the 16:9 height of the width (a 1080p film is
  // usually 1920×800). The badge shows this, never just what was asked for.
  function playingLabel() {
    if (!vid.videoWidth || !vid.videoHeight) return null;
    const eff = Math.max(vid.videoHeight, Math.round(vid.videoWidth * 9 / 16));
    const std = [2160, 1440, 1080, 720, 480, 360, 240].find((h) => eff >= h - 8);
    return std ? `${std}p` : `${eff}p`;
  }
  function renderQuality() {
    const on = adaptiveActive() && qLevel !== null;
    const btn = $('qualityBtn');
    btn.hidden = !on;
    $('qualitySection').hidden = !on;
    if (!on) return;
    btn.textContent = playingLabel() || qLadder[qLevel].label;
    btn.dataset.low = String(qLevel === 0 && qLadder.length > 1);
    const chips = $('qualityChips');
    chips.innerHTML = '';
    const choice = prefs.get('quality', 'auto');
    const opts = [{ id: 'auto', label: `${t('qualityAuto')} (${playingLabel() || qLadder[qLevel].label})` }, ...qLadder.slice().reverse()];
    for (const o of opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.quality = o.id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(choice === o.id || (o.id === 'auto' && !qLadder.some((l) => l.id === choice))));
      b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
      b.querySelector('span').textContent = o.label;
      b.addEventListener('click', () => {
        prefs.set('quality', o.id);
        if (o.id === 'auto') { qCtrl.setFixed(null, Date.now()); renderQuality(); return; }
        const idx = qLadder.findIndex((l) => l.id === o.id);
        qCtrl.setFixed(idx, Date.now());
        switchQuality(idx, { auto: false });
        renderQuality();
      });
      chips.appendChild(b);
    }
  }

  // ---- Audio tracks, each person's own (D-100) ----------------------------------
  // Library titles: the track is part of the person's own Jellyfin stream
  // (changing it reloads that stream). Links: hls.js switches in place.
  let hlsAudio = [];          // links: [{ index, lang, label, isDefault }]
  // An HLS package with its own renditions (an upload, RFC 0001, as the
  // laptop's smooth copies were): its audio languages are hls.js's tracks.
  function usingPrepared() { return !!(currentVideo && (currentVideo.hls || currentVideo.prepared) && burnIndex === null && !currentVideo.pending); }
  const audioKey = () => `audio.sel${usingPrepared() ? 'p' : ''}.${currentVideo.id}`;
  function audioTracks() {
    if (currentVideo && currentVideo.audioTracks && !usingPrepared()) return currentVideo.audioTracks;
    return hlsAudio;
  }
  function chosenAudio() {
    const tracks = audioTracks();
    if (!tracks.length || !currentVideo) return null;
    const saved = prefs.get(audioKey(), null);
    if (saved !== null && tracks.some((tr) => tr.index === saved)) return saved;
    return window.LangPrefs ? LangPrefs.chooseAudio(tracks, role) : tracks[0].index;
  }
  function chosenAudioLang() {
    const idx = chosenAudio();
    const tr = audioTracks().find((x) => x.index === idx);
    return tr ? tr.lang : null;
  }
  function subtitleWish() {
    return window.LangPrefs ? LangPrefs.subtitleWish(role, chosenAudioLang(), audioTracks().length) : [];
  }
  function chooseAudio(index) {
    if (!currentVideo) return;
    const before = chosenAudio();
    prefs.set(audioKey(), index);
    if (currentVideo.audioTracks && !usingPrepared()) { switchWatch(before); warmThenReload(); }
    else if (hls && hlsAudio.length) hls.audioTrack = index;
    renderAudio();
    if (subs) subs.autoSelect();
  }
  function renderAudio() {
    const block = $('audioBlock');
    if (!block) return;
    // A YouTube video's languages (D-167): the original first; another one is
    // fetched for both of you (a backup when the audio sounds wrong).
    const yt = currentVideo && currentVideo.youtube;
    if (yt && (yt.audioTracks || []).length) {
      block.hidden = yt.audioTracks.length < 2;
      const box = $('audioChips'); box.innerHTML = '';
      for (const tr of yt.audioTracks) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(tr.formatId === yt.audioFormat));
        b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
        // The app's name for the language where it has one, else YouTube's own
        // ("Spanish (Spain)", not "ES"); dubs are marked as such.
        const known = tr.lang && window.LangPrefs ? LangPrefs.label(LangPrefs.normalize(tr.lang, tr.label), I18N.lang, '') : '';
        const fromNote = String(tr.label || '').replace(/\s*(original|dubbed(-auto)?|\(default\)|default)\b.*$/i, '').trim();
        const name = known && known.length > 3 ? known : fromNote || known || tr.label;
        const dub = /dubbed/i.test(tr.label || '');
        b.querySelector('span').textContent = tr.original ? `${name} · ${t('audioOriginal')}` : dub ? `${name} · ${t('audioDubbed')}` : name;
        b.disabled = role !== 'host';
        if (role !== 'host') b.title = t('onlyHostControls');
        b.addEventListener('click', async () => {
          if (tr.formatId === yt.audioFormat) return;
          const r = await fetch('/api/youtube/audio', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: JSON.stringify({ id: yt.id, formatId: tr.formatId }) }).then((x) => x.json()).catch(() => ({}));
          osd(t(r.ok ? 'ytAudioSwitching' : r.error === 'busy' ? 'ytAudioBusy' : 'couldNotAdd'));
        });
        box.appendChild(b);
      }
      return;
    }
    const tracks = audioTracks();
    block.hidden = tracks.length < 2;
    const box = $('audioChips');
    box.innerHTML = '';
    // The track actually playing (a smooth copy's, from hls.js), not only the one wished for (D-188).
    const cur = hls && hlsAudio.length && tracks === hlsAudio && Number.isInteger(hls.audioTrack) && hls.audioTrack >= 0 ? hls.audioTrack : chosenAudio();
    for (const tr of tracks) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.audio = String(tr.index);
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(tr.index === cur));
      b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
      const extra = tr.label && !/^(und|unknown)$/i.test(tr.label) ? tr.label.replace(/^(\w+)\s*-\s*/, '') : '';
      b.querySelector('span').textContent = window.LangPrefs ? LangPrefs.label(tr.lang, I18N.lang, extra && extra.length < 30 ? extra : '') : tr.label;
      b.addEventListener('click', () => chooseAudio(tr.index));
      box.appendChild(b);
    }
  }

  function pickVariant(preferredLabel) {
    const list = currentVideo.variants;
    return list.find((v) => v.label === preferredLabel)
      || list.find((v) => v.label === prefs.get('variantLabel', null))
      || list[0];
  }

  function chooseVariant(id) {
    closeMenus();
    const v = currentVideo.variants.find((x) => x.id === id);
    if (!v || (variant && v.id === variant.id)) return;
    prefs.set('variantLabel', v.label);
    freezeFrame();
    let start;
    if (role === 'host') {
      hostTruth = { position: loaded ? canonicalNow() : hostExpected(), playing: hostIntent, stalled: false, updatedAt: clock.serverNow() };
      start = hostTruth.position;
    } else {
      start = shared ? sharedExpected() + (shared.playing ? follow.seekCost : 0) : 0;
    }
    loadVariant(v, start);
  }

  function setVideoMeta(video) {
    // A key is the song's (D-190): another title starts in the original key.
    if (!currentVideo || !video || currentVideo.id !== video.id) karaokeKeyLoaded = 0;
    currentVideo = video;
    if (musicUI) setTimeout(() => musicUI.refresh(), 0);
    setTimeout(updateMediaSession, 0);
    if (!video) {
      setTimeout(renderTitleActions, 0);
      el.title.textContent = '';
      el.sub.textContent = '';
      document.title = 'Baby Streams';
      el.next.hidden = true;
      el.episodesBlock.hidden = true;
      renderEpisodes();
      return;
    }
    const shownTitle = video.screen ? t('screenTitle') : video.title;
    el.title.textContent = shownTitle;
    setTimeout(renderTitleActions, 0);
    document.title = `${shownTitle} — Baby Streams`;
    const s = video.series;
    el.sub.textContent = s ? t('seriesLine', s.title, s.episodeNumber, s.episodes.length) : '';
    el.next.hidden = !(s && nextEpisode());
    el.episodesBlock.hidden = !(s && s.episodes.length > 1);
    renderEpisodes();
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: video.title, artist: 'Baby Streams' }); } catch { /* unsupported */ }
    }
  }

  function prevEpisode() {
    const s = currentVideo && currentVideo.series;
    if (!s) return null;
    const i = s.episodes.findIndex((e) => e.videoId === currentVideo.id);
    return i > 0 ? s.episodes[i - 1] : null;
  }
  // Previous / next episode and Stop, by the title, for the host.
  function renderTitleActions() {
    const box = $('titleActions');
    const on = role === 'host' && !!currentVideo && !currentVideo.pending;
    box.hidden = !on;
    if (!on) return;
    $('prevEpBtn').hidden = !prevEpisode();
    $('nextEpBtn').hidden = !nextEpisode();
  }

  function nextEpisode() {
    const s = currentVideo && currentVideo.series;
    if (!s) return null;
    const i = s.episodes.findIndex((e) => e.videoId === currentVideo.id);
    return i >= 0 && i < s.episodes.length - 1 ? s.episodes[i + 1] : null;
  }

  // A screen share that isn't reaching the guest yet: reconnect quietly,
  // with an explanation, for up to 40 s before giving up (reported: the
  // guest saw "Can't join").
  let screenRetries = 0;
  let screenRetryTimer = null;
  let screenWatchdog = null;
  let sourceChangedAt = 0;
  let hlsMediaRecoveries = 0;
  function screenRetry() {
    if (!isScreen() || screenRetryTimer) return;
    if (screenRetries++ >= 20) {
      return showFatal(t('screenTroubleTitle'), t('screenTroubleBody', nameOf('host')), [{ label: t('tryAgain'), primary: true, onClick: () => { screenRetries = 0; hideFatalAndRetry(); } }], 'error');
    }
    el.coverTitle.textContent = t('screenConnecting', nameOf('host'));
    el.coverSub.textContent = '';
    setPhase('pending');
    screenRetryTimer = setTimeout(() => {
      screenRetryTimer = null;
      if (!isScreen()) return;
      loadVariant(variant, 0);
      // Silent stalls (Apple's player can stop without an error): check again.
      clearTimeout(screenWatchdog);
      screenWatchdog = setTimeout(() => { if (isScreen() && vid.paused) screenRetry(); }, 12000);
    }, 2000);
  }
  function hideFatalAndRetry() { fatal = false; if (isScreen()) loadVariant(variant, 0); }

  // Stops whatever is loaded (nothing playing, or a title that's waiting).
  function unloadMedia() {
    destroyHls();
    loaded = false;
    switching = false;
    variant = null;
    ownSeek = null;
    try { vid.pause(); } catch { /* ignore */ }
    markOwn(1000);
    vid.removeAttribute('src');
    try { vid.load(); } catch { /* ignore */ }
    setBuffering(false);
    renderVariants();
    renderTime();
  }

  // The room's title changed (or became available, or was stopped).
  function applyTitle(video, state, { subtitles: tracks = [], startNow = false, available = false, missing = false, resumed = false } = {}) {
    cancelUpNext(false);
    autoStart = null;
    cancelPendingStart();
    unfreezeFrame();
    const previousLabel = variant ? variant.label : null;
    const wasPending = !!(currentVideo && currentVideo.pending);
    shared = state;
    held = false;
    titleMissing = missing;
    if (role === 'host') {
      hostSeq = Math.max(hostSeq, state.seq);
      hostTruth = { ...state };
      hostIntent = state.playing;
    }
    setVideoMeta(video);
    fitLadder();
    if (!video || video.pending) {
      unloadMedia();
      renderCover();
      renderPlayButton();
      return;
    }
    setPhase('watching');
    el.coverActions.innerHTML = '';
    // A screen share: the old picture goes at once, and an explanation stays
    // until frames arrive — never "still on the previous film" (reported).
    clearTimeout(screenWatchdog);
    if (video.screen && role === 'guest') {
      unloadMedia();
      el.coverTitle.textContent = t('screenConnecting', nameOf('host'));
      el.coverSub.textContent = '';
      setPhase('pending');
      screenWatchdog = setTimeout(() => { if (isScreen() && vid.paused) screenRetry(); }, 12000);
    }
    // A title that was only waiting for the library continues where the
    // room is; a new title starts where the room was put (0 or the resume point).
    const start = (available || wasPending)
      ? (role === 'host' ? hostExpected() : sharedExpected() + (state.playing ? follow.seekCost : 0))
      : state.position;
    loadVariant(pickVariant(previousLabel), start);
    if (subs) subs.setTracks(video.id, tracks);
    if (resumed && state.position > 0) osd(t('resumedAt', fmtTime(state.position)));
    autoStart = role === 'host' && startNow ? { at: performance.now() } : null;
    renderPlayButton();
  }

  // ---- YouTube, while it's being fetched (D-159) -------------------------------
  function renderYouTubeCover() {
    const y = currentVideo.youtube || {};
    el.coverActions.innerHTML = '';
    if (y.state === 'failed') {
      el.coverTitle.textContent = t('ytFailedTitle');
      el.coverSub.textContent = y.error || t('ytFailedSub');
      if (role === 'host') {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn primary'; b.textContent = t('ytRetry');
        b.addEventListener('click', async () => {
          b.disabled = true;
          await fetch('/api/links', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${y.id}` }) }).catch(() => {});
          b.disabled = false;
        });
        el.coverActions.appendChild(b);
      }
      return;
    }
    el.coverTitle.textContent = t('ytPendingTitle');
    const pct = Math.round((y.progress || 0) * 100);
    el.coverSub.textContent = y.state === 'resolving' || y.state === 'new' || !pct ? t('ytPendingSubStart', currentVideo.title) : t('ytPendingSub', currentVideo.title, pct);
  }

  // "Nothing playing", "getting the library ready", "that video is gone".
  function renderCover() {
    if (fatal) return;
    if (currentVideo && !currentVideo.pending) return;
    el.start.hidden = true;
    el.coverActions.innerHTML = '';
    const host = nameOf('host');
    if (currentVideo && currentVideo.pending) {
      setPhase('pending');
      if (currentVideo.pending === 'youtube') return renderYouTubeCover();
      el.coverTitle.textContent = t('pendingTitle');
      el.coverSub.textContent = t('pendingSub', currentVideo.title);
      return;
    }
    setPhase('empty');
    if (titleMissing) {
      el.coverTitle.textContent = t('titleMissingTitle');
      el.coverSub.textContent = role === 'host' ? t('titleMissingSubHost') : t('titleMissingSubGuest', host);
    } else {
      el.coverTitle.textContent = role === 'host' ? t('nothingTitleHost') : t('nothingTitleGuest');
      el.coverSub.textContent = role === 'host' ? t('nothingSubHost', nameOf('guest')) : t('nothingSubGuest', host);
    }
    if (role === 'host') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn primary';
      b.textContent = t('openLibrary');
      b.addEventListener('click', openLibraryTab);
      el.coverActions.appendChild(b);
      // Sharing doesn't need anything playing first (reported).
      if (canShare) {
        const s2 = document.createElement('button');
        s2.type = 'button';
        s2.className = 'btn';
        s2.id = 'coverShare';
        s2.textContent = t('shareScreen');
        s2.addEventListener('click', () => $('shareBtn').click());
        el.coverActions.appendChild(s2);
      }
    }
  }

  // Host: change what's playing for both.
  function requestTitle(titleKey, { resume = true, startNow = false } = {}) {
    if (role !== 'host' || !socket || !socket.connected) return;
    if (currentVideo && titleKey === currentVideo.id && !currentVideo.pending) return;
    socket.timeout(8000).emit('title', { titleKey, resume, startNow }, (err, res) => {
      if (err || !res || !res.ok) { osd(t('couldNotAdd')); renderEpisodes(); return; }
      // Safety net: if the broadcast of this change was missed (or overtaken),
      // apply the server's answer — the room's actual title and state.
      const want = res.video ? res.video.id : null;
      const have = currentVideo ? currentVideo.id : null;
      if (res.state && res.state.seq > hostSeq && want !== have) {
        applyTitle(res.video || null, res.state, { subtitles: res.subtitles || [], startNow });
      }
      renderEpisodes();
    });
  }
  function requestEpisode(videoId) {
    el.episodeList.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    requestTitle(videoId, { resume: false, startNow: hostIntent });
  }

  // "Watch together now": once this player has loaded and the guest's has
  // too (or 10 s have passed), start both with a synchronized start.
  function maybeAutoStart() {
    if (!autoStart || role !== 'host' || !loaded || switching) return;
    const guestReady = !peer.connected || (peer.status && peer.status.phase && peer.status.phase !== 'loading');
    if (!guestReady && performance.now() - autoStart.at < 10000) return;
    autoStart = null;
    if (!hostIntent) userAct('play', canonicalNow());
  }

  // ===========================================================================
  // User intent -> shared state
  // ===========================================================================

  function intentPlaying() {
    return role === 'host' ? hostIntent : !!(shared && shared.playing && !held);
  }

  function userAct(action, canonicalPos) {
    if (!loaded || !joinedOnce || isScreen()) return;
    if (upNext && role === 'host') cancelUpNext(true);
    if (!canControl()) {
      if (action === 'pause') return setHeld(true);
      if (action === 'play') {
        if (held) return setHeld(false);
        return osd(t('onlyHostControls'));
      }
      return osd(t('onlyHostControls'));
    }
    const dur = durationCanonical();
    let pos = Number.isFinite(canonicalPos) ? canonicalPos : canonicalNow();
    if (Number.isFinite(dur)) pos = Math.min(pos, Math.max(0, dur - 0.1));
    pos = Math.max(0, pos);
    const playing = action === 'play' ? true : action === 'pause' ? false : intentPlaying();

    cancelPendingStart();
    const moving = action === 'seek' || Math.abs(canonicalNow() - pos) > 0.05;
    // Seeking somewhere not yet downloaded means a short stall here; say so
    // up front so the guest waits on the same frame (see lib/rooms.js).
    const willStall = role === 'host' && moving && playing && !isBufferedAt(toLocal(pos));
    // Even a jump into downloaded video takes the host a moment to decode, so
    // it's announced as a brief stall too: the guest waits on the exact frame
    // and is released by the host's report the instant its jump lands —
    // instead of jumping to a timeline that runs ahead of the host (D-61).
    const briefStall = role === 'host' && action === 'seek' && playing && !willStall;
    if (moving) seekToCanonical(pos);
    if (willStall) { hostStalled = true; hostSeekStall = true; }

    const sentAt = clock.serverNow();
    // Synchronized start (spec 8.12.2): a play from pause is scheduled a few
    // hundred milliseconds ahead so both players begin on the same frame.
    // Only after a first real play on this page: before that, browsers may
    // refuse a play() that isn't directly inside the tap.
    let startAt;
    const syncStart = action === 'play' && vid.paused && hasPlayedOnce && peer.connected
      && socket && socket.connected && clock.isReady();
    if (syncStart) {
      const peerRtt = peer.status && Number.isFinite(peer.status.rtt) ? peer.status.rtt : 300;
      startAt = sentAt + startLeadMs(peerRtt + (Number.isFinite(clock.rtt) ? clock.rtt : 0));
      const wait = Math.max(0, startAt - clock.serverNow());
      markOwn(wait + 3000);
      pendingStart = { startAt, timer: setTimeout(() => { pendingStart = null; playLocal({ gesture: true }); }, wait) };
    } else if (playing) {
      playLocal({ gesture: true });
    } else {
      pauseLocal();
    }

    if (role === 'host') {
      hostIntent = playing;
      hostTruth = { position: pos, playing, stalled: willStall, updatedAt: sentAt, startAt: startAt || null };
    } else {
      held = false;
      shared = { ...(shared || {}), position: pos, playing, stalled: false, updatedAt: sentAt, startAt: startAt || null };
    }
    renderPlayButton();
    if (!socket || !socket.connected) return; // the host re-asserts its state on reconnect
    socket.timeout(6000).emit('control', { action, position: pos, playing, sentAt, startAt, stalled: (willStall || briefStall) || undefined }, (err, res) => {
      if (err || !res || !res.ok) return;
      if (role === 'host') {
        hostSeq = Math.max(hostSeq, res.state.seq);
        hostTruth = { ...res.state, stalled: hostStalled };
        // The jump already landed before the server confirmed it (a slow
        // link): release the guest now, with the real position.
        if (briefStall && !vid.seeking && !vid.paused) hostReport();
      }
      if (!shared || res.state.seq >= shared.seq) shared = res.state;
    });
  }

  function cancelPendingStart() {
    if (!pendingStart) return;
    clearTimeout(pendingStart.timer);
    pendingStart = null;
  }

  function togglePlay() {
    if (!canControl()) return setHeld(!held && !vid.paused ? true : false);
    userAct(intentPlaying() || pendingStart ? 'pause' : 'play');
  }

  // ---- Lock-screen and headphone controls (spec 22.4.6, D-157) ---------------
  // The film's title and poster on a phone's lock screen, with play/pause and
  // ±10 s; they act like the on-screen buttons (and their permissions).
  const MS = 'mediaSession' in navigator ? navigator.mediaSession : null;
  if (MS) {
    const on = (action, fn) => { try { MS.setActionHandler(action, fn); } catch { /* not supported here */ } };
    on('play', () => { if (vid.paused) togglePlay(); });
    on('pause', () => { if (!vid.paused) togglePlay(); });
    on('seekbackward', () => skip(-10));
    on('seekforward', () => skip(10));
    // Headphone and lock-screen next / previous: the queue's, in Music (D-171).
    on('nexttrack', () => { if (musicUI && ['music', 'karaoke'].includes(document.body.dataset.mode)) musicUI.next(); }); // Karaoke too (D-188)
    on('previoustrack', () => { if (musicUI && ['music', 'karaoke'].includes(document.body.dataset.mode)) musicUI.prev(); });
    vid.addEventListener('play', () => { MS.playbackState = 'playing'; });
    vid.addEventListener('pause', () => { MS.playbackState = 'paused'; });
    let lastPos = 0;
    vid.addEventListener('timeupdate', () => {
      if (!MS.setPositionState || !Number.isFinite(vid.duration) || vid.duration <= 0 || performance.now() - lastPos < 5000) return;
      lastPos = performance.now();
      try { MS.setPositionState({ duration: vid.duration, position: Math.min(vid.currentTime, vid.duration), playbackRate: 1 }); } catch { /* fine */ }
    });
  }
  function updateMediaSession() {
    if (!MS || !window.MediaMetadata) return;
    const mode = modes ? modes.current() : 'cinema';
    // A song: its title, artist and artwork on the lock screen (D-171).
    if ((mode === 'music' || mode === 'karaoke') && currentVideo && currentVideo.audioOnly) {
      const cur = musicUI && musicUI.state().current;
      const art = (cur && cur.thumb) || currentVideo.poster;
      MS.metadata = new MediaMetadata({ title: (cur && cur.title) || currentVideo.title, artist: (cur && cur.artist) || (currentVideo.youtube && currentVideo.youtube.channel) || '', album: 'Baby Streams', artwork: art ? [{ src: new URL(art, location.href).href, sizes: '480x360', type: 'image/jpeg' }] : [] });
      return;
    }
    if (mode !== 'cinema' || !currentVideo) { MS.metadata = mode === 'cinema' ? null : new MediaMetadata({ title: t(`mode_${mode}`), artist: 'Baby Streams' }); return; }
    const art = currentVideo.poster ? [{ src: new URL(currentVideo.poster, location.href).href, sizes: '512x768', type: 'image/jpeg' }] : [];
    MS.metadata = new MediaMetadata({ title: currentVideo.series ? `${currentVideo.series.title || ''} — ${currentVideo.title}`.replace(/^ — /, '') : currentVideo.title, artist: 'Baby Streams', artwork: art });
  }

  function skip(delta) {
    if (!canControl()) return osd(t('onlyHostControls'));
    userAct('seek', canonicalNow() + delta);
  }

  // Guest "pause for me only" — the host keeps going; resuming jumps back
  // to wherever the shared timeline is by then.
  function setHeld(h) {
    if (role !== 'guest') return;
    held = h;
    if (h) {
      pauseLocal();
      setRate(1);
    } else if (shared && shared.playing && !shared.stalled) {
      playLocal({ gesture: true });
    }
    renderPlayButton();
    renderSync();
    sendStatus(true);
    guestTick();
  }

  // ===========================================================================
  // Host engine
  // ===========================================================================

  function hostReport() {
    if (role !== 'host' || isScreen() || !socket || !socket.connected || !joinedOnce || !loaded || switching || blocked || pendingStart || !clock.isReady()) return;
    const position = canonicalNow();
    const sentAt = clock.serverNow();
    hostTruth = { position, playing: hostIntent, stalled: hostStalled, updatedAt: sentAt };
    const duration = isLive() ? undefined : durationCanonical();
    socket.emit('report', { position, playing: hostIntent, stalled: hostStalled && hostIntent, seq: hostSeq, sentAt, duration: Number.isFinite(duration) ? duration : undefined });
  }

  // The host's seek finished fetching: hold a moment and start both players
  // on the same frame (spec 8.12.2) instead of the guest starting late.
  function hostResumeTogether() {
    if (!socket || !socket.connected || !peer.connected || !clock.isReady()) { hostReport(); return; }
    const pos = canonicalNow();
    markOwn(3000);
    vid.pause();
    const sentAt = clock.serverNow();
    const peerRtt = peer.status && Number.isFinite(peer.status.rtt) ? peer.status.rtt : 300;
    const startAt = sentAt + startLeadMs(peerRtt + (Number.isFinite(clock.rtt) ? clock.rtt : 0));
    cancelPendingStart();
    pendingStart = { startAt, timer: setTimeout(() => { pendingStart = null; playLocal({ gesture: true }); }, Math.max(0, startAt - clock.serverNow())) };
    hostTruth = { position: pos, playing: true, stalled: false, updatedAt: sentAt, startAt };
    socket.timeout(6000).emit('control', { action: 'play', position: pos, playing: true, sentAt, startAt }, (err, res) => {
      if (err || !res || !res.ok) return;
      hostSeq = Math.max(hostSeq, res.state.seq);
      hostTruth = { ...res.state };
    });
  }

  // After a reconnect the host's own player is the truth — say so.
  function hostAssert() {
    if (!socket || !socket.connected || !currentVideo || currentVideo.pending) return;
    const position = loaded && !switching ? canonicalNow() : hostExpected();
    socket.timeout(6000).emit('control', { action: 'sync', position, playing: hostIntent, sentAt: clock.serverNow() }, (err, res) => {
      if (err || !res || !res.ok) return;
      hostSeq = Math.max(hostSeq, res.state.seq);
      hostTruth = { ...res.state };
      shared = res.state;
    });
  }

  // The guest (with control enabled) did something; apply it exactly.
  function hostApplyRemote(s) {
    hostSeq = s.seq;
    shared = s;
    hostTruth = { ...s };
    hostIntent = s.playing;
    if (loaded && !switching) {
      const pos = hostExpected();
      if (Math.abs(canonicalNow() - pos) > 0.3) seekToCanonical(pos);
      if (s.playing) playLocal(); else pauseLocal();
    }
    renderPlayButton();
  }

  // ===========================================================================
  // Guest engine
  // ===========================================================================

  // Right after a reload (new link address, quality, version) the guest has
  // led its start by a guessed load time; if the load was quicker it starts
  // ahead. Ahead by a little: hold still for exactly that long — invisible
  // during a reload — instead of slowing down for seconds (found in testing:
  // 0.4–0.6 s ahead 5 s after a link replacement) (D-73).
  let reloadSettle = null; // 'armed' until playing, then the time it started playing
  function settleAfterReload() {
    if (typeof reloadSettle !== 'number' || !shared || !shared.playing || isLive()) return false;
    const since = performance.now() - reloadSettle;
    if (since < 300) return true; // let the first frames settle before measuring
    reloadSettle = null;
    if (since > 2500) return false;
    const drift = canonicalNow() - sharedExpected();
    if (drift > 0.1 && drift < 3) {
      pauseLocal();
      setTimeout(() => { if (shared && shared.playing && !held) playLocal(); }, Math.round(drift * 1000));
      return true;
    }
    return false;
  }

  // A guest that should be playing but is stuck (paused for no reason, or
  // frozen at the same spot with video buffered) restarts itself, instead of
  // needing a refresh (D-123).
  let stuckSince = 0; let lastPos = -1;
  function unstick() {
    const now = performance.now();
    // A load (a new episode, a switch) that never finished: start it again (D-129).
    if (role === 'guest' && shared && shared.playing && !held && !blocked && !document.hidden && currentVideo && !currentVideo.pending && !isScreen() && (!loaded || switching) && sourceChangedAt && now - sourceChangedAt > 15000) {
      sourceChangedAt = now;
      reloadAtRoom('never finished loading');
      return true;
    }
    if (role !== 'guest' || !shared || !shared.playing || shared.stalled || held || blocked || switching || !loaded || isScreen() || isLive()) { stuckSince = 0; return false; }
    const pausedWrongly = vid.paused && !playPending && !pendingStart;
    const notMoving = !vid.paused && Math.abs(vid.currentTime - lastPos) < 0.01;
    const frozen = notMoving && !vid.seeking && bufferedAhead() > 2;
    lastPos = vid.currentTime;
    if (!pausedWrongly && !notMoving) { stuckSince = 0; return false; }
    if (document.hidden) { stuckSince = 0; return false; }
    if (!stuckSince) { stuckSince = now; return false; }
    if (pausedWrongly && now - stuckSince > 4000) { stuckSince = 0; playLocal(); return true; }
    if (frozen && now - stuckSince > 8000) { stuckSince = 0; reloadHere(); return true; }
    // Loading forever (nothing arriving): reload where the room is (D-129).
    if (notMoving && now - stuckSince > 10000) { stuckSince = 0; reloadAtRoom('no progress'); return true; }
    return false;
  }

  // ---- Radio's sync (D-179): both pages sit at the same moment of the
  // broadcast, now − 10 s on the shared clock (each segment carries the wall
  // clock it was recorded at). Small gaps eased by the playback rate, big
  // ones by a jump. The room's position doesn't apply to a live station.
  const RADIO_BEHIND_MS = 12000;
  // Lined up silently when a station starts; never back over what was heard (D-187).
  let radioAligned = false; let radioAlignStart = 0; let radioMutedBefore = null; let radioWaiting = false; let radioFor = null;
  setInterval(() => {
    if (!isRadio() || !hls || !clock) {
      if (radioMutedBefore !== null) { vid.muted = radioMutedBefore; radioMutedBefore = null; }
      // Leaving a station: its rate undone, once. (Every second, it undid the
      // film sync's own catch-up rate: a regression, caught by sync_e2e.)
      if (radioFor !== null && vid.playbackRate !== 1) vid.playbackRate = 1;
      radioAligned = false; radioFor = null;
      return;
    }
    if (radioFor !== currentVideo.id) { radioFor = currentVideo.id; radioAligned = false; radioAlignStart = 0; }
    if (vid.paused || radioWaiting) return;
    const at = hls.playingDate;
    if (!at || !Number.isFinite(at.getTime())) return;
    const drift = at.getTime() - (clock.serverNow() - RADIO_BEHIND_MS); // > 0: ahead
    if (!radioAligned) {
      if (!radioAlignStart) { radioAlignStart = Date.now(); radioMutedBefore = vid.muted; vid.muted = true; }
      const step = window.radioStep(drift, { aligned: false });
      if (step.aligned || Date.now() - radioAlignStart > 10000) {
        radioAligned = true;
        if (radioMutedBefore !== null) { vid.muted = radioMutedBefore; radioMutedBefore = null; }
      } else if (!vid.seeking) vid.currentTime = Math.max(0, vid.currentTime + step.alignBy);
      window.__radioDrift = drift;
      return;
    }
    const step = window.radioStep(drift, { aligned: true });
    if (step.skipBy) vid.currentTime += step.skipBy;
    else if (step.waitMs) { radioWaiting = true; pauseLocal(); setTimeout(() => { radioWaiting = false; if (isRadio() && shared && shared.playing) playLocal(); }, step.waitMs); }
    vid.playbackRate = step.rate;
    window.__radioDrift = drift; // read by tests
  }, 1000);

  function guestTick() {
    // A station follows the broadcast's clock, not the room's position: only play and pause are followed.
    if (isRadio()) {
      if (role === 'guest' && loaded && !held && !blocked && shared) { if (shared.playing && vid.paused && !playPending) playLocal(); else if (!shared.playing && !vid.paused) pauseLocal(); }
      return;
    }
    if (unstick()) return;
    if (role === 'guest' && !isScreen() && settleAfterReload()) return;
    if (role === 'guest' && isScreen()) { if (loaded && vid.paused && !held && !blocked && !playPending) playLocal(); return; }
    if (role !== 'guest' || !shared || !loaded || switching || !clock.isReady()) return;
    const now = performance.now();
    const dur = durationCanonical();
    const expected = sharedExpected();
    const atEnd = Number.isFinite(dur) && expected >= dur - 0.15;
    const serverNow = clock.serverNow();
    const waitingStart = !!(shared.startAt && serverNow < shared.startAt);
    if (waitingStart && guestStartFor !== shared.startAt) {
      // A precise timer, not the 250 ms loop, so both start on the same frame.
      clearTimeout(guestStartTimer);
      guestStartFor = shared.startAt;
      guestStartTimer = setTimeout(guestTick, Math.max(0, shared.startAt - serverNow) + 2);
    }
    const wantPlaying = shared.playing && !shared.stalled && !shared.hold && !held && !atEnd && !waitingStart;
    // Waiting for a synchronized start: sit on exactly the frame both will
    // start from, or the start is only as precise as the last pause was.
    if (waitingStart && !held) {
      if (!vid.paused) pauseLocal();
      const off = canonicalNow() - shared.position;
      if (Math.abs(off) > 0.04 && !vid.seeking && !(ownSeek && !ownSeek.landed)) seekToCanonical(shared.position);
      return;
    }

    if (held) { setRate(1); return; }
    if (wantPlaying && vid.paused) {
      if (blocked || playPending) return;
      // Starting from a pause: the "play" reached us a network delay late,
      // so the shared timeline has already moved on. Jump that gap before
      // playing (it's almost always already buffered, so it's instant)
      // rather than starting behind and catching up for several seconds.
      const gap = expected - canonicalNow();
      if (Math.abs(gap) > 0.12 && Math.abs(gap) < 30 && !vid.seeking) {
        const buffered = isBufferedAt(toLocal(expected));
        // Measured until playback is actually moving, so the learned cost
        // includes play() starting up — but never on the first play, where
        // that time includes the browser refusing autoplay and the muted retry.
        seekToCanonical(expected + (buffered ? follow.bufferedSeekCost : Math.min(follow.seekCost, 0.5)), { measure: hasPlayedOnce, buffered });
      }
      playLocal();
      return; // let play() settle before judging position
    }
    if (!wantPlaying && !vid.paused) pauseLocal();
    if (blocked) return;

    if (ownSeek && now - ownSeek.issuedAt > 8000) ownSeek = null; // a seek that never resolved
    const seeking = vid.seeking || !!(ownSeek && !ownSeek.landed);
    const drift = canonicalNow() - expected;
    lastDrift = drift;
    const plan = follow.plan({
      drift,
      expected,
      playing: wantPlaying,
      seeking,
      bufferedAhead: bufferedAhead(),
      bufferedAtTarget: isBufferedAt(toLocal(expected + follow.bufferedSeekCost)),
      nowMs: now,
    });
    if (plan.kind === 'seek') {
      setRate(1);
      // A jump into video that's already downloaded (skipping back, small
      // jumps) is nearly instant, so it must not be led by the cost of a
      // network seek — and mustn't teach the controller that seeks are cheap.
      const expectedNow = wantPlaying ? plan.target - follow.seekCost : plan.target;
      const buffered = wantPlaying && isBufferedAt(toLocal(expectedNow));
      seekToCanonical(buffered ? expectedNow + follow.bufferedSeekCost : plan.target, { measure: wantPlaying, buffered });
    } else if (plan.kind === 'rate') {
      setRate(plan.rate);
    }
  }

  // ===========================================================================
  // <video> events
  // ===========================================================================

  // Live without hls.js (iPhone's own player): its start date, or the edge.
  function settleLiveZero() {
    if (!isLive() || liveZero !== null) return;
    const d = typeof vid.getStartDate === 'function' ? vid.getStartDate() : null;
    if (d && Number.isFinite(d.getTime()) && d.getTime() > 0) { liveZero = d.getTime() / 1000; liveZeroExact = true; return; }
    if (vid.seekable.length && clock.isReady()) liveZero = clock.serverNow() / 1000 - vid.seekable.end(vid.seekable.length - 1);
  }

  vid.addEventListener('loadedmetadata', () => {
    // A late event from a video that's no longer current (it was still
    // loading when the room was stopped or switched): ignore it. Found in
    // testing: after Stop, the host flipped back to "watching" nothing.
    if (!currentVideo || currentVideo.pending || (!vid.currentSrc && !vid.srcObject)) return;
    loaded = true;
    switching = false;
    mediaErrorRetries = 0;
    markOwn(1500);
    setPhase('watching');
    settleLiveZero();
    if (role === 'host') {
      const pos = hostExpected();
      // A live stream with no shared wall-clock position yet: stay at the
      // live edge where the player started, and tell the room where that is.
      if (isLive() && !(pos > 1e9)) setTimeout(hostAssert, 600);
      else if (Math.abs(canonicalNow() - pos) > 0.5) seekToCanonical(pos);
      if (hostIntent) { hostRealign = true; playLocal(); }
    } else {
      guestTick();
    }
    renderTime();
    renderPlayButton();
  });

  // The host's own jump takes a moment to decode, so for that moment the
  // shared timeline runs ahead of what the host shows. Report the real
  // position as soon as it's moving again instead of waiting up to 2 s for
  // the routine report (found in testing: the guest ran ~0.2 s ahead for
  // several seconds after the host skipped back). The second report covers
  // a seek acknowledgement still on its way over a slow link (reports carry
  // the current seq and are ignored until it arrives).
  let hostSeekReports = [];
  function reportAfterHostSeek() {
    hostSeekReports.forEach(clearTimeout);
    // At 'seeked' the position IS the target and playback continues from
    // it, so the first report is exact right away (a 250 ms delay often
    // arrived after the guest had already jumped to the uncorrected
    // timeline; found in testing, guest 0.2–0.3 s ahead after a skip back).
    hostSeekReports = [0, 600].map((ms) => setTimeout(() => { if (!vid.paused) hostReport(); }, ms));
  }

  vid.addEventListener('seeked', () => {
    const now = performance.now();
    if (vid.readyState >= 3) setBuffering(false);
    if (role === 'host') reportAfterHostSeek();
    if (ownSeek && Math.abs(vid.currentTime - ownSeek.target) < 1.5) {
      ownSeek.landed = true;
      if (!ownSeek.measure) { ownSeek = null; return; }
      if (!vid.paused && vid.readyState >= 3) completeOwnSeek(); else ownSeek.awaitPlaying = true;
      return;
    }
    if (now < ownUntil || switching || !loaded) return;
    // Nobody here asked for that: the browser's own controls (e.g. iPhone
    // full screen) moved playback. Treat it like the user did it here.
    if (canControl()) userAct('seek', canonicalNow());
  });

  function completeOwnSeek() {
    if (!ownSeek) return;
    follow.seekCompleted(performance.now(), (performance.now() - ownSeek.issuedAt) / 1000, { buffered: ownSeek.buffered });
    ownSeek = null;
  }

  // Smoothness: how often playback stopped to wait while it should have
  // been playing (shown in stats; the smoothness test counts these too).
  const stallTimes = [];
  vid.addEventListener('waiting', () => { if (!vid.seeking && loaded && !switching) stallTimes.push(performance.now()); });
  const rateTimes = [];
  const skipTimes = [];
  // Freeze detector (D-96): the picture stopped advancing for clearly longer
  // than a frame while it should be playing. Recorded with whether it fell
  // on a segment boundary, which is what tells a stream problem apart.
  const freezeTimes = [];
  const segmentEdges = [];
  let freezeEdgeCount = 0;
  const freezeCauses = [];
  let lastSyncSeekAt = -Infinity;
  function freezeBreakdown() {
    const now = performance.now();
    while (freezeCauses.length && now - freezeCauses[0].at > 60000) freezeCauses.shift();
    const n = { edge: 0, sync: 0, buffer: 0, switch: 0, other: 0 };
    for (const f of freezeCauses) n[f.cause]++;
    const names = { edge: 'segment edges', sync: 'sync', buffer: 'low buffer', switch: 'quality/reload', other: 'other' };
    const parts = Object.keys(n).filter((k) => n[k]).map((k) => `${n[k]} ${names[k]}`);
    return parts.length ? parts.join(', ') : 'none';
  }
  let rateHitches = 0;
  let lastFrameAt = 0;
  let lastFramePos = 0;
  let lastPresented = null;
  function noteFrame(pos, presented) {
    const now = performance.now();
    // Frames actually shown since the last callback: a busy page delays the
    // callback but not the video, and that isn't a freeze.
    const shown = Number.isFinite(presented) && lastPresented !== null ? presented - lastPresented : null;
    lastPresented = Number.isFinite(presented) ? presented : null;
    if (lastFrameAt && !vid.paused && !vid.seeking && !switching && vid.readyState >= 3 && vid.playbackRate > 0) {
      const gap = now - lastFrameAt;
      if (gap > 250 && Math.abs(pos - lastFramePos) < 0.6 && (shown === null || shown <= 2)) {
        // The first moments after a video (re)loads aren't a stutter.
        if (now - sourceChangedAt < 2500) { lastFrameAt = now; lastFramePos = pos; return; }
        freezeTimes.push(now);
        // Why, as far as can be told (D-99): what the stats line shows.
        const cause = segmentEdges.some((e) => Math.abs(e - pos) < 0.5) ? 'edge'
          : now - lastOwnRateAt < 600 + gap || now - lastSyncSeekAt < 1500 ? 'sync'
            : bufferedAhead() < 2 ? 'buffer'
              : now - sourceChangedAt < 4000 ? 'switch' : 'other';
        freezeCauses.push({ at: now, cause });
        if (cause === 'edge') freezeEdgeCount++;
        // A freeze within 600 ms of our own speed change: this device
        // hitches on speed changes. Twice, and sync turns gentle here, for
        // good (unless the guest chose a style) (D-98).
        if (role === 'guest' && now - lastOwnRateAt < 600 + gap) {
          rateHitches++;
          if (rateHitches >= 2 && !syncMode.gentle && prefs.get('syncMode', 'auto') === 'auto') {
            prefs.set('syncLearnedGentle', true);
            applySyncMode();
          }
          // Each speed change freezes the picture here, and each freeze puts
          // the guest further behind: a loop (reported: 24 hitches, 8 freezes
          // a minute). Stop changing speed on this device, for good; small
          // jumps correct instead (D-114).
          if (rateHitches >= 2 && syncMode.gentle && !noSpeedHere()) {
            prefs.set('syncNoSpeed', true);
            follow.rateIneffective = 2;
            setRate(1);
          }
        }
      }
    }
    lastFrameAt = now;
    lastFramePos = pos;
  }
  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    const onFrame = (_now, meta) => { noteFrame(meta && Number.isFinite(meta.mediaTime) ? meta.mediaTime : vid.currentTime, meta && meta.presentedFrames); vid.requestVideoFrameCallback(onFrame); };
    vid.requestVideoFrameCallback(onFrame);
  }
  vid.addEventListener('pause', () => { lastFrameAt = 0; });
  vid.addEventListener('seeking', () => { lastFrameAt = 0; });
  function freezesPerMinute() {
    const now = performance.now();
    while (freezeTimes.length && now - freezeTimes[0] > 60000) freezeTimes.shift();
    return freezeTimes.length;
  }
  // Jumps the sync engine made itself (a small jump looks like a stutter).
  const syncSeekTimes = [];
  vid.addEventListener('seeking', () => { if (role === 'guest' && ownSeek && loaded && !switching) { syncSeekTimes.push(performance.now()); lastSyncSeekAt = performance.now(); } });
  function syncSeeksPerMinute() {
    const now = performance.now();
    while (syncSeekTimes.length && now - syncSeekTimes[0] > 60000) syncSeekTimes.shift();
    return syncSeekTimes.length;
  }
  function skipsPerMinute() {
    const now = performance.now();
    while (skipTimes.length && now - skipTimes[0] > 60000) skipTimes.shift();
    return skipTimes.length;
  }
  vid.addEventListener('ratechange', () => rateTimes.push(performance.now()));
  function rateChangesPerMinute() {
    const now = performance.now();
    while (rateTimes.length && now - rateTimes[0] > 60000) rateTimes.shift();
    return rateTimes.length;
  }
  function stallsPerMinute() {
    const now = performance.now();
    while (stallTimes.length && now - stallTimes[0] > 60000) stallTimes.shift();
    return stallTimes.length;
  }

  vid.addEventListener('playing', () => {
    unfreezeFrame();
    if (isScreen()) { screenRetries = 0; clearTimeout(screenWatchdog); if (el.player.dataset.phase === 'pending') setPhase('watching'); }
    if (reloadSettle === 'armed') reloadSettle = performance.now();
    hasPlayedOnce = true;
    setBuffering(false);
    if (ownSeek && ownSeek.awaitPlaying) completeOwnSeek();
    if (role === 'host') {
      clearTimeout(hostStallTimer);
      if (hostStalled) { hostStalled = false; hostReport(); }
      if (hostRealign) {
        hostRealign = false;
        const pos = hostExpected();
        if (Math.abs(canonicalNow() - pos) > 0.5) seekToCanonical(pos);
      }
    }
    acquireWakeLock();
    renderPlayButton();
    sendStatus();
  });

  vid.addEventListener('waiting', () => {
    setBuffering(true);
    if (role === 'host' && hostIntent) {
      clearTimeout(hostStallTimer);
      // Only tell the guest to wait for stalls that last; micro-stalls
      // would just make them pause and resume for nothing.
      hostStallTimer = setTimeout(() => { hostStalled = true; hostReport(); }, 1200);
    }
    sendStatus();
  });

  vid.addEventListener('canplay', () => { if (vid.paused) setBuffering(false); if (ownSeek && ownSeek.awaitPlaying && !vid.paused) completeOwnSeek(); });
  vid.addEventListener('seeking', () => setBuffering(true));
  // A seek within already-buffered data doesn't fire 'playing' again, so
  // buffering has to be cleared from progress itself.
  vid.addEventListener('timeupdate', () => {
    if (vid.seeking || vid.readyState < 3) return;
    if (loaded && !switching && !$('freezeFrame').hidden) unfreezeFrame();
    // Video is moving again after a host stall. After the host's own seek,
    // resume both together with a synchronized start; after ordinary
    // buffering, just report so the guest catches up.
    if (role === 'host' && hostStalled && !vid.paused) {
      clearTimeout(hostStallTimer);
      hostStalled = false;
      if (hostSeekStall) { hostSeekStall = false; hostResumeTogether(); } else hostReport();
    }
    if (buffering && (!vid.paused || vid.readyState >= 3)) setBuffering(false);
    if (ownSeek && ownSeek.awaitPlaying && !vid.paused) completeOwnSeek();
  });

  vid.addEventListener('pause', () => {
    renderPlayButton();
    releaseWakeLock();
    maybeOfferInstall();
    clearTimeout(hostStallTimer);
    hostStalled = false;
    hostSeekStall = false;
    if (performance.now() < ownUntil || switching || !loaded || vid.ended) return;
    // Paused by the browser or OS (native full-screen controls, a phone
    // call, headphones unplugged) rather than by this page.
    if (canControl()) userAct('pause', canonicalNow());
    else setHeld(true);
  });

  vid.addEventListener('play', () => {
    renderPlayButton();
    if (performance.now() < ownUntil || switching || !loaded) return;
    if (canControl()) userAct('play', canonicalNow());
    else if (held) setHeld(false);
  });

  vid.addEventListener('ended', () => {
    // A song in Music or Karaoke: the queue moves on (the server's), not a pause (D-187).
    if (currentVideo && currentVideo.audioOnly && !currentVideo.radio && ['music', 'karaoke'].includes(document.body.dataset.mode)) {
      if (musicUI) musicUI.ended();
      renderPlayButton();
      return;
    }
    if (role === 'host' && hostIntent) {
      userAct('pause', durationCanonical());
      const next = nextEpisode();
      if (next && settings.autoplayNext) startUpNext(next);
    }
    renderPlayButton();
  });

  vid.addEventListener('volumechange', renderVolume);
  vid.addEventListener('resize', () => renderQuality());
  vid.addEventListener('durationchange', renderTime);

  vid.addEventListener('error', () => {
    if (!currentVideo || !variant || !vid.getAttribute('src') && !hls) return;
    if (!vid.error) return;
    // The previous video's teardown can raise an error just as the next one
    // is attached: never let that end the room (D-72).
    if (performance.now() - sourceChangedAt < 2000) return;
    const code = vid.error && vid.error.code;
    if (isScreen()) return screenRetry();
    // A decode error on an HLS stream: hls.js can usually recover in place.
    if (hls && code === 3 && hlsMediaRecoveries < 2) { hlsMediaRecoveries++; try { hls.recoverMediaError(); return; } catch { /* fall through */ } }
    // A dropped connection mid-stream: reload the same file where we were.
    if (code === 2 && mediaErrorRetries < 3) {
      mediaErrorRetries++;
      const pos = role === 'host' ? (loaded ? canonicalNow() : hostExpected()) : sharedExpected();
      setTimeout(() => loadVariant(variant, pos), 1000 * mediaErrorRetries);
      return;
    }
    if (variant !== currentVideo.variants[0]) {
      osd(t('err_video_load'));
      loadVariant(currentVideo.variants[0], role === 'host' ? hostExpected() : sharedExpected());
      return;
    }
    showFatal(t('cantJoinTitle'), t('err_video_load'), [{ label: t('reload'), primary: true, onClick: () => location.reload() }], 'error');
  });

  // ===========================================================================
  // Socket
  // ===========================================================================

  function pingOnce() {
    if (!socket || !socket.connected) return;
    const t0 = clock.now();
    socket.timeout(5000).emit('time', t0, (err, serverNow) => {
      if (err || typeof serverNow !== 'number') return;
      clock.addSample(t0, serverNow, clock.now());
    });
  }
  function pingBurst(n) { for (let i = 0; i < n; i++) setTimeout(pingOnce, i * 140); }

  let reconnectNote = null;
  let reconnectNoteTimer = null;

  function connect() {
    socket = window.io('/ws', { path: '/socket.io' });

    socket.on('connect', () => {
      clearTimeout(reconnectNoteTimer);
      connectFailures = 0;
      pingBurst(6);
      socket.timeout(10000).emit('join', { roomId, role, token }, (err, res) => {
        if (err) { socket.disconnect(); setTimeout(() => socket.connect(), 2000); return; }
        onJoined(res);
      });
    });

    socket.on('disconnect', (reason) => {
      if (fatal) return;
      reconnectNoteTimer = setTimeout(() => {
        if (!reconnectNote) reconnectNote = osd(t('reconnecting'), { persist: true });
      }, 1500);
      if (reason === 'io server disconnect' && !fatal) setTimeout(() => socket.connect(), 1500);
    });

    socket.on('state', onState);
    socket.on('peer', onPeer);
    socket.on('chat_translation', (d) => {
      if (!d || !d.id) return;
      trCache.set(`${d.id}|${d.target}`, d);
      if (trCache.size > 400) trCache.delete(trCache.keys().next().value);
      if (d.target !== I18N.lang) return;
      const w = trWaiting.get(d.id);
      if (w) { trWaiting.delete(d.id); showTranslation(w.m, w.text, d, { own: w.own, from: w.from }); }
    });
    socket.on('title', (m = {}) => {
      if (!m.state) return;
      const same = currentVideo && m.video && currentVideo.id === m.video.id;
      // Only "now available" for the title we're waiting on; never a reload of one that plays.
      if (m.available && !(same && currentVideo.pending)) return;
      applyTitle(m.video || null, m.state, { subtitles: m.subtitles || [], startNow: m.startNow, available: m.available, resumed: m.resumed });
      if (m.available || m.cause === 'mode') return; // a mode's own title: no announcement (D-170)
      if (m.video) osd(t('osd_title', m.video.title));
      else osd(t('osd_stopped'));
      if (libraryLoadedOnce) loadLibrary();
    });
    socket.on('settings', (s) => {
      const changed = s.guestControl !== settings.guestControl;
      const browseChanged = s.guestBrowsesLibrary !== settings.guestBrowsesLibrary;
      settings = s;
      applySettings();
      if (changed && role === 'guest') osd(t(s.guestControl ? 'osd_guestControlOn' : 'osd_guestControlOff'));
      if (browseChanged && role === 'guest' && libraryLoadedOnce) loadLibrary();
    });
    socket.on('watchlist', ({ items } = {}) => { watchItems = Array.isArray(items) ? items : []; renderWatchlist(); });
    socket.on('library_changed', () => { if (libraryLoadedOnce) loadLibrary(); });
    // A smooth copy is ready (D-138): used at once when paused, else at the next pause.
    socket.on('media_prepared', (m) => {
      if (!m || !currentVideo || m.videoId !== currentVideo.id || !m.video) return;
      const was = usingPrepared();
      currentVideo.prepared = !!m.video.prepared;
      renderPrepare();
      if (usingPrepared() === was) return;
      if (role === 'host' && currentVideo.prepared) osd(t('prepReady'));
      if (vid.paused || !loaded) reloadAtRoom('smooth copy');
      else vid.addEventListener('pause', () => { if (currentVideo && currentVideo.id === m.videoId) reloadAtRoom('smooth copy'); }, { once: true });
    });
    socket.on('yt_progress', (m) => {
      if (!m || !currentVideo || m.videoId !== currentVideo.id || !currentVideo.youtube) return;
      Object.assign(currentVideo.youtube, { state: m.state, progress: m.progress, error: m.error });
      if (currentVideo.pending) renderCover();
    });
    socket.on('job_progress', (m) => {
      if (!m || m.kind !== 'prepare' || !currentVideo || m.videoId !== currentVideo.id) return;
      prepState = m.state === 'running' || m.state === 'queued' ? { progress: m.progress } : m.state === 'failed' ? { failed: m.error } : null;
      renderPrepare();
    });
    // A pasted link's server refused it (D-134).
    socket.on('link_expired', (m) => {
      if (!m || !currentVideo || m.videoId !== currentVideo.id) return;
      if (role === 'host') { $('linkExpired').hidden = false; $('linkExpiredMsg').textContent = ''; setTimeout(() => $('linkExpiredUrl').focus(), 50); }
      else osd(t('linkExpiredGuest', nameOf('host')));
    });
    socket.on('media_reload', () => { $('linkExpired').hidden = true; });
    // A voice message's words: the translation large, the original small
    // (for the speaker: just what they said) (D-133).
    socket.on('voice_transcript', (m) => {
      if (!m || !m.mediaId) return;
      const tx = el.chatList.querySelector(`.voice-transcript[data-media-id="${CSS.escape(m.mediaId)}"]`);
      if (!tx) { earlyTranscripts.set(m.mediaId, m); return; } // before its message: kept for it
      showTranscript(tx, m);
    });

    // The call strip's home (D-125): on a laptop the top of the side panel
    // (always in view, the film keeps its size); on a phone under the info row.
    placeCallStrip();
    // The room's modes (spec 22.3, D-154): created once, on the first connection.
    if (!modes && window.ModesUI) {
      modes = window.ModesUI.create({
        socket, role, t, osd, nameOf,
        getSettings: () => settings || {},
        isFilmPlaying: () => !!(loaded && !vid.paused),
        onMode: onModeChanged,
      });
    }
    // For automated tests only (navigator.webdriver is never set in normal browsing).
    if (navigator.webdriver) { window.__bsSocket = socket; window.__bsDebug = () => ({ hostIntent, hostSeq, shared, loaded, switching, paused: vid.paused, t: vid.currentTime }); }
    // Music's screen (D-171): created once.
    if (!musicUI && window.MusicUI) {
      musicUI = window.MusicUI.create({
        // A new key ready: the same spot, in that key (both pages, from the room's state).
        onKey: (k) => { if (k === karaokeKeyLoaded) return; karaokeKeyLoaded = k; if (currentVideo && currentVideo.youtube && currentVideo.youtube.slot === 'karaoke') reloadHere(); },
        socket, t, osd, vid, nameOf, role, loadHlsJs: () => loadScript('/vendor/hls/hls.min.js'), mediaQuery: () => (mediaToken ? `?t=${encodeURIComponent(mediaToken)}` : ''),
        headers: () => ({ 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }),
        currentVideo: () => currentVideo,
        position: () => (Number.isFinite(vid.currentTime) ? vid.currentTime : 0),
        togglePlay: () => togglePlay(),
        seekTo: (sec) => { if (!canControl()) return osd(t('onlyHostControls')); userAct('seek', toCanonical(sec)); },
        onChange: () => updateMediaSession(),
      });
    }
    // The language swap (D-204): created once.
    if (!langSwap && window.LangSwap) langSwap = window.LangSwap.create({ socket, t, osd, chime: () => { try { const ac = new (window.AudioContext || window.webkitAudioContext)(); const o2 = ac.createOscillator(); const g = ac.createGain(); o2.frequency.value = 880; g.gain.setValueAtTime(0.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.5); o2.connect(g).connect(ac.destination); o2.start(); o2.stop(ac.currentTime + 0.5); setTimeout(() => ac.close(), 800); } catch { /* no sound */ } } });
    // Learn (D-201): created once.
    if (!learnUI && window.LearnUI) { learnUI = window.LearnUI.create({ socket, t, osd, nameOf, role, headers: () => ({ 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }), mediaQuery: () => (mediaToken ? `?t=${encodeURIComponent(mediaToken)}` : '') }); if (document.body.dataset.mode === 'learn') learnUI.load(); }
    // Explore (D-197): created once.
    if (!exploreUI && window.ExploreUI) {
      exploreUI = window.ExploreUI.create({ socket, t, osd, nameOf, role, headers: () => ({ 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }), mediaQuery: () => (mediaToken ? `?t=${encodeURIComponent(mediaToken)}` : '') });
      if (document.body.dataset.mode === 'explore') exploreUI.enter();
    }
    // Play (D-193): created once.
    if (!playUI && window.PlayUI) {
      playUI = window.PlayUI.create({ socket, t, osd, nameOf, role, sendChat: (text) => sendChat(text), serverNow: () => (clock ? clock.serverNow() : Date.now()), mediaQuery: () => (mediaToken ? `?t=${encodeURIComponent(mediaToken)}` : '') });
    }
    // Singing in Karaoke (D-184): created once.
    if (!karaokeUI && window.KaraokeUI) {
      karaokeUI = window.KaraokeUI.create({ socket, t, osd, vid, nameOf, role, getLyrics: () => (musicUI ? musicUI.lyrics() : null), getKey: () => karaokeKeyLoaded, canControl: () => canControl(), togglePlay: () => togglePlay(), seekTo: (sec) => { if (!canControl()) return osd(t('onlyHostControls')); userAct('seek', toCanonical(sec)); }, headers: () => ({ 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }), currentVideo: () => currentVideo, mediaQuery: () => (mediaToken ? `?t=${encodeURIComponent(mediaToken)}` : ''), getCall: () => call });
    }
    // Talk while watching (D-111): created once, on the first connection.
    if (!call && window.CallUI && window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      call = window.CallUI.create({
        socket, role, t, osd, nameOf, roomId, token, prefs,
        peerHere: () => peer.connected,
        // The host's screen arrived over a direct connection (D-113): use it
        // instead of the HLS stream while it lasts.
        onScreen: (stream, why) => {
          rtcScreen = stream && stream.getVideoTracks().length ? stream : null;
          if (role === 'guest' && isScreen()) loadVariant(variant, 0);
          if (why === 'failed' && role === 'guest' && isScreen()) osd(t('shareDirectFailed'));
        },
        // The film steps back while your own mic is on (D-128); use headphones: speakers' sound reaches the microphone.
        onDuck: (on) => {
          // 30%: the film's sound from speakers is what reaches the other side as an echo (reported).
          if (on && callVolume === null) { callVolume = vid.volume; vid.volume = Math.round(callVolume * 0.3 * 100) / 100; if (!prefs.get('callTipShown', false)) { osd(t('callHeadphones')); prefs.set('callTipShown', true); } }
          else if (!on && callVolume !== null) { vid.volume = callVolume; callVolume = null; }
        },
      });
    } else if (!window.RTCPeerConnection) { const bar = $('callBar'); if (bar) bar.hidden = true; }
    socket.on('plan', (m) => { plan = (m && m.plan) || null; renderPlan(); });
    socket.on('subtitle_job', (info) => {
      if (subs) subs.jobDone(info);
      if (!info || role !== 'guest' || !currentVideo || info.titleKey !== currentVideo.id) return;
      if (info.stage === 'searching') osd(t('autoSubsSearching'));
      else if (info.stage === 'extracting' || info.stage === 'transcribing') osd(t('autoSubsTranscribing'));
      else if (info.stage === 'translating') osd(t('autoSubsTranslating'));
      else if (info.stage === 'done' && info.ok && info.source !== 'existing') osd(t(info.source === 'translated' ? 'autoSubsTranslated' : 'autoSubsFound'));
    });
    socket.on('share_ended', ({ reason, detail } = {}) => {
      if (role === 'host' && share) stopShare({ server: false });
      const key = { encoder_failed: 'shareEndedEncoder', idle: 'shareEndedIdle' }[reason] || 'shareEndedOther';
      const box = document.createElement('div');
      box.className = 'osd-item persist';
      box.textContent = t(key) + (role === 'host' && detail ? ` (${detail})` : '');
      el.osd.appendChild(box);
      setTimeout(() => box.remove(), 12000);
    });
    socket.on('upnext', (m) => { if (role === 'guest') showUpNext(m); });
    socket.on('chat', (m) => receiveChat(m));
    socket.on('chat_correction', (c) => receiveCorrection(c)); // D-204
    socket.on('seen', (m) => { if (m && m.role === otherRole) showSeen(m.upTo); });
    socket.on('typing', (m) => showTyping(m.role, m.typing));
    socket.on('react', (m) => spawnReaction(m.kind, m.role));
    socket.on('subtitles', ({ videoId, tracks } = {}) => {
      if (subs && currentVideo && videoId === currentVideo.id) subs.setTracks(videoId, tracks);
    });
    socket.on('subtitle:timing', (m) => { if (subs && m) subs.applyTiming(m); });
    socket.on('media_reload', ({ videoId } = {}) => {
      if (!currentVideo || videoId !== currentVideo.id || !variant) return;
      if (fatal) return; // kicked or link replaced: nothing to reload into
      if (el.player.dataset.phase === 'error') { el.coverActions.innerHTML = ''; setPhase('joining'); }
      const start = role === 'host' ? (loaded ? canonicalNow() : hostExpected()) : (shared ? sharedExpected() + (shared.playing ? follow.seekCost : 0) : 0);
      osd(t('linkReplaced'));
      freezeFrame();
      if (role === 'guest') reloadSettle = 'armed';
      loadVariant(variant, start);
    });
    socket.on('profile', ({ profiles: p } = {}) => {
      if (!p) return;
      profiles = p;
      applyColours();
      renderPresence();
      renderSync();
    });
    socket.on('check_report', (r) => {
      if (role !== 'host' || !r) return;
      lastCheck = r;
      renderCheck();
      osd(t('checkArrived', nameOf(r.role), checkSummaryText(r)));
    });
    // Before the first successful join, repeated failures most likely mean
    // this address no longer exists (a restarted quick tunnel).
    socket.on('connect_error', () => {
      connectFailures++;
      if (!joinedOnce && connectFailures >= 3) showUnreachable();
    });
    socket.on('kicked', ({ reason } = {}) => {
      fatal = true;
      socket.io.reconnection(false);
      unloadMedia();
      if (reason === 'link-reset') return showFatal(t('linkResetTitle'), t('linkResetBody', nameOf('host')), [], 'kicked');
      showFatal(t('kickedTitle'), t('kickedBody'), [{
        label: t('useHere'), primary: true, onClick: () => { location.reload(); },
      }], 'kicked');
    });
  }

  // Is exactly this title already loaded and playable here?
  function sameTitleLoaded(video) {
    return !!(video && !video.pending && currentVideo && !currentVideo.pending && currentVideo.id === video.id);
  }

  function onJoined(res) {
    if (!res || !res.ok) {
      fatal = true;
      socket.io.reconnection(false);
      socket.disconnect();
      const key = `err_${res && res.error}`;
      const message = t(key) === key ? t('err_default') : t(key);
      showFatal(t('cantJoinTitle'), message, [], 'error');
      return;
    }
    if (reconnectNote) { reconnectNote.close(); reconnectNote = null; if (joinedOnce) osd(t('reconnected')); }

    settings = res.settings || settings;
    if (res.profiles) { profiles = res.profiles; applyColours(); }
    if (modes) modes.set(res.mode || 'cinema', { instant: true });
    if (musicUI && res.music) musicUI.apply(res.music);
    if (res.media && res.media.token) mediaToken = res.media.token;
    ensureMediaAccess(); // uploads' cookies (RFC 0001)
    if (role === 'host' && res.lastCheck) { lastCheck = res.lastCheck; renderCheck(); }
    hideUnreachable();
    peer = res.peer || peer;
    applySettings();
    if (role === 'host' && res.guestUrl) { guestUrl = res.guestUrl; el.invite.hidden = false; }

    if (Array.isArray(res.watchlist)) { watchItems = res.watchlist; renderWatchlist(); }
    plan = res.plan || null; renderPlan();
    setupQuality(res.maxKbps);
    setTimeout(probeConnection, 1500); // after the video has started loading
    const video = res.video || null;
    const playable = video && !video.pending;
    if (!joinedOnce) {
      joinedOnce = true;
      shared = res.state;
      titleMissing = !!res.titleMissing;
      if (role === 'host') {
        hostSeq = res.state.seq;
        hostTruth = { ...res.state };
        hostIntent = res.state.playing;
      }
      setVideoMeta(video);
      if (playable) {
        setPhase('watching');
        // First visit (nothing measured yet): measure the connection before
        // the first load, so the quality doesn't switch during the very
        // first start (reported: the guest's first join didn't start until
        // a refresh) (D-123).
        const firstVisit = role === 'guest' && video.jellyfin && prefs.get('lastThroughputKbps', null) === null && !probeDone;
        const go = () => {
          const start = role === 'host' ? hostExpected() : sharedExpected() + (res.state.playing ? follow.seekCost : 0);
          loadVariant(pickVariant(null), start);
          if (subs) subs.setTracks(video.id, res.subtitles);
        };
        if (firstVisit) { probeBeforeStart = true; Promise.race([probeConnection(), new Promise((r) => setTimeout(r, 2500))]).then(go); } else go();
      } else {
        renderCover();
        // The host lands on the library when there's nothing to watch.
        // In Cinema only: another mode has its own panel (it opened the film library over Play's, Music's) (D-193).
        if (role === 'host' && !video && (document.body.dataset.mode || 'cinema') === 'cinema') openLibraryTab();
      }
    } else if (!sameTitleLoaded(video)) {
      // Reconnected to a room whose title changed (or became available) meanwhile.
      const waitingSame = !!(video && currentVideo && currentVideo.pending && currentVideo.id === video.id);
      if (!(waitingSame && video.pending) && !(!video && !currentVideo)) {
        applyTitle(video, res.state, { subtitles: res.subtitles, missing: !!res.titleMissing, available: waitingSame && playable });
      } else {
        shared = res.state;
        renderCover();
      }
    } else if (role === 'guest') {
      shared = res.state;
      guestTick();
    } else if (res.state.seq > hostSeq && res.state.by === 'guest') {
      hostApplyRemote(res.state);
    } else {
      hostAssert();
    }
    if (joinedOnce && subs && playable && currentVideo && video.id === currentVideo.id) subs.setTracks(video.id, res.subtitles);
    renderPresence();
    sendStatus(true);
  }

  // Wait for each other (spec 8.12.1): the server holds the room while the
  // guest buffers. The host pauses locally (not as an action), then both
  // resume with a synchronized start.
  let holdNote = null;
  function showHoldNotice(on) {
    if (holdNote) { holdNote.remove(); holdNote = null; }
    if (!on) return;
    holdNote = document.createElement('div');
    holdNote.className = 'osd-item persist hold-note';
    const text = document.createElement('span');
    text.textContent = role === 'host' ? t('holdHost', nameOf('guest')) : t('holdGuest', nameOf('host'));
    holdNote.appendChild(text);
    if (role === 'host') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small';
      b.textContent = t('dontWait');
      b.addEventListener('click', () => { showHoldNotice(false); hostResumeTogether(); });
      holdNote.appendChild(b);
    }
    el.osd.appendChild(holdNote);
  }
  function hostApplyHold(s) {
    hostSeq = s.seq;
    shared = s;
    hostTruth = { ...s };
    if (s.hold) {
      showHoldNotice(true);
      cancelPendingStart();
      if (loaded && !vid.paused) pauseLocal();
      if (loaded && Math.abs(canonicalNow() - s.position) > 0.1) seekToCanonical(s.position);
      return;
    }
    showHoldNotice(false);
    if (!loaded) return;
    if (Math.abs(canonicalNow() - s.position) > 0.1) seekToCanonical(s.position);
    cancelPendingStart();
    const wait = s.startAt ? Math.max(0, s.startAt - clock.serverNow()) : 0;
    pendingStart = { startAt: s.startAt, timer: setTimeout(() => { pendingStart = null; if (hostIntent) playLocal({ gesture: true }); }, wait) };
  }

  function onState(s) {
    if (!s || typeof s.seq !== 'number') return;
    if (role === 'host') {
      if (s.seq > hostSeq && s.by === 'server' && s.cause === 'hold') { hostApplyHold(s); return; }
      if (s.seq > hostSeq && holdNote) showHoldNotice(false);
      if (s.seq > hostSeq) {
        if (s.by === 'guest' || (s.by === 'server' && s.cause === 'song')) {
          // The guest's control, or Music's queue starting a song (D-171).
          hostApplyRemote(s);
          if (s.cause === 'control') announce(s, 'guest');
        } else {
          hostAssert(); // something moved the room without us; re-assert
        }
      }
      return; // the host never follows
    }
    const newer = !shared || s.seq > shared.seq || (s.seq === shared.seq && s.updatedAt >= shared.updatedAt);
    if (!newer) return;
    const wasStalled = shared && shared.stalled;
    const wasHeld = !!(shared && shared.hold);
    shared = s;
    if (!!s.hold !== wasHeld) showHoldNotice(!!s.hold);
    if (s.cause === 'control' && s.by !== role) announce(s, s.by);
    if (s.stalled && !wasStalled) stallNote = osd(t('hostBuffering'), { persist: true });
    if (!s.stalled && stallNote) { stallNote.close(); stallNote = null; }
    guestTick();
    renderSync();
  }
  let stallNote = null;

  function announce(s, by) {
    const who = nameOf(by);
    if (s.action === 'play') osd(t('osd_play', who));
    else if (s.action === 'pause') osd(t('osd_pause', who));
    else if (s.action === 'seek') osd(t('osd_seek', who, fmtTime(toLocal(s.position))));
  }

  function onPeer(p) {
    if (!p || p.role !== otherRole) return;
    const was = peer.connected;
    peer = { connected: p.connected, status: p.status || (p.connected ? peer.status : null) };
    if (was && !peer.connected && call) call.peerLeft();
    if (p.connected && !was) osd(t('peerJoined', nameOf(otherRole)));
    if (!p.connected && was) osd(t('peerLeft', nameOf(otherRole)));
    renderPresence();
    renderSync();
  }

  let lastPhaseSent = null;
  let lastStatusAt = 0;
  function computePhase() {
    if (!currentVideo || currentVideo.pending) return 'idle';
    if (!loaded) return 'loading';
    if (blocked) return 'blocked';
    if (held) return 'held';
    if (vid.paused) return 'paused';
    if (buffering) return 'buffering';
    return 'playing';
  }
  function sendStatus(force) {
    if (!socket || !socket.connected || !joinedOnce) return;
    const phase = computePhase();
    const now = performance.now();
    // Every second while buffering or held, so the server can end a hold
    // as soon as there's enough video (spec 8.12.1).
    const urgent = role === 'guest' && (phase === 'buffering' || !!(shared && shared.hold));
    if (!force && phase === lastPhaseSent && now - lastStatusAt < (urgent ? 900 : 5000)) return;
    lastPhaseSent = phase;
    lastStatusAt = now;
    const msg = { phase, muted: vid.muted, takeover };
    if (adaptiveActive() && qLevel !== null) msg.quality = qLadder[qLevel].label;
    if (Number.isFinite(clock.rtt)) msg.rtt = Math.round(clock.rtt);
    if (role === 'guest' && shared) msg.drift = lastDrift;
    msg.tz = myTz;
    if (role === 'guest' && rtcScreen && isScreen() && vid.srcObject === rtcScreen && !vid.paused) msg.sd = true;
    if (role === 'guest' && loaded) msg.buffer = Math.round(bufferedAhead() * 10) / 10;
    if (role === 'guest' && isScreen() && liveZeroExact && liveZero !== null && clock.isReady()) msg.liveLatency = Math.max(0, clock.serverNow() / 1000 - (vid.currentTime + liveZero));
    socket.emit('status', msg);
  }

  function refreshMoments() {
    for (const entry of messages.values()) {
      const b = entry.actions && entry.actions.querySelector('.msg-moment');
      if (b) b.disabled = !canControl();
    }
  }
  function applySettings() {
    document.body.classList.toggle('can-control', canControl());
    refreshMoments();
    el.guestControl.checked = !!settings.guestControl;
    $('setAutoplay').checked = settings.autoplayNext !== false;
    $('setGuestBrowse').checked = !!settings.guestBrowsesLibrary;
    $('setWait').checked = !!settings.waitForEachOther;
    $('setAutoSubs').checked = settings.autoSubtitles !== false;
    $('setAutoSkip').checked = !!settings.autoSkipIntro;
    $('setAutoPrep').checked = !!settings.autoPrepareNext;
    $('setGuestModes').checked = !!settings.guestSwitchModes;
    $('setSponsors').checked = settings.autoSkipSponsors !== false;
    if (modes) modes.refresh();
    el.guestControlRow.hidden = role !== 'host';
    renderPlayButton();
  }

  // ===========================================================================
  // Rendering
  // ===========================================================================

  function setPhase(phase) {
    const was = el.player.dataset.phase;
    el.player.dataset.phase = phase;
    // Nothing playing in Cinema: one of the cast's cinema scenes (D-155), a new one each time.
    if (phase === 'empty' && was !== 'empty' && window.Cats) window.Cats.show($('coverCats'), 'cinema');
  }

  function showFatal(title, body, actions, phase) {
    setPhase(phase || 'error');
    el.start.hidden = true;
    el.coverTitle.textContent = title;
    el.coverSub.textContent = body || '';
    el.coverActions.innerHTML = '';
    for (const a of actions || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn${a.primary ? ' primary' : ''}`;
      b.textContent = a.label;
      b.addEventListener('click', a.onClick);
      el.coverActions.appendChild(b);
    }
    try { vid.pause(); } catch { /* ignore */ }
  }

  function useIcon(btn, id) {
    const u = btn.querySelector('use');
    if (u && u.getAttribute('href') !== `#${id}`) u.setAttribute('href', `#${id}`);
  }
  function setLabel(btn, key) {
    const s = t(key);
    btn.setAttribute('aria-label', s);
    btn.title = s;
  }

  function renderPlayButton() {
    const showPause = !vid.paused || (playPending && !blocked) || !!pendingStart;
    useIcon(el.play, showPause ? 'i-pause' : 'i-play');
    if (!canControl()) setLabel(el.play, showPause ? 'pauseForMe' : 'play');
    else setLabel(el.play, showPause ? 'pause' : 'play');
    if (vid.paused) showControls();
    renderSync();
  }

  function renderVolume() {
    const muted = vid.muted || vid.volume === 0;
    useIcon(el.mute, muted ? 'i-vol-off' : 'i-vol');
    setLabel(el.mute, muted ? 'unmute' : 'mute');
    el.vol.value = muted ? 0 : vid.volume;
    if (!vid.muted) el.unmute.hidden = true;
  }

  let dragging = false;
  let dragFraction = 0;

  // Only what changed is written: rewriting the timeline 60 times a second
  // over the playing video was the main source of page work (379 changes a
  // second with the controls up) (D-95).
  const timeCache = {};
  function put(key, node, prop, value) {
    if (timeCache[key] === value) return;
    timeCache[key] = value;
    if (prop === 'text') node.textContent = value;
    else if (prop.startsWith('aria')) node.setAttribute(prop, value);
    else node.style[prop] = value;
  }
  function renderTime() {
    if (isLive()) {
      put('cur', el.timeCur, 'text', t('live'));
      put('dur', el.timeDur, 'text', liveZeroExact ? new Date((vid.currentTime + (liveZero || 0)) * 1000).toLocaleTimeString() : '');
      return;
    }
    const d = vid.duration;
    const cur = dragging && Number.isFinite(d) ? dragFraction * d : vid.currentTime;
    put('cur', el.timeCur, 'text', fmtTime(cur));
    put('dur', el.timeDur, 'text', fmtTime(d));
    if (!Number.isFinite(d) || d <= 0) return;
    const pct = `${(clamp(cur / d, 0, 1) * 100).toFixed(2)}%`;
    put('played', el.tlPlayed, 'width', pct);
    put('thumb', el.tlThumb, 'left', pct);
    let bEnd = 0;
    for (let i = 0; i < vid.buffered.length; i++) {
      if (vid.buffered.start(i) <= vid.currentTime + 0.5) bEnd = Math.max(bEnd, vid.buffered.end(i));
    }
    put('buffered', el.tlBuffered, 'width', `${(clamp(bEnd / d, 0, 1) * 100).toFixed(1)}%`);
    put('amax', el.timeline, 'aria-valuemax', String(Math.floor(d)));
    put('anow', el.timeline, 'aria-valuenow', String(Math.floor(cur)));
    put('atext', el.timeline, 'aria-valuetext', `${fmtTime(cur)} / ${fmtTime(d)}`);

    // Where the other person is, when it differs noticeably.
    let peerLocal = null;
    if (role === 'guest' && shared && (held || Math.abs(lastDrift) > 2)) peerLocal = toLocal(sharedExpected());
    if (role === 'host' && peer.connected && peer.status && Number.isFinite(peer.status.drift) && Math.abs(peer.status.drift) > 2) {
      peerLocal = vid.currentTime + peer.status.drift;
    }
    el.tlPeer.hidden = peerLocal === null;
    if (peerLocal !== null) el.tlPeer.style.left = `${clamp(peerLocal / d, 0, 1) * 100}%`;
  }

  function renderSync() {
    const chip = el.syncChip;
    let text = null;
    let kind = 'ok';
    if (role === 'guest') {
      if (!shared || !loaded) text = null;
      else if (held) { text = t('rejoin'); kind = 'action'; }
      else if (shared.stalled) { text = t('hostBuffering'); kind = 'warn'; }
      else if (shared.playing && Math.abs(lastDrift) > 0.6) { text = t('syncing'); kind = 'warn'; }
      else if (peer.connected) text = t('inSync');
    } else if (peer.connected && peer.status) {
      const ph = peer.status.phase;
      const drift = Number.isFinite(peer.status.drift) ? peer.status.drift : 0;
      if (ph === 'playing' && Math.abs(drift) <= 1) {
        text = `${nameOf('guest')} ${t('inSync').toLowerCase()}`;
      } else if (ph === 'playing') {
        const d = Math.abs(drift).toFixed(1);
        text = `${nameOf('guest')} ${drift < 0 ? t('peerDrift', d) : t('peerAhead', d)}`;
        kind = 'warn';
      } else {
        text = `${nameOf('guest')} ${t(`peerPhase_${ph === 'playing' && ['music', 'karaoke'].includes(document.body.dataset.mode) ? 'listening' : ph}`)}`;
        kind = ph === 'paused' && !hostIntent ? 'ok' : 'warn';
      }
    }
    chip.hidden = !text;
    if (text) {
      el.syncChipText.textContent = text;
      chip.dataset.kind = kind;
    }
    renderOrbs();
  }

  function renderOrbs() {
    let sync = 'alone';
    if (peer.connected) {
      const st = peer.status;
      if (role === 'guest') {
        sync = held || (shared && shared.stalled) || Math.abs(lastDrift) > 1 || blocked ? 'drifting' : 'synced';
      } else {
        sync = !st || st.phase === 'playing' || st.phase === 'paused' ? (Math.abs((st && st.drift) || 0) > 1 ? 'drifting' : 'synced') : 'drifting';
      }
    }
    el.orbs.dataset.sync = sync;
  }

  function renderPresence() {
    const name = nameOf(otherRole);
    if (!peer.connected) {
      el.who.textContent = t('peerAway', name);
      el.whoState.textContent = `${t('room')} ${roomId}`;
    } else {
      el.who.textContent = t('peerHere', name);
      const ph = peer.status && peer.status.phase;
      let state = ph ? t(`peerPhase_${ph === 'playing' && ['music', 'karaoke'].includes(document.body.dataset.mode) ? 'listening' : ph}`) : t('peerPhase_idle');
      if (role === 'host' && ph === 'playing' && peer.status && Number.isFinite(peer.status.drift) && Math.abs(peer.status.drift) > 1) {
        const d = Math.abs(peer.status.drift).toFixed(1);
        state = peer.status.drift < 0 ? t('peerDrift', d) : t('peerAhead', d);
      }
      el.whoState.textContent = state;
    }
    renderOrbs();
  }

  function renderVariants() {
    const list = currentVideo ? currentVideo.variants : [];
    const multi = list.length > 1;
    el.chips.hidden = !multi;
    el.menuItems.innerHTML = '';
    el.chips.innerHTML = '';
    if (!multi) return;
    for (const v of list) {
      const label = v.label === 'Off' ? t('off') : v.label;
      const checked = variant && v.id === variant.id;

      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'menu-item';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', String(!!checked));
      item.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
      item.querySelector('span').textContent = label;
      item.addEventListener('click', () => chooseVariant(v.id));
      el.menuItems.appendChild(item);

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(!!checked));
      chip.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
      chip.querySelector('span').textContent = label;
      chip.addEventListener('click', () => chooseVariant(v.id));
      el.chips.appendChild(chip);
    }
  }

  function renderEpisodes() {
    const s = currentVideo && currentVideo.series;
    el.episodeList.innerHTML = '';
    if (!s) return;
    for (const ep of s.episodes) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ep';
      const current = ep.videoId === currentVideo.id;
      if (current) b.setAttribute('aria-current', 'true');
      b.disabled = role !== 'host' || current;
      b.innerHTML = '<span class="ep-num"></span><span class="ep-text"><span class="ep-title"></span><span class="ep-now"></span></span>';
      b.querySelector('.ep-num').textContent = ep.episodeNumber;
      b.querySelector('.ep-title').textContent = ep.title;
      b.querySelector('.ep-now').textContent = current ? t('nowPlaying') : '';
      b.addEventListener('click', () => requestEpisode(ep.videoId));
      li.appendChild(b);
      el.episodeList.appendChild(li);
    }
    el.next.hidden = !nextEpisode();
  }

  // --- OSD -------------------------------------------------------------------
  function osd(text, { persist = false, ms = 2800 } = {}) {
    const item = document.createElement('div');
    item.className = `osd-item${persist ? ' persist' : ''}`;
    item.textContent = text;
    el.osd.appendChild(item);
    while (el.osd.children.length > 3) el.osd.firstChild.remove();
    const close = () => {
      item.classList.add('leaving');
      setTimeout(() => item.remove(), 320);
    };
    if (!persist) setTimeout(close, ms);
    return { close };
  }

  // --- Reactions -------------------------------------------------------------
  function spawnReaction(kind, from) {
    const glyph = { heart: null, laugh: '😂', wow: '😮', cry: '😭' };
    if (!(kind in glyph)) return;
    const node = document.createElement('div');
    node.className = `float-react role-${from}`;
    node.style.setProperty('--dx', `${Math.round(Math.random() * 46)}px`);
    node.style.setProperty('--sway', `${Math.round(Math.random() * 60 - 30)}px`);
    if (kind === 'heart') node.innerHTML = '<svg class="i"><use href="#i-heart"/></svg>';
    else node.textContent = glyph[kind];
    node.addEventListener('animationend', () => node.remove());
    el.reactions.appendChild(node);
    setTimeout(() => node.remove(), 4000);
  }
  function sendReaction(kind) {
    spawnReaction(kind, role);
    if (socket && socket.connected) socket.emit('react', { kind });
  }

  // ===========================================================================
  // Chat
  // ===========================================================================

  const nativeLang = (r) => (r === 'guest' ? 'zh' : 'en');
  // ---- Chat translation (D-174): made once on the server, for the room ------
  const trCache = new Map(); const trWaiting = new Map();
  function awaitTranslation(m, text, { own = false, from = null } = {}) {
    const hit = trCache.get(`${m.id}|${I18N.lang}`);
    if (hit) return showTranslation(m, text, hit, { own, from });
    m.meta.textContent = t('translating');
    trWaiting.set(m.id, { m, text, own, from });
    setTimeout(() => { if (trWaiting.get(m.id)) { trWaiting.delete(m.id); if (m.meta.textContent === t('translating')) m.meta.textContent = ''; } }, 25000);
  }
  // 🔊 on a message (D-202): what it shows, in its own language, in Learn's voice.
  function addSay(m, line = null) {
    if (m.meta.querySelector('.msg-say')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'msg-say'; b.textContent = '🔊'; b.title = t('sayIt');
    b.addEventListener('click', () => { const text = (line || m.body).textContent || ''; const lang = /\p{Script=Han}/u.test(text) ? 'zh' : 'en'; if (window.__learnSpeak) window.__learnSpeak(text, lang); else if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'zh' ? 'zh-CN' : 'en-US'; speechSynthesis.speak(u); } });
    m.meta.appendChild(b);
  }
  function showTranslation(m, text, tr, { own = false, from = null } = {}) {
    if (m.meta.textContent === t('translating')) m.meta.textContent = '';
    if (!tr || tr.failed || !tr.text || tr.text.trim() === text.trim()) return;
    if (own) { const line = document.createElement('div'); line.className = 'msg-translation'; line.textContent = tr.text; m.bubble.appendChild(line); addSay(m, line); return; }
    let showingOriginal = false;
    m.body.textContent = tr.text;
    addSay(m);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = t('showOriginal');
    toggle.addEventListener('click', () => {
      showingOriginal = !showingOriginal;
      m.body.textContent = showingOriginal ? text : tr.text;
      toggle.textContent = t(showingOriginal ? 'showTranslation' : 'showOriginal');
    });
    m.meta.appendChild(toggle);
    if (from) floatMessage(from, tr.text, false);
  }
  let lastChatRole = null;
  let unread = 0;

  async function translate(text, source, target) {
    try {
      const r = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token },
        body: JSON.stringify({ text, source, target }),
      });
      const data = await r.json();
      return r.ok && data.ok && typeof data.translatedText === 'string' ? data.translatedText : null;
    } catch {
      return null;
    }
  }

  // ---- Chat messages (spec 12.1–12.2) ----------------------------------------
  // Each message may carry a moment (the video position when it was sent), a
  // quoted reply, or a voice clip. Nothing is stored: a reload starts empty.
  const messages = new Map(); // id -> { li, from, text, mine }
  let replyTo = null;          // { id, role, text }
  let lastIncomingId = null;
  let lastSeenSent = null;
  let seenLi = null;

  function momentNow() {
    if (!currentVideo || currentVideo.pending || isLive() || !loaded) return null;
    const pos = role === 'host' ? canonicalNow() : (shared ? sharedExpected() : canonicalNow());
    return Number.isFinite(pos) ? { titleKey: currentVideo.id, position: Math.max(0, pos) } : null;
  }

  // Messages from the same person within 2 minutes form one group
  // (iMessage/Telegram style): the name and the video moment once at the
  // top, the clock time once at the bottom, joined bubble corners.
  const GROUP_MS = 2 * 60 * 1000;
  const SEPARATOR_MS = 15 * 60 * 1000;
  let lastMsg = null; // { entry, from, at, moment }
  const clockTime = (ms) => new Date(ms).toLocaleTimeString(I18N.lang === 'zh' ? 'zh-CN' : undefined, { hour: '2-digit', minute: '2-digit' });

  function addMessage(from, payload, mine) {
    const msg = typeof payload === 'string' ? { text: payload } : payload;
    const at = Number.isFinite(msg.at) ? msg.at : Date.now();
    el.chatEmpty.hidden = true;
    const nearBottom = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight < 80;
    if (lastMsg && at - lastMsg.at > SEPARATOR_MS) {
      const sep = document.createElement('li');
      sep.className = 'chat-sep';
      sep.textContent = clockTime(at);
      el.chatList.appendChild(sep);
      lastMsg = null;
    }
    const grouped = !!(lastMsg && lastMsg.from === from && at - lastMsg.at < GROUP_MS);
    const li = document.createElement('li');
    li.className = `msg role-${from}${mine ? ' mine' : ''}${grouped ? ' cont' : ''}`;
    const who = document.createElement('div');
    who.className = 'msg-who';
    if (!grouped) {
      const name = document.createElement('span');
      name.className = 'msg-name';
      name.textContent = mine ? t('you') : nameOf(from);
      who.appendChild(name);
      li.appendChild(who);
    }
    lastChatRole = from;
    const row = document.createElement('div');
    row.className = 'msg-row';
    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    if (msg.replyTo) {
      const q = document.createElement('button');
      q.type = 'button';
      q.className = 'msg-quote';
      q.textContent = `${nameOf(msg.replyTo.role)}: ${msg.replyTo.text || t(msg.replyTo.kind === 'photo' ? 'photoMessage' : 'voiceMessage')}`;
      q.addEventListener('click', () => {
        const target = messages.get(msg.replyTo.id);
        if (!target) return;
        target.li.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.li.classList.add('flash');
        setTimeout(() => target.li.classList.remove('flash'), 1200);
      });
      bubble.appendChild(q);
    }
    const body = document.createElement('span');
    body.className = 'msg-text';
    if (msg.kind === 'voice') {
      body.appendChild(voicePlayer(msg));
      // Its words, when they arrive (D-133).
      const tx = document.createElement('div');
      tx.className = 'voice-transcript'; tx.hidden = true; tx.dataset.mediaId = msg.mediaId;
      body.appendChild(tx);
      const ready = msg.transcript ? { mediaId: msg.mediaId, ...msg.transcript } : earlyTranscripts.get(msg.mediaId);
      if (ready) { earlyTranscripts.delete(msg.mediaId); setTimeout(() => showTranscript(tx, ready), 0); }
    }
    else if (msg.kind === 'photo') body.appendChild(photoView(msg));
    else body.textContent = msg.text; // textContent only — never HTML
    bubble.appendChild(body);
    if (msg.kind === 'photo' || msg.kind === 'voice') bubble.classList.add('media');
    const rb = document.createElement('button');
    rb.type = 'button';
    rb.className = 'msg-reply-btn';
    rb.setAttribute('aria-label', t('reply'));
    rb.title = t('reply');
    rb.innerHTML = '<svg class="i"><use href="#i-reply"/></svg>';
    row.append(bubble, rb);
    // Footer: the clock time (shown only on a group's last message, by CSS),
    // a translation toggle or a send failure, and "Seen".
    const foot = document.createElement('div');
    foot.className = 'msg-foot';
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = clockTime(at);
    const meta = document.createElement('span');
    meta.className = 'msg-meta';
    foot.append(time, meta);
    li.append(row, foot);
    const entry = { li, from, text: msg.kind === 'voice' || msg.kind === 'photo' ? '' : msg.text, mine, body, bubble, meta, foot, kind: msg.kind || 'text', at };
    // The video moment: once per group (beside the name), plus on any later
    // message in the group that refers to a clearly different moment.
    const moment = msg.mediaPos || null;
    const groupMoment = grouped ? lastMsg.moment : null;
    if (moment && (!grouped || !groupMoment || moment.titleKey !== groupMoment.titleKey || Math.abs(moment.position - groupMoment.position) >= 60)) {
      entry.actions = grouped ? foot : who;
      renderMoment(entry, moment);
    }
    if (grouped && lastMsg.entry) lastMsg.entry.li.classList.add('has-next');
    lastMsg = { entry, from, at, moment: grouped ? (groupMoment || moment) : moment };
    rb.addEventListener('click', () => startReply(entry));
    // Long-press to reply on touch screens.
    let pressTimer = null;
    bubble.addEventListener('touchstart', () => { pressTimer = setTimeout(() => { pressTimer = null; startReply(entry); if (navigator.vibrate) navigator.vibrate(10); }, 500); }, { passive: true });
    for (const ev of ['touchend', 'touchmove', 'touchcancel']) bubble.addEventListener(ev, () => { clearTimeout(pressTimer); }, { passive: true });
    if (msg.id) { entry.id = msg.id; messages.set(msg.id, entry); }
    el.chatList.appendChild(li);
    if (nearBottom || mine) el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
    return entry;
  }

  // "1:02:10" under a message; tapping it jumps there (when allowed).
  function renderMoment(entry, mediaPos) {
    if (!entry.actions) return;
    const old = entry.actions.querySelector('.msg-moment');
    if (old) old.remove();
    if (!mediaPos || !currentVideo || mediaPos.titleKey !== currentVideo.id) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'msg-moment';
    b.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-play"/></svg><span></span>';
    b.querySelector('span').textContent = fmtTime(toLocal(mediaPos.position));
    b.title = t('jumpToMoment', b.querySelector('span').textContent);
    b.disabled = !canControl();
    b.addEventListener('click', () => { if (canControl() && loaded) userAct('seek', mediaPos.position); });
    entry.actions.appendChild(b);
  }

  function startReply(entry) {
    replyTo = { id: entry.id, role: entry.from, kind: entry.kind, text: Array.from(entry.text || '').slice(0, 80).join('') };
    if (!replyTo.id) { replyTo = null; return; }
    $('replyWho').textContent = t('replyingTo', entry.mine ? t('you') : nameOf(entry.from));
    $('replyQuote').textContent = entry.text || t(entry.kind === 'photo' ? 'photoMessage' : 'voiceMessage');
    $('replyBar').hidden = false;
    el.chatInput.focus();
  }
  function clearReply() { replyTo = null; $('replyBar').hidden = true; }
  $('replyCancel').addEventListener('click', clearReply);

  // Sends text or a voice clip; failed sends can be retried by tapping.
  function sendChat(text, { voiceClip = null, photo = null } = {}) {
    const mediaPos = momentNow();
    const reply = replyTo;
    clearReply();
    const local = voiceClip ? { kind: 'voice', localUrl: voiceClip.url, duration: voiceClip.duration }
      : photo ? { kind: 'photo', localUrl: photo.url, width: photo.width, height: photo.height } : { text };
    const m = addMessage(role, { ...local, mediaPos, replyTo: reply }, true);
    const attempt = async () => {
      m.li.classList.add('pending');
      m.li.classList.remove('failed');
      m.meta.textContent = '';
      if (!socket || !socket.connected) return fail();
      let payload = { kind: 'text', text, mediaPos, replyTo: reply };
      if (voiceClip) {
        if (!voiceClip.mediaId) {
          try {
            const r = await fetch('/api/voice', { method: 'POST', headers: { 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token, 'X-Duration': String(voiceClip.duration) }, body: voiceClip.blob });
            const d = await r.json().catch(() => ({}));
            if (!d.ok) return fail();
            voiceClip.mediaId = d.id;
            // Your own bubble was drawn before the upload: give its transcript slot the id (D-133).
            const slot = m && m.body && m.body.querySelector('.voice-transcript');
            if (slot) { slot.dataset.mediaId = d.id; const early = earlyTranscripts.get(d.id); if (early) { earlyTranscripts.delete(d.id); showTranscript(slot, early); } }
          } catch { return fail(); }
        }
        payload = { kind: 'voice', mediaId: voiceClip.mediaId, mediaPos, replyTo: reply };
      }
      if (photo) {
        if (!photo.mediaId) {
          try {
            const r = await fetch('/api/photos', { method: 'POST', headers: { 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: photo.blob });
            const d = await r.json().catch(() => ({}));
            if (!d.ok) return fail();
            photo.mediaId = d.id;
          } catch { return fail(); }
        }
        payload = { kind: 'photo', mediaId: photo.mediaId, width: photo.width, height: photo.height, mediaPos, replyTo: reply };
      }
      socket.timeout(8000).emit('chat', payload, (err, res) => {
        if (err || !res || !res.ok) return fail();
        m.li.classList.remove('pending');
        m.id = res.id;
        messages.set(res.id, m);
        // My own message in a language that isn't mine: its translation underneath (D-174).
        if (payload.text && res.lang && res.lang !== I18N.lang) awaitTranslation(m, payload.text, { own: true });
      });
    };
    const fail = () => {
      m.li.classList.remove('pending');
      m.li.classList.add('failed');
      m.meta.textContent = t(voiceClip ? 'voiceFailed' : photo ? 'photoFailed' : 'chatFailed');
    };
    m.bubble.addEventListener('click', () => { if (m.li.classList.contains('failed')) attempt(); });
    attempt();
  }

  // ---- Corrections (D-204): the other wrote in my language (they're practising it) ----
  // A difference by character (Chinese) or by word: what went, what came.
  function diffParts(a, b) {
    const han = /\p{Script=Han}/u.test(a + b);
    const A = han ? [...a] : a.split(/(\s+)/); const B = han ? [...b] : b.split(/(\s+)/);
    const n = A.length; const m = B.length; const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0; let j = 0; const push = (k, s) => { const last = out[out.length - 1]; if (last && last.k === k) last.s += s; else out.push({ k, s }); };
    while (i < n && j < m) { if (A[i] === B[j]) { push('=', A[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) { push('-', A[i]); i++; } else { push('+', B[j]); j++; } }
    while (i < n) push('-', A[i++]); while (j < m) push('+', B[j++]);
    return out;
  }
  function offerCorrection(entry, msg) {
    if (!msg.text || msg.lang !== nativeLang(role) || entry.fixBtn) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'msg-fix-btn'; b.textContent = '✏️'; b.title = t('correctIt');
    b.addEventListener('click', () => {
      if (entry.li.querySelector('.msg-fix-edit')) return;
      const box = document.createElement('div'); box.className = 'msg-fix-edit';
      const ta = document.createElement('textarea'); ta.rows = 2; ta.maxLength = 500; ta.value = msg.text;
      const note = document.createElement('input'); note.type = 'text'; note.maxLength = 300; note.placeholder = t('correctNote');
      const go = document.createElement('button'); go.type = 'button'; go.className = 'btn small primary'; go.textContent = t('correctSend');
      const no = document.createElement('button'); no.type = 'button'; no.className = 'btn small ghost'; no.textContent = t('exCancel');
      go.addEventListener('click', () => { const v = ta.value.trim(); if (!v || v === msg.text.trim()) return; socket.timeout(6000).emit('chat:correct', { id: msg.id, original: msg.text, text: v, note: note.value }, (e, r) => { if (!e && r && r.ok) box.remove(); }); });
      no.addEventListener('click', () => box.remove());
      const row = document.createElement('div'); row.className = 'mfe-acts'; row.append(go, no);
      box.append(ta, note, row); entry.li.appendChild(box); ta.focus();
    });
    entry.fixBtn = b; entry.meta.appendChild(b);
  }
  // A correction arrived (registered with the other chat events, once connected: here, the socket isn't there yet).
  function receiveCorrection(c) {
    const entry = messages.get(c.id); if (!entry) return;
    const old = entry.li.querySelector('.msg-fix'); if (old) old.remove();
    const box = document.createElement('div'); box.className = 'msg-fix';
    const line = document.createElement('div'); line.className = 'mf-line';
    for (const p of diffParts(c.original, c.text)) { const s = document.createElement(p.k === '=' ? 'span' : p.k === '-' ? 'del' : 'ins'); s.textContent = p.s; line.appendChild(s); }
    const who = document.createElement('span'); who.className = 'mf-who'; who.textContent = t('correctedBy', nameOf(c.by));
    box.append(who, line);
    if (c.note) { const n = document.createElement('span'); n.className = 'mf-note'; n.textContent = c.note; box.appendChild(n); }
    // Mine, corrected: keep it to learn (its meaning: the translation shown, or the note).
    if (c.by !== role) {
      const learnIt = document.createElement('button'); learnIt.type = 'button'; learnIt.className = 'btn small'; learnIt.textContent = t('correctLearn');
      learnIt.addEventListener('click', () => {
        const tr = entry.li.querySelector('.msg-translation'); const meaning = (tr && tr.textContent) || c.note || '';
        socket.timeout(6000).emit('learn:add', { w: c.text, m: meaning }, (e, r) => { if (!e && r && r.ok) { learnIt.disabled = true; learnIt.textContent = t('correctLearned'); } else osd(t(r && r.error === 'no_learner' ? 'correctNoLearner' : 'lnNeedMeaning')); });
      });
      box.appendChild(learnIt);
      if (c.by !== role && !chatVisible()) setUnread(unread + 1);
    }
    entry.li.appendChild(box);
    if (c.by !== role) floatMessage(c.by, `✏️ ${c.text}`, false);
  }
  function receiveChat(msg) {
    const from = msg.role;
    showTyping(from, false);
    const m = addMessage(from, msg, false);
    if (msg.kind === 'text' || !msg.kind) offerCorrection(m, msg);
    if (msg.id) lastIncomingId = msg.id;
    if (msg.kind === 'voice' || msg.kind === 'photo') {
      floatMessage(from, msg.kind === 'photo' ? `📷 ${t('photoMessage')}` : `🎤 ${t('voiceMessage')}`, false);
      if (!chatVisible()) setUnread(unread + 1);
      return;
    }
    const text = msg.text;
    // Translated when its language (read from the text, D-174) isn't mine.
    const foreign = !!(msg.lang && msg.lang !== I18N.lang);
    m.id = msg.id;
    if (foreign) awaitTranslation(m, text, { from });
    floatMessage(from, text, foreign);
    if (!chatVisible()) setUnread(unread + 1);
  }

  // "Seen" under my latest message the other person has had on screen.
  function showSeen(upTo) {
    const entry = messages.get(upTo);
    if (!entry || !entry.mine) return;
    if (seenLi) seenLi.remove();
    seenLi = document.createElement('span');
    seenLi.className = 'msg-seen';
    seenLi.textContent = t('seen');
    entry.foot.appendChild(seenLi);
    entry.li.classList.add('seen');
  }
  function reportSeen() {
    if (!lastIncomingId || lastIncomingId === lastSeenSent || !chatVisible() || !socket || !socket.connected) return;
    lastSeenSent = lastIncomingId;
    socket.emit('seen', { upTo: lastIncomingId });
  }

  // ---- Photos (spec 12.1) ----------------------------------------------------------
  // Resized and re-encoded here, before upload: at most 1600 px and about
  // 500 KB, and the re-encode drops the photo's metadata (including where it
  // was taken).
  function photoView(msg) {
    const img = document.createElement('img');
    img.className = 'msg-photo';
    img.alt = t('photoMessage');
    img.loading = 'lazy';
    if (msg.width && msg.height) { img.width = Math.min(220, msg.width); img.height = Math.round(img.width * msg.height / msg.width); }
    img.src = msg.localUrl || `/api/photos/${encodeURIComponent(msg.mediaId)}?t=${encodeURIComponent(mediaToken)}`;
    img.addEventListener('click', (e) => { e.stopPropagation(); $('lightboxImg').src = img.src; $('lightbox').hidden = false; });
    return img;
  }
  $('lightbox').addEventListener('click', () => { $('lightbox').hidden = true; $('lightboxImg').removeAttribute('src'); });

  async function shrinkPhoto(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      let blob = null;
      for (const q of [0.85, 0.75, 0.62, 0.5]) {
        blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
        if (blob && blob.size <= 500 * 1024) break;
      }
      return blob ? { blob, width: w, height: h } : null;
    } catch { return null; } finally { URL.revokeObjectURL(url); }
  }
  $('photoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const shrunk = await shrinkPhoto(file);
    if (!shrunk) return osd(t('photoUnreadable'));
    sendChat('', { photo: { ...shrunk, url: URL.createObjectURL(shrunk.blob) } });
  });

  // ---- Voice messages (spec 12.2) ------------------------------------------------
  let activeVoice = null; // the <audio> playing now
  let duckedFrom = null;
  function duck(on) {
    if (on && duckedFrom === null) { duckedFrom = vid.volume; vid.volume = duckedFrom * 0.3; }
    if (!on && duckedFrom !== null) { vid.volume = duckedFrom; duckedFrom = null; }
  }
  function voicePlayer(msg) {
    const wrap = document.createElement('span');
    wrap.className = 'voice-msg';
    wrap.innerHTML = '<button type="button" class="voice-play"><svg class="i"><use href="#i-play"/></svg></button><span class="voice-bar"></span><span class="voice-len"></span>';
    const btn = wrap.querySelector('.voice-play');
    const bar = wrap.querySelector('.voice-bar');
    const len = wrap.querySelector('.voice-len');
    btn.setAttribute('aria-label', t('voicePlay'));
    len.textContent = fmtTime(msg.duration || 0);
    let audio = null;
    const icon = (id) => { btn.querySelector('use').setAttribute('href', `#${id}`); };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!audio) {
        audio = new Audio(msg.localUrl || `/api/voice/${encodeURIComponent(msg.mediaId)}?t=${encodeURIComponent(mediaToken)}`);
        if (window.AudioPrefs) window.AudioPrefs.route(audio); // the chosen output
        audio.preload = 'auto';
        audio.addEventListener('timeupdate', () => { if (audio.duration > 0 && Number.isFinite(audio.duration)) bar.style.setProperty('--p', `${(audio.currentTime / audio.duration) * 100}%`); });
        audio.addEventListener('play', () => { if (activeVoice && activeVoice !== audio) activeVoice.pause(); activeVoice = audio; duck(true); icon('i-pause'); });
        audio.addEventListener('pause', () => { if (activeVoice === audio) { activeVoice = null; duck(false); } icon('i-play'); });
        audio.addEventListener('ended', () => { bar.style.setProperty('--p', '0%'); });
      }
      if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    });
    return wrap;
  }

  const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const holdToRecord = window.matchMedia('(pointer: coarse)').matches;
  let rec = null; // { recorder, stream, chunks, startedAt, timer, cancelling, startX, startY }
  const micBtn = $('micBtn');
  micBtn.hidden = !canRecord;
  micBtn.setAttribute('aria-label', t(holdToRecord ? 'voiceRecord' : 'voiceRecordDesktop'));
  micBtn.title = micBtn.getAttribute('aria-label');
  $('recSend').hidden = holdToRecord;
  $('recCancel').hidden = holdToRecord;

  async function startRecording(ev) {
    if (rec || !canRecord) return;
    rec = { pending: true, cancelling: false, startX: ev && ev.clientX, startY: ev && ev.clientY };
    if (!prefs.get('micAsked', false)) { osd(t('voiceAskMic')); prefs.set('micAsked', true); }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: window.AudioPrefs ? window.AudioPrefs.constraints('voice') : { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      rec = null;
      osd(t('voiceNoMic'));
      return;
    }
    if (!rec) { stream.getTracks().forEach((tr) => tr.stop()); return; } // released before the microphone was ready
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find((x) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(x));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
    Object.assign(rec, { pending: false, recorder, stream, chunks: [], startedAt: performance.now() });
    recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) rec && rec.chunks.push(e.data); });
    recorder.start(250);
    micBtn.classList.add('recording');
    $('recBar').hidden = false;
    $('recBar').classList.remove('cancelling');
    $('recHint').textContent = t(holdToRecord ? 'voiceHoldHint' : 'voiceClickHint');
    // Holding: the finger stays on the microphone. Clicking: Send/Cancel replace the input.
    $('chatInputWrap').hidden = !holdToRecord;
    const tick = () => {
      if (!rec || !rec.startedAt) return;
      const secs = (performance.now() - rec.startedAt) / 1000;
      $('recTime').textContent = fmtTime(secs);
      if (secs >= 60) stopRecording(true);
    };
    rec.timer = setInterval(tick, 200);
    tick();
  }

  function stopRecording(send) {
    const r = rec;
    rec = null;
    if (!r) return;
    clearInterval(r.timer);
    micBtn.classList.remove('recording');
    $('recBar').hidden = true;
    $('chatInputWrap').hidden = false;
    if (!r.recorder) return; // still waiting for permission
    const duration = Math.round((performance.now() - r.startedAt) / 100) / 10;
    r.recorder.addEventListener('stop', () => {
      r.stream.getTracks().forEach((tr) => tr.stop());
      if (!send) return;
      if (duration < 0.7) { osd(t('voiceTooShort')); return; }
      const blob = new Blob(r.chunks, { type: r.recorder.mimeType || 'audio/webm' });
      sendChat('', { voiceClip: { blob, duration, url: URL.createObjectURL(blob) } });
    }, { once: true });
    try { r.recorder.stop(); } catch { r.stream.getTracks().forEach((tr) => tr.stop()); }
  }

  if (holdToRecord) {
    micBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); try { micBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ } startRecording(e); });
    micBtn.addEventListener('pointermove', (e) => {
      if (!rec || rec.startX === undefined) return;
      const away = Math.hypot(e.clientX - rec.startX, e.clientY - rec.startY) > 60;
      if (away !== rec.cancelling) {
        rec.cancelling = away;
        $('recBar').classList.toggle('cancelling', away);
        $('recHint').textContent = t(away ? 'voiceReleaseCancel' : 'voiceHoldHint');
      }
    });
    micBtn.addEventListener('pointerup', () => { if (rec) stopRecording(!rec.cancelling); });
    micBtn.addEventListener('pointercancel', () => stopRecording(false));
    micBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  } else {
    micBtn.addEventListener('click', (e) => { if (rec) stopRecording(true); else startRecording(e); });
  }
  $('recSend').addEventListener('click', () => stopRecording(true));
  $('recCancel').addEventListener('click', () => stopRecording(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && rec) { e.stopPropagation(); stopRecording(false); } }, true);

  // Bubbles over the video when the chat itself is out of view. A message
  // that's about to be translated waits for the translation.
  function floatMessage(from, text, waitForTranslation) {
    if (waitForTranslation || chatVisible()) return;
    const node = document.createElement('div');
    node.className = `float-msg role-${from}`;
    const b = document.createElement('b');
    b.textContent = nameOf(from);
    node.append(b, document.createTextNode(text));
    el.floatChat.appendChild(node);
    while (el.floatChat.children.length > 3) el.floatChat.firstChild.remove();
    setTimeout(() => { node.classList.add('leaving'); setTimeout(() => node.remove(), 600); }, 6500);
  }

  let typingHideTimer = null;
  function showTyping(from, on) {
    clearTimeout(typingHideTimer);
    if (!on || from === role) { el.typing.textContent = ''; return; }
    el.typing.textContent = t('typing', nameOf(from));
    typingHideTimer = setTimeout(() => { el.typing.textContent = ''; }, 6000);
  }

  let typingSentAt = 0;
  let typingStopTimer = null;
  function noteTyping() {
    if (!socket || !socket.connected) return;
    const now = performance.now();
    if (now - typingSentAt > 2500) { socket.emit('typing', true); typingSentAt = now; }
    clearTimeout(typingStopTimer);
    typingStopTimer = setTimeout(stopTyping, 3500);
  }
  function stopTyping() {
    clearTimeout(typingStopTimer);
    if (typingSentAt && socket && socket.connected) socket.emit('typing', false);
    typingSentAt = 0;
  }

  function setUnread(n) {
    unread = n;
    for (const b of [el.chatBadge, el.tabChatBadge]) {
      b.hidden = n === 0;
      b.textContent = n > 9 ? '9+' : String(n);
    }
  }

  el.chatInput.addEventListener('input', () => {
    el.send.disabled = el.chatInput.value.trim() === '';
    if (el.chatInput.value) noteTyping(); else stopTyping();
  });
  // Chinese (and other) input methods: while composing, Enter confirms the
  // characters and must not send. Some Android keyboards report key code
  // 229, and Safari fires Enter just after compositionend (spec 12.1).
  let composing = false;
  let compositionEndedAt = 0;
  el.chatInput.addEventListener('compositionstart', () => { composing = true; });
  el.chatInput.addEventListener('compositionend', () => { composing = false; compositionEndedAt = performance.now(); });
  el.chatInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.keyCode !== 229) return;
    if (composing || e.isComposing || e.keyCode === 229 || performance.now() - compositionEndedAt < 80) e.preventDefault();
  });
  el.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (composing) return;
    const text = el.chatInput.value.trim();
    if (!text) return;
    el.chatInput.value = '';
    el.send.disabled = true;
    stopTyping();
    sendChat(text);
  });
  el.chatInput.addEventListener('blur', stopTyping);

  // ===========================================================================
  // Layout: tabs, overlay mode (full screen / sideways phone), theater
  // ===========================================================================

  const landscapeQuery = window.matchMedia('(orientation: landscape) and (max-height: 540px)');
  const isFullscreen = () => (document.fullscreenElement || document.webkitFullscreenElement) === el.player;
  const overlayMode = () => isFullscreen() || landscapeQuery.matches;

  function chatVisible() {
    if (document.hidden) return false;
    if (overlayMode()) return !el.drawer.hidden;
    return el.tabChat.getAttribute('aria-selected') === 'true';
  }

  function selectTab(which) {
    const tabs = { chat: [el.tabChat, el.chatPanel], next: [el.tabNext, el.nextPanel], library: [el.tabLibrary, el.libraryPanel], mode: [$('tabMode'), $('modePanel')] };
    for (const [name, [tab, panel]] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected', String(name === which));
      panel.hidden = name !== which;
    }
    if (which === 'chat') {
      setUnread(0);
      el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
    }
    if (which === 'next') { el.tabNextBadge.hidden = true; seenWatchCount = watchItems.length; }
    if (which === 'library') loadLibrary();
  }
  el.tabChat.addEventListener('click', () => selectTab('chat'));
  $('tabMode').addEventListener('click', () => selectTab('mode'));
  $('setGuestModes').addEventListener('change', (e) => sendSettings({ guestSwitchModes: e.target.checked }));
  $('setSponsors').addEventListener('change', (e) => sendSettings({ autoSkipSponsors: e.target.checked }));

  // ---- A mode change (D-154): its stage, its tab, the cinema bits hidden ------
  function onModeChanged(mode) {
    const film = mode === 'cinema';
    $('modeStage').hidden = film;
    // Music and Karaoke's idle stage: the cast, in that mode's scenes (D-155).
    if ((mode === 'music' || mode === 'karaoke') && window.Cats) window.Cats.show($('modeCats'), mode); // the cats are Music's and Karaoke's
    if (mode === 'music' || mode === 'karaoke') { selectTab('mode'); if (musicUI) musicUI.refresh(); } // Karaoke uses Music's screen (D-183)
    if (mode === 'play') { selectTab('mode'); if (playUI) playUI.refresh(); } // Play's own stage (D-193)
    if (mode === 'explore') { selectTab('chat'); if (exploreUI) setTimeout(() => exploreUI.enter(), 0); } // Explore's map (D-197); the chat beside it
    if (mode === 'learn') { selectTab('chat'); if (learnUI) learnUI.load(); } // Learn (D-201)
    $('tabMode').hidden = film;
    if (!film) {
      $('modeStageTitle').textContent = t(`ms_${mode}_title`);
      $('modeStageText').textContent = t(`ms_${mode}_text`);
      $('tabModeLabel').textContent = t(`mode_${mode}`);
      $('modePanelTitle').textContent = t(`ms_${mode}_title`);
      $('modePanelText').textContent = t(`ms_${mode}_text`);
      const list = $('modePanelList'); list.innerHTML = '';
      for (const line of t(`mp_${mode}`) || []) { const li = document.createElement('li'); li.textContent = line; list.appendChild(li); }
      // The cinema tabs aren't there: show the mode's own (or chat).
      if (!el.nextPanel.hidden || !el.libraryPanel.hidden) selectTab('chat');
      if (loaded && !vid.paused) pauseLocal(); // the server paused it already; not "you paused"
    } else if (!$('modePanel').hidden) selectTab('chat');
    if (film) setVideoMeta(currentVideo); else document.title = `${t(`mode_${mode}`)} · Baby Streams`;
    updateMediaSession();
  }
  el.tabNext.addEventListener('click', () => selectTab('next'));
  el.tabLibrary.addEventListener('click', () => selectTab('library'));
  function openLibraryTab() {
    if (overlayMode() && isFullscreen()) toggleFullscreen();
    selectTab('library');
    if (window.matchMedia('(max-width: 900px)').matches) $('side').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ===========================================================================
  // Library and watchlist (spec 13.3–13.4)
  // ===========================================================================

  let libraryData = null;      // { full, items, continueWatching, libraryOnline }
  let libraryLoadedOnce = false;
  let libraryLoading = false;
  let seenWatchCount = 0;

  function loadLibrary() {
    if (!socket || !socket.connected || !joinedOnce || libraryLoading) return;
    libraryLoading = true;
    if (!libraryData) { el.libState.hidden = false; el.libState.textContent = t('libLoading'); }
    socket.timeout(10000).emit('library', {}, (err, res) => {
      libraryLoading = false;
      if (err || !res || !res.ok) {
        if (!libraryData) el.libState.textContent = t('libFailed');
        return;
      }
      libraryData = res;
      libraryLoadedOnce = true;
      renderLibrary();
    });
  }

  function fmtRuntime(sec) {
    if (!sec) return '';
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
  }

  function libItem(it, { progress = null } = {}) {
    const li = document.createElement('li');
    li.className = 'lib-item';
    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'lib-main';
    main.innerHTML = '<span class="lib-poster"></span><span class="lib-text"><span class="lib-title"></span><span class="lib-meta"></span></span>';
    const poster = main.querySelector('.lib-poster');
    if (it.poster) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', () => { poster.innerHTML = ''; if (window.Art) Art.fill(poster, it.title); }, { once: true });
      img.src = it.poster;
      poster.appendChild(img);
    } else if (window.Art) {
      Art.fill(poster, it.title);
    } else {
      poster.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-film"/></svg>';
    }
    main.querySelector('.lib-title').textContent = it.title;
    const meta = [];
    if (it.series && it.series.label) meta.push(it.series.label);
    if (it.live) meta.push(t('live'));
    if (it.year) meta.push(String(it.year));
    if (it.runtimeSeconds) meta.push(fmtRuntime(it.runtimeSeconds));
    if (progress && progress.position) meta.push(fmtTime(progress.position));
    main.querySelector('.lib-meta').textContent = meta.join(' · ');
    if (progress && progress.duration) {
      const bar = document.createElement('span');
      bar.className = 'lib-progress';
      bar.style.setProperty('--p', `${clamp(progress.position / progress.duration, 0, 1) * 100}%`);
      main.appendChild(bar);
    }
    const playing = currentVideo && currentVideo.id === it.id;
    if (playing) main.setAttribute('aria-current', 'true');
    if (it.hidden) main.classList.add('is-hidden');
    li.appendChild(main);
    main.addEventListener('click', () => openTitle(it.id));
    if (role === 'host') {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'icon-btn small lib-add';
      add.setAttribute('aria-label', t('addToWatchlist'));
      add.title = t('addToWatchlist');
      add.innerHTML = '<svg class="i"><use href="#i-plus"/></svg>';
      add.addEventListener('click', () => addToWatchlist(it.id));
      li.appendChild(add);
    }
    return li;
  }

  // ---- Title page (spec 13.3) ------------------------------------------------
  const titleSheet = $('titleSheet');
  let titleShown = null;
  const overviewCache = new Map(); // titleKey -> translated overview
  function closeTitle() { titleSheet.hidden = true; titleShown = null; }
  $('tsClose').addEventListener('click', closeTitle);
  titleSheet.addEventListener('click', (e) => { if (e.target === titleSheet) closeTitle(); });

  function openTitle(titleKey) {
    if (!socket || !socket.connected) return osd(t('reconnecting'));
    socket.timeout(8000).emit('title:info', { titleKey }, (err, res) => {
      if (err || !res || !res.ok) return osd(t('titleUnavailable'));
      titleShown = res.title;
      renderTitle();
      titleSheet.hidden = false;
    });
  }
  function startTitle(key, opts) {
    closeTitle();
    requestTitle(key, opts);
    if (window.matchMedia('(max-width: 900px)').matches) el.player.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function renderTitle() {
    const v = titleShown;
    if (!v) return;
    $('tsTitle').textContent = v.title;
    const poster = $('tsPoster');
    poster.innerHTML = '';
    if (v.poster) {
      const img = document.createElement('img');
      img.alt = '';
      img.addEventListener('error', () => { poster.innerHTML = ''; if (window.Art) Art.fill(poster, v.series ? v.series.title : v.title); }, { once: true });
      img.src = v.poster;
      poster.appendChild(img);
    } else if (window.Art) Art.fill(poster, v.series ? v.series.title : v.title);
    else poster.innerHTML = '<svg class="i"><use href="#i-film"/></svg>';
    $('tsMeta').textContent = [v.year, fmtRuntime(v.runtimeSeconds), v.live ? t('live') : null, ...(v.genres || []).slice(0, 3)].filter(Boolean).join(' · ');
    const badges = $('tsBadges');
    badges.innerHTML = '';
    const badge = (text, cls = '') => { const b = document.createElement('span'); b.className = `ts-badge ${cls}`; b.textContent = text; badges.appendChild(b); };
    if (v.playing) badge(t('nowPlayingBadge'), 'zh');
    const work = v.work || {};
    if (v.hasChinese) badge(t('zhSubs'), 'zh');
    else if (work.chinese) badge(t('zhSubsMaking'), 'zh busy'); // being made (spec 13.3)
    if (v.prepared) badge(t('prepDone'), 'smooth');
    else if (Number.isFinite(work.preparing)) badge(t('prepGoing', Math.round(work.preparing * 100)), 'smooth busy');
    for (const l of v.subtitleLanguages.filter((x) => x !== 'zh' && x !== 'und')) badge(l.toUpperCase());
    if (v.onWatchlist) badge(t('onWatchlist'));
    if (v.hidden) badge(t('hiddenFromGuest'), 'hidden-badge');
    const prog = $('tsProgress');
    prog.hidden = !v.progress;
    if (v.progress) prog.textContent = t('leftOffAt', fmtTime(v.progress.position), v.progress.duration ? fmtTime(v.progress.duration) : null);
    // The overview comes from Jellyfin in English; translated on request for a Chinese reader.
    const ov = $('tsOverview');
    ov.textContent = v.overview || '';
    const tr = $('tsTranslate');
    tr.hidden = !v.overview || I18N.lang !== 'zh';
    tr.textContent = t('translateOverview');
    tr.onclick = async () => {
      if (ov.dataset.translated === 'true') { ov.textContent = v.overview; ov.dataset.translated = 'false'; tr.textContent = t('translateOverview'); return; }
      tr.disabled = true;
      let text = overviewCache.get(v.id);
      if (!text) { text = await translate(v.overview, 'en', 'zh'); if (text) overviewCache.set(v.id, text); }
      tr.disabled = false;
      if (!text) return osd(t('libFailed'));
      ov.textContent = text;
      ov.dataset.translated = 'true';
      tr.textContent = t('showOriginalOverview');
    };
    ov.dataset.translated = 'false';
    // Actions.
    const actions = $('tsActions');
    actions.innerHTML = '';
    const btn = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = `btn ${cls}`; b.textContent = label; b.addEventListener('click', fn); actions.appendChild(b); return b; };
    if (role === 'host') {
      if (!v.pending) {
        btn(v.progress ? t('resumeFrom', fmtTime(v.progress.position)) : t('watchTogether'), 'primary', () => startTitle(v.id, { resume: true, startNow: true })).id = 'tsPlay';
        if (v.progress) btn(t('fromBeginning'), '', () => startTitle(v.id, { resume: false, startNow: true })).id = 'tsRestart';
      }
      if (!v.onWatchlist) btn(t('addToWatchlist'), '', () => { addToWatchlist(v.id); closeTitle(); }).id = 'tsAdd';
      // Make Chinese subtitles, and Prepare for smooth playback (spec 13.3, D-141).
      const H = { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token };
      if (!v.hasChinese && !work.chinese && work.canChinese && !v.live && !v.pending) {
        btn(t('makeChinese'), '', async (e) => {
          e.currentTarget.disabled = true;
          const r = await fetch(`/api/titles/${encodeURIComponent(v.id)}/chinese`, { method: 'POST', headers: H, body: '{}' }).then((x) => x.json()).catch(() => ({}));
          osd(t(r.ok ? 'makeChineseStarted' : 'couldNotAdd'));
          if (r.ok) { v.work = { ...work, chinese: true }; renderTitle(); }
        }).id = 'tsChinese';
      }
      btn(v.hidden ? t('unhideFromGuest') : t('hideFromGuest'), 'ghost', () => {
        socket.timeout(6000).emit('title:hide', { titleKey: v.id, hidden: !v.hidden }, (err, res) => {
          if (err || !res || !res.ok) return osd(t('couldNotAdd'));
          v.hidden = res.hidden;
          renderTitle();
          loadLibrary();
        });
      }).id = 'tsHide';
    } else if (!v.playing && !v.onWatchlist) {
      btn(t('request'), 'primary', () => { addToWatchlist(v.id); closeTitle(); }).id = 'tsRequest';
    }
    // Episodes of a show.
    const eps = (v.series && v.series.episodes) || [];
    $('tsEpisodesBlock').hidden = eps.length < 2;
    const list = $('tsEpisodes');
    list.innerHTML = '';
    for (const ep of eps) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ep';
      const current = ep.videoId === v.id;
      if (current) b.setAttribute('aria-current', 'true');
      b.innerHTML = '<span class="ep-num"></span><span class="ep-text"><span class="ep-title"></span></span>';
      b.querySelector('.ep-num').textContent = ep.episodeNumber;
      b.querySelector('.ep-title').textContent = ep.title;
      b.addEventListener('click', () => (current ? null : openTitle(ep.videoId)));
      li.appendChild(b);
      list.appendChild(li);
    }
  }

  const libSource = 'library'; // (the laptop version also searched YouTube here)
  el.libSearch.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el.libSearch.value) { e.preventDefault(); el.libSearch.value = ''; el.libSearch.dispatchEvent(new Event('input')); } });

  function renderLibrary() {
    if (libSource === 'youtube') return; // the YouTube results are showing
    const data = libraryData;
    if (!data) return;
    const q = el.libSearch.value.trim().toLowerCase();
    const match = (it) => !q || it.title.toLowerCase().includes(q) || (it.series && it.series.title && it.series.title.toLowerCase().includes(q));
    const byId = new Map(data.items.map((it) => [it.id, it]));
    // Continue watching: only titles this viewer may see.
    const cont = q ? [] : data.continueWatching.filter((c) => byId.has(c.id)).slice(0, 6);
    el.libContinue.innerHTML = '';
    for (const c of cont) el.libContinue.appendChild(libItem(byId.get(c.id), { progress: c }));
    el.libContinueBlock.hidden = cont.length === 0;

    // Newest first; episodes of one show stay together in order.
    const items = data.items.filter(match).slice().sort((a, b) => {
      const sa = a.series ? a.series.title : null;
      const sb = b.series ? b.series.title : null;
      if (sa && sa === sb) return (a.series.episodeNumber || 0) - (b.series.episodeNumber || 0);
      return (b.addedAt || 0) - (a.addedAt || 0) || a.title.localeCompare(b.title);
    });
    // A show is one entry ("3 episodes"); its page lists the episodes. It
    // opens on the next one to watch.
    el.libList.innerHTML = '';
    const shows = new Map();
    const rows = [];
    for (const it of items) {
      const key = it.series && it.series.title;
      if (!key) { rows.push(it); continue; }
      if (!shows.has(key)) { const row = { ...it, title: key, showCount: 0, episodes: [] }; shows.set(key, row); rows.push(row); }
      const row = shows.get(key);
      row.showCount++;
      row.episodes.push(it);
    }
    const progress = new Map(data.continueWatching.map((c) => [c.id, c]));
    for (const row of shows.values()) {
      const next = row.episodes.find((e) => progress.has(e.id)) || row.episodes[0];
      row.id = next.id;
      row.series = { title: row.title, label: t('episodeCount', row.showCount) };
    }
    // Sections, like a streaming app's home: Recently added, Shows, Films,
    // Links, Prepared videos. A search, or the guest's "watched together"
    // view, is one plain list.
    const section = (title, list) => {
      if (!list.length) return;
      if (title) { const h = document.createElement('h3'); h.className = 'panel-h lib-sec-h'; h.textContent = title; el.libList.appendChild(h); }
      const ol = document.createElement('ol');
      ol.className = 'lib-list';
      for (const it of list.slice(0, 200)) ol.appendChild(libItem(it));
      el.libList.appendChild(ol);
    };
    const sectioned = data.full && !q && rows.length > 6;
    if (!sectioned) section(null, rows);
    else {
      const weekAgo = Date.now() - 14 * 24 * 3600 * 1000;
      const recent = rows.filter((r) => r.addedAt && r.addedAt > weekAgo).sort((a, b) => b.addedAt - a.addedAt).slice(0, 6);
      section(t('libRecent'), recent);
      section(t('libShows'), rows.filter((r) => r.showCount));
      section(t('libFilms'), rows.filter((r) => !r.showCount && r.kind === 'library'));
      section(t('libLinks'), rows.filter((r) => r.kind === 'link'));
      section(t('libPrepared'), rows.filter((r) => !r.showCount && r.kind === 'video'));
    }
    el.libAllHeading.hidden = sectioned;
    el.libAllHeading.textContent = data.full ? (q ? t('libResults') : t('libAll')) : t('libWatchedTogether');
    el.libAllBlock.hidden = items.length === 0;
    let state = '';
    if (data.libraryOnline === false && data.full) state = t('libOffline');
    if (!items.length) state = q ? t('libNoMatch') : (data.full ? (state || t('libEmpty')) : t('libGuestEmpty'));
    el.libState.textContent = state;
    el.libState.hidden = !state;
  }
  el.libSearch.addEventListener('input', renderLibrary);

  function addToWatchlist(titleKey) {
    if (!socket || !socket.connected) return osd(t('reconnecting'));
    socket.timeout(6000).emit('watchlist:add', { titleKey }, (err, res) => {
      if (err || !res || !res.ok) return osd(t('couldNotAdd'));
      osd(t(res.duplicate ? 'alreadyListed' : 'requested'));
    });
  }

  function renderWatchlist() {
    el.watchList.innerHTML = '';
    el.watchEmpty.hidden = watchItems.length > 0;
    watchItems.forEach((w, i) => {
      const li = document.createElement('li');
      li.className = `watch-item by-${w.addedBy}`;
      li.innerHTML = '<span class="watch-text"><span class="watch-title"></span><span class="watch-by"></span></span><span class="watch-actions"></span>';
      li.querySelector('.watch-title').textContent = w.title || w.note || '—';
      const by = w.addedBy === 'guest' ? t('requestedBy', nameOf('guest')) : t('addedBy', nameOf('host'));
      li.querySelector('.watch-by').textContent = w.title && w.note ? `${by} — ${w.note}` : by;
      const actions = li.querySelector('.watch-actions');
      const btn = (icon, label, fn, cls = '') => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `icon-btn small ${cls}`;
        b.setAttribute('aria-label', label);
        b.title = label;
        b.innerHTML = `<svg class="i"><use href="#${icon}"/></svg>`;
        b.addEventListener('click', fn);
        actions.appendChild(b);
        return b;
      };
      const send = (ev, msg) => socket && socket.connected && socket.timeout(6000).emit(ev, msg, () => {});
      if (role === 'host') {
        if (w.titleKey && !w.missing) btn('i-play', t('playNow'), () => requestTitle(w.titleKey, { resume: true }), 'accent');
        if (i > 0) btn('i-up', t('moveUp'), () => send('watchlist:move', { id: w.id, dir: -1 }));
        if (i < watchItems.length - 1) btn('i-down', t('moveDown'), () => send('watchlist:move', { id: w.id, dir: 1 }));
      }
      if (role === 'host' || w.addedBy === role) btn('i-close', t('remove'), () => send('watchlist:remove', { id: w.id }));
      el.watchList.appendChild(li);
    });
    // A new request while looking elsewhere: badge on the tab.
    const unseen = watchItems.length - seenWatchCount;
    if (el.nextPanel.hidden && unseen > 0 && joinedOnce) { el.tabNextBadge.textContent = String(unseen); el.tabNextBadge.hidden = false; }
    if (!el.nextPanel.hidden) seenWatchCount = watchItems.length;
    if (seenWatchCount > watchItems.length) seenWatchCount = watchItems.length;
  }
  el.requestForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const note = el.requestInput.value.trim();
    if (!note || !socket || !socket.connected) return;
    socket.timeout(6000).emit('watchlist:add', { note }, (err, res) => {
      if (err || !res || !res.ok) return osd(t('couldNotAdd'));
      el.requestInput.value = '';
    });
  });

  // --- Next episode countdown (spec 13.5): 10 s for both, host can cancel ---
  let upNext = null; // { timer, tick, titleKey }
  function startUpNext(next) {
    cancelUpNext(false);
    const until = Date.now() + 10000;
    upNext = { titleKey: next.videoId, until };
    if (socket && socket.connected) socket.emit('upnext', { state: 'start', titleKey: next.videoId, title: next.title, seconds: 10 });
    renderUpNext(next.title);
    upNext.timer = setTimeout(() => { const k = upNext && upNext.titleKey; cancelUpNext(false); if (k) requestTitle(k, { resume: false, startNow: true }); }, 10000);
  }
  function showUpNext(m) {
    if (!m || m.state !== 'start') { cancelUpNext(false); return; }
    cancelUpNext(false);
    upNext = { titleKey: m.titleKey, until: Date.now() + (Math.min(15, Math.max(1, Number(m.seconds) || 10)) * 1000) };
    renderUpNext(typeof m.title === 'string' ? m.title.slice(0, 120) : '');
  }
  function renderUpNext(title) {
    el.upnextTitle.textContent = title || '';
    el.upnext.hidden = false;
    const tick = () => {
      if (!upNext) return;
      const left = Math.max(0, Math.ceil((upNext.until - Date.now()) / 1000));
      el.upnextText.textContent = t('upnextIn', left);
      if (left <= 0 && role === 'guest') cancelUpNext(false);
    };
    tick();
    upNext.tick = setInterval(tick, 250);
  }
  function cancelUpNext(announce) {
    if (!upNext) return;
    clearTimeout(upNext.timer);
    clearInterval(upNext.tick);
    upNext = null;
    el.upnext.hidden = true;
    if (announce && role === 'host') {
      if (socket && socket.connected) socket.emit('upnext', { state: 'cancel' });
      osd(t('upnextCancelled'));
    }
  }
  $('upnextCancel').addEventListener('click', () => cancelUpNext(true));
  $('upnextNow').addEventListener('click', () => { const k = upNext && upNext.titleKey; cancelUpNext(false); if (k) requestTitle(k, { resume: false, startNow: true }); });

  function updateOverlayMode() {
    const on = overlayMode();
    document.body.classList.toggle('overlay-mode', on);
    if (on && el.chatHome.parentElement !== el.drawerSlot) {
      el.drawerSlot.appendChild(el.chatHome);
    } else if (!on && el.chatHome.parentElement !== el.chatPanel) {
      el.chatPanel.appendChild(el.chatHome);
      el.drawer.hidden = true;
      el.player.classList.remove('drawer-open');
    }
    useIcon(el.fs, isFullscreen() ? 'i-fs-exit' : 'i-fs');
    setLabel(el.fs, isFullscreen() ? 'exitFullscreen' : 'fullscreen');
  }
  if (landscapeQuery.addEventListener) landscapeQuery.addEventListener('change', updateOverlayMode);
  else if (landscapeQuery.addListener) landscapeQuery.addListener(updateOverlayMode);
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  function onFsChange() {
    if (!isFullscreen() && screen.orientation && screen.orientation.unlock) {
      try { screen.orientation.unlock(); } catch { /* not supported */ }
    }
    updateOverlayMode();
  }

  function toggleDrawer(force) {
    const open = typeof force === 'boolean' ? force : el.drawer.hidden;
    el.drawer.hidden = !open;
    el.player.classList.toggle('drawer-open', open);
    if (open) {
      setUnread(0);
      el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
      showControls();
    }
  }
  el.chatToggle.addEventListener('click', () => toggleDrawer());
  el.drawerClose.addEventListener('click', () => toggleDrawer(false));

  async function toggleFullscreen() {
    if (isFullscreen()) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      return;
    }
    const p = el.player;
    if (p.requestFullscreen) {
      try {
        await p.requestFullscreen({ navigationUI: 'hide' });
        if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
      } catch { /* refused */ }
    } else if (p.webkitRequestFullscreen) {
      p.webkitRequestFullscreen();
    } else if (vid.webkitEnterFullscreen) {
      vid.webkitEnterFullscreen(); // iPhone: only the native player can go full screen
    }
  }

  function setTheater(on) {
    el.watch.classList.toggle('theater', on);
    prefs.set('theater', on);
    useIcon(el.theater, on ? 'i-theater-exit' : 'i-theater');
    setLabel(el.theater, on ? 'exitTheater' : 'theater');
  }

  // ===========================================================================
  // Controls: visibility, buttons, timeline, keyboard, gestures
  // ===========================================================================

  let idleTimer = null;
  const menusOpen = () => !el.menu.hidden || !el.picker.hidden || !el.drawer.hidden;
  function showControls() {
    el.player.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(maybeHideControls, 2800);
  }
  function maybeHideControls() {
    // Keyboard focus keeps the controls up (for keyboard users); a mouse
    // click leaves focus on the button too, which used to keep them on
    // screen forever in full screen (reported).
    const kbFocus = el.controls.querySelector(':focus-visible');
    if (vid.paused || dragging || menusOpen() || blocked || !loaded
        || el.controls.matches(':hover') || kbFocus) {
      idleTimer = setTimeout(maybeHideControls, 1500);
      return;
    }
    el.player.classList.add('idle');
  }
  function hideControlsNow() {
    if (vid.paused || menusOpen()) return;
    clearTimeout(idleTimer);
    el.player.classList.add('idle');
  }
  el.player.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showControls(); });
  el.player.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !vid.paused && !menusOpen()) hideControlsNow(); });
  el.controls.addEventListener('focusin', showControls);
  // A mouse click shouldn't leave focus parked on a control button.
  el.controls.addEventListener('pointerup', (e) => {
    const b = e.target.closest('button');
    if (b && e.pointerType === 'mouse') setTimeout(() => { if (document.activeElement === b) b.blur(); }, 0);
  });
  document.addEventListener('fullscreenchange', showControls);
  document.addEventListener('webkitfullscreenchange', showControls);

  function closeMenus() {
    el.menu.hidden = true;
    el.picker.hidden = true;
    el.cc.setAttribute('aria-expanded', 'false');
  }

  el.play.addEventListener('click', togglePlay);
  el.back10.addEventListener('click', () => skip(-10));
  el.fwd10.addEventListener('click', () => skip(10));
  el.next.addEventListener('click', () => { const n = nextEpisode(); if (n) requestEpisode(n.videoId); });
  $('nextEpBtn').addEventListener('click', () => { const n = nextEpisode(); if (n) requestEpisode(n.videoId); });
  $('prevEpBtn').addEventListener('click', () => { const p = prevEpisode(); if (p) requestEpisode(p.videoId); });
  $('stopNowBtn').addEventListener('click', () => { if (share) stopShare(); else if (currentVideo) requestTitle(null); });
  el.mute.addEventListener('click', () => {
    // An automatic (browser-forced) mute: this click turns the sound on.
    vid.muted = autoMuted ? false : !vid.muted;
    if (!vid.muted && vid.volume === 0) vid.volume = 0.6;
    sessionMuted = vid.muted;
    autoMuted = false;
    el.unmute.hidden = true;
    renderVolume();
  });
  el.vol.addEventListener('input', () => {
    vid.volume = Number(el.vol.value);
    vid.muted = vid.volume === 0;
    sessionMuted = vid.muted;
    autoMuted = false;
    prefs.set('volume', vid.volume);
  });
  el.unmute.addEventListener('click', (e) => { e.stopPropagation(); unmuteFromGesture(); });
  el.start.addEventListener('click', () => {
    vid.muted = sessionMuted;
    if (role === 'host') hostRealign = true;
    setBlocked(false);
    playLocal({ gesture: true });
    if (role === 'guest') setTimeout(guestTick, 50);
  });
  el.syncChip.addEventListener('click', () => { if (el.syncChip.dataset.kind === 'action') setHeld(false); });
  el.cc.addEventListener('click', (e) => {
    e.stopPropagation();
    closeMenus();
    if (subs) subs.open();
  });
  el.react.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = el.picker.hidden;
    closeMenus();
    el.picker.hidden = !open;
  });
  el.picker.addEventListener('click', (e) => {
    const b = e.target.closest('[data-react]');
    if (!b) return;
    sendReaction(b.dataset.react);
    el.picker.hidden = true;
  });
  el.quickReact.addEventListener('click', (e) => {
    const b = e.target.closest('[data-react]');
    if (b) sendReaction(b.dataset.react);
  });
  el.theater.addEventListener('click', () => setTheater(!el.watch.classList.contains('theater')));
  el.fs.addEventListener('click', toggleFullscreen);
  document.addEventListener('click', (e) => {
    if (!el.menu.hidden && !el.menu.contains(e.target)) closeMenus();
    if (!el.picker.hidden && !el.picker.contains(e.target) && e.target !== el.react) el.picker.hidden = true;
  });
  el.guestControl.addEventListener('change', () => {
    if (role !== 'host' || !socket || !socket.connected) return;
    socket.timeout(6000).emit('settings', { guestControl: el.guestControl.checked }, (err, res) => {
      if (!err && res && res.ok) { settings = res.settings; applySettings(); }
      else el.guestControl.checked = !!settings.guestControl;
    });
  });

  // Timeline: drag previews; the seek is committed once, on release, so a
  // scrub doesn't fire dozens of seeks across the network.
  function fractionAt(clientX) {
    const r = el.timeline.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1);
  }
  function showTip(f) {
    const d = vid.duration;
    if (!Number.isFinite(d)) return;
    el.tlTip.textContent = fmtTime(f * d);
    const r = el.timeline.getBoundingClientRect();
    const half = el.tlTip.offsetWidth / 2;
    el.tlTip.style.left = `${clamp(f * r.width, half, r.width - half)}px`;
  }
  el.timeline.addEventListener('pointerdown', (e) => {
    if (!canControl() || !loaded || e.button > 0) return;
    e.preventDefault();
    el.timeline.setPointerCapture(e.pointerId);
    dragging = true;
    dragFraction = fractionAt(e.clientX);
    el.timeline.classList.add('dragging');
    showTip(dragFraction);
    renderTime();
    showControls();
  });
  el.timeline.addEventListener('pointermove', (e) => {
    const f = fractionAt(e.clientX);
    if (dragging) { dragFraction = f; renderTime(); }
    showTip(f);
  });
  function endDrag(commit) {
    if (!dragging) return;
    dragging = false;
    el.timeline.classList.remove('dragging');
    if (commit && Number.isFinite(vid.duration)) userAct('seek', toCanonical(dragFraction * vid.duration));
    renderTime();
  }
  el.timeline.addEventListener('pointerup', () => endDrag(true));
  el.timeline.addEventListener('pointercancel', () => endDrag(false));
  el.timeline.addEventListener('keydown', (e) => {
    if (!canControl()) return;
    const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -60, PageUp: 60 }[e.key];
    if (step) { e.preventDefault(); e.stopPropagation(); skip(step); }
    if (e.key === 'Home') { e.preventDefault(); userAct('seek', toCanonical(0)); }
    if (e.key === 'End' && Number.isFinite(vid.duration)) { e.preventDefault(); userAct('seek', durationCanonical() - 1); }
  });

  // Video surface: mouse click toggles play, double-click full screen.
  // Touch: tap shows/hides the controls; double-tap the left or right
  // third skips 10s (when you're allowed to control playback).
  let clickTimer = null;
  let lastTap = { at: 0, side: null, hid: false };
  el.gesture.addEventListener('pointerup', (e) => {
    if (menusOpen()) { closeMenus(); if (!el.drawer.hidden && overlayMode()) toggleDrawer(false); return; }
    if (blocked) return;
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      clearTimeout(clickTimer);
      clickTimer = setTimeout(togglePlay, 220);
      return;
    }
    const r = el.gesture.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const side = x < 0.35 ? 'left' : x > 0.65 ? 'right' : 'center';
    const now = performance.now();
    if (side !== 'center' && side === lastTap.side && now - lastTap.at < 320 && canControl()) {
      skip(side === 'left' ? -10 : 10);
      ripple(side);
      if (lastTap.hid) showControls();
      lastTap = { at: now, side, hid: false };
      return;
    }
    const wasIdle = el.player.classList.contains('idle');
    if (wasIdle) showControls(); else hideControlsNow();
    lastTap = { at: now, side, hid: !wasIdle };
  });
  el.gesture.addEventListener('dblclick', (e) => {
    clearTimeout(clickTimer);
    e.preventDefault();
    toggleFullscreen();
  });

  function ripple(side) {
    const node = side === 'left' ? el.rippleL : el.rippleR;
    node.classList.add('show');
    clearTimeout(node._t);
    node._t = setTimeout(() => node.classList.remove('show'), 350);
  }

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (!loaded) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const handled = {
      ' ': togglePlay, k: togglePlay,
      j: () => skip(-10), l: () => skip(10),
      ArrowLeft: () => skip(-5), ArrowRight: () => skip(5),
      f: toggleFullscreen, m: () => el.mute.click(),
      t: () => setTheater(!el.watch.classList.contains('theater')),
      c: () => { if (!el.cc.hidden) el.cc.click(); },
      ArrowUp: () => { vid.muted = false; vid.volume = clamp(vid.volume + 0.1, 0, 1); prefs.set('volume', vid.volume); },
      ArrowDown: () => { vid.volume = clamp(vid.volume - 0.1, 0, 1); prefs.set('volume', vid.volume); },
      '/': () => { if (overlayMode()) toggleDrawer(true); else selectTab('chat'); el.chatInput.focus(); },
      i: () => setStats(statsBox.hidden),
      Escape: () => { closeMenus(); if (subs && subs.isOpen()) subs.close(); if (overlayMode()) toggleDrawer(false); },
    }[k];
    if (!handled) return;
    if (e.target.closest && e.target.closest('button') && (k === ' ' || k === 'Enter')) return; // let buttons be buttons
    e.preventDefault();
    handled();
    showControls();
  });

  // Lock screen / headset / media keys.
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch { /* unsupported action */ } };
    set('play', () => userAct('play'));
    set('pause', () => userAct('pause'));
    set('seekbackward', (d) => skip(-((d && d.seekOffset) || 10)));
    set('seekforward', (d) => skip((d && d.seekOffset) || 10));
    set('seekto', (d) => { if (d && Number.isFinite(d.seekTime)) userAct('seek', toCanonical(d.seekTime)); });
  }

  // Keep a phone's screen on while watching.
  let wakeLock = null;
  async function acquireWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock || document.hidden) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  }
  function releaseWakeLock() {
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  // Back from the background (reported: after a minimised phone came back
  // to a new episode it buffered forever) (D-129). Phones silently drop the
  // connection or stall loads while minimised, so on return: (1) test the
  // connection now, reconnecting at once if it doesn't answer (the join
  // brings the room's current title and position); (2) a few seconds later,
  // if the film should be playing but isn't moving, reload it where the room is.
  let hiddenAt = 0;
  function resumeCheck() {
    if (!socket) return;
    const started = performance.now();
    if (!socket.connected) { socket.connect(); return; }
    socket.timeout(3000).emit('time', Date.now(), (err) => {
      if (err) { socket.disconnect(); setTimeout(() => socket.connect(), 100); return; } // dead: reconnect now
      setTimeout(() => {
        if (document.hidden || role !== 'guest' || !shared || !shared.playing || held || blocked || isScreen()) return;
        const t0 = vid.currentTime;
        setTimeout(() => {
          if (document.hidden || !shared || !shared.playing || held) return;
          if (Math.abs(vid.currentTime - t0) < 0.05 || !loaded || vid.readyState < 2) reloadAtRoom('resume');
        }, 1500);
      }, Math.max(0, 2500 - (performance.now() - started)));
    });
  }
  // The current title, freshly loaded at the room's position.
  let lastReloadAt = 0; let reloadsInARow = 0;
  function reloadAtRoom(why) {
    if (!currentVideo || currentVideo.pending) return;
    const now = performance.now();
    reloadsInARow = now - lastReloadAt < 30000 ? reloadsInARow + 1 : 1;
    lastReloadAt = now;
    // Reloading twice didn't help: start over with a fresh connection and join.
    if (reloadsInARow > 2 && socket) { reloadsInARow = 0; socket.disconnect(); setTimeout(() => socket.connect(), 100); return; }
    destroyHls();
    loadVariant(pickVariant(null), role === 'host' ? hostExpected() : sharedExpected() + (shared && shared.playing ? follow.seekCost : 0));
    console.info(`[resume] reloaded (${why})`);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = performance.now(); return; }
    pingBurst(3);
    if (!vid.paused) acquireWakeLock();
    if (hiddenAt && performance.now() - hiddenAt > 3000) resumeCheck();
    hiddenAt = 0;
    guestTick();
    if (chatVisible()) setUnread(0);
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) resumeCheck(); }); // back from the page cache

  // iOS: keep the layout matched to the visible area when the keyboard opens.
  // The layout follows the visible area, every frame (iOS shrinks and pans
  // it as the keyboard comes up) (D-127).
  let pinRaf = 0;
  function setAppHeight() {
    cancelAnimationFrame(pinRaf);
    pinRaf = requestAnimationFrame(() => {
      const vv = window.visualViewport;
      const root = document.documentElement.style;
      root.setProperty('--app-h', `${Math.round(vv ? vv.height : window.innerHeight)}px`);
      root.setProperty('--vv-top', `${Math.round(vv ? vv.offsetTop : 0)}px`);
      const h = vv ? vv.height : window.innerHeight;
      fullH = Math.max(fullH, h);
      if (document.body.classList.contains('chat-focus')) {
        if (chatStick) el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
        // The keyboard came up, then went away with the box still focused
        // (Android's Back button): leave the chat layout too.
        if (h < fullH * 0.8) kbSeen = true;
        else if (kbSeen && h > fullH * 0.92) { kbSeen = false; el.chatInput.blur(); }
      }
    });
  }
  // Typing in chat on a phone (reported: janky). The rearrangement happens
  // the moment the box is tapped, with no animation of its own, so the
  // keyboard's slide is the only motion: details, tabs and quick reactions
  // step aside, the call shrinks to its one line, the film stays on top and
  // the chat fills the rest, newest message above the box. Sending keeps the
  // keyboard up (D-127).
  const phoneLayout = window.matchMedia('(max-width: 820px) and (pointer: coarse)');
  let chatStick = true;
  let fullH = 0; let kbSeen = false;
  window.addEventListener('orientationchange', () => { fullH = 0; });
  let leaveTimer = 0;
  el.chatScroll.addEventListener('scroll', () => { chatStick = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight < 40; }, { passive: true });
  function enterChatFocus() {
    clearTimeout(leaveTimer);
    if (!phoneLayout.matches || document.body.classList.contains('chat-focus')) return;
    chatStick = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight < 40;
    kbSeen = false;
    document.body.classList.add('chat-focus');
    if (chatStick) el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
    setAppHeight();
  }
  function leaveChatFocus() {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if (document.activeElement === el.chatInput) return;
      document.body.classList.remove('chat-focus');
      setAppHeight();
    }, 150);
  }
  setAppHeight();
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', setAppHeight);
    window.visualViewport.addEventListener('scroll', setAppHeight);
  }
  window.addEventListener('resize', setAppHeight);
  el.chatInput.addEventListener('focus', enterChatFocus);
  el.chatInput.addEventListener('blur', leaveChatFocus);
  // Tapping send (or a reaction) doesn't take the focus, so the keyboard stays.
  for (const b2 of [el.send]) b2.addEventListener('pointerdown', (e) => { if (document.activeElement === el.chatInput) e.preventDefault(); });

  // WeChat / QQ in-app browsers: video takeover, unreliable full screen,
  // no "add to home screen". Show exactly how to open the real browser.
  (function warnInAppBrowser() {
    if (!env.inApp || prefs.get('dismissedInAppWarning', false)) return;
    const appName = I18N.lang === 'zh' ? ({ WeChat: '微信', QQ: 'QQ' }[env.browserName] || env.browserName) : env.browserName;
    el.bannerText.textContent = t(env.ios ? 'inAppStepsIos' : 'inAppSteps', appName);
    el.banner.hidden = false;
    el.bannerClose.addEventListener('click', () => { el.banner.hidden = true; prefs.set('dismissedInAppWarning', true); });
  }());

  // Invite (host): the guest receives links in WeChat, which often warns
  // about or blocks unfamiliar domains, so the invite is a message with
  // Chinese instructions to open it in the phone's browser (spec 6.6).
  function inviteText() {
    return `${t('inviteWeChat', guestUrl)}`;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  // ---- Invite: link, WeChat text, QR code (reported: "a QR code to send") ----
  const inviteSheet = $('inviteSheet');
  function openInvite() {
    if (!guestUrl) return;
    closeSettings();
    $('inviteQr').innerHTML = window.QR ? QR.toSvg(guestUrl, { ecl: 'M', margin: 4 }) : '';
    $('inviteLinkText').textContent = guestUrl;
    $('inviteShare').hidden = !navigator.share;
    inviteSheet.hidden = false;
  }
  const flash = (btn, key) => { const was = btn.textContent; btn.textContent = t(key); setTimeout(() => { btn.textContent = was; }, 1600); };
  el.invite.addEventListener('click', openInvite);
  $('openInviteFromSettings').addEventListener('click', openInvite);
  $('inviteClose').addEventListener('click', () => { inviteSheet.hidden = true; });
  inviteSheet.addEventListener('click', (e) => { if (e.target === inviteSheet) inviteSheet.hidden = true; });
  $('inviteCopyWeChat').addEventListener('click', async (e) => flash(e.currentTarget, (await copyText(inviteText())) ? 'copied' : 'inviteCopyFailed'));
  $('inviteCopyLink').addEventListener('click', async (e) => flash(e.currentTarget, (await copyText(guestUrl)) ? 'copied' : 'inviteCopyFailed'));
  $('inviteShare').addEventListener('click', () => { navigator.share({ text: inviteText() }).catch(() => {}); });
  // A PNG with a caption, so it explains itself when forwarded in WeChat.
  $('inviteSaveQr').addEventListener('click', () => {
    const q = QR.encode(guestUrl, { ecl: 'M' });
    const px = 10;
    const margin = 4;
    const side = (q.size + margin * 2) * px;
    const c = document.createElement('canvas');
    c.width = side;
    c.height = side + 90;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000';
    for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.get(x, y)) g.fillRect((x + margin) * px, (y + margin) * px, px, px);
    g.fillStyle = '#333';
    g.textAlign = 'center';
    g.font = '600 30px system-ui, sans-serif';
    g.fillText('扫码一起看 · Scan to watch together', side / 2, side + 36);
    g.font = '22px system-ui, sans-serif';
    g.fillStyle = '#888';
    g.fillText('Baby Streams', side / 2, side + 72);
    c.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'baby-streams-invite.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/png');
  });

  // ---- Screen sharing (spec 11.2) --------------------------------------------
  // The host's browser records the capture in 500 ms WebM chunks and posts
  // them, in order, to the server on localhost, which turns them into a live
  // HLS stream for the guest. When the server says "restart" (ffmpeg was
  // restarted, or a chunk went missing) a fresh recording begins.
  // The capture's own frame-rate cap: the server keeps each frame's timing,
  // so a 24 fps film stays 24 fps (D-71). Source bitrates are generous: the
  // recording only travels over localhost; the server re-encodes it.
  const SHARE_PRESETS = { movie: { fps: 60, height: 1080, kbps: 12000 }, light: { fps: 30, height: 720, kbps: 5000 }, text: { fps: 15, height: 1080, kbps: 6000 } };
  let share = null; // { id, gen, seq, stream, recorder, queue, sending, preset, startedAt, bytes }
  const canShare = role === 'host' && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && window.MediaRecorder)
    && !window.matchMedia('(pointer: coarse)').matches;
  $('shareBtn').hidden = !canShare;
  const shareSheet = $('shareSheet');
  $('shareBtn').addEventListener('click', () => {
    if (share) return stopShare();
    $('shareMsg').textContent = localViewer ? '' : t('shareNotHere');
    shareSheet.hidden = false;
  });
  $('shareClose').addEventListener('click', () => { shareSheet.hidden = true; });
  shareSheet.addEventListener('click', (e) => { if (e.target === shareSheet) shareSheet.hidden = true; });
  shareSheet.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => startShare(b.dataset.preset)));
  $('shareStop').addEventListener('click', () => stopShare());

  // ---- Add a stream link from inside the room (reported) ----------------------
  const linkSheet = $('linkSheet');
  const LINK_ERRORS = {
    private_address: 'linkErr_private', not_media: 'linkErr_notMedia', http_status: 'linkErr_status', drm: 'linkErr_drm',
    empty_playlist: 'linkErr_empty', timeout: 'linkErr_timeout', network: 'linkErr_network', bad_url: 'linkErr_bad', bad_scheme: 'linkErr_bad',
  };
  $('libScan').addEventListener('click', async () => {
    const b = $('libScan');
    if (b.disabled) return;
    b.disabled = true;
    b.classList.add('spinning');
    osd(t('scanStarted'));
    try {
      const r = await fetch('/api/library/scan', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      if (!d.ok) { osd(t(d.error === 'library_not_configured' ? 'scanNoLibrary' : 'scanFailed')); return; }
      // New files show up once Jellyfin has looked: refresh a couple of times.
      // When Jellyfin really finishes, the server tells every room
      // (library_changed); these are only a fallback.
      for (const ms of [8000, 30000]) setTimeout(() => { loadLibrary(); }, ms);
    } catch { osd(t('scanFailed')); } finally {
      setTimeout(() => { b.disabled = false; b.classList.remove('spinning'); }, 6000);
    }
  });
  $('libAddLink').addEventListener('click', () => { $('link2Msg').textContent = ''; $('link2Msg').className = 'form-note'; linkSheet.hidden = false; setTimeout(() => $('link2Url').focus(), 50); });
  $('linkClose').addEventListener('click', () => { linkSheet.hidden = true; });
  linkSheet.addEventListener('click', (e) => { if (e.target === linkSheet) linkSheet.hidden = true; });
  async function addLinkHere(play) {
    const msg = $('link2Msg');
    const url = $('link2Url').value.trim();
    if (!url) return $('link2Url').reportValidity();
    msg.className = 'form-note';
    msg.textContent = t('linkChecking');
    $('link2Play').disabled = true; $('link2Add').disabled = true;
    const headers = {};
    if ($('link2Referer').value.trim()) headers.Referer = $('link2Referer').value.trim();
    if ($('link2UA').value.trim()) headers['User-Agent'] = $('link2UA').value.trim();
    try {
      const subLinks = $('link2Subs').value.split(/\s+/).map((x) => x.trim()).filter(Boolean);
      const r = await fetch('/api/links', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: JSON.stringify({ url, title: $('link2Title').value.trim(), headers, subtitles: subLinks }) });
      const d = await r.json().catch(() => ({}));
      // YouTube's reasons come in plain words from the server (D-159).
      if (!d.ok) { msg.className = 'form-note err'; msg.textContent = d.error === 'youtube' && d.message ? d.message : t(LINK_ERRORS[d.error] || 'linkErr_generic'); return; }
      for (const f of [...($('link2SubFiles').files || [])]) {
        await fetch(`/api/titles/${encodeURIComponent(d.link.id)}/subtitles/file`, { method: 'POST', headers: { 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token, 'X-File-Name': encodeURIComponent(f.name) }, body: f }).catch(() => {});
      }
      const bad = (d.subtitles || []).filter((x) => !x.ok).length;
      if (bad) osd(t('linkSubsSomeFailed', bad));
      $('link2Url').value = ''; $('link2Title').value = ''; $('link2Subs').value = ''; $('link2SubFiles').value = '';
      linkSheet.hidden = true;
      // A YouTube playlist plays as a series: its videos are the episodes (D-167).
      if (play) requestTitle(d.link.id, { resume: false, startNow: true });
      else addToWatchlist(d.link.id);
      if (d.series) osd(t('ytSeriesStarted', d.series.count));
      if (libraryLoadedOnce) loadLibrary();
    } catch {
      msg.className = 'form-note err'; msg.textContent = t('linkErr_network');
    } finally {
      $('link2Play').disabled = false; $('link2Add').disabled = false;
    }
  }
  $('linkForm2').addEventListener('submit', (e) => { e.preventDefault(); addLinkHere(true); });
  $('link2Add').addEventListener('click', () => addLinkHere(false));

  const roomHeaders = () => ({ 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token });


  async function startShare(presetName) {
    const preset = SHARE_PRESETS[presetName] || SHARE_PRESETS.movie;
    let stream;
    try {
      // Whole screen first (reported: much sharper than a tab), full HD,
      // never this tab itself (a mirror loop), with the computer's sound.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor', frameRate: { ideal: preset.fps, max: preset.fps }, width: { ideal: 1920 }, height: { ideal: preset.height } },
        audio: true,
        selfBrowserSurface: 'exclude',
        systemAudio: 'include',
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
      });
    } catch {
      return; // the person cancelled the browser's picker
    }
    // In place before asking the server: its "now showing your screen"
    // message can arrive before the reply, and must find the capture.
    share = { id: null, gen: 0, seq: 0, stream, recorder: null, queue: [], sending: false, preset, startedAt: Date.now(), bytes: 0 };
    renderShare(); // the bar shows at once, not after the server's reply
    let res;
    try {
      const r = await fetch('/api/screen/start', { method: 'POST', headers: { 'Content-Type': 'application/json', ...roomHeaders() }, body: JSON.stringify({ preset: presetName }) });
      res = await r.json();
    } catch { res = null; }
    if (!res || !res.ok) {
      share = null;
      renderShare();
      stream.getTracks().forEach((tr) => tr.stop());
      if (vid.srcObject) { vid.srcObject = null; vid.muted = sessionMuted; }
      $('shareMsg').textContent = t('shareFailed');
      return;
    }
    shareSheet.hidden = true;
    share.id = res.id;
    share.gen = res.gen;
    // The browser's own "Stop sharing" ends it cleanly for both.
    stream.getVideoTracks()[0].addEventListener('ended', () => stopShare());
    startRecorder();
    renderShare();
    // And directly to the guest, when the browsers can connect (D-113); the
    // HLS stream above stays as the fallback.
    if (call && window.RTCPeerConnection) call.startScreen(stream, presetName).catch(() => {});
    // "Still sharing", independent of the recording (D-87).
    share.aliveTimer = setInterval(async () => {
      if (!share || !share.id) return;
      try {
        const r = await fetch(`/api/screen/${encodeURIComponent(share.id)}/alive`, { method: 'POST', headers: roomHeaders() });
        if (r.status === 404 && share) stopShare({ server: false });
      } catch { /* a hiccup; the next one will do */ }
    }, 4000);
  }

  function startRecorder() {
    if (!share) return;
    if (share.recorder && share.recorder.state !== 'inactive') { share.recorder.ondataavailable = null; try { share.recorder.stop(); } catch { /* ignore */ } }
    share.queue = [];
    share.seq = 0;
    const type = ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x));
    // A keyframe every second where supported (Chrome), so the server never
    // waits for one; harmlessly ignored elsewhere.
    const rec = new MediaRecorder(share.stream, { mimeType: type, videoBitsPerSecond: share.preset.kbps * 1000, audioBitsPerSecond: 128000, videoKeyFrameIntervalDuration: 1000 });
    const gen = share.gen;
    rec.ondataavailable = (e) => {
      if (!share || share.gen !== gen || !e.data || !e.data.size) return;
      share.queue.push({ gen, seq: share.seq++, blob: e.data });
      pumpShare();
    };
    rec.start(500);
    share.recorder = rec;
  }

  // The backup stream rests while the guest has had the direct picture for
  // 5 s; it's back the moment they don't (D-140).
  let directSince = 0;
  async function checkBackup() {
    if (!share || share.backupBusy || share.obs) return;
    const direct = !!(peer.connected && peer.status && peer.status.sd === true);
    if (direct) { if (!directSince) directSince = performance.now(); } else directSince = 0;
    const post = (paused) => fetch(`/api/screen/${encodeURIComponent(share.id)}/backup`, { method: 'POST', headers: { ...roomHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ paused }) }).then((r) => r.json());
    try {
      if (direct && !share.backupPaused && performance.now() - directSince > 5000) {
        share.backupBusy = true;
        const r = await post(true);
        if (share && r.ok) {
          share.backupPaused = true;
          if (share.recorder && share.recorder.state !== 'inactive') { share.recorder.ondataavailable = null; try { share.recorder.stop(); } catch { /* fine */ } }
          share.queue = [];
          renderShare();
        }
      } else if (!direct && share.backupPaused) {
        share.backupBusy = true;
        const r = await post(false);
        if (share && r.ok) { share.backupPaused = false; share.gen = r.gen; startRecorder(); renderShare(); }
      }
    } catch { /* next second */ } finally { if (share) share.backupBusy = false; }
  }
  setInterval(checkBackup, 1000);

  async function pumpShare() {
    if (!share || share.sending) return;
    share.sending = true;
    while (share && share.queue.length) {
      const c = share.queue[0];
      let res = null;
      try {
        const r = await fetch(`/api/screen/${encodeURIComponent(share.id)}/chunk?gen=${c.gen}&seq=${c.seq}`, { method: 'POST', headers: roomHeaders(), body: c.blob });
        res = await r.json().catch(() => null);
      } catch { res = null; }
      if (!share) break;
      if (!res) { await new Promise((r) => setTimeout(r, 500)); continue; } // network hiccup: retry the same chunk
      share.queue.shift();
      if (res.ok) { share.bytes += c.blob.size; continue; }
      if (res.error === 'restart' && res.gen > share.gen) { share.gen = res.gen; startRecorder(); continue; }
      if (res.error === 'no_session') { stopShare({ server: false }); break; }
    }
    if (share) share.sending = false;
  }

  async function stopShare({ server = true } = {}) {
    const s = share;
    if (!s) return;
    share = null;
    clearInterval(s.aliveTimer);
    if (call) call.stopScreen();
    try { if (s.recorder && s.recorder.state !== 'inactive') s.recorder.stop(); } catch { /* ignore */ }
    if (s.stream) s.stream.getTracks().forEach((tr) => tr.stop()); // an OBS share has no capture here
    if (vid.srcObject) { vid.srcObject = null; vid.muted = sessionMuted; }
    renderShare();
    // The server puts the room back on what was playing (paused there).
    if (server) await fetch(`/api/screen/${encodeURIComponent(s.id)}/stop`, { method: 'POST', headers: roomHeaders() }).catch(() => {});
  }

  function renderShare() {
    $('shareBar').hidden = !share;
    $('shareBtn').classList.toggle('active', !!share);
    if (!share) return;
    const ps = peer.status || {};
    const lag = Number.isFinite(ps.liveLatency) ? Math.round(ps.liveLatency) : null;
    const since = (Date.now() - share.startedAt) / 1000;
    let text;
    if (!peer.connected) text = t('sharingNoGuest', nameOf('guest'));
    else if (ps.sd) text = t(share.backupPaused ? 'sharingDirectRest' : 'sharingDirect', nameOf('guest'));
    else if (ps.phase === 'playing') text = lag !== null ? t('sharingBehind', lag) : t('sharingWatching', nameOf('guest'));
    else if (since > 25) text = t('sharingNotReceiving', nameOf('guest'));
    else text = t('sharingConnecting', nameOf('guest'));
    $('shareText').textContent = text;
    $('shareBar').dataset.state = ps.phase === 'playing' ? 'ok' : since > 25 && peer.connected ? 'warn' : '';
  }
  setInterval(renderShare, 1000);
  // If this page goes away mid-share, the server notices the chunks
  // stopping (15 s) and puts the room back by itself.

  // --- Settings sheet (name, install, device check) ---------------------------
  const sheet = $('settingsSheet');
  const nameInput = $('nameInput');
  function openSettings() {
    if (audioUI) setTimeout(() => audioUI.open(), 0);
    nameInput.value = (profiles[role] && profiles[role].name) || '';
    $('openInstall').hidden = temporaryAddress || role !== 'guest' || !Compat || !Compat.installSteps(env) || feat.standalone;
    $('openCheck').href = `check.html?room=${encodeURIComponent(roomId)}&role=${role}&token=${encodeURIComponent(token)}`;
    sheet.hidden = false;
    renderCheck();
    renderQuality();
    renderSyncChips();
  }
  function closeSettings() { sheet.hidden = true; if (audioUI) audioUI.close(); }
  // Audio settings (D-156): the film plays through the chosen output; the
  // meter only listens while Settings is open.
  const audioUI = window.AudioPrefs ? window.AudioPrefs.mountUI({ t, osd }) : null;
  if (window.AudioPrefs) window.AudioPrefs.follow(vid);
  $('settingsBtn').addEventListener('click', openSettings);
  $('qualityBtn').addEventListener('click', () => { openSettings(); $('qualitySection').scrollIntoView({ block: 'nearest' }); });
  $('settingsClose').addEventListener('click', closeSettings);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSettings(); });
  $('nameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!socket || !socket.connected) return osd(t('reconnecting'));
    socket.timeout(6000).emit('profile', { name: nameInput.value }, (err, res) => {
      if (err || !res || !res.ok) return osd(t('nameFailed'));
      profiles = res.profiles; applyColours();
      renderPresence();
      renderSync();
      closeSettings();
      osd(t('nameSaved'));
    });
  });
  $('openInstall').addEventListener('click', () => { closeSettings(); openInstall(); });
  // Room settings (host).
  function sendSettings(patch) {
    if (!socket || !socket.connected) return osd(t('reconnecting'));
    socket.timeout(6000).emit('settings', patch, (err, res) => {
      if (err || !res || !res.ok) { applySettings(); return; }
      settings = res.settings;
      applySettings();
    });
  }
  $('setAutoplay').addEventListener('change', (e) => sendSettings({ autoplayNext: e.target.checked }));
  $('setGuestBrowse').addEventListener('change', (e) => sendSettings({ guestBrowsesLibrary: e.target.checked }));
  $('setWait').addEventListener('change', (e) => sendSettings({ waitForEachOther: e.target.checked }));
  $('setAutoSubs').addEventListener('change', (e) => sendSettings({ autoSubtitles: e.target.checked }));

  // ---- Each person's colour (spec 13.2, D-142) ---------------------------------
  const PALETTE = { pink: '#ff7aa8', lilac: '#b9a2ff', mint: '#5fd8b0', sky: '#6fb8ff', peach: '#ffab7a', lemon: '#f2cf5b', coral: '#ff6f7d', lavender: '#d79bff' };
  function applyColours() {
    const root = document.documentElement.style;
    for (const r of ['host', 'guest']) {
      const c = (profiles && profiles[r] && PALETTE[profiles[r].color]) || (r === 'host' ? PALETTE.pink : PALETTE.lilac);
      root.setProperty(`--c-${r}`, c);
    }
    renderSwatches();
  }
  function renderSwatches() {
    const box = $('colourSwatches');
    if (!box) return;
    const mine = (profiles && profiles[role] && profiles[role].color) || (role === 'host' ? 'pink' : 'lilac');
    box.innerHTML = '';
    for (const [id, hex] of Object.entries(PALETTE)) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'swatch'; b.style.setProperty('--sw', hex);
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(id === mine));
      b.setAttribute('aria-label', t(`colour_${id}`)); b.title = t(`colour_${id}`);
      b.addEventListener('click', () => {
        socket.timeout(6000).emit('profile', { color: id }, (err, res) => {
          if (err || !res || !res.ok) return osd(t('couldNotAdd'));
          profiles = res.profiles; applyColours(); renderPresence();
        });
      });
      box.appendChild(b);
    }
  }

  // ---- Prepare for smooth playback (D-138): the host's round button ----------
  function renderPrepare() {
    const b = $('prepareBtn');
    if (!b) return;
    const show = role === 'host' && currentVideo && currentVideo.jellyfin && !currentVideo.pending;
    b.hidden = !show;
    if (!show) return;
    const label = b.querySelector('span');
    b.classList.toggle('active', !!currentVideo.prepared);
    b.classList.toggle('busy', !!(prepState && !prepState.failed));
    const text = currentVideo.prepared ? t('prepDone') : prepState && prepState.failed ? t(prepState.failed === 'no_space' ? 'prepNoSpaceShort' : 'prepFailed') : prepState ? t('prepGoing', Math.round((prepState.progress || 0) * 100)) : t('prepStart');
    label.textContent = text;
    b.title = currentVideo.prepared ? t('prepDoneHint') : t('prepHint');
    b.setAttribute('aria-label', text);
    b.disabled = !!currentVideo.prepared || !!(prepState && !prepState.failed);
  }
  $('prepareBtn').addEventListener('click', async () => {
    if (!currentVideo) return;
    prepState = { progress: 0 }; renderPrepare();
    try {
      const r = await fetch(`/api/titles/${encodeURIComponent(currentVideo.id)}/prepare`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: '{}' });
      const d = await r.json();
      if (!d.ok) { prepState = { failed: d.error }; renderPrepare(); osd(t(d.error === 'no_space' ? 'prepNoSpace' : 'prepFailed')); }
      else osd(t('prepQueued'));
    } catch { prepState = { failed: 'network' }; renderPrepare(); }
  });
  $('linkExpiredForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = $('linkExpiredUrl').value.trim();
    if (!url || !currentVideo) return;
    $('linkExpiredMsg').textContent = t('linkChecking');
    try {
      const r = await fetch(`/api/links/${encodeURIComponent(currentVideo.id)}/replace`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: JSON.stringify({ url }) });
      const d = await r.json().catch(() => ({}));
      if (d.ok) { $('linkExpired').hidden = true; $('linkExpiredUrl').value = ''; osd(t('linkReplaced')); }
      else $('linkExpiredMsg').textContent = t('linkReplaceFailed');
    } catch { $('linkExpiredMsg').textContent = t('linkReplaceFailed'); }
  });
  $('setAutoSkip').addEventListener('change', (e) => sendSettings({ autoSkipIntro: e.target.checked }));
  $('setAutoPrep').addEventListener('change', (e) => sendSettings({ autoPrepareNext: e.target.checked }));

  // ---- Skip intro / credits (D-110) ---------------------------------------------
  let segments = [];
  let segmentsFor = null;
  const autoSkipped = new Set();
  async function loadSegments() {
    const key = currentVideo && !currentVideo.screen && !(currentVideo.link && currentVideo.link.live) ? currentVideo.id : null;
    if (key === segmentsFor) return;
    segmentsFor = key; segments = [];
    if (!key) return;
    try {
      const r = await fetch(`/api/titles/${encodeURIComponent(key)}/segments`, { headers: { 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token } });
      const d = await r.json();
      if (segmentsFor === key && d.ok) segments = d.segments || [];
    } catch { /* none */ }
  }
  // The segments on the timeline, so you can see where the skips are.
  let segDrawnFor = '';
  function renderSegmentMarks() {
    const box = $('tlSegments');
    const d = vid.duration;
    const key = `${segmentsFor}|${segments.length}|${Math.round(d || 0)}|${(currentVideo && currentVideo.youtube && currentVideo.youtube.chapters || []).length}`;
    if (key === segDrawnFor) return;
    segDrawnFor = key;
    box.innerHTML = '';
    if (!Number.isFinite(d) || d <= 0) return;
    for (const sg of segments) {
      const el2 = document.createElement('div');
      el2.className = `tl-seg ${sg.type}`;
      el2.style.left = `${(Math.max(0, sg.start) / d) * 100}%`;
      el2.style.width = `${(Math.max(0, Math.min(d, sg.end) - sg.start) / d) * 100}%`;
      el2.title = t(sg.type === 'credits' ? 'skipCredits' : sg.type === 'recap' ? 'skipRecap' : sg.type === 'sponsor' ? 'skipSponsor' : 'skipIntro');
      box.appendChild(el2);
    }
    // A YouTube video's chapters: small ticks, with their names.
    for (const c of (currentVideo && currentVideo.youtube && currentVideo.youtube.chapters) || []) {
      if (!(c.start > 0.5) || c.start >= d) continue;
      const tick = document.createElement('div');
      tick.className = 'tl-chapter';
      tick.style.left = `${(c.start / d) * 100}%`;
      tick.title = c.title;
      box.appendChild(tick);
    }
  }
  const creditsCountdown = new Set();
  const sponsorSkipped = new Set(); let sponsorBackTimer = 0;
  function renderSkip() {
    renderSegmentMarks();
    const btn = $('skipBtn');
    const pos = vid.currentTime;
    const seg = loaded && !isLive() && segments.find((s) => pos >= s.start && pos < s.end - 1);
    if (!seg || !canControl()) { btn.hidden = true; return; }
    // SponsorBlock's segments (D-159): skipped automatically (each once), with
    // a few seconds to go back; or a Skip sponsor button.
    if (seg.type === 'sponsor') {
      const k = `${currentVideo.id}:${Math.round(seg.start)}`;
      if (role === 'host' && settings.autoSkipSponsors !== false && !vid.paused && !sponsorSkipped.has(k)) {
        sponsorSkipped.add(k);
        const from = toCanonical(Math.max(0, seg.start));
        userAct('seek', toCanonical(seg.end));
        osd(t('skippedSponsor'));
        btn.textContent = t('sponsorBack');
        btn.onclick = () => { userAct('seek', from); btn.hidden = true; };
        btn.hidden = false;
        clearTimeout(sponsorBackTimer);
        sponsorBackTimer = setTimeout(() => { if (btn.textContent === t('sponsorBack')) btn.hidden = true; }, 6000);
        return;
      }
      if (sponsorSkipped.has(k)) return;
      btn.textContent = t('skipSponsor');
      btn.onclick = () => { userAct('seek', toCanonical(seg.end)); btn.hidden = true; };
      btn.hidden = false;
      return;
    }
    // Automatically, once per title, from the host's page.
    if (seg.type === 'intro' && role === 'host' && settings.autoSkipIntro && !autoSkipped.has(currentVideo.id) && !vid.paused) {
      autoSkipped.add(currentVideo.id);
      userAct('seek', toCanonical(seg.end));
      osd(t('skippedIntro'));
      return;
    }
    // During the credits, with a next episode: Next episode (Netflix-style),
    // and with autoplay on, the countdown starts as the credits do. Skipping
    // to the very end used to leave the film paused on its last frame
    // (reported) (D-121).
    const next = seg.type === 'credits' && nextEpisode();
    if (next && role === 'host') {
      if (settings.autoplayNext && !upNext && !creditsCountdown.has(currentVideo.id) && !vid.paused) { creditsCountdown.add(currentVideo.id); startUpNext(next); }
      btn.textContent = t('nextEpisodeShort');
      btn.onclick = () => { btn.hidden = true; cancelUpNext(false); requestEpisode(next.videoId); };
      btn.hidden = !!upNext; // the countdown card already offers it
      return;
    }
    btn.textContent = t(seg.type === 'credits' ? 'skipCredits' : seg.type === 'recap' ? 'skipRecap' : 'skipIntro');
    // Credits without a next episode: to just before the end, still playing.
    btn.onclick = () => { userAct('seek', toCanonical(seg.type === 'credits' ? Math.max(seg.start, (vid.duration || seg.end) - 1.5) : seg.end)); btn.hidden = true; };
    btn.hidden = false;
  }
  setInterval(renderSkip, 250);

  // ---- Picture-in-picture --------------------------------------------------------
  const pipBtn = $('pipBtn');
  const canPip = !!(document.pictureInPictureEnabled || (vid.webkitSupportsPresentationMode && vid.webkitSupportsPresentationMode('picture-in-picture')));
  pipBtn.hidden = !canPip;
  pipBtn.addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (vid.requestPictureInPicture && !vid.disablePictureInPicture) await vid.requestPictureInPicture();
      else if (vid.webkitSetPresentationMode) vid.webkitSetPresentationMode(vid.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
    } catch { osd(t('pipFailed')); }
  });
  vid.addEventListener('enterpictureinpicture', () => pipBtn.classList.add('active'));
  vid.addEventListener('leavepictureinpicture', () => pipBtn.classList.remove('active'));

  // ---- Plan a time (D-107) -----------------------------------------------------
  // Shown in each person's own time, with the other's beside it (each page
  // reports its time zone with its status) and a countdown.
  let plan = null;
  const myTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
  function fmtAt(ms, tz) {
    try { return new Date(ms).toLocaleString(I18N.lang === 'zh' ? 'zh-CN' : undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }); } catch { return new Date(ms).toLocaleString(); }
  }
  function renderPlan() {
    const box = $('planBanner');
    if (!plan || Date.now() > plan.at + 2 * 3600 * 1000) { box.hidden = true; return; }
    const left = plan.at - Date.now();
    const mins = Math.round(left / 60000);
    const when = left <= 0 ? t('planNow') : mins < 60 ? t('planInMin', mins) : t('planInHours', Math.floor(mins / 60), mins % 60);
    const otherTz = peer.status && peer.status.tz;
    const other = otherTz && otherTz !== myTz ? ` · ${t('planTheirs', nameOf(role === 'host' ? 'guest' : 'host'), fmtAt(plan.at, otherTz))}` : '';
    box.innerHTML = '';
    const s1 = document.createElement('strong'); s1.textContent = t('planNext', fmtAt(plan.at));
    box.append(s1, document.createTextNode(`${other} · ${when}`));
    box.hidden = false;
    if (role === 'host' && plan && !$('planAt').value) {
      const d = new Date(plan.at); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      $('planAt').value = d.toISOString().slice(0, 16);
    }
  }
  setInterval(renderPlan, 30000);
  $('planSave').addEventListener('click', () => {
    const v = $('planAt').value;
    if (!v) return;
    socket.timeout(6000).emit('plan', { at: new Date(v).getTime() }, (err, r) => { if (err || !r || !r.ok) osd(t('planBad')); else { plan = r.plan; renderPlan(); osd(t('planSaved')); } });
  });
  $('planClear').addEventListener('click', () => {
    $('planAt').value = '';
    socket.timeout(6000).emit('plan', { at: null }, () => { plan = null; renderPlan(); });
  });
  // Chinese for the guest by itself (spec 9.10): when its rules want Chinese
  // and none exists, ask the server once per title per visit.
  const autoAsked = new Set();
  function maybeAutoChinese(titleKey, list) {
    if (role !== 'guest' || !titleKey || autoAsked.has(titleKey) || settings.autoSubtitles === false) return;
    if (!currentVideo || currentVideo.id !== titleKey || isScreen()) return;
    const wish = subtitleWish();
    if (wish[0] !== 'zh') return;
    // Simplified Chinese already there: nothing to do (Traditional only still asks: it's converted).
    if ((list || []).some((m) => (window.LangPrefs ? LangPrefs.normalize(m.language) : m.language) === 'zh' && m.script !== 'Hant')) return;
    autoAsked.add(titleKey);
    // A moment's grace: subtitles inside the file arrive right after it starts.
    setTimeout(() => {
      fetch(`/api/titles/${encodeURIComponent(titleKey)}/subtitles/auto`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: '{}' }).catch(() => {});
    }, 4000);
  }
  function renderSyncChips() {
    const box = $('syncChips');
    if (!box) return;
    $('syncSection').hidden = role !== 'guest';
    const choice = prefs.get('syncMode', 'auto');
    box.innerHTML = '';
    for (const id of ['auto', 'smooth', 'precise']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.sync = id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(choice === id));
      b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
      b.querySelector('span').textContent = id === 'auto' ? `${t('syncAuto')} (${t(syncMode.gentle ? 'syncSmooth' : 'syncPrecise')})` : t(id === 'smooth' ? 'syncSmooth' : 'syncPrecise');
      b.addEventListener('click', () => { prefs.set('syncMode', id); applySyncMode(); });
      box.appendChild(b);
    }
  }
  $('stopTitleBtn').addEventListener('click', () => { closeSettings(); if (currentVideo) requestTitle(null); });
  $('resetGuestBtn').addEventListener('click', async () => {
    if (!window.confirm(t('resetGuestConfirm'))) return;
    const session = hostSession();
    if (!session) return osd(t('signInFirst'));
    try {
      const r = await fetch('/api/our-room/reset-guest', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(window.BSAuth ? window.BSAuth.headers() : {}) } });
      const d = await r.json().catch(() => ({}));
      if (!d.ok) return osd(t('resetGuestFailed'));
      guestUrl = d.guestUrl;
      closeSettings();
      osd(t((await copyText(inviteText())) ? 'resetGuestDone' : 'inviteCopyFailed'));
    } catch { osd(t('resetGuestFailed')); }
  });

  // --- Add to home screen guide (spec 14.8, 15.5) ------------------------------
  const installSheet = $('installSheet');
  function openInstall() {
    const steps = Compat && Compat.installSteps(env);
    if (!steps) return;
    $('installSteps').textContent = t(`install_${steps}`);
    installSheet.hidden = false;
  }
  function closeInstall() { installSheet.hidden = true; prefs.set('installGuideShown', true); }
  $('installClose').addEventListener('click', closeInstall);
  $('installDone').addEventListener('click', closeInstall);
  installSheet.addEventListener('click', (e) => { if (e.target === installSheet) closeInstall(); });
  // Offered once, to the guest, during a real break — paused for at least
  // 8 s — never mid-scene or over a quick pause, and it closes itself if
  // playback resumes before it's dismissed.
  let installTimer = null;
  // A quick tunnel's address changes when the tunnel restarts, so a home-screen
  // icon would soon point nowhere: only offer it on a permanent address
  // (reported: "the add to homepage just saves the link") (D-76).
  const temporaryAddress = /\.trycloudflare\.com$/i.test(location.hostname);
  function maybeOfferInstall() {
    if (temporaryAddress) return;
    if (role !== 'guest' || !hasPlayedOnce || env.inApp || feat.standalone || prefs.get('installGuideShown', false)) return;
    if (!Compat || !Compat.installSteps(env)) return;
    clearTimeout(installTimer);
    installTimer = setTimeout(() => { if (vid.paused && installSheet.hidden && sheet.hidden) openInstall(); }, 8000);
  }
  vid.addEventListener('play', () => {
    clearTimeout(installTimer);
    if (!installSheet.hidden) installSheet.hidden = true; // not marked as seen; offered again at the next break
  });

  // --- Stats overlay (spec 8.12.4) ---------------------------------------------
  const statsBox = $('stats');
  let statsTimer = null;
  function statsText() {
    const q = typeof vid.getVideoPlaybackQuality === 'function' ? vid.getVideoPlaybackQuality() : null;
    const transport = socket && socket.io && socket.io.engine && socket.io.engine.transport ? socket.io.engine.transport.name : (socket && socket.connected ? 'connected' : 'offline');
    const peerDrift = peer.status && Number.isFinite(peer.status.drift) ? `${peer.status.drift.toFixed(2)} s` : '—';
    const lines = [
      `role         ${role}  room ${roomId}`,
      `address      ${location.host}  (${transport})`,
      `browser      ${env.browserName || '?'}${env.harmonyNext ? ' / HarmonyOS NEXT' : ''}${takeover ? ' / taken over' : ''}`,
      `engine       ${engineName}  ${variant ? variant.id : ''}`,
      `video        ${vid.videoWidth}×${vid.videoHeight}  rate ${vid.playbackRate.toFixed(3)}`,
      `buffer       ${bufferedAhead().toFixed(1)} s ahead${q ? `  dropped ${q.droppedVideoFrames}/${q.totalVideoFrames}` : ''}`,
      `position     ${fmtTime(vid.currentTime)}  (${canonicalNow().toFixed(2)} canonical)`,
      role === 'guest' ? `sync gap     ${lastDrift >= 0 ? '+' : ''}${lastDrift.toFixed(3)} s  speed changes ${rateChangesPerMinute()}/min  stalls ${stallsPerMinute()}/min  skips ${skipsPerMinute()}/min  sync jumps ${syncSeeksPerMinute()}/min  freezes ${freezesPerMinute()}/min (${freezeBreakdown()})` : `guest gap    ${peerDrift}`,
      `quality      ${adaptiveActive() && qLevel !== null ? `asked ${qLadder[qLevel].label}${qCtrl && qCtrl.fixed ? ' (fixed)' : ' (auto)'} · playing ${playingLabel() || '—'}` : 'full'}  throughput ${qThroughput && Number.isFinite(qThroughput.estimate()) ? `${(qThroughput.estimate() / 1000).toFixed(1)} Mbps` : '—'}${role === 'host' && peer.status && peer.status.quality ? `  guest ${peer.status.quality}` : ''}`,
      `sync mode    ${syncMode.gentle ? 'smooth' : 'precise'} (${syncMode.reason})${rateHitches ? `  hitches after speed changes ${rateHitches}` : ''}${noSpeedHere() ? '  no speed changes on this device (they freeze the picture): small jumps instead' : ''}${pitchPreserved ? '' : '  pitch not preserved: 3% steps'}`,
      `seek cost    network ${follow.seekCost.toFixed(2)} s  buffered ${follow.bufferedSeekCost.toFixed(2)} s`,
      `clock        offset ${clock.offset.toFixed(0)} ms  rtt ${Number.isFinite(clock.rtt) ? clock.rtt.toFixed(0) : '—'} ms  spread ${Number.isFinite(clock.spread()) ? clock.spread().toFixed(0) : '—'} ms`,
      `state        seq ${shared ? shared.seq : '—'}  ${shared && shared.playing ? 'playing' : 'paused'}${shared && shared.stalled ? ' stalled' : ''}${held ? ' held' : ''}`,
    ];
    return lines.join('\n');
  }
  function setStats(on) {
    statsBox.hidden = !on;
    clearInterval(statsTimer);
    if (on) { $('statsText').textContent = statsText(); statsTimer = setInterval(() => { $('statsText').textContent = statsText(); }, 500); }
  }
  $('statsClose').addEventListener('click', () => setStats(false));
  $('statsCopy').addEventListener('click', async () => { osd(t((await copyText(statsText())) ? 'stats_copied' : 'inviteCopyFailed')); });
  $('openStats').addEventListener('click', () => { closeSettings(); setStats(true); });

  // --- Device check results (host) --------------------------------------------
  function checkSummaryText(r) {
    const n = { ok: 0, warn: 0, fail: 0 };
    for (const it of r.items || []) if (it.status in n) n[it.status]++;
    return t('checkSummary', n.ok, n.warn, n.fail);
  }
  function renderCheck() {
    if (role !== 'host') return;
    const list = $('checkList');
    list.innerHTML = '';
    if (!lastCheck) return;
    const when = new Date(lastCheck.at).toLocaleString(I18N.lang === 'zh' ? 'zh-CN' : undefined);
    const env2 = lastCheck.env || {};
    $('checkSummary').textContent = `${checkSummaryText(lastCheck)} — ${[env2.browser, env2.device].filter(Boolean).join(', ')} — ${when}`;
    for (const it of lastCheck.items) {
      const li = document.createElement('li');
      li.innerHTML = '<span class="check-dot"></span><span><span class="check-name"></span> <span class="check-value"></span></span>';
      li.querySelector('.check-dot').classList.add(it.status);
      li.querySelector('.check-name').textContent = t(`check_${it.id}`);
      li.querySelector('.check-value').textContent = it.value || '';
      list.appendChild(li);
    }
  }

  // --- The address stopped answering (most likely a restarted quick tunnel) ---
  function showUnreachable() {
    if (unreachableShown || fatal) return;
    unreachableShown = true;
    showFatal(t('unreachableTitle'), t('unreachableBody'), [{ label: t('tryAgain'), primary: true, onClick: () => location.reload() }], 'error');
  }
  function hideUnreachable() {
    if (!unreachableShown) return;
    unreachableShown = false;
    setPhase(loaded ? 'watching' : 'joining');
  }

  // Keep the token for media URLs fresh during long sessions.
  setInterval(() => {
    if (!socket || !socket.connected) return;
    socket.timeout(6000).emit('media_token', {}, (err, res) => { if (!err && res && res.ok && res.media) mediaToken = res.media.token; });
  }, 4 * 3600 * 1000);
  // Uploads play from CloudFront, opened by signed cookies for this room's
  // owner's videos (RFC 0001): asked for on joining, renewed every 5 hours.
  let mediaAccessUntil = 0;
  let mediaAccessAsk = null;
  function mediaAccessFresh() { return Date.now() < mediaAccessUntil - 10 * 60 * 1000; }
  function ensureMediaAccess() {
    if (!mediaAccessAsk) {
      mediaAccessAsk = fetch(`/api/rooms/${encodeURIComponent(roomId)}/media-access`, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }, body: '{}' })
        .then((r) => r.json()).then((d) => { if (d && d.ok) mediaAccessUntil = Number(d.expiresAt) || 0; })
        .catch(() => {}).finally(() => { mediaAccessAsk = null; });
    }
    return mediaAccessAsk;
  }
  setInterval(() => { if (roomId && token) ensureMediaAccess(); }, 5 * 3600 * 1000);

  // The browser took the video into its own player (iPhone full screen,
  // Tencent's X5/XWeb takeover): remember it so diagnostics and subtitles
  // can adapt.
  for (const ev of ['x5videoenterfullscreen', 'webkitbeginfullscreen']) vid.addEventListener(ev, () => { takeover = true; if (subs) subs.onTakeover(true); sendStatus(true); });
  for (const ev of ['x5videoexitfullscreen', 'webkitendfullscreen']) vid.addEventListener(ev, () => { takeover = false; if (subs) subs.onTakeover(false); sendStatus(true); });

  el.lang.addEventListener('click', () => {
    I18N.setLang(I18N.lang === 'en' ? 'zh' : 'en');
    el.lang.setAttribute('aria-label', t('langToggleLabel'));
    if (subs) subs.refreshLabels();
    renderVariants();
    renderEpisodes();
    renderPresence();
    renderPlayButton();
    renderVolume();
    setTheater(el.watch.classList.contains('theater'));
    updateOverlayMode();
    if (currentVideo) setVideoMeta(currentVideo);
    renderCover();
    renderWatchlist();
    if (libraryData) renderLibrary();
  });

  // ===========================================================================
  // Loops
  // ===========================================================================

  setInterval(guestTick, 250);
  setInterval(hostReport, 2000);
  setInterval(pingOnce, 15000);
  setInterval(() => { sendStatus(); renderSync(); qualityTick(); reportSeen(); if (role === 'host') { renderPresence(); maybeAutoStart(); } }, 1000);
  // The timeline: 4 times a second (a quarter-second step is under a pixel
  // on a film); every frame only while the person drags it (D-95).
  setInterval(() => { if (!el.player.classList.contains('idle') && !dragging) renderTime(); }, 250);
  (function frame() {
    if (dragging) renderTime();
    requestAnimationFrame(frame);
  }());
  vid.addEventListener('playing', () => document.body.classList.add('is-playing'));
  vid.addEventListener('pause', () => document.body.classList.remove('is-playing'));

  // ===========================================================================
  // Boot
  // ===========================================================================

  vid.volume = clamp(Number(prefs.get('volume', 1)) || 1, 0, 1);
  // Videos start with sound (reported: a remembered mute looked broken).
  // Mute lasts for this visit only; the volume level is remembered.
  vid.muted = false;
  prefs.set('muted', false);
  renderVolume();
  // The icon follows the element, whatever changed it.
  vid.addEventListener('play', renderVolume);
  setInterval(() => {
    const iconMuted = el.mute.querySelector('use') && el.mute.querySelector('use').getAttribute('href') === '#i-vol-off';
    if (iconMuted !== (vid.muted || vid.volume === 0)) renderVolume();
  }, 1000);
  setTheater(prefs.get('theater', false) === true);
  updateOverlayMode();
  selectTab('chat');
  applySettings();
  renderPresence();
  el.lang.setAttribute('aria-label', t('langToggleLabel'));

  if (window.SubtitlesUI) {
    subs = window.SubtitlesUI.create({ subtitleWish: () => subtitleWish(),
      imageTracks: () => (currentVideo && currentVideo.imageSubtitles) || [], burnIndex: () => (currentVideo && burnFor === currentVideo.id ? burnIndex : null), chooseBurn, onTracks: (k, l) => maybeAutoChinese(k, l),
      video: vid, role, t, roomId, token, prefs,
      osd, nameOf,
      getMediaToken: () => mediaToken,
      getSocket: () => socket,
      canonicalTime: () => (loaded ? canonicalNow() : NaN),
      localOffset: () => offset(),
      getVariants: () => (currentVideo ? currentVideo.variants : []),
      currentVariantId: () => (variant ? variant.id : null),
      chooseVariant,
      onOpenChange: (open) => { el.cc.setAttribute('aria-expanded', String(open)); if (open) showControls(); },
    });
    // "Explain this line" while paused on a subtitle (RFC 0001): in the reader's language.
    if (window.ExplainUI) {
      explainUI = window.ExplainUI.create({ t, anchor: document.getElementById('subLayer'),
        getLine: () => (subs && subs.currentLine ? subs.currentLine() : null),
        headers: () => ({ 'X-Room-Id': roomId, 'X-Role': role, 'X-Token': token }),
        target: () => (role === 'guest' ? 'zh' : 'en') });
      vid.addEventListener('pause', () => explainUI.update({ paused: true }));
      vid.addEventListener('play', () => explainUI.update({ paused: false }));
    }
  }
  if (Compat) Compat.keepInline(vid);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* app still works without it */ });
  }

  if (!roomId || !token) {
    showFatal(t('cantJoinTitle'), t('missingLink'), [], 'error');
  } else if (typeof window.io !== 'function') {
    showFatal(t('cantJoinTitle'), t('err_default'), [{ label: t('reload'), primary: true, onClick: () => location.reload() }], 'error');
  } else {
    connect();
  }
}());
