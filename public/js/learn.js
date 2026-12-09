// public/js/learn.js — Learn (spec 23.6, D-201): each one learns the other's
// language from the first word — a starter course, and their own words (from
// their chats, drawings and places) once accepted; FSRS sessions on the
// server; recognise → recall → type; both learners' progress side by side.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  // One drawn icon set (emoji look different on every phone).
  const IC = {
    chat: '<path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" fill="currentColor"/>',
    draw: '<path d="M4 20l4-1 11-11-3-3L5 16z" fill="currentColor"/><path d="M14 6l3 3" stroke="#1F1226" stroke-width="1.5"/>',
    place: '<path d="M12 22s7-7.2 7-12.5A7 7 0 0 0 5 9.5C5 14.8 12 22 12 22z" fill="currentColor"/><circle cx="12" cy="9.5" r="2.6" fill="#1F1226"/>',
    song: '<path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="7" cy="18" r="2.6" fill="currentColor"/><circle cx="17" cy="16" r="2.6" fill="currentColor"/>',
    mine: '<path d="M4 20l4-1 11-11-3-3L5 16z" fill="currentColor"/>',
    course: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" fill="currentColor"/><path d="M8 7h7" stroke="#1F1226" stroke-width="1.6"/>',
    gift: '<rect x="3" y="9" width="18" height="5" rx="1" fill="currentColor"/><rect x="5" y="14" width="14" height="7" rx="1" fill="currentColor"/><path d="M12 9v12" stroke="#1F1226" stroke-width="1.6"/><path d="M12 9c-2-4-6-4-6-1.5S10 9 12 9zm0 0c2-4 6-4 6-1.5S14 9 12 9z" fill="currentColor"/>',
    fix: '<path d="M4 20l4-1 11-11-3-3L5 16z" fill="currentColor"/>',
    speaker: '<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    flame: '<path d="M12 22c4.4 0 7-2.9 7-6.6 0-3.9-3-6.1-4-9.4-.6 2.4-2 3.6-3 4.2C12 7.6 10.6 4.6 8 2c.4 3.6-3 6.4-3 11.4C5 19.1 7.6 22 12 22z" fill="#F3CF91"/><path d="M12 22c-2.2 0-3.5-1.5-3.5-3.4 0-2 1.6-3.1 2.1-4.8.9 1.1 2.4 1.6 2.4 1.6s1.5 1.3 1.5 3.2c0 1.9-1.3 3.4-2.5 3.4z" fill="#E57A97"/>',
  };
  const icon = (name, cls = 'ln-ic') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.innerHTML = IC[name] || ''; return s; };
  const SRC = { chat: 'chat', draw: 'draw', place: 'place', song: 'song', mine: 'mine', course: 'course', gift: 'gift', fix: 'fix' };
  // Tone practice (D-203): sets that differ only by their tone.
  const TONE_SETS = [['妈mā', '麻má', '马mǎ', '骂mà'], ['八bā', '拔bá', '把bǎ', '爸bà'], ['汤tāng', '糖táng', '躺tǎng', '烫tàng'], ['诗shī', '十shí', '使shǐ', '是shì'], ['一yī', '姨yí', '椅yǐ', '意yì'], ['温wēn', '文wén', '吻wěn', '问wèn'], ['飞fēi', '肥féi', '匪fěi', '费fèi'], ['书shū', '熟shú', '鼠shǔ', '树shù'], ['猫māo', '毛máo', '好hǎo', '帽mào'], ['天tiān', '甜tián', '舔tiǎn', '店diàn']];
  const TONE_NAME = { 1: '¯', 2: '´', 3: 'ˇ', 4: '`', 5: '·' };
  // A recording's samples (mono, about 16 kHz), for its tones.
  async function samplesOf(blob) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    const ac = new AC();
    try {
      const buf = await ac.decodeAudioData(await blob.arrayBuffer());
      const src = buf.getChannelData(0); const step = Math.max(1, Math.floor(buf.sampleRate / 16000)); const out = new Float32Array(Math.floor(src.length / step));
      for (let i = 0; i < out.length; i++) { let s = 0; for (let k = 0; k < step; k++) s += src[i * step + k]; out[i] = s / step; }
      return { samples: out, rate: buf.sampleRate / step };
    } catch { return null; } finally { ac.close && ac.close(); }
  }
  // A syllable's chart: the tone's ideal shape (dashed), theirs (solid).
  function toneChart(want, shape) {
    const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 60 40'); svg.setAttribute('class', 'tone-chart');
    const ideal = (window.Tones ? Tones.IDEAL[want] : null) || [3, 3];
    const iy = (v) => 36 - ((v - 1) / 4) * 32; const pts = (arr, fy) => arr.map((v, i) => `${(4 + (i / (arr.length - 1)) * 52).toFixed(1)},${fy(v).toFixed(1)}`).join(' ');
    const a = document.createElementNS(ns, 'polyline'); a.setAttribute('points', pts(ideal, iy)); a.setAttribute('class', 'tc-ideal'); svg.appendChild(a);
    if (shape && shape.length > 1) { const sy = (v) => Math.max(2, Math.min(38, 20 - v * 2.6)); const b = document.createElementNS(ns, 'polyline'); b.setAttribute('points', pts(shape, sy)); b.setAttribute('class', 'tc-theirs'); svg.appendChild(b); }
    return svg;
  }

  function create(o) {
    const { socket, t, osd, nameOf, role } = o;
    let me = null; let stats = {}; let sugs = []; let sess = null; let dict = false; let canSpeak = false;
    const uiLang = () => (window.I18N && /^zh/.test(window.I18N.lang) ? 'zh' : 'en');
    const send = (name, msg) => new Promise((resolve) => socket.timeout(8000).emit(name, msg || {}, (e, r) => resolve(e ? null : r)));
    // The server's voice (the same clear one everywhere, D-202); the device's when it isn't there.
    let voice = null; const audio = new Audio(); audio.preload = 'auto';
    function speak(text, lang) {
      if (!text) return false;
      if (voice && voice[lang] && o.mediaQuery) {
        const q = o.mediaQuery();
        audio.src = `/api/learn/say${q}${q ? '&' : '?'}lang=${lang}&text=${encodeURIComponent(text)}`;
        audio.onerror = () => deviceSpeak(text, lang);
        audio.play().catch(() => {});
        return true;
      }
      return deviceSpeak(text, lang);
    }
    window.__learnSpeak = speak; // the chat's 🔊 uses the same voice
    function deviceSpeak(text, lang) {
      if (!window.speechSynthesis || !text) return false;
      const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'zh' ? 'zh-CN' : 'en-US'; u.rate = 0.85;
      const v = speechSynthesis.getVoices().find((x) => x.lang && x.lang.toLowerCase().startsWith(lang === 'zh' ? 'zh' : 'en')); if (v) u.voice = v;
      speechSynthesis.cancel(); speechSynthesis.speak(u); return true;
    }
    async function load() {
      const r = await send('learn:get'); if (!r || !r.ok) return;
      me = r.me; stats = r.stats || {}; sugs = r.suggestions || []; dict = r.dictionary; voice = r.voice; canSpeak = !!r.speak; render();
      if (me) { loadGift(); loadWeeks(true); }
    }
    socket.on('learn_stats', (s) => { if (s) { stats = s; if (!sess) { renderDash(); loadWeeks(); } } });
    // ---- A word a day for each other (D-204) -------------------------------------------------
    const tzNow = () => new Date().getTimezoneOffset();
    const other = role === 'host' ? 'guest' : 'host';
    let gift = null;
    function loadGift() { send('learn:giftState', { tz: tzNow() }).then((r) => { if (r && r.ok) { gift = r; renderGift(); } }); }
    socket.on('learn_gift', (g) => { osd(t('lnGiftCame', nameOf(g.from), g.w)); loadGift(); });
    function renderGift() {
      const them = stats[other]; const box = $('lnGift');
      box.hidden = !me || !them; if (box.hidden) return;
      $('lngTitle').textContent = t('lnGiftTitle', nameOf(other));
      $('lngForm').hidden = !!(gift && gift.sent);
      $('lngWord').placeholder = t(them.target === 'zh' ? 'lnGiftWordZh' : 'lnGiftWordEn');
      $('lngSent').textContent = gift && gift.sent ? t('lnGiftSent', gift.sent.w, gift.sent.m) : '';
      $('lngGot').textContent = gift && gift.received ? t('lnGiftGot', nameOf(other), gift.received.w, gift.received.m) : '';
      $('lngStreak').textContent = gift && gift.streak ? t('lnGiftStreak', gift.streak) : '';
    }
    $('lngSend').addEventListener('click', async () => {
      const w = $('lngWord').value.trim(); if (!w) return $('lngWord').focus();
      $('lngSend').disabled = true;
      const r = await send('learn:gift', { w, m: $('lngMeaning').value.trim(), tz: tzNow() });
      $('lngSend').disabled = false;
      if (r && r.ok) { gift = r; $('lngWord').value = ''; $('lngMeaning').value = ''; renderGift(); osd(t('lnGiftOff', nameOf(other))); }
      else osd(t(r && r.error === 'sent_today' ? 'lnGiftOnce' : r && r.error === 'need_meaning' ? 'lnNeedMeaning' : r && r.error === 'not_learning' ? 'lnGiftNotLearning' : 'playOffline', nameOf(other)));
    });
    // ---- Progress over weeks (D-204) -----------------------------------------------------------
    let weeksAt = 0;
    async function loadWeeks(force) {
      if (!force && Date.now() - weeksAt < 15000) return; weeksAt = Date.now();
      const r = await send('learn:weeks'); if (!r || !r.ok) return;
      for (const who of ['host', 'guest']) drawWeeks($(`lnw_${who}`), who, r[who]);
    }
    function drawWeeks(box, who, w) {
      box.innerHTML = ''; box.appendChild(el('b', '', nameOf(who)));
      if (!w) { box.appendChild(el('span', 'pp-hint', t('lnNotYet'))); return; }
      const max = Math.max(5, ...w.map((x) => x.known));
      const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 160 64'); svg.setAttribute('class', 'lnw-chart');
      w.forEach((x, i) => { const h = Math.max(1, (x.known / max) * 52); const r = document.createElementNS(ns, 'rect'); r.setAttribute('x', 4 + i * 19.5); r.setAttribute('y', 58 - h); r.setAttribute('width', 14); r.setAttribute('height', h); r.setAttribute('rx', 3); r.setAttribute('class', i === w.length - 1 ? 'now' : ''); const tt = document.createElementNS(ns, 'title'); tt.textContent = t('lnWeekTip', x.week, x.known, x.reviews); r.appendChild(tt); svg.appendChild(r); });
      box.appendChild(svg);
      const last = w[w.length - 1]; const tones = w.filter((x) => x.tones !== null); const swap = w.reduce((a, x) => a + x.swap, 0);
      box.appendChild(el('span', 'lnw-line', t('lnWeekLine', last.known, last.reviews)));
      if (tones.length) box.appendChild(el('span', 'lnw-line', t('lnWeekTones', tones[tones.length - 1].tones)));
      if (swap) box.appendChild(el('span', 'lnw-line', t('lnWeekSwap', swap)));
    }
    socket.on('learn_suggestions', (s) => { if (s && s.list) { sugs = s.list; if (!sess) renderSugs(); } });
    function render() {
      $('lnSetup').hidden = !!me; $('lnDash').hidden = !me || !!sess; $('lnSession').hidden = !sess; $('lnDone').hidden = true; $('lnTonePractice').hidden = true;
      if (!me) renderSetup(); else if (!sess) renderDash();
    }
    // ---- Setting up ------------------------------------------------------------------------
    let pickTarget = null; let pickPer = 10;
    function renderSetup() {
      if (!pickTarget) pickTarget = uiLang() === 'zh' ? 'en' : 'zh';
      for (const b of document.querySelectorAll('#lnTargets [data-t]')) b.classList.toggle('on', b.dataset.t === pickTarget);
      for (const b of document.querySelectorAll('#lnPer [data-n]')) b.classList.toggle('on', Number(b.dataset.n) === pickPer);
    }
    for (const b of document.querySelectorAll('#lnTargets [data-t]')) b.addEventListener('click', () => { pickTarget = b.dataset.t; renderSetup(); });
    for (const b of document.querySelectorAll('#lnPer [data-n]')) b.addEventListener('click', () => { pickPer = Number(b.dataset.n); renderSetup(); });
    $('lnBegin').addEventListener('click', async () => { const r = await send('learn:setup', { target: pickTarget, perDay: pickPer }); if (r && r.ok) { me = r.me; load(); } });
    // ---- The dashboard ----------------------------------------------------------------------
    function renderDash() {
      for (const r of ['host', 'guest']) {
        const c = $(`lnCard_${r}`); const s = stats[r];
        c.querySelector('.lnc-who').textContent = nameOf(r);
        c.querySelector('.lnc-what').textContent = s ? t(s.target === 'zh' ? 'lnLearnsZh' : 'lnLearnsEn') : t('lnNotYet');
        c.querySelector('.lnc-known').textContent = s ? String(s.known) : '—';
        c.querySelector('.lnc-due').textContent = s ? t('lnDueN', s.due) : '';
        { const st = c.querySelector('.lnc-streak'); st.textContent = ''; if (s && s.streak) { st.append(icon('flame', 'ln-ic flame'), document.createTextNode(String(s.streak))); st.title = t('lnStreakTitle') || ''; } }
        c.querySelector('.lnc-bar i').style.width = s && s.course ? `${Math.min(100, (s.learning / s.course) * 100)}%` : '0%';
      }
      // Today's: what's due, and the new words left of today's (not the day's whole allowance again).
      const s = stats[role]; const newLeft = s ? s.newLeft || 0 : 0;
      const nothing = s && !s.due && !newLeft;
      $('lnStart').textContent = !s ? t('lnStart') : nothing ? t('lnAllDone') : t('lnStartN', s.due, newLeft);
      $('lnStart').classList.toggle('done', !!nothing);
      $('lnDict').hidden = dict || !me || me.target !== 'zh';
      $('lnTonesBtn').hidden = !me || me.target !== 'zh';
      renderGift(); if (!gift) loadGift();
      $('lnSpeakRow').hidden = !canSpeak || !me; if (me) $('lnSpeakToggle').textContent = t(me.speak === false ? 'lnSpeakOff' : 'lnSpeakOn');
      renderSugs();
    }
    function renderSugs() {
      const box = $('lnSugs'); box.innerHTML = '';
      $('lnSugHead').hidden = !sugs.length;
      for (const x of sugs.slice(0, 20)) {
        const row = el('div', 'ln-sug');
        const txt = el('span', 'lns-text'); txt.append(el('b', '', x.w), el('span', 'lns-r', x.r || ''), el('span', 'lns-m', x.m));
        const src = el('span', 'lns-src'); src.append(icon(SRC[x.src] || 'course')); src.title = t(`lnSrc_${x.src}`) || '';
        const yes = el('button', 'btn small primary', t('lnLearnIt')); yes.type = 'button'; yes.addEventListener('click', async () => { const r = await send('learn:decide', { id: x.id, accept: true }); if (r && r.ok) { sugs = r.suggestions; renderSugs(); osd(t('lnAdded', x.w)); } });
        const no = el('button', 'btn small ghost', '✕'); no.type = 'button'; no.title = t('lnSkip'); no.addEventListener('click', async () => { const r = await send('learn:decide', { id: x.id, accept: false }); if (r && r.ok) { sugs = r.suggestions; renderSugs(); } });
        const say = el('button', 'btn small ghost ln-say'); say.type = 'button'; say.setAttribute('aria-label', t('sayIt') || 'Listen'); say.append(icon('speaker')); say.addEventListener('click', () => speak(x.w, me.target));
        row.append(src, txt, say, yes, no); box.appendChild(row);
      }
    }
    $('lnAddBtn').addEventListener('click', async () => {
      const w = $('lnAddW').value.trim(); const m = $('lnAddM').value.trim(); if (!w) return;
      const r = await send('learn:add', { w, m });
      if (r && r.ok) { $('lnAddW').value = ''; $('lnAddM').value = ''; osd(t('lnAdded', w)); } else osd(t(r && r.error === 'need_meaning' ? 'lnNeedMeaning' : 'playOffline'));
    });
    $('lnSettings').addEventListener('click', () => { me = null; pickTarget = null; render(); });
    $('lnSpeakToggle').addEventListener('click', async () => { const r = await send('learn:setup', { ...me, speak: me.speak === false }); if (r && r.ok) { me = r.me; renderDash(); } });
    // ---- A session -----------------------------------------------------------------------------
    let q = []; let cur = null; let answered = false; let right = false; let done = { n: 0, right: 0, fresh: 0 };
    $('lnStart').addEventListener('click', async () => {
      const r = await send('learn:session'); if (!r || !r.ok) return osd(t('playOffline'));
      if (!r.cards.length) return osd(t('lnNothing'));
      sess = r; q = r.cards.slice(); done = { n: 0, right: 0, fresh: r.cards.filter((c) => c.isNew).length };
      render(); next();
    });
    function next() {
      cur = q.shift(); answered = false; right = false; toneResult = null; $('lnToneStrip').hidden = true;
      if (!cur) return finish();
      $('lnProg').style.setProperty('--p', `${(done.n / (done.n + q.length + 1)) * 100}%`);
      $('lnCount').textContent = t('lnLeft', q.length + 1);
      const tz = sess.target; const front = $('lnFront'); front.innerHTML = '';
      if (cur.kind === 'recognise') { front.append(el('span', 'ln-word', cur.w)); if (cur.r) front.append(el('span', 'ln-read', cur.r)); speakLater(cur.w, tz); }
      else if (cur.kind === 'listen') { const b = el('button', 'ln-listen'); b.append(icon('speaker', 'ln-ic big')); b.setAttribute('aria-label', t('sayIt') || 'Listen'); b.type = 'button'; b.addEventListener('click', () => speak(cur.w, tz)); front.append(el('span', 'ln-hint', t('lnListenHint')), b); speakLater(cur.w, tz); }
      else if (cur.kind === 'speak') { front.append(el('span', 'ln-hint', t('lnSpeakHint')), el('span', 'ln-word', cur.w)); if (cur.r) front.append(el('span', 'ln-read', cur.r)); front.append(el('span', 'ln-mean small', cur.m)); }
      else front.append(el('span', 'ln-mean', cur.m));
      if (cur.isNew) front.prepend(el('span', 'ln-new', t('lnNewWord')));
      const ch = $('lnChoices'); ch.innerHTML = ''; ch.hidden = cur.kind === 'type'; $('lnTypeRow').hidden = cur.kind !== 'type';
      cur.choices.forEach((c, i) => {
        const b = el('button', 'ln-choice'); b.type = 'button'; b.dataset.v = c; b.append(el('span', 'lnc-main', c));
        if (cur.readings && cur.readings[i]) b.append(el('span', 'lnc-read', cur.readings[i]));
        b.addEventListener('click', () => answer(c === (cur.kind === 'recognise' ? cur.m : cur.w), b)); ch.appendChild(b);
      });
      $('lnSpeakBox').hidden = cur.kind !== 'speak'; $('lnHeard').textContent = ''; $('lnHeard').dataset.v = ''; $('lnSpeakMore').hidden = true;
      if (cur.kind === 'type') { $('lnType').value = ''; $('lnType').placeholder = t(tz === 'zh' ? 'lnTypeZh' : 'lnTypeEn'); setTimeout(() => $('lnType').focus(), 60); }
      $('lnFeedback').hidden = true; $('lnRate').hidden = true; $('lnSay').hidden = !(cur.kind === 'recognise' || cur.kind === 'speak');
    }
    function speakLater(w, lang) { clearTimeout(speakLater.t); speakLater.t = setTimeout(() => speak(w, lang), 250); }
    $('lnSay').addEventListener('click', () => cur && speak(cur.w, sess.target));
    let composing = false;
    $('lnType').addEventListener('compositionstart', () => { composing = true; }); $('lnType').addEventListener('compositionend', () => { composing = false; });
    $('lnType').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !composing) { e.preventDefault(); $('lnCheck').click(); } });
    $('lnCheck').addEventListener('click', () => { if (answered || !cur) return; const v = $('lnType').value; const ok = typedRight(cur, v); answer(ok, null); });
    const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    const typedRight = (c, v) => !!plain(v) && [c.w, c.r].some((x) => x && plain(x) === plain(v));
    function answer(ok, btn) {
      if (answered) return; answered = true; right = ok;
      for (const b of $('lnChoices').children) { const isRight = b.dataset.v === (cur.kind === 'recognise' ? cur.m : cur.w); b.classList.toggle('right', isRight); if (b === btn && !ok) b.classList.add('wrong'); b.disabled = true; }
      $('lnSpeakBox').hidden = true;
      const fb = $('lnFeedback'); fb.hidden = false; fb.dataset.ok = String(ok); fb.innerHTML = '';
      fb.append(el('b', 'lnf-verdict', ok ? t('lnRight') : t('lnWrong')), el('span', 'lnf-word', cur.w), el('span', 'lnf-read', cur.r || ''), el('span', 'lnf-mean', cur.m));
      if (cur.ex) fb.append(el('span', 'lnf-ex', `“${cur.ex}”`));
      if (cur.kind !== 'recognise') speak(cur.w, sess.target);
      $('lnRate').hidden = false;
      if (fb.scrollIntoView) setTimeout(() => $('lnRate').scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60); // phones: the verdict in view
      const tonesOff = toneResult && toneResult.ok && toneResult.right < toneResult.of;
      for (const b of $('lnRate').children) { const g = Number(b.dataset.g); b.hidden = ok ? g === 1 : g !== 1; b.classList.toggle('primary', ok ? g === (tonesOff ? 2 : 3) : g === 1); }
    }
    for (const b of $('lnRate').children) b.addEventListener('click', () => rate(Number(b.dataset.g)));
    async function rate(g) {
      if (!cur) return;
      const c = cur; done.n++; if (right) done.right++;
      send('learn:review', { id: c.id, rating: g });
      if (g === 1) q.splice(Math.min(3, q.length), 0, { ...c, kind: 'recognise', isNew: false }); // back in three cards
      next();
    }
    // ---- Speaking: hold to say it; what was heard, against the word ---------------------------
    let mr = null; let chunks = []; let stream = null; let tries = 0;
    const holdStart = async (e) => {
      e.preventDefault(); if (!cur || cur.kind !== 'speak' || answered || (mr && mr.state === 'recording')) return;
      // Chinese: the raw microphone (its tones are measured; processing bends the pitch). Whisper hears either well.
      try { stream = await navigator.mediaDevices.getUserMedia(sess.target === 'zh' ? { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } } : { audio: window.AudioPrefs ? AudioPrefs.constraints('voice') : true }); } catch { return osd(t('karaokeNoMic')); }
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
      mr = new MediaRecorder(stream, type ? { mimeType: type } : {}); chunks = [];
      mr.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = upload; mr.start(); $('lnHold').classList.add('on'); $('lnHold').textContent = t('lnListening');
      clearTimeout(holdStart.t); holdStart.t = setTimeout(holdEnd, 6000); // six seconds at most
    };
    const holdEnd = () => { clearTimeout(holdStart.t); if (mr && mr.state === 'recording') mr.stop(); };
    $('lnHold').addEventListener('pointerdown', holdStart);
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('lnHold').addEventListener(ev, holdEnd);
    async function upload() {
      if (stream) for (const tr of stream.getTracks()) tr.stop();
      $('lnHold').classList.remove('on'); $('lnHold').textContent = t('lnHold');
      const blob = new Blob(chunks, { type: (mr && mr.mimeType) || 'audio/webm' });
      if (blob.size < 600) return osd(t('lnTooShort'));
      $('lnHeard').textContent = t('lnChecking');
      const card = cur;
      // Its tones (Chinese), on this page, while Whisper listens.
      if (sess.target === 'zh' && card.r && window.Tones) samplesOf(blob).then((x) => { if (x && cur === card) showTones(Tones.analyse(x.samples, x.rate, card.r), $('lnToneStrip')); });
      const r = await fetch(`/api/learn/speak?card=${encodeURIComponent(card.id)}`, { method: 'POST', headers: { ...o.headers(), 'Content-Type': blob.type }, body: blob }).then((x) => x.json()).catch(() => null);
      if (cur !== card) return;
      if (r && r.error === 'no_speech') {
        // No speech service on this server: hear yourself back, and judge it.
        $('lnHeard').textContent = t('lnSelfCheck'); $('lnHeard').dataset.v = '';
        try { const a = new Audio(URL.createObjectURL(blob)); a.play().catch(() => {}); } catch { /* no playback */ }
        $('lnSpeakMore').hidden = false;
        return;
      }
      if (!r || !r.ok) { $('lnHeard').textContent = t('lnNotHeard'); return; }
      tries++;
      $('lnHeard').textContent = r.heard ? t('lnHeardIt', `${r.heard}${r.heardReading ? ` (${r.heardReading})` : ''}`) : t('lnNothingHeard');
      $('lnHeard').dataset.v = r.right ? 'right' : r.close ? 'close' : 'no';
      if (r.right) return answer(true, null);
      // Not quite: try again, or say it was right (a beginner's word misheard), or Again.
      $('lnSpeakMore').hidden = false; $('lnSpeakClose').hidden = !r.close;
    }
    $('lnTryAgain').addEventListener('click', () => { $('lnSpeakMore').hidden = true; $('lnHeard').textContent = ''; $('lnToneStrip').hidden = true; speak(cur.w, sess.target); });
    // The tone strip: each syllable's tone, wanted and said, with its chart.
    let toneResult = null;
    function showTones(r, box) {
      box.innerHTML = ''; box.hidden = false; toneResult = r;
      if (!r.ok) { box.appendChild(el('span', 'pp-hint', t(r.reason === 'no_voice' ? 'lnToneNoVoice' : 'lnToneSylls'))); return; }
      for (const s of r.sylls) {
        const cell = el('div', `tone-cell${!s.judged ? ' neutral' : s.right ? ' right' : ' wrong'}`);
        cell.append(el('b', '', s.syll), toneChart(s.want, s.shape), el('span', 'tc-say', !s.judged ? t('lnToneNeutral') : s.right ? '✓' : t('lnToneSaid', t(`lnTone${s.got || 0}`))));
        box.appendChild(cell);
      }
      if (r.of) box.appendChild(el('span', 'tone-sum', t('lnToneScore', r.right, r.of)));
      // Words right but a tone off: Hard rather than Good suggested.
      if (answered && right && r.right < r.of) for (const b of $('lnRate').children) b.classList.toggle('primary', Number(b.dataset.g) === 2);
    }
    $('lnSaidRight').addEventListener('click', () => answer(true, null));
    $('lnSpeakGiveUp').addEventListener('click', () => answer(false, null));
    function finish() {
      sess = null; $('lnSession').hidden = true; $('lnDone').hidden = false;
      $('lnDoneText').textContent = t('lnDoneText', done.n, done.fresh, done.n ? Math.round((done.right / done.n) * 100) : 0);
      if (o.burst) o.burst(true);
    }
    $('lnBack').addEventListener('click', () => { $('lnDone').hidden = true; load(); });
    // ---- Tone practice (D-203): hear one of a set that differs only by tone; pick it; say it ----
    let tp = null;
    $('lnTonesBtn').addEventListener('click', () => {
      const rounds = []; for (let i = 0; i < 10; i++) { const set = TONE_SETS[Math.floor(Math.random() * TONE_SETS.length)]; const k = Math.floor(Math.random() * 4); const it = set[k]; rounds.push({ ch: it[0], py: it.slice(1), tone: k + 1 }); }
      tp = { rounds, i: 0, right: 0 }; $('lnDash').hidden = true; $('lnTonePractice').hidden = false; toneRound();
    });
    function toneRound() {
      const r = tp.rounds[tp.i]; $('ltpCount').textContent = t('lnLeft', tp.rounds.length - tp.i);
      $('ltpChar').textContent = '?'; $('ltpPy').textContent = ''; $('ltpVerdict').textContent = ''; $('ltpNext').hidden = true; $('ltpSayBox').hidden = true; $('ltpStrip').hidden = true;
      for (const b of $('ltpTones').children) { b.disabled = false; b.classList.remove('right', 'wrong'); }
      setTimeout(() => speak(r.ch, 'zh'), 200);
    }
    $('ltpPlay').addEventListener('click', () => tp && speak(tp.rounds[tp.i].ch, 'zh'));
    for (const b of $('ltpTones').children) {
      b.prepend(toneChart(Number(b.dataset.t), null));
      b.addEventListener('click', () => {
        if (!tp) return; const r = tp.rounds[tp.i]; const g = Number(b.dataset.t); const ok = g === r.tone; if (ok) tp.right++;
        for (const x of $('ltpTones').children) { x.disabled = true; if (Number(x.dataset.t) === r.tone) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); }
        $('ltpChar').textContent = r.ch; $('ltpPy').textContent = r.py; $('ltpVerdict').textContent = ok ? t('lnRight') : t('lnToneWas', t(`lnTone${r.tone}`));
        $('ltpNext').hidden = false; $('ltpSayBox').hidden = false;
      });
    }
    // Saying it: the shape of their voice against the tone's.
    let tmr = null; let tchunks = []; let tstream = null;
    $('ltpHold').addEventListener('pointerdown', async (e) => {
      e.preventDefault(); if (!tp || (tmr && tmr.state === 'recording')) return;
      try { tstream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }); } catch { return osd(t('karaokeNoMic')); } // raw: for its pitch
      tmr = new MediaRecorder(tstream); tchunks = []; tmr.ondataavailable = (ev) => { if (ev.data.size) tchunks.push(ev.data); };
      tmr.onstop = async () => { for (const x of tstream.getTracks()) x.stop(); $('ltpHold').classList.remove('on'); const blob = new Blob(tchunks, { type: tmr.mimeType || 'audio/webm' }); const x = await samplesOf(blob); if (x && tp) showTones(Tones.analyse(x.samples, x.rate, tp.rounds[tp.i].py), $('ltpStrip')); };
      tmr.start(); $('ltpHold').classList.add('on'); setTimeout(() => { if (tmr && tmr.state === 'recording') tmr.stop(); }, 4000);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('ltpHold').addEventListener(ev, () => { if (tmr && tmr.state === 'recording') tmr.stop(); });
    $('ltpNext').addEventListener('click', () => {
      tp.i += 1;
      if (tp.i < tp.rounds.length) return toneRound();
      send('learn:tones', { right: tp.right, of: tp.rounds.length });
      $('lnTonePractice').hidden = true; $('lnDone').hidden = false; $('lnDoneText').textContent = t('lnTonesDone', tp.right, tp.rounds.length); tp = null;
    });
    $('ltpQuit').addEventListener('click', () => { tp = null; $('lnTonePractice').hidden = true; load(); });
    $('lnQuit').addEventListener('click', () => { if (window.confirm(t('lnQuitConfirm'))) { sess = null; load(); } });
    if (window.I18N) new MutationObserver(() => { if (!sess) render(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    if (navigator.webdriver) { window.__lnCur = () => cur; window.__lnTp = () => tp; } // tests only
    return { load };
  }
  window.LearnUI = { create };
}());
