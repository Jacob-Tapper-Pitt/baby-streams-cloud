// public/js/langswap.js — the language swap (spec 23.6.6, D-204): half the time in
// one language, half in the other, for both; kept by the room (a reload, the
// same swap); a chime at the change, a cheer at the end.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function create(o) {
    const { socket, t, osd } = o;
    let s = null; let tick = 0; let lastPhase = null; let skew = 0;
    const LANG = (l) => t(l === 'zh' ? 'swapZh' : 'swapEn'); // in the reader's language (it read 然后English)
    function phase(now) { if (!s) return null; const el = now - s.start; if (el >= s.each * 2) return null; const first = el < s.each; return { lang: first ? s.first : s.first === 'zh' ? 'en' : 'zh', left: (first ? s.each : s.each * 2) - el, then: first ? (s.first === 'zh' ? 'en' : 'zh') : null }; }
    function render() {
      const bar = $('swapBar'); const p = phase(Date.now() + skew);
      bar.hidden = !p; if (!p) { clearInterval(tick); tick = 0; return; }
      const sec = Math.ceil(p.left / 1000);
      $('swapText').textContent = t('swapNow', LANG(p.lang), `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`) + (p.then ? ` · ${t('swapThen', LANG(p.then))}` : '');
      bar.dataset.lang = p.lang;
      if (lastPhase && lastPhase !== p.lang) { osd(t('swapChanged', LANG(p.lang))); if (o.chime) o.chime(); }
      lastPhase = p.lang;
    }
    function set(state) {
      s = state; lastPhase = null;
      if (s && Number.isFinite(s.now)) skew = s.now - Date.now(); // the server's clock
      clearInterval(tick); tick = s ? setInterval(render, 500) : 0; render();
    }
    socket.on('lang_swap', set);
    socket.on('lang_swap_end', (e) => { if (e && e.finished) osd(t('swapDone', e.minutes)); });
    socket.on('connect', () => socket.timeout(6000).emit('langswap:get', {}, (err, r) => { if (!err && r && r.ok) set(r.swap); }));
    if (socket.connected) socket.timeout(6000).emit('langswap:get', {}, (err, r) => { if (!err && r && r.ok) set(r.swap); });
    // The menu: how long each half, which first.
    let mins = 10; let first = 'zh';
    const pick = () => { for (const b of document.querySelectorAll('#swapMins [data-m]')) b.classList.toggle('on', Number(b.dataset.m) === mins); for (const b of document.querySelectorAll('#swapFirst [data-f]')) b.classList.toggle('on', b.dataset.f === first); };
    $('swapBtn').addEventListener('click', () => { if (s) { $('swapMenu').hidden = true; return osd(t('swapAlready')); } $('swapMenu').hidden = !$('swapMenu').hidden; pick(); });
    for (const b of document.querySelectorAll('#swapMins [data-m]')) b.addEventListener('click', () => { mins = Number(b.dataset.m); pick(); });
    for (const b of document.querySelectorAll('#swapFirst [data-f]')) b.addEventListener('click', () => { first = b.dataset.f; pick(); });
    $('swapGo').addEventListener('click', () => socket.timeout(6000).emit('langswap:start', { minutes: mins, first }, (err, r) => { if (!err && r && r.ok) $('swapMenu').hidden = true; }));
    $('swapClose').addEventListener('click', () => { $('swapMenu').hidden = true; });
    $('swapStop').addEventListener('click', () => socket.timeout(6000).emit('langswap:stop', {}, () => {}));
    return { state: () => s };
  }
  window.LangSwap = { create };
}());
