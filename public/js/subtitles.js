// public/js/subtitles.js — subtitles in the player (spec 9).
//
// Each viewer picks their own primary (and optional second) track. Cues are
// drawn by the page over the video; when the browser takes the video into
// its own player (iPhone full screen, Tencent X5/XWeb, UC, Xiaomi), a native
// text track with the same timing is attached so subtitles still show.
// Timing: a shared offset/stretch per track (only its owner or the host may
// change it) plus a personal fine-tune per viewer.

(function () {
  'use strict';
  const Sub = window.SubtitleCore;
  const $ = (id) => document.getElementById(id);

  const SIZES = { s: 0.8, m: 1, l: 1.2, xl: 1.45 };
  const COLORS = { white: '#FFFFFF', yellow: '#FFE45C', pink: '#FFB3CF' };
  const BGS = { none: 'transparent', 25: 'rgba(0,0,0,.25)', 50: 'rgba(0,0,0,.5)', 75: 'rgba(0,0,0,.75)' };
  const ERRORS = ['not_subtitle', 'no_cues', 'too_large', 'too_many', 'empty', 'private_address', 'http_status', 'bad_type', 'timeout', 'network', 'bad_url', 'bad_scheme', 'fetch_failed', 'invalid_token'];

  function create(o) {
    const { video, role, t } = o;
    const layer = $('subLayer');
    const primaryEl = $('subPrimary');
    const secondaryEl = $('subSecondary');
    const sheet = $('subsSheet');

    let videoId = null;
    let tracks = [];
    const cues = new Map();      // trackId -> cue array
    const revs = new Map();      // trackId -> revision of the lines we have
    const loading = new Set();
    let sel = { primary: null, secondary: null };
    let takeover = false;
    let nativeTrack = null;
    let renderTimer = null;
    let lastKey = '';
    let timingTimer = null;
    let linesTimer = null;
    const points = new Map();    // trackId -> [{ cueStart, mediaTime }]

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    // Netflix-style by default (D-101): white, medium weight, a soft shadow,
    // no box, sized to the picture (about 5% of its height), low on screen.
    const style = Object.assign({ size: 'm', color: 'white', edge: 'shadow', bg: 'none', pos: 'low' }, o.prefs.get('subs.style.v2', {}));
    // Sized to the player, not the window.
    if (window.ResizeObserver) new ResizeObserver(() => { const h = video.getBoundingClientRect().height; if (h > 0) layer.style.setProperty('--player-h', `${Math.round(h)}px`); }).observe(video);

    const meta = (id) => tracks.find((m) => m.id === id) || null;
    const personalMs = (id) => Number(o.prefs.get(`subs.personal.${id}`, 0)) || 0;
    const timingOf = (id) => { const m = meta(id); return m ? { offsetMs: m.offsetMs || 0, stretch: m.stretch || 1, personalMs: personalMs(id) } : null; };
    const canEdit = (m) => role === 'host' || (m && m.addedBy === role);

    // ---- data ---------------------------------------------------------------
    async function loadCues(id) {
      if (!id || cues.has(id) || loading.has(id)) return;
      loading.add(id);
      try {
        const r = await fetch(`/api/subtitles/${encodeURIComponent(id)}?t=${encodeURIComponent(o.getMediaToken())}`, { cache: 'no-store' });
        const data = await r.json();
        // Cleaned again here, so tracks stored before D-119 show right too.
        if (r.ok && data.ok) cues.set(id, window.SubtitleCore && window.SubtitleCore.tidy ? data.cues.map((c) => ({ ...c, text: window.SubtitleCore.tidy(c.text) })).filter((c) => c.text) : data.cues);
      } catch { /* shown as missing; retried when selected again */ } finally {
        loading.delete(id);
        lastKey = '';
        render();
        syncNative();
      }
    }

    // The default follows the per-person rules (js/lang-prefs.js, D-100):
    // it depends on the audio being played, and is re-evaluated as tracks
    // arrive (subtitles in a file are imported after it starts), until the
    // person picks something themselves.
    function defaultSelection() {
      const wish = o.subtitleWish ? o.subtitleWish() : (role === 'guest' ? ['zh', 'en'] : []);
      const id = window.LangPrefs ? window.LangPrefs.chooseSubtitle(tracks, wish) : null;
      // The wished language only as a picture subtitle: draw that one in (D-130).
      if (wish.length && o.imageTracks && o.chooseBurn) {
        const L = window.LangPrefs;
        const got = id ? L.normalize((meta(id) || {}).language) : null;
        if (got !== wish[0]) {
          const im = o.imageTracks().find((x) => x.lang === wish[0] && !x.forced) || o.imageTracks().find((x) => x.lang === wish[0]);
          if (im) { setTimeout(() => o.chooseBurn(im.index), 0); return { primary: null, secondary: null }; }
        }
      }
      return { primary: id, secondary: null };
    }
    const chosenByHand = () => o.prefs.get(`subs.chosen.${videoId}`, false) === true;
    // The audio changed, or the rules' inputs did: pick again (never over a hand-made choice).
    function autoSelect() {
      if (chosenByHand() || !videoId) return;
      const d = defaultSelection();
      if (d.primary === sel.primary) return;
      sel = d;
      saveSel();
      loadCues(sel.primary);
      lastKey = '';
      ensureLoop();
      renderList();
      render();
      syncNative();
    }

    function saveSel() { o.prefs.set(`subs.sel.${videoId}`, sel); }

    function setTracks(newVideoId, list) {
      const changed = newVideoId !== videoId;
      videoId = newVideoId;
      tracks = Array.isArray(list) ? list.slice() : [];
      if (changed) {
        cues.clear();
        points.clear();
        const saved = o.prefs.get(`subs.sel.${videoId}`, null);
        sel = saved && typeof saved === 'object' ? { primary: saved.primary || null, secondary: saved.secondary || null } : null;
      }
      // A track whose lines changed (made in pieces, D-118): fetch them again.
      for (const m of tracks) {
        if ((revs.get(m.id) || 0) !== (m.rev || 0)) { revs.set(m.id, m.rev || 0); if (cues.has(m.id)) { cues.delete(m.id); if (sel && (sel.primary === m.id || sel.secondary === m.id)) setTimeout(() => loadCues(m.id), 0); } }
      }
      // A track that disappeared can't stay selected, and its lines go at
      // once (reported: removed subtitles lingered for the guest) (D-126).
      if (sel) {
        let gone = false;
        if (sel.primary && !meta(sel.primary)) { cues.delete(sel.primary); sel.primary = null; gone = true; }
        if (sel.secondary && !meta(sel.secondary)) { cues.delete(sel.secondary); sel.secondary = null; gone = true; }
        if (gone) { fill(primaryEl, []); fill(secondaryEl, []); assEl.textContent = ''; stopJassub(); lastKey = ''; }
      }
      for (const id of [...cues.keys()]) if (!meta(id)) cues.delete(id);
      // Not chosen by hand: the rule-based default, re-evaluated as tracks arrive.
      if (!sel || !chosenByHand()) {
        sel = defaultSelection();
        if (sel.primary) saveSel();
      }
      loadCues(sel.primary);
      loadCues(sel.secondary);
      lastKey = '';
      ensureLoop();
      renderList();
      if (!sheet.hidden) renderTiming();
      syncNative();
      if (o.onTracks) o.onTracks(videoId, tracks);
    }

    // ---- Find subtitles online: OpenSubtitles.com (spec 9.10) ---------------
    const osLangs = new Set(role === 'guest' ? ['zh'] : ['en', 'zh']);
    function osHeaders() { return { 'Content-Type': 'application/json', 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token }; }
    function renderOsLangs() {
      const box = $('osLangs');
      if (!box) return;
      box.innerHTML = '';
      for (const [id, label] of [['zh', '中文'], ['en', 'English']]) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.dataset.lang = id;
        b.setAttribute('aria-pressed', String(osLangs.has(id)));
        b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
        b.querySelector('span').textContent = label;
        b.addEventListener('click', () => { if (osLangs.has(id) && osLangs.size > 1) osLangs.delete(id); else osLangs.add(id); renderOsLangs(); });
        box.appendChild(b);
      }
    }
    async function osSearch() {
      const out = $('osResults'); const note = $('osMsg');
      out.innerHTML = ''; note.textContent = t('osSearching');
      try {
        const q = $('osQuery').value.trim();
        const r = await fetch(`/api/titles/${encodeURIComponent(videoId)}/subtitles/search?langs=${[...osLangs].join(',')}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { headers: osHeaders() });
        const d = await r.json();
        if (!d.ok) { note.textContent = t(d.error === 'not_configured' ? 'osNotConfigured' : d.error === 'bad_api_key' ? 'osBadKey' : 'osFailed'); return; }
        note.textContent = d.results.length ? t('osFound', d.results.length, d.query) : t('osNone', d.query);
        for (const res of d.results) {
          const li = document.createElement('li');
          li.className = 'os-result';
          const lang = document.createElement('span'); lang.className = 'ts-badge'; lang.textContent = res.language === 'zh' ? (res.script === 'Hant' ? '繁中' : '中文') : 'EN';
          const text = document.createElement('span'); text.className = 'os-text';
          const rel = document.createElement('span'); rel.className = 'os-release'; rel.textContent = res.release || res.fileName || res.title;
          const meta = document.createElement('span'); meta.className = 'os-meta';
          meta.textContent = [res.hashMatch ? t('osExact') : null, t('osDownloads', res.downloads), res.machineTranslated ? t('osMachine') : null, res.hearingImpaired ? 'HI' : null].filter(Boolean).join(' · ');
          text.append(rel, meta);
          const add = document.createElement('button');
          add.type = 'button'; add.className = 'btn small'; add.textContent = t('osAdd');
          add.addEventListener('click', async () => {
            add.disabled = true; add.textContent = '…';
            try {
              const rr = await fetch(`/api/titles/${encodeURIComponent(videoId)}/subtitles/opensubtitles`, { method: 'POST', headers: osHeaders(), body: JSON.stringify({ fileId: res.fileId, language: res.language, script: res.script, hashMatch: res.hashMatch }) });
              const dd = await rr.json();
              add.textContent = dd.ok ? t('osAdded') : t(dd.error === 'quota' ? 'osQuota' : 'osFailed');
            } catch { add.textContent = t('osFailed'); add.disabled = false; }
          });
          li.append(lang, text, add);
          out.appendChild(li);
        }
      } catch { note.textContent = t('osFailed'); }
    }
    if ($('osForm')) $('osForm').addEventListener('submit', (e) => { e.preventDefault(); osSearch(); });
    renderOsLangs();

    function applyTiming(m) {
      const tr = meta(m.trackId);
      if (!tr) return;
      tr.offsetMs = m.offsetMs;
      if (jas && jasFor === m.trackId) jas.timeOffset = -(((m.offsetMs || 0) + (personalMs(m.trackId) || 0)) / 1000);
      tr.stretch = m.stretch;
      if (m.by && m.by !== role && (m.trackId === sel.primary || m.trackId === sel.secondary)) o.osd(t('subs_timing_changed', o.nameOf(m.by)));
      lastKey = '';
      render();
      syncNative();
      if (!sheet.hidden) renderTiming();
    }

    const burnNow = () => (o.burnIndex ? o.burnIndex() : null);
    function select(which, id) {
      o.prefs.set(`subs.chosen.${videoId}`, true);
      // A text subtitle (or Off) instead of a drawn-in one.
      if (which === 'primary' && burnNow() !== null && o.chooseBurn) o.chooseBurn(null);
      if (which === 'primary') {
        sel.primary = id;
        if (sel.secondary === id) sel.secondary = null;
      } else {
        sel.secondary = id === sel.primary ? null : id;
      }
      saveSel();
      loadCues(id);
      lastKey = '';
      ensureLoop();
      render();
      renderList();
      syncNative();
    }

    // ---- rendering -------------------------------------------------------------
    function fill(el, list) {
      el.textContent = '';
      for (const cue of list) {
        const span = document.createElement('span');
        Sub.tokenize(cue.text).forEach((line, li) => {
          if (li) span.appendChild(document.createElement('br'));
          for (const tok of line) {
            let node = document.createTextNode(tok.text);
            if (tok.u) { const w = document.createElement('u'); w.appendChild(node); node = w; }
            if (tok.b) { const w = document.createElement('b'); w.appendChild(node); node = w; }
            if (tok.i) { const w = document.createElement('i'); w.appendChild(node); node = w; }
            span.appendChild(node);
          }
        });
        el.appendChild(span);
        el.appendChild(document.createElement('br'));
      }
      if (el.lastChild && el.lastChild.nodeName === 'BR') el.removeChild(el.lastChild);
    }

    // ---- Styled subtitles: the file's own look (ASS) (D-131) ----------------
    // Positions, alignment, margins, fonts, sizes, colours, outline, shadow,
    // bold and italic, scaled to the picture itself (not its black bars).
    // Not rendered: karaoke, animation (\\move is placed at its start,
    // \\fad is ignored), drawings, rotation.
    const assEl = $('subAss');
    const assOn = () => o.prefs.get('subs.assOwn', true) !== false;
    const assOf = (id) => { const m = id && meta(id); return m && m.ass ? m.ass : null; };
    const CJK_FONTS = '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif';
    function outlineShadow(r, color, shad, back) {
      const out = [];
      if (r > 0 && color) {
        const steps = r > 2 ? 16 : 8;
        for (let k = 0; k < steps; k++) { const a = (k / steps) * Math.PI * 2; out.push(`${(Math.cos(a) * r).toFixed(1)}px ${(Math.sin(a) * r).toFixed(1)}px 0 ${color}`); }
      }
      if (shad > 0) out.push(`${shad.toFixed(1)}px ${shad.toFixed(1)}px 0 ${back || 'rgba(0,0,0,0.6)'}`);
      return out.join(', ') || 'none';
    }
    function renderAss(list, ass) {
      assEl.textContent = '';
      if (!list.length) return;
      const W = video.clientWidth; const H = video.clientHeight;
      const vw = video.videoWidth || 16; const vh = video.videoHeight || 9;
      const k = Math.min(W / vw, H / vh);
      const cw = vw * k; const ch = vh * k;
      assEl.style.left = `${video.offsetLeft + (W - cw) / 2}px`; assEl.style.top = `${video.offsetTop + (H - ch) / 2}px`;
      assEl.style.width = `${cw}px`; assEl.style.height = `${ch}px`;
      const sx = cw / (ass.playResX || 384); const sy = ch / (ass.playResY || 288);
      const userScale = SIZES[style.size] || 1;
      const slots = {};
      const sorted = list.slice().sort((x, y) => ((x.st && x.st.l) || 0) - ((y.st && y.st.l) || 0));
      for (const cue of sorted) {
        const o2 = cue.st || {};
        const base = ass.styles[o2.s] || ass.styles.Default || Object.values(ass.styles)[0] || {};
        const st = { ...base, ...o2 };
        const line = document.createElement('div');
        line.className = 'ass-line';
        fill(line, [cue]);
        const fs = (st.fs || 20) * sy * userScale;
        line.style.fontSize = `${fs.toFixed(1)}px`;
        line.style.fontFamily = st.fn ? `"${String(st.fn).replace(/"/g, '')}", ${CJK_FONTS}` : CJK_FONTS;
        if (st.c) line.style.color = st.c;
        line.style.fontWeight = st.b ? '700' : '500';
        line.style.fontStyle = st.i ? 'italic' : 'normal';
        line.style.textShadow = outlineShadow((st.bord || 0) * sy * userScale, st.oc || 'rgba(0,0,0,0.85)', (st.shad || 0) * sy * userScale, st.bc);
        const an = st.an || 2;
        const col = (an - 1) % 3; // 0 left, 1 centre, 2 right
        const row = an >= 7 ? 0 : an >= 4 ? 1 : 2; // 0 top, 1 middle, 2 bottom
        line.style.textAlign = ['left', 'center', 'right'][col];
        if (o2.pos) {
          line.classList.add('ass-pos');
          line.style.left = `${o2.pos[0] * sx}px`; line.style.top = `${o2.pos[1] * sy}px`;
          line.style.transform = `translate(${[0, -50, -100][col]}%, ${[0, -50, -100][row]}%)`;
          assEl.appendChild(line);
          continue;
        }
        let slot = slots[an];
        if (!slot) {
          slot = slots[an] = document.createElement('div');
          slot.className = 'ass-slot';
          const ml = (st.ml || 0) * sx; const mr = (st.mr || 0) * sx; const mv = (st.mv || 0) * sy;
          slot.style.left = `${ml}px`; slot.style.right = `${mr}px`;
          slot.style.alignItems = ['flex-start', 'center', 'flex-end'][col];
          if (row === 0) slot.style.top = `${mv}px`;
          else if (row === 2) {
            slot.style.bottom = `${mv}px`; slot.classList.add('ass-bottom');
            // Clear of the controls while they show: from the timeline's top to
            // the player's bottom, less the black bar and the line's own margin.
            const tl = document.getElementById('timeline');
            const pr = video.getBoundingClientRect();
            const need = tl ? pr.bottom - tl.getBoundingClientRect().top + 8 : 86;
            slot.style.setProperty('--lift', `${Math.max(0, need - (H - ch) / 2 - mv)}px`);
          } else { slot.style.top = '50%'; slot.style.transform = 'translateY(-50%)'; }
          assEl.appendChild(slot);
        }
        slot.appendChild(line);
      }
    }
    // ---- JASSUB (libass in the browser) for the full ASS look (D-135) -------
    // Karaoke, animation, fades, rotation, drawings: everything libass does.
    // Loaded only when a styled track is shown; until it's ready (or where it
    // can't run: no OffscreenCanvas, e.g. older iPhones), the renderer above.
    let jas = null; let jasFor = null; let jasActive = false; let jasFailed = false;
    const jassubPossible = () => typeof OffscreenCanvas !== 'undefined' && typeof HTMLCanvasElement !== 'undefined'
      && 'transferControlToOffscreen' in HTMLCanvasElement.prototype && typeof WebAssembly === 'object' && typeof Worker !== 'undefined';
    function stopJassub() {
      if (jas) { const j = jas; j.destroy().catch(() => {}); }
      jas = null; jasFor = null; jasActive = false;
    }
    async function startJassub(trackId) {
      if (jasFor === trackId) return;
      stopJassub();
      jasFor = trackId;
      try {
        const [mod, text] = await Promise.all([
          import('/vendor/jassub/jassub.js'),
          fetch(`/api/subtitles/${encodeURIComponent(trackId)}?raw=1&t=${encodeURIComponent(o.getMediaToken())}`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`raw ${r.status}`)))),
        ]);
        if (jasFor !== trackId) return;
        const tm = timingOf(trackId) || {};
        const inst = new mod.default({
          video, subContent: text,
          workerUrl: '/vendor/jassub/worker/worker.js',
          wasmUrl: '/vendor/jassub/wasm/jassub-worker.wasm', modernWasmUrl: '/vendor/jassub/wasm/jassub-worker-modern.wasm',
          // Chinese needs its own font (the phone's can't be used in here).
          availableFonts: { 'noto sans cjk sc medium': '/vendor/jassub/noto-sans-sc-subset.woff', 'liberation sans': '/vendor/jassub/default.woff2' },
          // Loaded before the first frame (lazily it would arrive after it, and
          // nothing redraws while paused); its family name, as libass matches it.
          fonts: ['/vendor/jassub/noto-sans-sc-subset.woff'],
          defaultFont: 'noto sans cjk sc medium', queryFonts: false, // the font's own family name (nameID 1), as libass matches it
          timeOffset: -(((tm.offsetMs || 0) + (tm.personalMs || 0)) / 1000), maxRenderHeight: 1080,
        });
        jas = inst;
        await inst.ready;
        if (jas !== inst) return;
        jasActive = true;
        assEl.textContent = ''; fill(primaryEl, []);
      } catch (err) {
        console.warn('[subs] JASSUB unavailable, using the built-in renderer:', err && err.message);
        jasFailed = true; stopJassub(); lastKey = '';
      }
    }
    window.addEventListener('resize', () => { lastKey = ''; });
    video.addEventListener('loadedmetadata', () => { lastKey = ''; });

    function render() {
      const T = o.canonicalTime();
      if (!Number.isFinite(T)) return;
      const a = sel.primary && cues.has(sel.primary) ? Sub.activeCues(cues.get(sel.primary), T, timingOf(sel.primary)) : [];
      const b = sel.secondary && cues.has(sel.secondary) ? Sub.activeCues(cues.get(sel.secondary), T, timingOf(sel.secondary)) : [];
      const key = `${sel.primary}|${jasActive}|` + a.map((c) => c.start).join(',') + '|' + b.map((c) => c.start).join(',');
      if (key === lastKey) return;
      lastKey = key;
      const ass = assOn() ? assOf(sel.primary) : null;
      const tm = sel.primary ? (timingOf(sel.primary) || {}) : {};
      const useJas = ass && !jasFailed && jassubPossible() && (tm.stretch || 1) === 1;
      if (useJas) startJassub(sel.primary); else if (jas) stopJassub();
      if (useJas && jasActive) { fill(primaryEl, []); assEl.textContent = ''; }
      else if (ass) { fill(primaryEl, []); renderAss(a, ass); } else { assEl.textContent = ''; fill(primaryEl, a); }
      fill(secondaryEl, b);
    }

    // 10 Hz is plenty for subtitle changes, and cheap on phones.
    function ensureLoop() {
      const active = !!(sel.primary || sel.secondary);
      if (active && !renderTimer) renderTimer = setInterval(render, 100);
      if (!active && renderTimer) { clearInterval(renderTimer); renderTimer = null; fill(primaryEl, []); fill(secondaryEl, []); assEl.textContent = ''; stopJassub(); }
    }
    video.addEventListener('seeked', () => { lastKey = ''; render(); });
    // A stream's own text track arriving later (hls.js) stays off too.
    if (video.textTracks && video.textTracks.addEventListener) video.textTracks.addEventListener('addtrack', (e) => { if (!nativeTrack || e.track !== nativeTrack.track) { try { e.track.mode = 'disabled'; } catch { /* fine */ } } });

    const assToggle = $('subsAssOwn');
    if (assToggle) {
      assToggle.checked = assOn();
      assToggle.addEventListener('change', () => { o.prefs.set('subs.assOwn', assToggle.checked); lastKey = ''; render(); });
    }
    function applyStyle() {
      layer.style.setProperty('--sub-size', SIZES[style.size] || 1);
      layer.style.setProperty('--sub-color', COLORS[style.color] || '#fff');
      layer.style.setProperty('--sub-bg', BGS[style.bg] || 'transparent');
      layer.classList.toggle('edge-none', style.edge === 'none');
      layer.classList.toggle('edge-shadow', style.edge === 'shadow');
      layer.classList.toggle('pos-mid', style.pos === 'mid');
      layer.classList.toggle('pos-high', style.pos === 'high');
      const sample = $('subSample');
      sample.style.color = COLORS[style.color];
      sample.style.background = BGS[style.bg];
      sample.style.fontSize = `${20 * (SIZES[style.size] || 1)}px`;
      sample.style.textShadow = style.edge === 'none' ? 'none' : style.edge === 'shadow' ? '0 0 4px rgba(0,0,0,.85), 0 2px 3px rgba(0,0,0,.75)' : '0 0 2px #000, 0 0 2px #000, 0 0 3px #000';
    }

    // ---- native track for browser takeover / iPhone full screen ---------------
    function syncNative() {
      // Safari can keep the last line of a removed <track> on screen: switch
      // it off and empty it first (D-126).
      if (nativeTrack) {
        try {
          const tt = nativeTrack.track;
          if (tt) { tt.mode = 'disabled'; while (tt.cues && tt.cues.length) tt.removeCue(tt.cues[0]); }
        } catch { /* already gone */ }
        URL.revokeObjectURL(nativeTrack.src);
        nativeTrack.remove();
        nativeTrack = null;
      }
      // Text tracks the browser turned on by itself (a stream's own) never
      // show: Baby Streams draws the subtitles you chose, and only those.
      try { for (const tt of Array.from(video.textTracks || [])) if (tt.mode !== 'disabled') tt.mode = 'disabled'; } catch { /* none */ }
      if (!takeover || !sel.primary || !cues.has(sel.primary)) return;
      const tm = timingOf(sel.primary);
      // Cues are on the canonical timeline; the element plays local time.
      const local = { ...tm, offsetMs: tm.offsetMs + o.localOffset() * 1000 };
      const blob = new Blob([Sub.toVtt(cues.get(sel.primary), local)], { type: 'text/vtt' });
      const el = document.createElement('track');
      el.kind = 'subtitles';
      el.label = meta(sel.primary).label;
      el.srclang = meta(sel.primary).language === 'und' ? 'zh' : meta(sel.primary).language;
      el.default = true;
      el.src = URL.createObjectURL(blob);
      video.appendChild(el);
      nativeTrack = el;
      const show = () => { if (el.track) el.track.mode = 'showing'; };
      el.addEventListener('load', show);
      show();
    }

    function onTakeover(on) {
      takeover = on;
      syncNative();
    }

    // ---- sheet -----------------------------------------------------------------
    function msg(text) { $('subsMsg').textContent = text || ''; }
    function errText(code) { return t(ERRORS.includes(code) ? `subs_err_${code}` : 'subs_err_fetch_failed'); }

    function originText(m) {
      const by = o.nameOf(m.addedBy);
      return t(`subs_origin_${m.origin}`, by);
    }

    // No Chinese track but an English one: offer a machine translation (D-102).
    function renderTranslate() {
      const btn = $('subsTranslate');
      if (!btn) return;
      const L = window.LangPrefs;
      const has = (lang) => tracks.some((m) => (L ? L.normalize(m.language) : m.language) === lang);
      const en = tracks.find((m) => (L ? L.normalize(m.language) : m.language) === 'en');
      btn.hidden = !en || has('zh') || translatingNow;
      btn.textContent = t('subsTranslateZh');
      btn.onclick = async () => {
        translatingNow = true; renderTranslate();
        msg(t('subsTranslating'));
        try {
          const r = await fetch(`/api/titles/${encodeURIComponent(videoId)}/subtitles/translate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token }, body: JSON.stringify({ trackId: en.id, target: 'zh' }) });
          const d = await r.json().catch(() => ({}));
          if (!d.ok) { translatingNow = false; renderTranslate(); msg(t('subsTranslateFailed')); }
        } catch { translatingNow = false; renderTranslate(); msg(t('subsTranslateFailed')); }
      };
    }
    let translatingNow = false;
    // No subtitles at all: make them from the speech (Whisper, D-106).
    let transcribingNow = false;
    // What this server can do (Amazon Transcribe is optional: AWS's paid plan).
    let caps = {};
    fetch('/api/health').then((r) => r.json()).then((h) => { caps = (h && h.features) || {}; renderTranscribe(); const os = $('osBlock'); if (os && caps.subtitlesOnline === false) os.hidden = true; }).catch(() => {});
    function renderTranscribe() {
      const btn = $('subsTranscribe');
      if (!btn) return;
      btn.hidden = caps.transcribe === false || tracks.length > 0 || transcribingNow || !videoId;
      btn.textContent = t('subsTranscribe');
      btn.onclick = async () => {
        transcribingNow = true; renderTranscribe(); msg(t('subsTranscribeQueued'));
        try {
          const wantZh = (o.subtitleWish ? o.subtitleWish() : [])[0] === 'zh';
          const r = await fetch(`/api/titles/${encodeURIComponent(videoId)}/subtitles/transcribe`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token }, body: JSON.stringify({ chinese: wantZh }) });
          const d = await r.json().catch(() => ({}));
          if (!d.ok) { transcribingNow = false; renderTranscribe(); msg(t(d.error === 'not_configured' ? 'subsTranscribeOff' : d.error === 'no_source' ? 'subsTranscribeNoSource' : 'subsTranscribeFailed')); }
        } catch { transcribingNow = false; renderTranscribe(); msg(t('subsTranscribeFailed')); }
      };
    }
    function jobDone(info) {
      if (!info || info.titleKey !== videoId) return;
      if (info.stage === 'extracting' || info.stage === 'transcribing') { msg(t(info.stage === 'extracting' ? 'subsStageExtract' : 'subsStageTranscribe')); return; }
      if (info.stage === 'translating') { msg(t('subsTranslating')); return; }
      if (info.stage && info.stage !== 'done') return; // automatic job, still going
      transcribingNow = false;
      translatingNow = false;
      msg(t(info.ok ? 'subsTranslated' : 'subsTranslateFailed'));
      renderTranslate();
    }

    // Traditional only: a Simplified copy (D-108).
    function renderConvert() {
      const btn = $('subsConvert');
      if (!btn) return;
      const L = window.LangPrefs;
      const zh = tracks.filter((m) => (L ? L.normalize(m.language) : m.language) === 'zh');
      const hant = zh.find((m) => m.script === 'Hant');
      btn.hidden = !hant || zh.some((m) => m.script !== 'Hant');
      btn.textContent = t('subsConvert');
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const r = await fetch(`/api/titles/${encodeURIComponent(videoId)}/subtitles/convert`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token }, body: JSON.stringify({ trackId: hant.id }) });
          const d = await r.json().catch(() => ({}));
          msg(t(d.ok ? 'subsConverted' : 'subsConvertFailed'));
        } catch { msg(t('subsConvertFailed')); } finally { btn.disabled = false; }
      };
    }

    function renderList() {
      renderTranslate();
      renderTranscribe();
      renderConvert();
      const list = $('trackList');
      list.innerHTML = '';
      const mk = (m) => {
        const li = document.createElement('li');
        li.className = 'track';
        const r = document.createElement('input');
        r.type = 'radio';
        r.name = 'primaryTrack';
        r.checked = m ? sel.primary === m.id : (!sel.primary && !burnNow());
        r.setAttribute('aria-label', m ? m.label : t('subs_off'));
        r.addEventListener('change', () => select('primary', m ? m.id : null));
        const main = document.createElement('label');
        main.className = 'track-main';
        main.innerHTML = '<span class="track-label"></span><span class="track-meta"></span>';
        main.querySelector('.track-label').textContent = m ? m.label : t('subs_off');
        main.querySelector('.track-meta').textContent = m ? t('subs_meta', originText(m), m.cueCount) : '';
        main.addEventListener('click', () => { r.checked = true; select('primary', m ? m.id : null); });
        li.append(r, main);
        if (m) {
          if (canEdit(m)) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'icon-btn small';
            del.setAttribute('aria-label', t('subs_remove'));
            del.title = t('subs_remove');
            del.innerHTML = '<svg class="i"><use href="#i-close"/></svg>';
            del.addEventListener('click', () => removeTrack(m));
            li.appendChild(del);
          }
          const c = document.createElement('input');
          c.type = 'checkbox';
          c.checked = sel.secondary === m.id;
          c.disabled = sel.primary === m.id;
          c.setAttribute('aria-label', `${t('subs_second')}: ${m.label}`);
          c.addEventListener('change', () => select('secondary', c.checked ? m.id : null));
          li.appendChild(c);
        }
        list.appendChild(li);
      };
      mk(null);
      tracks.forEach(mk);
      // Image subtitles (Blu-ray PGS, DVD): drawn into this viewer's picture
      // by the library, only for whoever picks one (D-130).
      for (const im of (o.imageTracks ? o.imageTracks() : [])) {
        const li = document.createElement('li');
        li.className = 'track image-track';
        const r = document.createElement('input');
        r.type = 'radio'; r.name = 'primaryTrack';
        r.checked = burnNow() === im.index;
        r.setAttribute('aria-label', im.label);
        const pick = () => { r.checked = true; o.prefs.set(`subs.chosen.${videoId}`, true); sel.primary = null; sel.secondary = null; saveSel(); lastKey = ''; ensureLoop(); o.chooseBurn(im.index); renderList(); };
        r.addEventListener('change', pick);
        const main = document.createElement('label');
        main.className = 'track-main';
        main.innerHTML = '<span class="track-label"></span><span class="track-meta"></span>';
        main.querySelector('.track-label').textContent = im.label || im.lang || t('subs_imageTrack');
        main.querySelector('.track-meta').textContent = t('subs_imageMeta');
        main.addEventListener('click', pick);
        li.append(r, main);
        list.appendChild(li);
      }

      const variants = o.getVariants();
      $('versionsBlock').hidden = variants.length < 2;
      const chips = $('versionChips');
      chips.innerHTML = '';
      for (const v of variants) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.setAttribute('aria-checked', String(v.id === o.currentVariantId()));
        b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
        b.querySelector('span').textContent = v.label === 'Off' ? t('off') : v.label;
        b.addEventListener('click', () => { o.chooseVariant(v.id); renderList(); });
        chips.appendChild(b);
      }
    }

    function removeTrack(m) {
      if (!window.confirm(t('subs_remove_confirm', m.label))) return;
      const s = o.getSocket();
      if (!s || !s.connected) return msg(t('reconnecting'));
      s.timeout(6000).emit('subtitle:remove', { trackId: m.id }, (err, res) => {
        if (err || !res || !res.ok) return msg(errText(res && res.error));
        msg(t('subs_removed'));
      });
    }

    function afterAdd(res) {
      if (!res.ok) return msg(errText(res.error));
      // The server also broadcasts the new list; merge now so it shows at once.
      const known = new Set(tracks.map((m) => m.id));
      for (const m of res.tracks) if (!known.has(m.id)) tracks.push(m);
      msg(t(res.split ? 'subs_added_split' : 'subs_added', res.tracks.map((m) => m.label).join(', ')));
      if (!sel.primary) select('primary', res.tracks[0].id);
      else renderList();
    }

    $('subsFile').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) return msg(errText('too_large'));
      msg(t('subs_uploading'));
      try {
        const r = await fetch('/api/subtitles/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token, 'X-File-Name': encodeURIComponent(file.name) },
          body: await file.arrayBuffer(),
        });
        afterAdd(await r.json());
      } catch { msg(errText('network')); }
    });

    $('subsLinkForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = $('subsLink').value.trim();
      if (!url) return;
      msg(t('subs_fetching'));
      try {
        const r = await fetch('/api/subtitles/fetch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId: o.roomId, role, token: o.token, url }),
        });
        const res = await r.json();
        if (res.ok) $('subsLink').value = '';
        afterAdd(res);
      } catch { msg(errText('network')); }
    });

    // ---- timing pane -------------------------------------------------------------
    function sendTiming(id, offsetMs, stretch) {
      const m = meta(id);
      if (!m) return;
      m.offsetMs = offsetMs;
      m.stretch = stretch;
      lastKey = '';
      render();
      syncNative();
      clearTimeout(timingTimer);
      timingTimer = setTimeout(() => {
        const s = o.getSocket();
        if (!s || !s.connected) return;
        s.timeout(6000).emit('subtitle:timing', { trackId: id, offsetMs, stretch }, (err, res) => {
          if (err || !res || !res.ok) { msg(t('subs_saving_failed')); return; }
          Object.assign(m, { offsetMs: res.meta.offsetMs, stretch: res.meta.stretch });
        });
      }, 250);
    }

    function renderTiming() {
      const id = sel.primary;
      const m = meta(id);
      $('timingFor').textContent = m ? t('subs_timing_for', m.label) : t('subs_choose_first');
      for (const el of sheet.querySelectorAll('[data-pane="timing"] .timing-block, #downloadSubs')) el.hidden = !m;
      if (!m) return;
      const editable = canEdit(m);
      $('offsetRange').disabled = !editable;
      for (const b of sheet.querySelectorAll('[data-step]')) b.disabled = !editable;
      $('offsetReset').disabled = !editable;
      $('timingLocked').hidden = editable;
      $('offsetRange').value = String((m.offsetMs || 0) / 1000);
      $('offsetOut').textContent = `${((m.offsetMs || 0) / 1000).toFixed(1)} s${m.stretch && m.stretch !== 1 ? `, ×${m.stretch.toFixed(4)}` : ''}`;
      $('personalRange').value = String(personalMs(id) / 1000);
      $('personalOut').textContent = `${(personalMs(id) / 1000).toFixed(2)} s`;
      renderLines();
    }

    function renderLines() {
      const id = sel.primary;
      const list = $('lineList');
      list.innerHTML = '';
      if (!id || !cues.has(id)) return;
      const cs = cues.get(id);
      const T = o.canonicalTime();
      const tm = timingOf(id);
      const u = Sub.toCueTime(T, tm);
      const i = Math.max(0, Sub.lastStartingBefore(cs, u));
      for (let k = Math.max(0, i - 1); k < Math.min(cs.length, i + 5); k++) {
        const c = cs[k];
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = Sub.plainText(c.text);
        if (c.start <= u && c.end > u) b.classList.add('now');
        b.addEventListener('click', () => syncToLine(c));
        li.appendChild(b);
        list.appendChild(li);
      }
    }

    function syncToLine(cue) {
      const id = sel.primary;
      const m = meta(id);
      const T = o.canonicalTime();
      const tm = timingOf(id);
      if (!canEdit(m)) {
        // Not ours to change for both: fine-tune for this viewer instead.
        const want = Math.round((T - cue.start * tm.stretch) * 1000 - tm.offsetMs);
        const clamped = Math.max(-2000, Math.min(2000, want));
        o.prefs.set(`subs.personal.${id}`, clamped);
        lastKey = ''; render(); syncNative(); renderTiming();
        $('twoPointMsg').textContent = clamped === want ? t('subs_line_synced_personal') : t('subs_timing_locked');
        return;
      }
      const list = points.get(id) || [];
      list.push({ cueStart: cue.start, mediaTime: T - tm.personalMs / 1000 });
      points.set(id, list);
      const first = list[0];
      const solved = list.length >= 2 ? Sub.solveTwoPoint(first, list[list.length - 1]) : null;
      if (solved) {
        sendTiming(id, solved.offsetMs, solved.stretch);
        $('twoPointMsg').textContent = t('subs_two_point_done');
      } else {
        sendTiming(id, Sub.offsetForLine(cue, T, tm), tm.stretch);
        $('twoPointMsg').textContent = t('subs_line_synced');
      }
      renderTiming();
    }

    $('offsetRange').addEventListener('input', () => {
      const id = sel.primary;
      const m = meta(id);
      if (!m) return;
      sendTiming(id, Math.round(Number($('offsetRange').value) * 1000), m.stretch || 1);
      $('offsetOut').textContent = `${Number($('offsetRange').value).toFixed(1)} s`;
    });
    for (const b of sheet.querySelectorAll('[data-step]')) {
      b.addEventListener('click', () => {
        const id = sel.primary;
        const m = meta(id);
        if (!m) return;
        const next = Math.max(-600000, Math.min(600000, (m.offsetMs || 0) + Math.round(Number(b.dataset.step) * 1000)));
        sendTiming(id, next, m.stretch || 1);
        renderTiming();
      });
    }
    $('offsetReset').addEventListener('click', () => { if (sel.primary) { points.delete(sel.primary); sendTiming(sel.primary, 0, 1); renderTiming(); $('twoPointMsg').textContent = ''; } });
    $('personalRange').addEventListener('input', () => {
      if (!sel.primary) return;
      o.prefs.set(`subs.personal.${sel.primary}`, Math.round(Number($('personalRange').value) * 1000));
      $('personalOut').textContent = `${Number($('personalRange').value).toFixed(2)} s`;
      lastKey = ''; render(); syncNative();
    });
    $('downloadSubs').addEventListener('click', () => {
      const id = sel.primary;
      if (!id || !cues.has(id)) return;
      const blob = new Blob([Sub.toSrt(cues.get(id), timingOf(id))], { type: 'application/x-subrip' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${meta(id).label || 'subtitles'}.srt`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });

    // ---- style pane -----------------------------------------------------------------
    const STYLE_OPTIONS = { size: ['s', 'm', 'l', 'xl'], color: ['white', 'yellow', 'pink'], edge: ['outline', 'shadow', 'none'], bg: ['none', '25', '50', '75'], pos: ['low', 'mid', 'high'] };
    function renderStyle() {
      for (const [key, values] of Object.entries(STYLE_OPTIONS)) {
        const row = sheet.querySelector(`[data-style="${key}"]`);
        row.innerHTML = '';
        for (const v of values) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'chip';
          b.setAttribute('aria-checked', String(String(style[key]) === v));
          b.innerHTML = '<svg class="i"><use href="#i-check"/></svg><span></span>';
          b.querySelector('span').textContent = t(`subs_${key}_${v}`);
          b.addEventListener('click', () => { style[key] = v; o.prefs.set('subs.style.v2', style); applyStyle(); renderStyle(); });
          row.appendChild(b);
        }
      }
    }

    // ---- open / close ------------------------------------------------------------------
    function showTab(name) {
      for (const b of sheet.querySelectorAll('.seg-btn')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
      for (const p of sheet.querySelectorAll('.subs-pane')) p.hidden = p.dataset.pane !== name;
      clearInterval(linesTimer);
      if (name === 'timing') { renderTiming(); linesTimer = setInterval(renderLines, 500); }
      if (name === 'style') renderStyle();
      if (name === 'tracks') renderList();
    }
    for (const b of sheet.querySelectorAll('.seg-btn')) b.addEventListener('click', () => showTab(b.dataset.tab));
    function open(tab) {
      msg('');
      sheet.hidden = false;
      o.onOpenChange(true);
      showTab(tab || 'tracks');
    }
    function close() {
      sheet.hidden = true;
      clearInterval(linesTimer);
      o.onOpenChange(false);
    }
    $('subsClose').addEventListener('click', close);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });

    applyStyle();

    return {
      setTracks, applyTiming, open, close, onTakeover, autoSelect, jobDone,
      tracks: () => tracks.slice(),
      isOpen: () => !sheet.hidden,
      refreshLabels() { renderList(); if (!sheet.hidden) { renderTiming(); renderStyle(); } },
      selection: () => ({ ...sel }),
      // The line on screen now (the first track), with the three before it ("Explain", RFC 0001).
      currentLine() {
        const T = o.canonicalTime(); const id = sel.primary;
        if (!id || !cues.has(id) || !Number.isFinite(T)) return null;
        const list = cues.get(id); const act = Sub.activeCues(list, T, timingOf(id));
        if (!act.length) return null;
        const line = act.map((c) => Sub.plainText(c.text)).join(' ').trim();
        if (!line) return null;
        const i = list.findIndex((c) => c.text === act[0].text);
        const context = i > 0 ? list.slice(Math.max(0, i - 3), i).map((c) => Sub.plainText(c.text)) : [];
        return { line: line.slice(0, 500), context };
      },
    };
  }

  window.SubtitlesUI = { create };
}());
