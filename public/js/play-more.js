// public/js/play-more.js — How Well Do You Know Me, the Daily Question and the
// board games on the page (spec 23.4.3–23.4.4, D-195). The server runs the
// rules; this shows its view and sends intentions (play.js's act).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  function create(o) {
    const { socket, t, osd, nameOf } = o;
    const lang = () => (window.I18N && /^zh/.test(window.I18N.lang) ? 'zh' : 'en');
    const say = (p) => (p ? p[lang()] || p.en : '');
    const sayOther = (p) => (p ? p[lang() === 'zh' ? 'en' : 'zh'] : '');
    const other = (r) => (r === 'host' ? 'guest' : 'host');
    const tz = () => new Date().getTimezoneOffset();
    let lastBurst = 0;

    // ---- How Well Do You Know Me ------------------------------------------------------
    const LIKELY = ['host', 'guest', 'both', 'neither'];
    const likelyLabel = (c) => (c === 'both' ? t('kmBoth') : c === 'neither' ? t('kmNeither') : nameOf(c));
    function answerText(q, a) {
      if (a === null || a === undefined) return '—';
      if (q.t === 'choice') return say(q.opts[a]);
      if (q.t === 'likely') return likelyLabel(a);
      return String(a);
    }
    function renderKnow(g) {
      const q = g.q; const me = o.role; const subj = g.subject; const iAmSubject = subj === me;
      $('kmRound').textContent = t('wyrRoundOf', g.round, g.rounds);
      $('kmSync').textContent = g.played ? t('kmSoFar', g.got, g.played) : '';
      $('kmQ').textContent = say(q.q); $('kmQSub').textContent = sayOther(q.q);
      $('kmWho').textContent = q.t === 'likely' ? t('kmBothAnswer') : iAmSubject ? t('kmAboutYou', nameOf(other(me))) : t('kmAboutThem', nameOf(subj));
      const box = $('kmAnswers'); box.innerHTML = '';
      const answered = g.mine !== null && g.mine !== undefined;
      if (g.phase === 'answer') {
        if (q.t === 'free') {
          const ta = el('textarea', 'km-free'); ta.maxLength = 140; ta.rows = 2; ta.placeholder = iAmSubject ? t('kmYourAnswer') : t('kmYourGuess', nameOf(subj));
          const go = el('button', 'btn primary', t('kmSend')); go.type = 'button';
          if (answered) { ta.value = g.mine; ta.disabled = true; go.hidden = true; }
          go.addEventListener('click', () => { const v = ta.value.trim(); if (v) o.act('answer', { text: v }); });
          box.append(ta, go);
        } else {
          const opts = q.t === 'likely' ? LIKELY : q.opts.map((_, i) => i);
          for (const c of opts) {
            const b = el('button', `km-opt${g.mine === c ? ' mine' : ''}`); b.type = 'button';
            b.append(el('span', 'kmo-main', q.t === 'likely' ? likelyLabel(c) : say(q.opts[c])));
            if (q.t === 'choice') b.append(el('span', 'kmo-sub', sayOther(q.opts[c])));
            b.disabled = answered;
            b.addEventListener('click', () => o.act('answer', { choice: c }));
            box.appendChild(b);
          }
        }
      }
      // Both in: both answers (and, for a free one, its subject's verdict).
      const rv = $('kmReveal'); rv.hidden = !g.reveal; rv.innerHTML = '';
      if (g.reveal) {
        for (const r of ['host', 'guest']) {
          const row = el('div', `km-ans by-${r}`);
          row.append(el('span', 'kma-who', q.t === 'likely' ? nameOf(r) : r === subj ? t('kmTheAnswer', nameOf(r)) : t('kmTheGuess', nameOf(r))), el('span', 'kma-text', answerText(q, g.reveal[r])));
          rv.appendChild(row);
        }
        if (g.phase === 'judge') {
          if (iAmSubject) {
            const j = el('div', 'km-judge'); j.append(el('span', 'kmj-q', t('kmJudgeQ', nameOf(other(me)))));
            for (const [v, label] of [['yes', t('kmRight')], ['close', t('kmClose')], ['no', t('kmNo')]]) { const b = el('button', `btn small ${v === 'yes' ? 'primary' : 'ghost'}`, label); b.type = 'button'; b.addEventListener('click', () => o.act('judge', { v })); j.appendChild(b); }
            rv.appendChild(j);
          } else rv.appendChild(el('p', 'km-wait', t('kmJudging', nameOf(subj))));
        } else {
          const p = g.reveal.points;
          rv.appendChild(el('p', `km-verdict v${String(p).replace('.', '')}`, p === 1 ? t('kmMatch') : p === 0.5 ? t('kmAlmost') : t('kmMiss')));
          if (p === 1 && g.seq !== lastBurst && o.burst) { lastBurst = g.seq; o.burst(false); }
        }
      }
      const status = $('kmStatus');
      status.textContent = g.phase === 'answer' ? (answered ? (g.otherIn ? t('wyrBothIn') : t('wyrWaiting', nameOf(other(me)))) : (g.otherIn ? t('wyrOtherPicked', nameOf(other(me))) : '')) : '';
      $('kmNext').hidden = g.phase !== 'reveal';
      $('kmNext').textContent = g.round >= g.rounds ? t('wyrSeeResult') : t('wyrNext');
      $('kmChange').hidden = !(g.phase === 'answer' && answered && q.t !== 'free');
    }
    $('kmNext').addEventListener('click', () => o.act('next'));
    $('kmChange').addEventListener('click', () => o.act('change'));
    function knowEnd(g, list) {
      for (const h of g.history || []) {
        const q = (g.qs || []).find((x) => x.id === h.id); if (!q) continue;
        const li = el('li', `pe-row${h.points === 1 ? ' match' : ''}`);
        li.append(el('span', 'pe-q', say(q.q)));
        const picks = el('span', 'pe-picks');
        for (const r of ['host', 'guest']) picks.appendChild(el('span', `wc-dot by-${r}`, `${nameOf(r)}: ${answerText(q, h[r])}`));
        li.appendChild(picks); list.appendChild(li);
      }
    }

    // ---- The Daily Question -----------------------------------------------------------
    let daily = null;
    function loadDaily() { socket.timeout(6000).emit('play:daily', { tz: tz() }, (err, r) => { if (!err && r && r.ok) { daily = r; renderDaily(); } }); }
    socket.on('play_daily', (r) => { if (r && r.ok) { daily = r; renderDaily(); } });
    function renderDaily() {
      if (!daily) return;
      const d = daily;
      $('dqQ').textContent = say(d.q); $('dqQSub').textContent = sayOther(d.q);
      $('dqStreak').textContent = d.streak ? t('dqStreak', d.streak) : '';
      const locked = d.lockedUntil && d.lockedUntil > Date.now();
      $('dqForm').hidden = !!(d.mine || locked);
      $('dqState').textContent = locked ? t('dqNextAt', new Date(d.lockedUntil).toLocaleTimeString(lang() === 'zh' ? 'zh-CN' : undefined, { hour: '2-digit', minute: '2-digit' })) : d.mine ? (d.otherIn ? '' : t('dqWaiting', nameOf(other(o.role)))) : d.otherIn ? t('dqOtherIn', nameOf(other(o.role))) : '';
      // The last one both answered: both, with translations.
      const last = $('dqLast'); last.innerHTML = ''; last.hidden = !d.last;
      if (d.last) {
        last.appendChild(el('span', 'dq-lastq', say(d.last.q)));
        for (const r of ['host', 'guest']) {
          const a = d.last[r]; if (!a) continue;
          const row = el('div', `dq-ans by-${r}`); row.append(el('span', 'dqa-who', nameOf(r)), el('span', 'dqa-text', a.text));
          if (a.tr) row.append(el('span', 'dqa-tr', a.tr));
          last.appendChild(row);
        }
        const talk = el('button', 'btn small ghost', t('dqTalk')); talk.type = 'button';
        talk.addEventListener('click', () => { if (o.sendChat) { o.sendChat(`💬 ${say(d.last.q)}\n${nameOf('host')}: ${d.last.host.text}\n${nameOf('guest')}: ${d.last.guest.text}`); osd(t('wyrWhySent')); } });
        last.appendChild(talk);
      }
    }
    $('dqSend').addEventListener('click', () => {
      const v = $('dqInput').value.trim(); if (!v) return;
      $('dqSend').disabled = true;
      socket.timeout(8000).emit('play:daily', { tz: tz(), answer: v }, (err, r) => {
        $('dqSend').disabled = false;
        if (err || !r || !r.ok) return osd(t(r && r.error === 'not_yet' ? 'dqNotYet' : 'playOffline'));
        $('dqInput').value = ''; daily = r; renderDaily();
      });
    });

    // ---- Board games -----------------------------------------------------------------------
    const COL = { 1: 'black', 2: 'white' };
    function cellClass(kind, c) { if (!c) return ''; if (kind === 'connect4') return c === 1 ? 'red' : 'yellow'; return COL[c]; }
    function renderBoard(g) {
      if (g.kind === 'chess' || g.kind === 'xiangqi') return renderChess(g);
      $('bgMoves').hidden = true;
      const box = $('bgBoard'); const kind = g.kind; const me = o.role; const myTurn = g.toMove === me;
      if (box.dataset.flip) { delete box.dataset.flip; box.dataset.gid = ''; }
      box.dataset.kind = kind; box.style.setProperty('--w', g.w); box.style.setProperty('--h', g.h);
      box.classList.toggle('my-turn', myTurn);
      // Built once per game; cells updated in place after.
      if (box.dataset.gid !== g.id) {
        box.dataset.gid = g.id; box.innerHTML = '';
        for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
          const c = el('button', 'bg-cell'); c.type = 'button'; c.dataset.x = x; c.dataset.y = y; c.setAttribute('aria-label', `${x + 1},${y + 1}`);
          c.addEventListener('click', () => { const cur = o.view().game; if (!cur || cur.toMove !== o.role) return; o.act('move', kind === 'connect4' ? { x } : { x, y }); });
          box.appendChild(c);
        }
      }
      const legal = new Set((g.legal || []).map(([x, y]) => `${x},${y}`));
      const win = new Set((g.winLine || []).map(([x, y]) => `${x},${y}`));
      for (const c of box.children) {
        const x = Number(c.dataset.x); const y = Number(c.dataset.y); const v = g.board[y * g.w + x];
        c.className = `bg-cell${v ? ` has ${cellClass(kind, v)}` : ''}${g.last && g.last[0] === x && g.last[1] === y ? ' last' : ''}${legal.has(`${x},${y}`) ? ' legal' : ''}${win.has(`${x},${y}`) ? ' win' : ''}`;
      }
      // Whose move; the colours; the counts (Reversi).
      const piece = (r) => cellClass(kind, g.colours[r]);
      $('bgTitle').textContent = t(`game_${kind}`);
      for (const r of ['host', 'guest']) {
        const p = $(`bgP_${r}`);
        p.className = `bg-player by-${r}${g.toMove === r ? ' to-move' : ''}`;
        p.querySelector('.bgp-piece').className = `bgp-piece ${piece(r)}`;
        p.querySelector('.bgp-name').textContent = nameOf(r);
        p.querySelector('.bgp-count').textContent = g.counts ? String(g.counts[r]) : '';
      }
      const st = $('bgStatus');
      st.textContent = g.winner ? '' : g.note && g.note.pass ? t('bgPass', nameOf(g.note.pass)) : myTurn ? t('bgYourMove') : t('bgTheirMove', nameOf(g.toMove));
      st.dataset.mine = String(myTurn);
      // A request from the other: undo or a draw.
      const offer = $('bgOffer'); const ask = g.offers.undo && g.offers.undo !== me ? 'undo' : g.offers.draw && g.offers.draw !== me ? 'draw' : null;
      offer.hidden = !ask;
      if (ask) $('bgOfferText').textContent = t(ask === 'undo' ? 'bgUndoAsked' : 'bgDrawOffered', nameOf(other(me)));
      offer.dataset.kind = ask || '';
      $('bgUndo').disabled = !!g.offers.undo || !g.moves; $('bgDraw').disabled = !!g.offers.draw;
      if (g.offers.undo === me || g.offers.draw === me) st.textContent = t('bgAsked', nameOf(other(me)));
      if (g.note && (g.note.undoDeclined === me || g.note.drawDeclined === me) && renderBoard.lastNote !== g.seq) { renderBoard.lastNote = g.seq; osd(t(g.note.undoDeclined ? 'bgUndoNo' : 'bgDrawNo', nameOf(other(me)))); }
      renderClock(g);
    }
    let clockTimer = 0;
    function renderClock(g) {
      clearInterval(clockTimer);
      $('bgClocks').hidden = !g.clock;
      if (!g.clock) return;
      const draw = () => {
        for (const r of ['host', 'guest']) {
          let ms = g.clock[r];
          if (g.clock.running === r) ms -= Math.max(0, o.serverNow() - g.clock.since);
          ms = Math.max(0, ms); const s = Math.ceil(ms / 1000);
          const c = $(`bgClock_${r}`); c.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
          c.classList.toggle('running', g.clock.running === r); c.classList.toggle('low', s <= 20);
        }
      };
      draw(); clockTimer = setInterval(draw, 250);
    }
    $('bgUndo').addEventListener('click', () => o.act('undo_ask'));
    $('bgDraw').addEventListener('click', () => o.act('draw_ask'));
    $('bgResign').addEventListener('click', () => { if (window.confirm(t('bgResignConfirm'))) o.act('resign'); });
    $('bgAside').addEventListener('click', () => o.send('play:end', { keep: true }).then((r) => { if (r && r.ok) osd(t('bgSetAside')); }));
    $('bgYes').addEventListener('click', () => o.act(`${$('bgOffer').dataset.kind}_answer`, { yes: true }));
    $('bgNo').addEventListener('click', () => o.act(`${$('bgOffer').dataset.kind}_answer`, { yes: false }));
    // ---- Chess and Chinese chess (D-196): each sees their own side at the bottom ----------
    const GLYPH = { K: '\u265A', Q: '\u265B', R: '\u265C', B: '\u265D', N: '\u265E', P: '\u265F\uFE0E' };
    const XQ = { r: { K: '帅', A: '仕', E: '相', H: '马', R: '车', C: '炮', P: '兵' }, b: { K: '将', A: '士', E: '象', H: '马', R: '车', C: '炮', P: '卒' } };
    let sel = -1; let pendingPromo = null;
    function pieceEl(kind, p) {
      if (!p) return null;
      const e = el('span', `cp ${kind === 'chess' ? `ch ${p[0]}` : `xq ${p[0]}`}`, kind === 'chess' ? GLYPH[p[1]] : XQ[p[0]][p[1]]);
      return e;
    }
    function renderChess(g) {
      const box = $('bgBoard'); const kind = g.kind; const me = o.role; const W = g.w; const H = g.h;
      const flip = g.colours[me] === 2; // the second colour sees the board turned round
      box.dataset.kind = kind; box.style.setProperty('--w', W); box.style.setProperty('--h', H);
      box.classList.toggle('my-turn', g.toMove === me);
      if (box.dataset.gid !== g.id || box.dataset.flip !== String(flip)) {
        box.dataset.gid = g.id; box.dataset.flip = String(flip); box.innerHTML = ''; sel = -1;
        for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) {
          const x = flip ? W - 1 - col : col; const y = flip ? row : H - 1 - row; const i = y * W + x;
          const c = el('button', 'bg-cell'); c.type = 'button'; c.dataset.i = i;
          if (kind === 'chess') { c.classList.add((x + y) % 2 ? 'light' : 'dark'); if (row === H - 1) c.dataset.file = 'abcdefgh'[x]; if (col === 0) c.dataset.rank = String(y + 1); }
          c.addEventListener('click', () => tapSquare(i));
          box.appendChild(c);
        }
        if (kind === 'xiangqi') { const river = el('div', 'xq-river'); river.append(el('span', '', flip ? '漢界' : '楚河'), el('span', '', flip ? '楚河' : '漢界')); box.appendChild(river); }
        // The palaces' diagonals (the general and advisors move along them).
        if (kind === 'xiangqi') {
          const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg');
          svg.setAttribute('viewBox', '0 0 9 10'); svg.setAttribute('preserveAspectRatio', 'none'); svg.classList.add('xq-palace');
          for (const [a, b2, c, d] of [[3, 0, 5, 2], [5, 0, 3, 2], [3, 7, 5, 9], [5, 7, 3, 9]]) { const l = document.createElementNS(ns, 'line'); l.setAttribute('x1', a + 0.5); l.setAttribute('y1', b2 + 0.5); l.setAttribute('x2', c + 0.5); l.setAttribute('y2', d + 0.5); svg.appendChild(l); }
          box.appendChild(svg);
        }
      }
      const cur = o.view().game; const moves = (cur && cur.moves) || {};
      const targets = new Set(sel >= 0 && moves[sel] ? moves[sel].map((m) => Number(String(m).split(':')[0])) : []);
      const lm = g.lastMove || {};
      for (const c of box.querySelectorAll('.bg-cell')) {
        const i = Number(c.dataset.i); const p = g.pieces[i];
        c.classList.toggle('sel', i === sel); c.classList.toggle('target', targets.has(i)); c.classList.toggle('capture', targets.has(i) && !!p);
        c.classList.toggle('lastm', i === lm.from || i === lm.to); c.classList.toggle('check', i === g.check);
        c.classList.toggle('movable', !!moves[i]);
        const old = c.querySelector('.cp'); const want = p || '';
        if ((old ? old.dataset.p : '') !== want) { if (old) old.remove(); const pe = pieceEl(kind, p); if (pe) { pe.dataset.p = p; c.appendChild(pe); } }
      }
      // The players: their colour, what they've taken.
      for (const r of ['host', 'guest']) {
        const pnode = $(`bgP_${r}`); const colour = g.colours[r];
        pnode.className = `bg-player by-${r}${g.toMove === r ? ' to-move' : ''}`;
        pnode.querySelector('.bgp-piece').className = `bgp-piece ${kind === 'chess' ? (colour === 1 ? 'white' : 'black') : (colour === 1 ? 'red' : 'black')}`;
        pnode.querySelector('.bgp-name').textContent = nameOf(r);
        pnode.querySelector('.bgp-count').textContent = (g.taken && g.taken[colour] || []).map((p) => (kind === 'chess' ? GLYPH[p[1]].replace('\uFE0E', '') : XQ[p[0]][p[1]])).join('');
      }
      $('bgTitle').textContent = t(`game_${kind}`);
      const st = $('bgStatus'); const myTurn = g.toMove === me;
      st.textContent = g.winner ? '' : `${myTurn ? t('bgYourMove') : t('bgTheirMove', nameOf(g.toMove))}${g.check >= 0 ? ` · ${t('bgCheck')}` : ''}`;
      st.dataset.mine = String(myTurn);
      // The moves so far (chess's standard notation).
      const ml = $('bgMoves'); ml.hidden = kind !== 'chess' || !g.sans || !g.sans.length;
      if (!ml.hidden) { const pairs = []; for (let i = 0; i < g.sans.length; i += 2) pairs.push(`${i / 2 + 1}. ${g.sans[i]}${g.sans[i + 1] ? ` ${g.sans[i + 1]}` : ''}`); ml.textContent = pairs.join('  '); ml.scrollLeft = ml.scrollWidth; }
      offersAndClock(g);
    }
    function tapSquare(i) {
      const g = o.view().game; if (!g || g.toMove !== o.role || !g.moves) return;
      if (sel >= 0 && g.moves[sel]) {
        const opts = g.moves[sel].filter((m) => Number(String(m).split(':')[0]) === i);
        if (opts.length) {
          const from = sel; sel = -1;
          if (opts.some((m) => String(m).includes(':'))) { pendingPromo = { from, to: i }; $('bgPromo').hidden = false; renderChess(g); return; }
          o.act('move', { from, to: i }); renderChess(g); return;
        }
      }
      sel = g.moves[i] ? (sel === i ? -1 : i) : -1;
      renderChess(g);
    }
    for (const b of document.querySelectorAll('#bgPromo [data-p]')) b.addEventListener('click', () => { $('bgPromo').hidden = true; if (pendingPromo) o.act('move', { ...pendingPromo, promo: b.dataset.p }); pendingPromo = null; });
    function offersAndClock(g) {
      const me = o.role; const offer = $('bgOffer'); const ask = g.offers.undo && g.offers.undo !== me ? 'undo' : g.offers.draw && g.offers.draw !== me ? 'draw' : null;
      offer.hidden = !ask;
      if (ask) $('bgOfferText').textContent = t(ask === 'undo' ? 'bgUndoAsked' : 'bgDrawOffered', nameOf(other(me)));
      offer.dataset.kind = ask || '';
      $('bgUndo').disabled = !!g.offers.undo || !g.moves; $('bgDraw').disabled = !!g.offers.draw;
      if (g.offers.undo === me || g.offers.draw === me) $('bgStatus').textContent = t('bgAsked', nameOf(other(me)));
      if (g.note && (g.note.undoDeclined === me || g.note.drawDeclined === me) && offersAndClock.lastNote !== g.seq) { offersAndClock.lastNote = g.seq; osd(t(g.note.undoDeclined ? 'bgUndoNo' : 'bgDrawNo', nameOf(other(me)))); }
      renderClock(g);
    }

    // The shelf's board-games card.
    let bgKind = 'gomoku'; let bgFirst = 'random'; let bgClock = 0;
    function renderBoardCard() {
      for (const b of document.querySelectorAll('#bgKinds [data-k]')) b.classList.toggle('on', b.dataset.k === bgKind);
      for (const b of document.querySelectorAll('#bgFirst [data-f]')) b.classList.toggle('on', b.dataset.f === bgFirst);
      for (const b of document.querySelectorAll('#bgClockOpt [data-c]')) b.classList.toggle('on', Number(b.dataset.c) === bgClock);
    }
    for (const b of document.querySelectorAll('#bgKinds [data-k]')) b.addEventListener('click', () => { bgKind = b.dataset.k; renderBoardCard(); });
    for (const b of document.querySelectorAll('#bgFirst [data-f]')) b.addEventListener('click', () => { bgFirst = b.dataset.f; renderBoardCard(); });
    for (const b of document.querySelectorAll('#bgClockOpt [data-c]')) b.addEventListener('click', () => { bgClock = Number(b.dataset.c); renderBoardCard(); });
    $('bgStart').addEventListener('click', () => o.send('play:start', { kind: bgKind, opts: { first: bgFirst, clock: bgClock } }));
    // Know Me's card.
    let kmCats = new Set(); let kmRounds = 9;
    const KCATS = ['everyday', 'food', 'childhood', 'dreams', 'us'];
    function renderKnowCard() {
      const box = $('kmCats'); box.innerHTML = '';
      const mk = (label, on, fn) => { const b = el('button', `chip${on ? ' on' : ''}`, label); b.type = 'button'; b.addEventListener('click', fn); box.appendChild(b); };
      mk(t('wyrMix'), !kmCats.size, () => { kmCats.clear(); renderKnowCard(); });
      for (const c of KCATS) mk(t(`kmCat_${c}`), kmCats.has(c), () => { if (kmCats.has(c)) kmCats.delete(c); else kmCats.add(c); renderKnowCard(); });
      for (const b of document.querySelectorAll('#kmRounds [data-n]')) b.classList.toggle('on', Number(b.dataset.n) === kmRounds);
    }
    for (const b of document.querySelectorAll('#kmRounds [data-n]')) b.addEventListener('click', () => { kmRounds = Number(b.dataset.n); renderKnowCard(); });
    $('kmStart').addEventListener('click', () => o.send('play:start', { kind: 'knowme', opts: { categories: [...kmCats], rounds: kmRounds } }));
    // Waiting games (set aside): "your move" first.
    function renderParked(list) {
      const box = $('playParked'); box.innerHTML = ''; box.hidden = !list || !list.length;
      for (const p of (list || []).slice().sort((a, b) => Number(b.yourMove) - Number(a.yourMove))) {
        const b = el('button', `pk-item${p.yourMove ? ' yours' : ''}`); b.type = 'button';
        b.append(el('span', 'pk-name', t(`game_${p.kind}`)), el('span', 'pk-state', p.yourMove ? t('bgYourMove') : t('bgTheirMove', nameOf(other(o.role)))), el('span', 'pk-moves', t('bgMovesN', p.moves)));
        b.addEventListener('click', () => o.send('play:resume', { id: p.id }));
        box.appendChild(b);
      }
    }
    return { renderKnow, knowEnd, renderBoard, renderBoardCard, renderKnowCard, renderParked, loadDaily, renderDaily, stopClock: () => clearInterval(clockTimer) };
  }
  window.PlayMore = { create };
}());
