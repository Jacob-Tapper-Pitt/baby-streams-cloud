// public/js/home.js — the host's console (spec 13, 14.1).
//
// The owner signs in (Cognito, through public/js/auth.js; RFC 0001). Then:
// Our room — the one room and link the guest keeps — with what's playing,
// Continue watching and the watchlist; the library to pick from; pasted
// links; separate one-off rooms; signing out everywhere.

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = {
    account: $('account'), signOut: $('signOut'),
    signinPanel: $('signinPanel'), signinForm: $('signinForm'), email: $('signinEmail'), password: $('hostPassword'), code: $('signinCode'), passwordField: $('passwordField'), codeField: $('codeField'), signinMode: $('signinMode'), signinHeading: $('signinHeading'), signinBtn: $('signinBtn'), signinMsg: $('signinMsg'), signOutEverywhere: $('signOutEverywhere'),
    console: $('console'),
    list: $('libraryList'), searchWrap: $('searchWrap'), search: $('search'),
    pickBar: $('pickBar'), picked: $('pickedLabel'), episodePick: $('episodePick'), episodeSelect: $('episodeSelect'),
    watchBtn: $('watchBtn'), tempRoomBtn: $('tempRoomBtn'), pickMsg: $('pickMsg'),
    ourPresence: $('ourPresence'), ourNow: $('ourNow'), openOur: $('openOur'), guestLink: $('guestLink'),
    copyGuest: $('copyGuest'), copyWeChat: $('copyWeChat'), shareGuest: $('shareGuest'), resetGuest: $('resetGuest'), ourMsg: $('ourMsg'), 
    continuePanel: $('continuePanel'), continueList: $('continueList'), watchlistPanel: $('watchlistPanel'), watchlistList: $('watchlistList'),
    ready: $('readyPanel'), readyClose: $('readyClose'), readyTitle: $('readyTitle'), tempGuestLink: $('tempGuestLink'), copyTemp: $('copyTemp'), openTemp: $('openTemp'),
    recentPanel: $('recentPanel'), recentList: $('recentList'), devicesPanel: $('devicesPanel'),
    joinForm: $('joinForm'), joinRoom: $('joinRoom'), joinToken: $('joinToken'), joinMsg: $('joinMsg'),
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  const RECENT_KEY = 'bs.recentRooms';

  const Auth = window.BSAuth;
  let home = null;        // /api/home
  let items = [];         // library items
  let selected = null;
  let libraryOnline = null;

  // WeChat often warns about or blocks unfamiliar domains, so the invite
  // tells the guest (in Chinese) how to open it in the phone's browser.
  const weChatInvite = (url) => `点下面的链接观看。如果微信提示无法打开：长按链接复制，然后粘贴到手机自带的浏览器（如华为浏览器）里打开。\nTap to watch. If WeChat won’t open it, long-press to copy and open it in the phone’s browser.\n${url}`;
  const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;
  const fmtTime = (sec) => {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };
  const fmtRun = (sec) => (sec ? (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 60)} min`) : null);
  function ago(ts) {
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
    const d = Math.round(h / 24);
    return `${d} day${d === 1 ? '' : 's'} ago`;
  }

  // ---- API ------------------------------------------------------------------
  class SignedOut extends Error {}
  class StartingUp extends Error {}
  // "Your space is starting up": one quiet line, and everything loads again in 5 s.
  function startingUp() {
    let bar = $('startingUp');
    if (!bar) {
      bar = document.createElement('p');
      bar.id = 'startingUp'; bar.className = 'starting-up'; bar.setAttribute('role', 'status');
      bar.textContent = 'Your space is starting up after an update. This takes about a minute; it will load by itself.';
      const host = document.querySelector('.masthead'); if (host) host.after(bar);
    }
    clearTimeout(startingUp.timer);
    startingUp.timer = setTimeout(() => { refreshAll(); }, 5000);
  }
  startingUp.clear = () => { const bar = $('startingUp'); if (bar) bar.remove(); };
  async function api(method, path, body) {
    const r = await Auth.fetch(path, {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && !path.startsWith('/api/auth/')) { signedOut(); throw new SignedOut(); }
    // 502/503/504: the server is restarting (it's one task; a deploy replaces
    // it, about a minute). Say so, and look again shortly.
    // (Not the AI service's routes, /api/v1/: they answer 503 whenever it's switched off.)
    if (r.status >= 502 && r.status <= 504 && method === 'GET' && !path.startsWith('/api/v1/')) { startingUp(); throw new StartingUp(); }
    if (r.ok) startingUp.clear();
    return { status: r.status, ok: r.ok && data.ok !== false, data };
  }

  // ---- sign-in ----------------------------------------------------------------
  function showSignedIn(on) {
    el.signinPanel.hidden = on;
    el.console.hidden = !on;
    el.account.hidden = !on;
    const em = $('accountEmail'); if (em) em.textContent = on ? (Auth.email ? Auth.email() : '') : '';
    if (!on) setTimeout(() => (el.email.value ? el.password : el.email).focus(), 50);
  }
  function signedOut() {
    Auth.forget();
    showSignedIn(false);
  }
  // Signing in, creating an account, and its emailed code (RFC 0001).
  const LOGIN_ERRORS = {
    wrong_password: 'That email and password don’t match.',
    not_confirmed: 'This account isn’t confirmed yet: enter the code we emailed you.',
    exists: 'There’s already an account with that email. Sign in instead.',
    weak_password: 'Choose a longer password (at least 8 characters, with a number and a letter).',
    bad_email: 'That doesn’t look like an email address.',
    bad_code: 'That code isn’t right.',
    code_expired: 'That code has expired. Create the account again to get a new one.',
    rate_limited: 'Too many attempts. Wait a minute and try again.',
    auth_unavailable: 'Signing in isn’t working right now. Try again in a minute.',
  };
  let mode = 'signin'; // 'signin' | 'signup' | 'confirm'
  function setMode(m) {
    mode = m;
    el.passwordField.hidden = m === 'confirm';
    el.password.required = m !== 'confirm';
    el.codeField.hidden = m !== 'confirm';
    el.code.required = m === 'confirm';
    el.password.autocomplete = m === 'signup' ? 'new-password' : 'current-password';
    el.signinHeading.textContent = m === 'signin' ? 'Sign in' : m === 'signup' ? 'Create your space' : 'Confirm your email';
    el.signinBtn.textContent = m === 'signin' ? 'Sign in' : m === 'signup' ? 'Create account' : 'Confirm';
    el.signinMode.textContent = m === 'signin' ? 'New here? Create an account' : 'Have an account? Sign in';
    el.signinMsg.textContent = '';
  }
  el.signinMode.addEventListener('click', () => setMode(mode === 'signin' ? 'signup' : 'signin'));
  async function signIn(email, password) {
    const r = await Auth.login(email, password);
    if (!r.ok) {
      if (r.data.error === 'not_confirmed') setMode('confirm');
      el.signinMsg.textContent = LOGIN_ERRORS[r.data.error] || 'Couldn’t sign in.';
      return false;
    }
    window.dispatchEvent(new Event('bs:signed-in')); // the upload panel shows (D-137)
    el.password.value = ''; el.code.value = '';
    setMode('signin');
    showSignedIn(true);
    refreshAll();
    return true;
  }
  async function submit() {
    el.signinMsg.textContent = '';
    el.signinBtn.disabled = true;
    const email = el.email.value.trim().toLowerCase();
    try {
      if (mode === 'signin') return await signIn(email, el.password.value);
      if (mode === 'signup') {
        const r = await Auth.signup(email, el.password.value);
        if (!r.ok) { el.signinMsg.textContent = LOGIN_ERRORS[r.data.error] || 'Couldn’t create the account.'; return false; }
        if (!r.data.confirm) return await signIn(email, el.password.value);
        setMode('confirm');
        el.signinMsg.textContent = `We emailed a code to ${email}.`;
        return false;
      }
      const r = await Auth.confirm(email, el.code.value.trim());
      if (!r.ok) { el.signinMsg.textContent = LOGIN_ERRORS[r.data.error] || 'Couldn’t confirm it.'; return false; }
      if (el.password.value) return await signIn(email, el.password.value);
      setMode('signin');
      el.signinMsg.textContent = 'Confirmed. Sign in with your password.';
      return false;
    } catch {
      el.signinMsg.textContent = 'Couldn’t reach the server. Try again in a minute.';
      return false;
    } finally {
      el.signinBtn.disabled = false;
    }
  }
  el.signinForm.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  el.signOut.addEventListener('click', () => { Auth.forget(); showSignedIn(false); });
  el.signOutEverywhere.addEventListener('click', async () => { await Auth.signOutEverywhere(); showSignedIn(false); });

  // ---- the postmark: both clocks (a long-distance couple's first question) ------------------
  const THEIR_ZONE = 'Asia/Shanghai';
  function postmark() {
    const pm = $('postmark'); if (!pm) return;
    const now = new Date();
    const fmt = (tz) => new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }).format(now);
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    pm.textContent = here === THEIR_ZONE ? `Both of you\n${fmt()}` : `Here ${fmt()}\nBeijing ${fmt(THEIR_ZONE)}`;
  }
  postmark(); setInterval(postmark, 30000);

  // ---- Our room -------------------------------------------------------------------
  async function loadHome() {
    let r;
    try { r = await api('GET', '/api/home'); } catch (e) { if (!(e instanceof SignedOut) && !(e instanceof StartingUp)) el.ourNow.textContent = 'Couldn’t reach the server.'; return; }
    if (!r.ok) return;
    home = r.data;
    const our = home.ourRoom;
    el.openOur.href = our.hostUrl;
    el.guestLink.value = our.guestUrl;
    el.shareGuest.hidden = !navigator.share;
    el.ourNow.innerHTML = '';
    if (our.nowPlaying) {
      el.ourNow.append('Playing ');
      const b = document.createElement('strong');
      b.textContent = our.nowPlaying.title;
      el.ourNow.appendChild(b);
    } else {
      el.ourNow.textContent = 'Nothing playing yet. Pick something from your library.';
    }
    el.ourPresence.textContent = our.guestHere ? 'Your partner is in the room' : (our.hostHere ? 'You’re in the room' : '');
    el.ourPresence.classList.toggle('on', !!our.guestHere);
    renderContinue();
    renderTogether();
    renderWatchlist();
  }

  function miniItem({ title, meta, progress, onClick, playing }) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-item';
    b.innerHTML = '<span class="mini-text"><span class="mini-title"></span><span class="mini-meta"></span></span>';
    b.querySelector('.mini-title').textContent = title;
    b.querySelector('.mini-meta').textContent = meta || '';
    if (progress != null) {
      const bar = document.createElement('span');
      bar.className = 'mini-progress';
      bar.style.setProperty('--p', `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`);
      b.appendChild(bar);
    }
    if (playing) b.setAttribute('aria-current', 'true');
    if (onClick) b.addEventListener('click', onClick); else b.disabled = true;
    li.appendChild(b);
    return li;
  }
  // Watched together (D-107): by month, newest first.
  function renderTogether() {
    const list = (home && home.watchedTogether) || [];
    $('togetherPanel').hidden = !list.length;
    const box = $('togetherList');
    box.innerHTML = '';
    let month = '';
    let ol = null;
    for (const w of list) {
      const m = new Date(w.at).toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
      if (m !== month) {
        month = m;
        const h = document.createElement('h3'); h.className = 'together-month'; h.textContent = m; box.appendChild(h);
        ol = document.createElement('ol'); ol.className = 'together-list'; box.appendChild(ol);
      }
      const li = document.createElement('li');
      const day = document.createElement('span'); day.className = 'together-day'; day.textContent = new Date(w.at).toLocaleDateString(undefined, { day: 'numeric', weekday: 'short' });
      const title = document.createElement('span'); title.className = 'together-title'; title.textContent = w.title;
      const state = document.createElement('span'); state.className = 'together-state'; state.textContent = w.finished ? 'Finished' : w.percent !== null ? `${w.percent}% watched` : '';
      li.append(day, title, state);
      ol.appendChild(li);
    }
  }

  function renderContinue() {
    const list = (home && home.continueWatching) || [];
    el.continuePanel.hidden = !list.length;
    el.continueList.innerHTML = '';
    for (const c of list.slice(0, 5)) {
      el.continueList.appendChild(miniItem({
        title: c.title,
        meta: `${fmtTime(c.position)}${c.duration ? ` of ${fmtTime(c.duration)}` : ''}`,
        progress: c.duration ? c.position / c.duration : null,
        onClick: () => watchInOurRoom(c.id),
      }));
    }
  }
  function renderWatchlist() {
    const list = (home && home.watchlist) || [];
    el.watchlistPanel.hidden = !list.length;
    el.watchlistList.innerHTML = '';
    for (const w of list) {
      const who = w.addedBy === 'guest' ? 'Requested by your guest' : 'Added by you';
      el.watchlistList.appendChild(miniItem({
        title: w.title || w.note,
        meta: w.title && w.note ? `${who} — ${w.note}` : who,
        onClick: w.titleKey && w.title ? () => watchInOurRoom(w.titleKey) : null,
      }));
    }
  }

  // Picks the title for Our room, then opens it.
  async function watchInOurRoom(titleKey) {
    if (!home) return;
    el.pickMsg.textContent = '';
    try {
      const r = await api('POST', `/api/rooms/${home.ourRoom.roomId}/title`, { titleKey, resume: true });
      if (!r.ok) { el.pickMsg.textContent = r.data.error === 'unknown_video_id' ? 'That title isn’t in the library any more.' : 'Couldn’t start it. Try again.'; loadLibrary(); return; }
      location.href = r.data.hostUrl;
    } catch (e) {
      if (!(e instanceof SignedOut)) el.pickMsg.textContent = 'Network error. Try again.';
    }
  }

  el.resetGuest.addEventListener('click', async () => {
    if (!window.confirm('Make a new guest link? The old one stops working right away, and you’ll need to send the new one.')) return;
    try {
      const r = await api('POST', '/api/our-room/reset-guest');
      if (!r.ok) { el.ourMsg.textContent = 'Couldn’t replace the link.'; return; }
      el.guestLink.value = r.data.guestUrl;
      el.ourMsg.textContent = 'New link ready. Copy it and send it to your guest.';
      loadHome();
    } catch { /* signed out */ }
  });

  async function copyText(text, button, input) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      if (input) { input.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } }
    }
    const label = button.querySelector('span');
    if (!label) return ok;
    const original = label.textContent;
    label.textContent = ok ? 'Copied' : 'Select and copy';
    setTimeout(() => { label.textContent = original; }, 1600);
    return ok;
  }
  el.copyGuest.addEventListener('click', () => copyText(el.guestLink.value, el.copyGuest, el.guestLink));
  el.copyWeChat.addEventListener('click', () => copyText(weChatInvite(el.guestLink.value), el.copyWeChat, el.guestLink));
  el.guestLink.addEventListener('focus', () => el.guestLink.select());
  // The guest link as a QR code (reported: easier to send as a picture).
  $('showQr').addEventListener('click', () => {
    if (!el.guestLink.value || !window.QR) return;
    $('qrBox').innerHTML = QR.toSvg(el.guestLink.value, { ecl: 'M', margin: 4 });
    $('qrOverlay').hidden = false;
  });
  $('qrClose').addEventListener('click', () => { $('qrOverlay').hidden = true; });
  $('qrOverlay').addEventListener('click', (e) => { if (e.target === $('qrOverlay')) $('qrOverlay').hidden = true; });
  $('qrSave').addEventListener('click', () => {
    const q = QR.encode(el.guestLink.value, { ecl: 'M' });
    const px = 10; const margin = 4; const side = (q.size + margin * 2) * px;
    const c = document.createElement('canvas');
    c.width = side; c.height = side + 90;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000';
    for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.get(x, y)) g.fillRect((x + margin) * px, (y + margin) * px, px, px);
    g.textAlign = 'center'; g.fillStyle = '#333'; g.font = '600 30px system-ui, sans-serif';
    g.fillText('扫码一起看 · Scan to watch together', side / 2, side + 36);
    g.fillStyle = '#888'; g.font = '22px system-ui, sans-serif';
    g.fillText('Baby Streams', side / 2, side + 72);
    c.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'baby-streams-invite.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/png');
  });
  el.shareGuest.addEventListener('click', () => {
    navigator.share({ title: 'Baby Streams', text: weChatInvite(el.guestLink.value) }).catch(() => {});
  });

  // ---- library -----------------------------------------------------------------------
  function render() {
    const q = el.search.value.trim().toLowerCase();
    const shown = items.filter((it) => !q || it.title.toLowerCase().includes(q));
    el.list.innerHTML = '';
    const note = (text, cls = '') => { const p = document.createElement('p'); p.className = `library-state ${cls}`; p.textContent = text; el.list.appendChild(p); };
    if (!items.length) {
      note('Nothing here yet. Add a video (it’s converted for smooth playback, then appears here) or a stream link.');
      return;
    }
    if (!shown.length) note('Nothing matches that search.');
    const nowId = home && home.ourRoom.nowPlaying ? home.ourRoom.nowPlaying.id : null;
    for (const it of shown) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'item';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(selected === it));
      b.innerHTML = (it.poster ? '<span class="item-icon poster"><img alt="" loading="lazy" /></span>' : '<span class="item-icon art"></span>')
        + '<span class="item-text"><span class="item-title"></span><span class="item-meta"></span></span>'
        + `<svg class="i item-check" aria-hidden="true"><use href="#i-check"/></svg>`;
      b.querySelector('.item-title').textContent = it.title;
      const art = b.querySelector('.item-icon.art');
      if (art && window.Art) Art.fill(art, it.title);
      if (it.poster) {
        const img = b.querySelector('.poster img');
        img.addEventListener('error', () => { const box = img.parentElement; box.classList.remove('poster'); box.innerHTML = ''; if (window.Art) Art.fill(box, it.title); }, { once: true });
        img.src = it.poster;
      }
      const meta = b.querySelector('.item-meta');
      const tags = it.id === nowId ? ['Playing now', ...it.tags] : it.tags;
      for (const tag of tags) {
        const s = document.createElement('span');
        s.className = `tag${/may /.test(tag) ? ' warn' : tag === 'LIVE' ? ' live' : tag === 'Playing now' ? ' now' : ''}`;
        s.textContent = tag;
        meta.appendChild(s);
      }
      // An upload still converting (or failed) shows it, and can't be picked yet.
      const notReady = it.state && it.state !== 'ready';
      if (notReady) {
        const st = document.createElement('span');
        st.className = `item-state ${it.state === 'failed' ? 'failed' : 'busy'}`;
        st.textContent = it.state === 'failed' ? 'Couldn’t convert this video' : it.state === 'uploading' ? 'Upload not finished: choose the file again in Add videos'
          : Number.isFinite(it.progress) && it.progress > 0 ? `Converting: ${it.progress}%` : 'Waiting for the converter to start (about 2 minutes)…';
        b.querySelector('.item-text').appendChild(st);
        b.classList.add('not-ready');
      }
      b.addEventListener('click', () => select(it)); // not ready yet: chosen to be removed (the bar shows only Remove)
      b.addEventListener('dblclick', () => { if (!notReady) { select(it); el.watchBtn.click(); } });
      if (it.kind === 'link') {
        const row = document.createElement('div');
        row.className = 'link-row-item';
        const swap = document.createElement('button');
        swap.type = 'button';
        swap.className = 'icon-btn small item-remove';
        swap.title = 'Paste a new link (when this one has expired)';
        swap.setAttribute('aria-label', `Replace the link for ${it.title}`);
        swap.innerHTML = icon('i-link');
        swap.addEventListener('click', (e) => { e.stopPropagation(); replaceLink(it); });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'icon-btn small item-remove';
        del.title = 'Remove link';
        del.setAttribute('aria-label', `Remove ${it.title}`);
        del.innerHTML = icon('i-close');
        del.addEventListener('click', (e) => { e.stopPropagation(); removeLink(it); });
        row.append(b, swap, del);
        el.list.appendChild(row);
      } else {
        el.list.appendChild(b);
      }
    }
  }

  function select(it) {
    selected = it;
    el.pickBar.hidden = false;
    // Not ready (converting, failed, unfinished): it can only be removed.
    const ready = !it.state || it.state === 'ready';
    el.watchBtn.hidden = !ready; el.tempRoomBtn.hidden = !ready;
    const rm = $('pickRemove'); if (rm) rm.hidden = it.kind !== 'library';
    el.episodePick.hidden = it.kind !== 'series';
    if (it.kind === 'series') {
      el.episodeSelect.innerHTML = '';
      for (const ep of it.episodes) {
        const o = document.createElement('option');
        o.value = ep.videoId;
        o.textContent = /^(episode\s*\d+|s\d+e\d+)$/i.test(ep.title.trim()) ? ep.title : `Episode ${ep.episodeNumber}: ${ep.title}`;
        el.episodeSelect.appendChild(o);
      }
    }
    el.picked.textContent = it.title;
    el.pickMsg.textContent = '';
    render();
  }
  const selectedId = () => (!selected ? null : selected.kind === 'series' ? el.episodeSelect.value : selected.id);

  // Library shows (grouped by the server from file names) become one entry
  // with an episode picker, like prepared series.
  function buildItems(data) {
    const shows = new Map();
    const out = [];
    for (const v of data.library || []) {
      const tags = [v.year ? String(v.year) : null, fmtRun(v.runtimeSeconds)].filter(Boolean);
      if (v.series) {
        if (!shows.has(v.series.id)) {
          const show = { kind: 'series', id: v.series.id, title: v.series.title, poster: v.poster, episodes: [], tags: [] };
          shows.set(v.series.id, show);
          out.push(show);
        }
        shows.get(v.series.id).episodes.push({ videoId: v.id, episodeNumber: v.series.episodeNumber, title: v.series.label || v.title });
        continue;
      }
      out.push({ kind: 'library', id: v.id, title: v.title, poster: v.poster, tags, state: v.state || 'ready', progress: v.progress, addedAt: v.addedAt || 0 });
    }
    for (const s of shows.values()) {
      s.episodes.sort((a, b) => a.episodeNumber - b.episodeNumber);
      s.tags = [`${s.episodes.length} episodes`];
    }
    for (const s of data.series || []) out.push({ kind: 'series', id: s.id, title: s.title, episodes: s.episodes, tags: [`${s.episodes.length} episode${s.episodes.length === 1 ? '' : 's'}`] });
    for (const l of data.links || []) {
      out.push({
        kind: 'link', id: l.id, title: l.title,
        tags: [l.kind === 'hls' ? 'HLS' : 'MP4', l.live ? 'LIVE' : null, l.encryption === 'aes-128' ? 'AES-128' : null, l.host || null,
          ...(l.warnings || []).map((w) => ({ hevc: 'HEVC — may not play on every phone', av1: 'AV1 — may not play on every phone', dolby_audio: 'Dolby audio — may be silent in browsers' }[w]))].filter(Boolean),
      });
    }
    return out.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0) || a.title.localeCompare(b.title)); // newest first
  }

  async function loadLibrary() {
    let r;
    try { r = await api('GET', '/api/videos'); } catch (e) {
      if (e instanceof SignedOut) return;
      el.list.innerHTML = '<p class="library-state err">Couldn’t reach the server. Check that it’s running, then reload.</p>';
      return;
    }
    if (!r.ok) return;
    libraryOnline = r.data.libraryOnline;
    const prevId = selected && selected.id;
    items = buildItems(r.data);
    // Something still converting: look again in a little while.
    clearTimeout(loadLibrary.again);
    if (items.some((it) => it.state === 'processing')) loadLibrary.again = setTimeout(loadLibrary, 10000);
    el.searchWrap.hidden = items.length < 8;
    selected = items.find((it) => it.id === prevId) || null;
    if (!selected) el.pickBar.hidden = true;
    render();
  }

  el.search.addEventListener('input', render);
  $('pickRemove').addEventListener('click', async () => {
    const it = selected; if (!it || it.kind !== 'library') return;
    if (!window.confirm(`Remove “${it.title}” from your library? Its video is deleted.`)) return;
    el.pickMsg.textContent = '';
    let r; try { r = await api('POST', `/api/titles/${encodeURIComponent(it.id)}/remove`, {}); } catch (e) { if (!(e instanceof SignedOut)) el.pickMsg.textContent = 'Network error. Try again.'; return; }
    if (!r.ok) { el.pickMsg.textContent = 'Couldn’t remove it. Try again.'; return; }
    selected = null; el.pickBar.hidden = true; loadLibrary();
  });
  el.watchBtn.addEventListener('click', () => { const id = selectedId(); if (id) watchInOurRoom(id); });


  // ---- separate (temporary) rooms --------------------------------------------------------
  el.tempRoomBtn.addEventListener('click', async () => {
    const videoId = selectedId();
    if (!videoId) return;
    try {
      const r = await api('POST', '/api/room/create', { videoId });
      if (!r.ok) { el.pickMsg.textContent = r.data.error === 'unknown_video_id' ? 'That video was removed. Pick another one.' : 'Couldn’t create the room.'; return; }
      const room = { roomId: r.data.roomId, title: r.data.title, hostUrl: r.data.hostUrl, guestUrl: r.data.guestUrl, createdAt: Date.now() };
      saveRecent(room);
      showReady(room);
    } catch { /* signed out */ }
  });
  function showReady(room) {
    el.readyTitle.textContent = room.title;
    el.tempGuestLink.value = room.guestUrl;
    el.openTemp.href = room.hostUrl;
    el.ready.hidden = false;
    el.ready.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  el.readyClose.addEventListener('click', () => { el.ready.hidden = true; });
  el.copyTemp.addEventListener('click', () => copyText(weChatInvite(el.tempGuestLink.value), el.copyTemp, el.tempGuestLink));
  function saveRecent(room) {
    const list = store.get(RECENT_KEY, []).filter((r) => r.roomId !== room.roomId);
    list.unshift(room);
    store.set(RECENT_KEY, list.slice(0, 8));
    renderRecent();
  }
  function renderRecent() {
    const list = store.get(RECENT_KEY, []).filter((r) => Date.now() - r.createdAt < 14 * 24 * 3600 * 1000);
    el.recentPanel.hidden = list.length === 0;
    el.recentList.innerHTML = '';
    for (const r of list) {
      const li = document.createElement('li');
      li.className = 'recent-item';
      li.innerHTML = '<a class="recent-main"><span class="recent-title"></span><span class="recent-when"></span></a>'
        + `<button type="button" class="icon-btn small" data-act="copy" aria-label="Copy guest link" title="Copy guest link">${icon('i-copy')}</button>`
        + `<button type="button" class="icon-btn small" data-act="remove" aria-label="Remove from list" title="Remove from list">${icon('i-close')}</button>`;
      li.querySelector('a').href = r.hostUrl;
      li.querySelector('.recent-title').textContent = r.title || 'Room';
      li.querySelector('.recent-when').textContent = `Room ${r.roomId}, ${ago(r.createdAt)}`;
      li.querySelector('[data-act="copy"]').addEventListener('click', async (e) => {
        try { await navigator.clipboard.writeText(weChatInvite(r.guestUrl)); e.currentTarget.title = 'Copied for WeChat'; } catch { showReady(r); }
      });
      li.querySelector('[data-act="remove"]').addEventListener('click', () => {
        store.set(RECENT_KEY, store.get(RECENT_KEY, []).filter((x) => x.roomId !== r.roomId));
        renderRecent();
      });
      el.recentList.appendChild(li);
    }
  }



  // ---- pasted links (spec 7.5) -----------------------------------------------------------------
  const LINK_ERRORS = {
    private_address: 'That link points to a private network address, so it can’t be used.',
    not_media: 'That link isn’t an HLS playlist (.m3u8) or an MP4 video. Copy the stream’s own address, not the page it’s on.',
    http_status: 'The stream’s server refused or the link has expired. Some streams also need a Referer (under Advanced).',
    drm: 'This stream is copy-protected (DRM) and can’t be played here.',
    empty_playlist: 'That playlist is empty — the link may have expired. Copy a fresh one from the site.',
    timeout: 'The stream took too long to answer.',
    network: 'Couldn’t reach that address. Check the link.',
    bad_url: 'That isn’t a valid link.', bad_scheme: 'Only http and https links work.',
  };
  $('linkForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('linkMsg');
    msg.className = 'form-msg';
    $('linkAdd').disabled = true;
    msg.textContent = 'Checking the stream…';
    const headers = {};
    if ($('linkReferer').value.trim()) headers.Referer = $('linkReferer').value.trim();
    if ($('linkUA').value.trim()) headers['User-Agent'] = $('linkUA').value.trim();
    try {
      const subLinks = $('linkSubs').value.split(/\s+/).map((x) => x.trim()).filter(Boolean);
      const r = await api('POST', '/api/links', { url: $('linkUrl').value.trim(), title: $('linkTitle').value.trim(), headers, subtitles: subLinks });
      if (!r.ok) { msg.classList.add('err'); msg.textContent = LINK_ERRORS[r.data.error] || 'Couldn’t add that link.'; return; }
      const l = r.data.link;
      const facts = [l.kind === 'hls' ? 'HLS stream' : 'MP4 video', l.live ? 'live' : l.durationSeconds ? (l.durationSeconds < 90 ? `${l.durationSeconds} s` : `${Math.round(l.durationSeconds / 60)} min`) : null,
        l.variants && l.variants.length > 1 ? `${l.variants.length} qualities` : null, l.audio && l.audio.length ? `${l.audio.length} audio tracks` : null,
        l.subtitles && l.subtitles.length ? `${l.subtitles.length} subtitle tracks` : null].filter(Boolean).join(', ');
      // Subtitle files chosen with it are uploaded to the new link.
      const files = [...($('linkSubFiles').files || [])];
      let filesOk = 0;
      for (const f of files) {
        try {
          const fr = await Auth.fetch(`/api/titles/${encodeURIComponent(l.id)}/subtitles/file`, { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(f.name) }, body: f });
          if ((await fr.json()).ok) filesOk++;
        } catch { /* reported below */ }
      }
      const subsLinked = (r.data.subtitles || []).filter((x) => x.ok).length;
      const subsFailed = (r.data.subtitles || []).length - subsLinked + (files.length - filesOk);
      const subNote = subsLinked + filesOk ? ` ${subsLinked + filesOk} subtitle track(s) added.` : '';
      const subWarn = subsFailed ? ` ${subsFailed} subtitle file(s) couldn’t be read.` : '';
      msg.textContent = `Added “${l.title}”: ${facts}.${subNote}${subWarn}`;
      $('linkUrl').value = ''; $('linkTitle').value = ''; $('linkSubs').value = ''; $('linkSubFiles').value = '';
      await loadLibrary();
      const it = items.find((x) => x.id === l.id);
      if (it) select(it);
    } catch (err) {
      if (!(err instanceof SignedOut)) { msg.classList.add('err'); msg.textContent = LINK_ERRORS.network; }
    } finally {
      $('linkAdd').disabled = false;
    }
  });
  // Expired stream addresses: keep the title, subtitles and position, just
  // point at the new address. Anyone watching reloads where they were.
  async function replaceLink(it) {
    const url = window.prompt(`New address for “${it.title}”:`);
    if (!url) return;
    $('addLink').open = true;
    const msg = $('linkMsg');
    msg.className = 'form-msg';
    msg.textContent = 'Checking the new address…';
    try {
      const r = await api('POST', `/api/links/${encodeURIComponent(it.id)}/replace`, { url: url.trim() });
      if (!r.ok) { msg.classList.add('err'); msg.textContent = LINK_ERRORS[r.data.error] || 'Couldn’t use that link.'; return; }
      msg.textContent = `Updated “${it.title}”. Anyone watching it continues from where they were.`;
      loadLibrary();
    } catch (err) { if (!(err instanceof SignedOut)) { msg.classList.add('err'); msg.textContent = LINK_ERRORS.network; } }
  }
  async function removeLink(it) {
    if (!window.confirm(`Remove “${it.title}” from your library?`)) return;
    await api('POST', `/api/links/${encodeURIComponent(it.id)}/delete`).catch(() => {});
    if (selected && selected.id === it.id) { selected = null; el.pickBar.hidden = true; }
    loadLibrary();
  }

  // ---- guest join by code ---------------------------------------------------------------------------
  el.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const room = el.joinRoom.value.trim().toUpperCase();
    const token = el.joinToken.value.trim();
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(room) || !token) {
      el.joinMsg.textContent = 'Enter the 6-character room code and the token from your link.';
      return;
    }
    location.href = `player.html?room=${encodeURIComponent(room)}&role=guest&token=${encodeURIComponent(token)}`;
  });

  // ---- start ------------------------------------------------------------------------------------------
  // ---- This month's AI (RFC 0001): tokens of our own model, per owner ------------------------------
  async function loadUsage() {
    let r;
    try { r = await api('GET', '/api/v1/usage'); } catch { return; }
    if (r.status === 503 || r.status === 502 || r.status === 504) { const p = $('usagePanel'); if (p) p.hidden = true; return; } // the AI service is switched off
    const panel = $('usagePanel');
    if (!panel || !r.ok || !r.data.quota) { if (panel) panel.hidden = true; return; }
    const u = r.data; panel.hidden = false;
    const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n));
    $('usageText').textContent = `${k(u.used)} of ${k(u.quota)} tokens used (${Math.round((u.used / u.quota) * 100)}%). Chat translation, subtitles and explanations count; when it runs out, Amazon Translate takes over until next month.`;
    $('usageBar').style.width = `${Math.min(100, (u.used / u.quota) * 100).toFixed(1)}%`;
    const names = { chat: 'chat', subtitles: 'subtitles', explain: 'explanations', lyrics: 'lists' };
    $('usageFeatures').textContent = Object.entries(u.byFeature || {}).map(([f, n]) => `${names[f] || f}: ${k(n)}`).join(', ');
  }
  function refreshAll() { loadHome(); loadLibrary(); renderRecent(); loadUsage(); }
  // Keep "Guest is here" and what's playing current while this page is open.
  setInterval(() => { if (Auth.signedIn() && !document.hidden) loadHome(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Auth.signedIn()) refreshAll(); });

  (function boot() {
    setMode('signin');
    showSignedIn(Auth.signedIn());
    if (Auth.signedIn()) refreshAll();
  }());
}());
