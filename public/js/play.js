// public/js/play.js — Play (spec 23.4, D-193): the shelf, the rivalry, and the
// games. The server runs every rule (lib/play/engine.js); this page shows its
// view and sends what the person wants to do, with the state's sequence
// number (a doubled tap or an old state does nothing).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const CATS = ['everyday', 'food', 'travel', 'love', 'silly', 'deep'];

  function create(o) {
    const { socket, t, osd, nameOf } = o;
    let view = { game: null, stats: null };
    let wyrCats = new Set(); let wyrRounds = 9; let sending = false; let lastRevealSeq = 0;
    const lang = () => (window.I18N && /^zh/.test(window.I18N.lang) ? 'zh' : 'en');
    const other = () => (o.role === 'host' ? 'guest' : 'host');
    const say = (pair) => pair[lang()] || pair.en;
    const sayOther = (pair) => pair[lang() === 'zh' ? 'en' : 'zh'];

    // Confetti on Play's own canvas (a match; a great end).
    const fx = $('playFx'); const fxc = fx.getContext('2d'); let parts = []; let raf = 0;
    const COLS = ['#7CE0B5', '#FF8FBB', '#6FB8FF', '#F2CF5B', '#C9A3F0'];
    function fxFrame() {
      raf = parts.length ? requestAnimationFrame(fxFrame) : 0;
      const w = fx.width = fx.clientWidth * (devicePixelRatio || 1); const h = fx.height = fx.clientHeight * (devicePixelRatio || 1);
      fxc.clearRect(0, 0, w, h);
      parts = parts.filter((q) => (q.life -= 1) > 0);
      for (const q of parts) { q.x += q.vx; q.y += q.vy; q.vy += 0.0003; q.rot += q.vr; fxc.save(); fxc.globalAlpha = Math.min(1, q.life / 30); fxc.translate(q.x * w, q.y * h); fxc.rotate(q.rot); fxc.fillStyle = q.c; fxc.fillRect(-q.s / 2, -q.s / 4, q.s, q.s / 2); fxc.restore(); }
    }
    o.burst = (big) => {
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const n = big ? 150 : 60;
      for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2; const sp = 0.006 + Math.random() * 0.012; parts.push({ x: 0.15 + 0.7 * Math.random(), y: 1.02, vx: Math.cos(a) * sp * 0.6, vy: Math.sin(a) * sp * 1.4, // from the bottom, past the words, not over them
 rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, s: (6 + Math.random() * 8) * (devicePixelRatio || 1), c: COLS[i % COLS.length], life: 70 + Math.random() * 50 }); }
      if (!raf) raf = requestAnimationFrame(fxFrame);
    };
    const send = (name, msg) => new Promise((resolve) => {
      socket.timeout(6000).emit(name, msg, (err, r) => {
        if (err || !r) { osd(t('playOffline')); return resolve(null); }
        if (!r.ok && r.error === 'not_allowed') osd(t('onlyHostControls'));
        else if (!r.ok && r.error === 'game_on') osd(t('playGameOn'));
        resolve(r);
      });
    });
    // A tap on a state this page hadn't caught up with yet (the other's pick
    // landed a moment before) is refused as stale; "next" is sent again once
    // the current state is in, if it still makes sense (a slow phone's tap
    // isn't lost). A pick is never resent by itself.
    const RETRY = { next: (g) => g.reveal || g.phase === 'reveal' };
    // One action at a time; a tap made while the last is on its way is held,
    // not dropped (the newest wins), and sent when the answer comes.
    let held = null;
    const act = (type, extra = {}, retried = false) => new Promise((resolve) => {
      const g = view.game; if (!g) return resolve(null);
      if (sending) { held = () => act(type, extra, retried).then(resolve); return; }
      sending = true;
      send('play:act', { gid: g.id, seq: g.seq, type, ...extra }).then((r) => {
        if (r && !r.ok && r.error === 'stale' && !retried && RETRY[type]) {
          const again = () => { const cur = view.game; if (cur && cur.id === g.id && RETRY[type](cur)) act(type, extra, true).then(resolve); else resolve(r); };
          if (view.game && view.game.seq !== g.seq) again(); else waitState = again;
          return;
        }
        resolve(r);
      }).finally(() => { sending = false; if (held) { const h = held; held = null; setTimeout(h, 0); } });
    });
    let waitState = null;

    // ---- The shelf --------------------------------------------------------------
    function renderShelf() {
      const s = view.stats || { per: {}, wins: { host: 0, guest: 0 }, streak: { n: 0 }, nights: 0, games: 0 };
      const strip = $('playRivalry'); strip.innerHTML = '';
      const chip = (big, small, cls = '') => { const c = el('span', `pr-chip ${cls}`); c.append(el('b', '', big), el('small', '', small)); return c; };
      strip.append(
        chip(String(s.games || 0), t('playGamesPlayed')),
        chip(String(s.nights || 0), t('playNights')),
        chip(`${s.wins.host} – ${s.wins.guest}`, t('playWins', nameOf('host'), nameOf('guest')), 'pr-wins'),
      );
      if (s.streak && s.streak.n >= 2) strip.append(chip(`🔥 ${s.streak.n}`, t('playStreak', nameOf(s.streak.who)), `by-${s.streak.who}`));
      if (s.per.wyr && s.per.wyr.best !== null) strip.append(chip(`${s.per.wyr.best}%`, t('playBestSync')));
      // The Would You Rather card's choices.
      const cats = $('wyrCats'); cats.innerHTML = '';
      const mix = el('button', `chip${wyrCats.size ? '' : ' on'}`, t('wyrMix')); mix.type = 'button';
      mix.addEventListener('click', () => { wyrCats.clear(); renderShelf(); });
      cats.appendChild(mix);
      for (const c of CATS) {
        const b = el('button', `chip${wyrCats.has(c) ? ' on' : ''}`, t(`wyrCat_${c}`)); b.type = 'button';
        b.addEventListener('click', () => { if (wyrCats.has(c)) wyrCats.delete(c); else wyrCats.add(c); renderShelf(); });
        cats.appendChild(b);
      }
      for (const b of document.querySelectorAll('#wyrRounds [data-n]')) b.classList.toggle('on', Number(b.dataset.n) === wyrRounds);
      const played = s.per.wyr ? s.per.wyr.plays : 0;
      $('wyrPlayed').textContent = played ? t('playPlayedN', played) : t('playNew');
    }
    for (const b of document.querySelectorAll('#wyrRounds [data-n]')) b.addEventListener('click', () => { wyrRounds = Number(b.dataset.n); renderShelf(); });
    $('wyrStart').addEventListener('click', () => send('play:start', { kind: 'wyr', opts: { categories: [...wyrCats], rounds: wyrRounds } }));

    // ---- Would You Rather ----------------------------------------------------------------
    function renderWyr(g) {
      $('wyrRound').textContent = t('wyrRoundOf', g.round, g.rounds);
      $('wyrSync').textContent = g.played ? t('wyrSyncSoFar', g.matches, g.played) : '';
      for (const side of ['a', 'b']) {
        const card = $(`wyr_${side}`);
        card.querySelector('.wc-main').textContent = say(g.q[side]);
        card.querySelector('.wc-sub').textContent = sayOther(g.q[side]);
        card.classList.toggle('mine', g.mine === side);
        card.disabled = !!g.mine || !!g.reveal;
        const who = card.querySelector('.wc-who'); who.innerHTML = '';
        if (g.reveal) for (const r of ['host', 'guest']) if (g.reveal[r] === side) who.appendChild(el('span', `wc-dot by-${r}`, nameOf(r)));
      }
      const status = $('wyrStatus');
      if (g.reveal) {
        status.textContent = g.reveal.match ? t('wyrMatch') : t('wyrDiff');
        status.dataset.kind = g.reveal.match ? 'match' : 'diff';
        if (g.seq !== lastRevealSeq) { lastRevealSeq = g.seq; if (g.reveal.match && o.burst) o.burst(); }
      } else if (g.mine) { status.textContent = g.otherPicked ? t('wyrBothIn') : t('wyrWaiting', nameOf(other())); status.dataset.kind = 'wait'; }
      else { status.textContent = g.otherPicked ? t('wyrOtherPicked', nameOf(other())) : t('wyrPick'); status.dataset.kind = g.otherPicked ? 'nudge' : ''; }
      $('wyrNext').hidden = !g.reveal;
      $('wyrNext').textContent = g.round >= g.rounds ? t('wyrSeeResult') : t('wyrNext');
      $('wyrWhy').hidden = !(g.reveal && !g.reveal.match);
      $('wyrChange').hidden = !(g.mine && !g.reveal);
    }
    for (const side of ['a', 'b']) $(`wyr_${side}`).addEventListener('click', () => act('pick', { choice: side }));
    $('wyrNext').addEventListener('click', () => act('next'));
    $('wyrChange').addEventListener('click', () => act('change'));
    $('wyrWhy').addEventListener('click', () => {
      const g = view.game; if (!g || !g.reveal || !o.sendChat) return;
      const mine = g.reveal[o.role]; const theirs = g.reveal[other()];
      o.sendChat(t('wyrWhyText', say(g.q[theirs]), say(g.q[mine])));
      osd(t('wyrWhySent'));
    });

    function renderEnd(g) {
      const sum = g.summary || {};
      $('peKind').textContent = t(`game_${g.kind}`);
      const list = $('peList'); list.innerHTML = '';
      // A board game: who won, and how.
      if (BOARDS.includes(g.kind)) {
        $('peScore').textContent = sum.abandoned ? '—' : sum.winner ? nameOf(sum.winner) : t('playTie');
        $('peBadge').textContent = sum.abandoned ? t('playEndedEarly') : sum.winner ? t(`bgWon_${sum.endedBy || 'line'}`, nameOf(sum.winner)) : t('bgDrawn');
        if (!sum.abandoned && sum.winner && o.burst && g.seq !== lastRevealSeq) { lastRevealSeq = g.seq; o.burst(true); }
        return;
      }
      // A scored game (Draw & Guess): the two scores and who won.
      if (sum.scores) {
        $('peScore').textContent = sum.abandoned ? '—' : `${sum.scores.host} – ${sum.scores.guest}`;
        $('peBadge').textContent = sum.abandoned ? t('playEndedEarly') : sum.winner ? t('playWinner', nameOf(sum.winner)) : t('playTie');
        if (!sum.abandoned && sum.winner && o.burst && g.seq !== lastRevealSeq) { lastRevealSeq = g.seq; o.burst(true); }
        return;
      }
      $('peScore').textContent = sum.abandoned ? '—' : `${sum.sync}%`;
      $('peBadge').textContent = sum.abandoned ? t('playEndedEarly') : t(sum.sync >= 80 ? 'wyrBadge80' : sum.sync >= 50 ? 'wyrBadge50' : 'wyrBadge0');
      if (g.kind === 'knowme' && more) { more.knowEnd(g, list); if (!sum.abandoned && sum.sync >= 80 && o.burst && g.seq !== lastRevealSeq) { lastRevealSeq = g.seq; o.burst(true); } return; }
      for (const h of g.history || []) {
        const q = (g.qs || []).find((x) => x.id === h.id); if (!q) continue;
        const li = el('li', `pe-row${h.match ? ' match' : ''}`);
        li.append(el('span', 'pe-q', `${say(q.a)} / ${say(q.b)}`));
        const picks = el('span', 'pe-picks');
        for (const r of ['host', 'guest']) picks.appendChild(el('span', `wc-dot by-${r}`, `${nameOf(r)}: ${say(q[h[r]])}`));
        li.appendChild(picks); list.appendChild(li);
      }
      if (!sum.abandoned && sum.sync >= 80 && o.burst && g.seq !== lastRevealSeq) { lastRevealSeq = g.seq; o.burst(true); }
    }
    const startOpts = (kind) => (kind === 'draw' ? drawOpts() : kind === 'wyr' ? { categories: [...wyrCats], rounds: wyrRounds } : {});
    $('peAgain').addEventListener('click', async () => {
      const g = view.game; const kind = g ? g.kind : 'wyr';
      await send('play:end', {});
      send('play:start', { kind, opts: startOpts(kind) });
    });
    $('peBack').addEventListener('click', () => send('play:end', {}));
    $('playEnd').addEventListener('click', () => {
      if (!view.game) return;
      if (!view.game.over && !window.confirm(t('playEndConfirm'))) return;
      send('play:end', {});
    });

    // ---- The side panel: recent games ------------------------------------------------------
    function renderPanel() {
      const g = view.game;
      $('playEnd').hidden = !g;
      $('playEnd').textContent = g && g.over ? t('playBackToShelf') : t('playEndGame');
      $('playNow').textContent = g ? (g.over ? t('playJustPlayed', t(`game_${g.kind}`)) : t('playNowPlaying', t(`game_${g.kind}`))) : t('playPickAGame');
      // Gallery and Our words are Draw & Guess's; the tab itself only while a game is on.
      const draw = !!(g && g.kind === 'draw');
      for (const sec of document.querySelectorAll('#playPanel .pp-sec')) sec.hidden = !draw;
      document.body.classList.toggle('play-game-on', !!g);
      const tab = $('tabMode');
      if (tab && document.body.dataset.mode === 'play') { tab.hidden = !g; if (!g && tab.getAttribute('aria-selected') === 'true') { const c = $('tabChat'); if (c) c.click(); } }
    }

    // ---- Draw & Guess and Draw together (D-194) ------------------------------------
    let drawCats = new Set(); let drawOurs = false; let drawRounds = 2; let drawSecs = 80; let ourWords = [];
    const DCATS = ['animals', 'food', 'home', 'nature', 'travel', 'actions', 'people', 'things'];
    const drawOpts = () => ({ categories: [...drawCats], oursOnly: drawOurs, rounds: drawRounds, seconds: drawSecs });
    function renderDrawCard() {
      const box = $('drawCats'); box.innerHTML = '';
      const mk = (label, on, fn) => { const b = el('button', `chip${on ? ' on' : ''}`, label); b.type = 'button'; b.addEventListener('click', fn); box.appendChild(b); };
      mk(t('wyrMix'), !drawCats.size && !drawOurs, () => { drawCats.clear(); drawOurs = false; renderDrawCard(); });
      for (const c of DCATS) mk(t(`dgCat_${c}`), !drawOurs && drawCats.has(c), () => { drawOurs = false; if (drawCats.has(c)) drawCats.delete(c); else drawCats.add(c); renderDrawCard(); });
      mk(t('dgOursN', ourWords.length), drawOurs, () => { if (ourWords.length < 3) { osd(t('dgOursFew')); return; } drawOurs = !drawOurs; drawCats.clear(); renderDrawCard(); });
      for (const b of document.querySelectorAll('#drawRounds [data-n]')) b.classList.toggle('on', Number(b.dataset.n) === drawRounds);
      for (const b of document.querySelectorAll('#drawSecs [data-n]')) b.classList.toggle('on', Number(b.dataset.n) === drawSecs);
      const s = view.stats; const played = s && s.per && s.per.draw ? s.per.draw.plays : 0;
      $('drawPlayed').textContent = played ? t('playPlayedN', played) : t('playNew');
    }
    for (const b of document.querySelectorAll('#drawRounds [data-n]')) b.addEventListener('click', () => { drawRounds = Number(b.dataset.n); renderDrawCard(); });
    for (const b of document.querySelectorAll('#drawSecs [data-n]')) b.addEventListener('click', () => { drawSecs = Number(b.dataset.n); renderDrawCard(); });
    $('drawStart').addEventListener('click', () => send('play:start', { kind: 'draw', opts: drawOpts() }));
    $('canvasStart').addEventListener('click', () => send('play:start', { kind: 'canvas', opts: {} }));
    const drawUI = window.PlayDraw ? window.PlayDraw.create({ socket, t, osd, nameOf, role: o.role, act, serverNow: o.serverNow || Date.now, burst: (big) => o.burst && o.burst(big), refetch: () => refresh() }) : null;
    // The gallery.
    function loadGallery(msg = {}) {
      socket.timeout(6000).emit('play:gallery', msg, (err, r) => {
        if (err || !r || !r.ok) return;
        const box = $('galleryList'); box.innerHTML = '';
        if (!r.list.length) { box.appendChild(el('p', 'pp-hint', t('dgGalleryEmpty'))); return; }
        for (const d of r.list.slice(0, 60)) {
          const card = el('figure', `pp-draw${d.fav ? ' fav' : ''}`);
          card.appendChild(window.PlayDraw.thumb(d.strokes, 132));
          const cap = el('figcaption', '', d.together ? t('dgTogether') : `${d.word ? (lang() === 'zh' ? d.word.zh || d.word.en : d.word.en || d.word.zh) : ''} · ${nameOf(d.by)}`);
          const favB = el('button', 'pp-fav', d.fav ? '★' : '☆'); favB.type = 'button'; favB.title = t('dgFav');
          favB.addEventListener('click', () => loadGallery({ id: d.id, fav: !d.fav }));
          const del = el('button', 'pp-del', '×'); del.type = 'button'; del.title = t('dgDelete');
          del.addEventListener('click', () => { if (window.confirm(t('dgDeleteConfirm'))) loadGallery({ id: d.id, remove: true }); });
          card.append(cap, favB, del); box.appendChild(card);
        }
      });
    }
    $('galleryRefresh').addEventListener('click', () => loadGallery());
    // "Our words".
    function renderOurWords() {
      const ul = $('ourWordsList'); ul.innerHTML = '';
      $('ourWordsCount').textContent = String(ourWords.length);
      ourWords.forEach((w, i) => {
        const li = el('li', 'pp-word'); li.append(el('span', '', [w.en, w.zh].filter(Boolean).join(' · ')));
        const x = el('button', 'pp-del', '×'); x.type = 'button'; x.addEventListener('click', () => saveOurWords(ourWords.filter((_, j) => j !== i)));
        li.appendChild(x); ul.appendChild(li);
      });
      renderDrawCard();
    }
    function saveOurWords(list) {
      socket.timeout(6000).emit('play:ourwords', list ? { list } : {}, (err, r) => { if (!err && r && r.ok) { ourWords = r.list; renderOurWords(); } });
    }
    socket.on('play_ourwords', (m) => { if (m && Array.isArray(m.list)) { ourWords = m.list; renderOurWords(); } });
    $('owAdd').addEventListener('click', () => {
      const en = $('owEn').value.trim(); const zh = $('owZh').value.trim();
      if (!en && !zh) return;
      $('owEn').value = ''; $('owZh').value = '';
      saveOurWords([...ourWords, { en, zh }]);
    });
    for (const id of ['owEn', 'owZh']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) $('owAdd').click(); });

    // ---- Know Me, the Daily Question, board games (D-195) ------------------------------
    const BOARDS = ['gomoku', 'connect4', 'reversi', 'chess', 'xiangqi'];
    const more = window.PlayMore ? window.PlayMore.create({ socket, t, osd, nameOf, role: o.role, act, send, view: () => view, serverNow: o.serverNow || Date.now, sendChat: o.sendChat, burst: (big) => o.burst && o.burst(big) }) : null;
    let dailyLoaded = false;

  
    function render() {
      const g = view.game;
      document.body.classList.toggle('play-busy', !!(g && !g.over)); // the background's confetti rests during a game
      // A new game starts clear: the last one's celebration stops.
      if (g && !g.over && g.id !== render.gid) { render.gid = g.id; parts = []; fxc.clearRect(0, 0, fx.width, fx.height); }
      const drawing = g && (g.kind === 'draw' || g.kind === 'canvas') && !g.over;
      $('playKnow').hidden = !(g && g.kind === 'knowme' && !g.over);
      $('playBoard').hidden = !(g && BOARDS.includes(g.kind) && !g.over);
      if (more) {
        if (!g) { more.renderKnowCard(); more.renderBoardCard(); more.renderParked(view.parked); if (!dailyLoaded) { dailyLoaded = true; more.loadDaily(); } else more.renderDaily(); }
        else if (g.kind === 'knowme' && !g.over) more.renderKnow(g);
        else if (BOARDS.includes(g.kind) && !g.over) more.renderBoard(g);
        if (!(g && BOARDS.includes(g.kind) && !g.over)) more.stopClock();
      }
      $('playShelf').hidden = !!g;
      $('playWyr').hidden = !(g && g.kind === 'wyr' && !g.over);
      $('playDraw').hidden = !drawing;
      $('playEndCard').hidden = !(g && g.over);
      if (!g) { renderShelf(); renderDrawCard(); }
      else if (g.over) renderEnd(g);
      else if (g.kind === 'wyr') renderWyr(g);
      else if (drawing && drawUI) drawUI.render(g);
      if (!drawing && drawUI) drawUI.stop();
      renderPanel();
    }
    // Never back to an older view than the one shown (whichever way it came).
    const newer = (v) => !(Number.isFinite(v.v) && Number.isFinite(view.v) && v.v < view.v);
    socket.on('play_state', (v) => { if (!v || !newer(v)) return; view = v; render(); if (waitState) { const f = waitState; waitState = null; setTimeout(f, 0); } });
    const refresh = () => socket.timeout(6000).emit('play:get', {}, (err, r) => { if (!err && r && r.ok && newer(r)) { view = r; render(); } });
    const firstLoad = () => { saveOurWords(); };
    setTimeout(firstLoad, 0);
    socket.on('connect', () => { if (document.body.dataset.mode === 'play') refresh(); });
    // Its language changed: the words again.
    if (window.I18N) new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    render();
    setTimeout(() => { try { renderPanel(); } catch { /* not ready */ } }, 0);
    return { refresh, render, renderPanel };
  }
  window.PlayUI = { create };
}());
