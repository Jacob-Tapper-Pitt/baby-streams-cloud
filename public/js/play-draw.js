// public/js/play-draw.js — Draw & Guess and Draw together on the page (spec
// 23.4.2, D-194). A 4:3 board in board units (0..4095 both ways); strokes
// stream to the server in 40 ms batches and come back to the other page,
// drawn as smooth curves. A page that comes back redraws everything from the
// server's copy.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const COLOURS = ['#222222', '#ffffff', '#e5484d', '#f5a524', '#f7d94c', '#46a758', '#3e9bd8', '#6e56cf', '#e93d82', '#8d6e63', '#a1a1aa', '#00a3a3'];
  const SIZES = [5, 12, 28]; // in thousandths of the board's width
  const U = 4095;

  function create(o) {
    const { socket, t, osd, nameOf } = o;
    const canvas = $('dgCanvas'); const ctx = canvas.getContext('2d');
    let game = null; let strokes = []; let byId = new Map(); let sv = -1;
    let colour = COLOURS[0]; let size = SIZES[1]; let eraser = false;
    const lang = () => (window.I18N && /^zh/.test(window.I18N.lang) ? 'zh' : 'en');
    const say = (w) => (w ? (lang() === 'zh' ? w.zh || w.en : w.en || w.zh) : '');
    const sayOther = (w) => (w ? (lang() === 'zh' ? w.en : w.zh) : '');
    const canDraw = () => game && game.phase === 'draw' && (game.kind === 'canvas' || game.drawer === o.role);

    // ---- Drawing -----------------------------------------------------------------
    function fit() {
      const wrap = canvas.parentElement; const w = wrap.clientWidth; const h = Math.round(w * 3 / 4);
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.style.height = `${h}px`;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); redraw(); }
    }
    const px = (v) => (v / U) * canvas.width; const py = (v) => (v / U) * canvas.height;
    function paintSegment(st, from) {
      // Smooth: a quadratic curve through the midpoints of the points.
      const p = st.pts; if (p.length < 2) return;
      ctx.save();
      ctx.globalCompositeOperation = st.t === 'eraser' ? 'destination-out' : 'source-over';
      ctx.strokeStyle = st.c; ctx.fillStyle = st.c; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1, (st.w / 1000) * canvas.width);
      const n = p.length / 2;
      if (n === 1) { ctx.beginPath(); ctx.arc(px(p[0]), py(p[1]), ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
      const start = Math.max(0, from - 2);
      ctx.beginPath();
      let mx = (px(p[start * 2]) + px(p[start * 2 + 2])) / 2; let my = (py(p[start * 2 + 1]) + py(p[start * 2 + 3])) / 2;
      ctx.moveTo(start === 0 ? px(p[0]) : mx, start === 0 ? py(p[1]) : my);
      if (start === 0) ctx.lineTo(mx, my);
      for (let i = start + 1; i < n - 1; i++) {
        const nx = (px(p[i * 2]) + px(p[i * 2 + 2])) / 2; const ny = (py(p[i * 2 + 1]) + py(p[i * 2 + 3])) / 2;
        ctx.quadraticCurveTo(px(p[i * 2]), py(p[i * 2 + 1]), nx, ny); mx = nx; my = ny;
      }
      ctx.lineTo(px(p[(n - 1) * 2]), py(p[(n - 1) * 2 + 1]));
      ctx.stroke(); ctx.restore();
    }
    function redraw() { ctx.clearRect(0, 0, canvas.width, canvas.height); for (const st of strokes) paintSegment(st, 0); }
    function addStroke(m) {
      const st = { id: m.id, by: m.by, c: m.c, w: m.w, t: m.t, pts: m.pts.slice() };
      strokes.push(st); byId.set(`${m.by}:${m.id}`, st); paintSegment(st, 0);
    }
    function morePoints(m) {
      const st = byId.get(`${m.by}:${m.id}`); if (!st) return;
      const from = st.pts.length / 2; st.pts.push(...m.pts); paintSegment(st, from);
    }
    // The other player's strokes as they come.
    socket.on('play_stroke', (m) => {
      if (!game || m.gid !== game.id) return;
      if (m.op === 'add') addStroke(m); else if (m.op === 'more') morePoints(m);
    });

    // ---- Our own strokes: points in board units, sent every 40 ms -------------------
    let cur = null; let pending = []; let sentAdd = false; let flushTimer = 0; let n = 0;
    const toUnits = (e) => { const r = canvas.getBoundingClientRect(); return [Math.max(0, Math.min(U, Math.round(((e.clientX - r.left) / r.width) * U))), Math.max(0, Math.min(U, Math.round(((e.clientY - r.top) / r.height) * U)))]; };
    function flush() {
      flushTimer = 0;
      if (!cur || !pending.length) return;
      const pts = pending; pending = [];
      socket.emit('play:stroke', sentAdd ? { gid: game.id, op: 'more', id: cur.id, pts } : { gid: game.id, op: 'add', id: cur.id, c: cur.c, w: cur.w, t: cur.t, pts });
      sentAdd = true;
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (!canDraw()) return;
      e.preventDefault(); canvas.setPointerCapture(e.pointerId);
      const [x, y] = toUnits(e);
      cur = { id: `${Date.now().toString(36)}${(n++).toString(36)}`, by: o.role, c: eraser ? '#000000' : colour, w: eraser ? Math.max(size, 20) : size, t: eraser ? 'eraser' : 'pen', pts: [x, y] };
      strokes.push(cur); byId.set(`${o.role}:${cur.id}`, cur); paintSegment(cur, 0);
      pending = [x, y]; sentAdd = false; flush();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!cur) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const from = cur.pts.length / 2;
      for (const ev of evs) {
        const [x, y] = toUnits(ev); const lx = cur.pts[cur.pts.length - 2]; const ly = cur.pts[cur.pts.length - 1];
        if (Math.abs(x - lx) + Math.abs(y - ly) < 6) continue; // a hair's move isn't a point
        cur.pts.push(x, y); pending.push(x, y);
      }
      if (cur.pts.length / 2 > from) paintSegment(cur, from);
      if (!flushTimer) flushTimer = setTimeout(flush, 40);
    });
    const up = () => { if (!cur) return; clearTimeout(flushTimer); flush(); cur = null; };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('lostpointercapture', up);

    // ---- Tools ------------------------------------------------------------------------
    const sw = $('dgColours');
    for (const c of COLOURS) { const b = el('button', 'dg-swatch'); b.type = 'button'; b.style.background = c; b.dataset.c = c; b.setAttribute('aria-label', c); b.addEventListener('click', () => { colour = c; eraser = false; renderTools(); }); sw.appendChild(b); }
    for (const b of document.querySelectorAll('#dgSizes [data-s]')) b.addEventListener('click', () => { size = SIZES[Number(b.dataset.s)]; eraser = false; renderTools(); });
    $('dgEraser').addEventListener('click', () => { eraser = !eraser; renderTools(); });
    $('dgUndo').addEventListener('click', () => o.act('undo'));
    $('dgClear').addEventListener('click', () => { if (window.confirm(t('dgClearConfirm'))) o.act('clear'); });
    $('dgGiveUp').addEventListener('click', () => { if (window.confirm(t('dgGiveUpConfirm'))) o.act('giveup'); });
    $('dgSave').addEventListener('click', () => o.act('save').then((r) => { if (r && r.ok) osd(t('dgSaved')); }));
    $('dgFlag').addEventListener('click', () => { if (window.confirm(t('dgFlagConfirm'))) o.act('flag'); });
    function renderTools() {
      for (const b of sw.children) b.classList.toggle('on', !eraser && b.dataset.c === colour);
      for (const b of document.querySelectorAll('#dgSizes [data-s]')) b.classList.toggle('on', !eraser && SIZES[Number(b.dataset.s)] === size);
      $('dgEraser').classList.toggle('on', eraser);
    }
    renderTools();

    // ---- Guessing (with an IME: Chinese is sent once composed) --------------------
    const input = $('dgGuess'); let composing = false;
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; });
    function sendGuess() {
      const text = input.value.trim(); if (!text || composing) return;
      input.value = '';
      o.act('guess', { text }).then((r) => {
        if (!r || !r.ok) return;
        if (r.verdict === 'close') { $('dgClose').textContent = t('dgClose', text); $('dgClose').classList.remove('go'); void $('dgClose').offsetWidth; $('dgClose').classList.add('go'); }
      });
    }
    $('dgSend').addEventListener('click', sendGuess);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !composing) { e.preventDefault(); sendGuess(); } });

    // ---- The moments: choosing, drawing, the reveal --------------------------------
    let tickTimer = 0;
    function timeLeft() { return game && game.until ? Math.max(0, Math.ceil((game.until - o.serverNow()) / 1000)) : 0; }
    function tick() {
      if (!game) return;
      const s = timeLeft();
      $('dgTimer').textContent = game.kind === 'canvas' ? '' : `${s}s`;
      $('dgTimer').classList.toggle('low', game.phase === 'draw' && s <= 10);
      if (game.phase === 'choose' && game.drawer === o.role) $('dgChooseTime').textContent = t('dgChooseIn', s);
      if (game.phase === 'reveal') $('dgRevealNext').textContent = t('dgNextIn', s);
    }
    function render(g, { full = false } = {}) {
      const kindChanged = !game || game.id !== g.id;
      game = g;
      $('playDraw').classList.toggle('canvas-mode', g.kind === 'canvas');
      // The strokes: from the server's copy when this page is back, or after an undo or clear.
      if (g.strokes) { strokes = g.strokes.map((x) => ({ ...x, pts: x.pts.slice() })); byId = new Map(strokes.map((x) => [`${x.by}:${x.id}`, x])); sv = g.sv; redraw(); }
      else if (kindChanged || g.sv !== sv) { sv = g.sv; if (g.strokeCount === 0) { strokes = []; byId = new Map(); redraw(); } else o.refetch(); }
      fit();
      const me = o.role; const drawing = g.kind === 'canvas' || g.drawer === me;
      $('dgTools').hidden = !(g.phase === 'draw' && drawing);
      $('dgGiveUp').hidden = g.kind === 'canvas'; $('dgSave').hidden = g.kind !== 'canvas';
      $('dgGuessRow').hidden = !(g.kind === 'draw' && g.phase === 'draw' && !drawing);
      $('dgFlag').hidden = $('dgGuessRow').hidden;
      canvas.classList.toggle('can-draw', canDraw());
      if (g.kind === 'canvas') { $('dgTop').hidden = true; $('dgChoose').hidden = true; $('dgWait').hidden = true; $('dgReveal').hidden = true; $('dgGuesses').hidden = true; return; }
      $('dgTop').hidden = false;
      $('dgTurn').textContent = t('dgTurnOf', g.turn, g.turns);
      $('dgScoreHost').textContent = `${nameOf('host')} ${g.scores.host}`; $('dgScoreGuest').textContent = `${nameOf('guest')} ${g.scores.guest}`;
      // What to draw, or the hint.
      const word = $('dgWord');
      if (g.phase === 'draw' && drawing) { word.textContent = t('dgDrawThis', say(g.word)); word.title = sayOther(g.word); }
      else if (g.phase === 'draw') { const h = lang() === 'zh' ? g.hint.zh || g.hint.en : g.hint.en || g.hint.zh; word.textContent = h.split('').join(' '); word.title = ''; }
      else word.textContent = '';
      $('dgWordSub').textContent = g.phase === 'draw' && drawing ? sayOther(g.word) : g.phase === 'draw' ? t('dgLetters', (lang() === 'zh' ? g.hint.zh || g.hint.en : g.hint.en || g.hint.zh).replace(/\s/g, '').length) : '';
      // Choosing.
      $('dgChoose').hidden = !(g.phase === 'choose' && drawing);
      $('dgWait').hidden = !(g.phase === 'choose' && !drawing);
      if (g.phase === 'choose' && !drawing) $('dgWait').textContent = t('dgChoosing', nameOf(g.drawer));
      if (g.phase === 'choose' && drawing) {
        const list = $('dgOffer'); list.innerHTML = '';
        g.offer.forEach((w, i) => {
          const b = el('button', `dg-offer d${w.d}`); b.type = 'button';
          b.append(el('span', 'dgo-main', say(w)), el('span', 'dgo-sub', sayOther(w)), el('span', 'dgo-pts', t(`dgDiff${w.d}`)));
          b.addEventListener('click', () => o.act('choose', { i }));
          list.appendChild(b);
        });
      }
      // The guesses so far.
      const gl = $('dgGuesses'); gl.hidden = g.phase !== 'draw' || !g.guesses.length; gl.innerHTML = '';
      for (const x of g.guesses.slice(-8)) gl.appendChild(el('span', `dg-g${x.close ? ' close' : ''}${x.ok ? ' ok' : ''}`, x.text));
      // The reveal.
      $('dgReveal').hidden = g.phase !== 'reveal';
      if (g.phase === 'reveal' && g.last) {
        $('dgRevealWord').textContent = say(g.last.word); $('dgRevealSub').textContent = sayOther(g.last.word);
        const gain = g.last.gained || {};
        $('dgRevealWho').textContent = g.last.guessed ? t('dgGuessedBy', nameOf(g.last.guesser), gain[g.last.guesser] || 0, gain[g.drawer] || 0, nameOf(g.drawer)) : g.last.flagged ? t('dgFlagged') : t('dgTimeUp');
        $('dgReveal').dataset.kind = g.last.guessed ? 'yes' : 'no';
        if (g.last.guessed && o.burst && g.seq !== render.lastBurst) { render.lastBurst = g.seq; o.burst(false); }
      }
      clearInterval(tickTimer); tick(); tickTimer = setInterval(tick, 250);
    }
    $('dgRevealNext').addEventListener('click', () => o.act('next'));
    window.addEventListener('resize', () => { if (game) fit(); });
    return { render, stop: () => clearInterval(tickTimer) };
  }

  // A small picture of a saved drawing (the gallery).
  function thumb(strokesList, w = 160) {
    const c = document.createElement('canvas'); const h = Math.round(w * 3 / 4); const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = w * dpr; c.height = h * dpr; c.style.width = `${w}px`; c.style.height = `${h}px`;
    const x = c.getContext('2d');
    for (const st of strokesList || []) {
      const p = st.pts; if (p.length < 2) continue;
      x.save(); x.globalCompositeOperation = st.t === 'eraser' ? 'destination-out' : 'source-over';
      x.strokeStyle = st.c; x.lineWidth = Math.max(1, (st.w / 1000) * c.width); x.lineCap = 'round'; x.lineJoin = 'round';
      x.beginPath(); x.moveTo((p[0] / U) * c.width, (p[1] / U) * c.height);
      for (let i = 2; i < p.length; i += 2) x.lineTo((p[i] / U) * c.width, (p[i + 1] / U) * c.height);
      if (p.length === 2) x.lineTo((p[0] / U) * c.width + 0.1, (p[1] / U) * c.height);
      x.stroke(); x.restore();
    }
    return c;
  }
  window.PlayDraw = { create, thumb };
}());
