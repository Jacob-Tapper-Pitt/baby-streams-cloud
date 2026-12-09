// public/js/modes.js — the room's modes (spec 22.3, D-154): Cinema, Music,
// Karaoke. The pill in the top bar, the switch (host; the guest asks), the
// host's prompt, each mode's tint and its background particles.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const MODES = ['cinema', 'play', 'learn']; // Play (D-193), Learn (D-201); the cloud version has no Music, Karaoke or Explore
  const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- Background particles: dots (Cinema), notes (Music), stars (Karaoke) ----
  // One canvas behind everything, ≤ 30 fps, 18–40 particles, paused when the
  // page is hidden or a film plays (nothing animates over a film, D-95).
  function Particles(canvas, { shouldPause }) {
    const ctx = canvas.getContext('2d');
    let mode = 'cinema'; let parts = []; let raf = 0; let last = 0; let w = 0; let h = 0; let dpr = 1;
    const COLOURS = { cinema: [255, 143, 187], music: [111, 184, 255], karaoke: [242, 207, 91], play: [124, 224, 181], explore: [95, 208, 216], learn: [180, 156, 245] };
    const CONFETTI = [[124, 224, 181], [255, 143, 187], [111, 184, 255], [242, 207, 91], [185, 160, 230]]; // Play's mixed pastels
    function size() {
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function spawn(initial) {
      const r = 3 + Math.random() * (mode === 'cinema' ? 3 : 5);
      return {
        x: Math.random() * w, y: initial ? Math.random() * h : (mode === 'music' ? h + 20 : mode === 'play' ? -20 : Math.random() * h),
        r, vx: (Math.random() - 0.5) * 0.15, vy: mode === 'music' ? -(0.18 + Math.random() * 0.25) : mode === 'play' ? 0.12 + Math.random() * 0.18 : (Math.random() - 0.5) * 0.1,
        c: CONFETTI[Math.floor(Math.random() * CONFETTI.length)],
        a: 0.12 + Math.random() * 0.22, phase: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 0.004, rot: Math.random() * 0.6 - 0.3,
        kind: mode === 'music' ? (Math.random() < 0.5 ? 'note' : 'notes') : mode,
      };
    }
    function reset() {
      const n = Math.max(18, Math.min(40, Math.round((w * h) / 40000)));
      parts = Array.from({ length: n }, () => spawn(true));
    }
    function drawNote(p, double) {
      // A rounded note head, its stem and a soft flag (♪), or two joined (♫).
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      const s = p.r;
      const head = (x) => { ctx.beginPath(); ctx.ellipse(x, 0, s * 0.95, s * 0.7, -0.35, 0, Math.PI * 2); ctx.fill(); };
      head(0);
      ctx.lineWidth = Math.max(1, s * 0.28); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(s * 0.8, -s * 0.2); ctx.lineTo(s * 0.8, -s * 3.2); ctx.stroke();
      if (double) {
        head(s * 2.6);
        ctx.beginPath(); ctx.moveTo(s * 3.4, -s * 0.2); ctx.lineTo(s * 3.4, -s * 3.2); ctx.stroke();
        ctx.lineWidth = Math.max(1.2, s * 0.6);
        ctx.beginPath(); ctx.moveTo(s * 0.8, -s * 3.0); ctx.lineTo(s * 3.4, -s * 3.0); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.moveTo(s * 0.8, -s * 3.2); ctx.quadraticCurveTo(s * 2.2, -s * 2.6, s * 1.9, -s * 1.5); ctx.stroke();
      }
      ctx.restore();
    }
    function drawStar(p, t) {
      // A soft four-point sparkle, twinkling.
      const tw = 0.55 + 0.45 * Math.sin(t / 900 + p.phase);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha *= tw;
      const s = p.r * 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -s); ctx.quadraticCurveTo(s * 0.18, -s * 0.18, s, 0); ctx.quadraticCurveTo(s * 0.18, s * 0.18, 0, s);
      ctx.quadraticCurveTo(-s * 0.18, s * 0.18, -s, 0); ctx.quadraticCurveTo(-s * 0.18, -s * 0.18, 0, -s);
      ctx.fill();
      ctx.restore();
    }
    function frame(t) {
      raf = requestAnimationFrame(frame);
      if (t - last < 33) return; // ~30 fps
      last = t;
      if (shouldPause()) return;
      ctx.clearRect(0, 0, w, h);
      const [r, g, b] = COLOURS[mode];
      ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.strokeStyle = `rgb(${r},${g},${b})`;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.x += p.vx + Math.sin(t / 3000 + p.phase) * 0.08; p.y += p.vy; p.rot += p.spin;
        if (mode === 'music' && p.y < -30) { parts[i] = spawn(false); continue; }
        if (p.x < -20) p.x = w + 20; if (p.x > w + 20) p.x = -20; if (p.y < -20) p.y = h + 20; if (p.y > h + 20) p.y = -20;
        const fade = mode === 'music' ? Math.min(1, (h - p.y) / 120, Math.max(0, p.y / 160)) : 1;
        ctx.globalAlpha = p.a * fade;
        if (p.kind === 'note') drawNote(p, false);
        else if (p.kind === 'notes') drawNote(p, true);
        else if (p.kind === 'karaoke' || p.kind === 'explore') drawStar(p, t); // Explore: little compass stars
        else if (p.kind === 'learn') { ctx.save(); ctx.globalAlpha *= 0.55; ctx.fillStyle = `rgb(${COLOURS.learn.join(',')})`; ctx.font = `${Math.round(p.r * 5)}px sans-serif`; ctx.fillText(p.glyph || (p.glyph = '字aあ学b你c好d爱e'[Math.floor(Math.random() * 13)]), p.x, p.y); ctx.restore(); } // drifting letters and characters
        else if (p.kind === 'play') { // a tumbling scrap of confetti, in its own colour
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot + t / 1400 * (p.spin > 0 ? 1 : -1)); ctx.fillStyle = `rgb(${p.c[0]},${p.c[1]},${p.c[2]})`;
          ctx.fillRect(-p.r, -p.r * 0.45, p.r * 2, p.r * 0.9 * Math.abs(Math.cos(t / 700 + p.phase))); ctx.restore();
        }
        else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    }
    function setMode(m) {
      mode = m; reset();
      if (reduceMotion()) { cancelAnimationFrame(raf); raf = 0; last = 0; frame(performance.now() + 1000); cancelAnimationFrame(raf); raf = 0; return; }
      if (!raf) raf = requestAnimationFrame(frame);
    }
    size(); reset();
    window.addEventListener('resize', () => { size(); reset(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !raf && !reduceMotion()) raf = requestAnimationFrame(frame); });
    return { setMode };
  }

  function create(o) {
    const { socket, role, t, osd, nameOf } = o;
    const pill = $('modePill');
    const buttons = [...pill.querySelectorAll('[data-mode]')];
    let mode = 'cinema';
    let asked = null; let askTimer = 0;
    // Nothing drifts over a film, or over a game being played (D-95, D-195).
    const particles = Particles($('bgParticles'), { shouldPause: () => document.hidden || (mode === 'cinema' && o.isFilmPlaying()) || (mode === 'play' && document.body.classList.contains('play-busy')) });

    function render() {
      const i = MODES.indexOf(mode);
      pill.style.setProperty('--mode-i', String(i));
      for (const b of buttons) {
        b.setAttribute('aria-selected', String(b.dataset.mode === mode));
        b.classList.toggle('asked', b.dataset.mode === asked);
        b.disabled = false;
      }
      pill.classList.toggle('locked', role !== 'host' && !o.getSettings().guestSwitchModes);
    }
    function apply(next, { instant = false } = {}) {
      if (!MODES.includes(next)) next = 'cinema';
      const changed = next !== mode;
      const go = () => {
        mode = next;
        document.body.dataset.mode = mode;
        render();
        particles.setMode(mode);
        if (o.onMode) o.onMode(mode);
      };
      if (!changed || instant || reduceMotion()) { go(); return; }
      // Fade out (180 ms), switch, fade in (180 ms); nothing flashes.
      document.body.classList.add('mode-leaving');
      setTimeout(() => {
        go();
        document.body.classList.remove('mode-leaving');
        document.body.classList.add('mode-entering');
        setTimeout(() => document.body.classList.remove('mode-entering'), 200);
      }, 180);
    }
    function choose(next) {
      if (next === mode) return;
      if (role === 'host' || o.getSettings().guestSwitchModes) {
        socket.timeout(6000).emit('mode:set', { mode: next }, (err, r) => { if (err || !r || !r.ok) osd(t('modeFailed')); });
        return;
      }
      // The guest asks the host.
      socket.timeout(6000).emit('mode:request', { mode: next }, (err, r) => {
        if (err || !r) return osd(t('modeFailed'));
        if (!r.ok) return osd(t(r.error === 'too_soon' || r.error === 'pending' ? 'modeAskWait' : 'modeFailed'));
        asked = next; render();
        osd(t('modeAsked', nameOf('host')));
        clearTimeout(askTimer);
        askTimer = setTimeout(() => { asked = null; render(); }, 30000);
      });
    }
    for (const b of buttons) b.addEventListener('click', () => choose(b.dataset.mode));
    // Alt+1/2/3 on a laptop.
    window.addEventListener('keydown', (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const i = ['1', '2', '3', '4', '5', '6'].indexOf(e.key);
      if (i < 0) return;
      e.preventDefault(); choose(MODES[i]);
    });

    // The host's prompt for a guest's request.
    const card = $('modeRequest');
    let cardTimer = 0;
    function showRequest(m) {
      $('modeRequestText').textContent = t('modeRequestText', nameOf('guest'), t(`mode_${m}`));
      card.dataset.mode = m;
      card.hidden = false;
      clearTimeout(cardTimer);
      cardTimer = setTimeout(() => { card.hidden = true; }, 30000);
    }
    const answer = (accept) => { card.hidden = true; clearTimeout(cardTimer); socket.timeout(6000).emit('mode:answer', { accept }, () => {}); };
    $('modeRequestYes').addEventListener('click', () => answer(true));
    $('modeRequestNo').addEventListener('click', () => answer(false));

    socket.on('mode', (m) => { if (m && m.mode) { asked = null; clearTimeout(askTimer); card.hidden = true; apply(m.mode); } });
    socket.on('mode_request', (m) => { if (role === 'host' && m && MODES.includes(m.mode)) showRequest(m.mode); });
    socket.on('mode_answer', (m) => {
      if (role !== 'guest' || !m) return;
      asked = null; clearTimeout(askTimer); render();
      if (!m.accepted) osd(t('modeDeclined', nameOf('host')));
    });

    apply('cinema', { instant: true });
    return {
      set: (m, opts) => apply(m, opts),
      current: () => mode,
      refresh: render,
    };
  }
  window.ModesUI = { create, MODES };
}());
