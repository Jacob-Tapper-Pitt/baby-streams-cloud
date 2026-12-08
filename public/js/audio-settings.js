// public/js/audio-settings.js — Audio settings (spec 22.4.5, D-156): which
// microphone and which speakers or headphones, tests for both, headphones,
// noise suppression and automatic volume. Remembered per device; used by the
// call, voice messages and (later) the karaoke mic.
(function () {
  'use strict';
  const KEY = 'bs.audio';
  const DEFAULTS = { inputId: '', outputId: '', headphones: false, noiseSuppression: true, autoGain: true, singOffsetMs: 0, karaokeSpeaker: 'auto' };
  const listeners = new Set();
  const outputs = new Set(); // media elements that follow the chosen output

  function load() {
    try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEFAULTS }; }
  }
  let prefs = load();
  function set(patch) {
    prefs = { ...prefs, ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
    if ('outputId' in patch) for (const el of outputs) route(el);
    for (const fn of listeners) fn(prefs);
  }
  const canChooseOutput = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  // The microphone's settings for each use. Calls and voice messages: clean
  // speech. Singing with headphones: nothing processed, a natural voice.
  function constraints(use = 'call') {
    const p = prefs;
    const a = {};
    if (p.inputId) a.deviceId = { ideal: p.inputId };
    if (use === 'sing') {
      a.echoCancellation = !p.headphones;
      a.noiseSuppression = false;
      a.autoGainControl = false;
    } else {
      a.echoCancellation = true;
      a.noiseSuppression = !!p.noiseSuppression;
      a.autoGainControl = !!p.autoGain;
    }
    return a;
  }
  function route(el) {
    if (!el || !canChooseOutput()) return;
    const id = prefs.outputId || '';
    if (el.sinkId === id) return;
    el.setSinkId(id).catch(() => { /* the device went away: the default plays */ });
  }
  // A media element that should play through the chosen output.
  function follow(el) { if (!el) return; outputs.add(el); route(el); }

  // ---- The Settings section --------------------------------------------------
  function mountUI({ t, osd }) {
    const $ = (id) => document.getElementById(id);
    const inSel = $('audioInput'); const outSel = $('audioOutput');
    if (!inSel) return { open() {}, close() {} };
    let meterStream = null; let meterCtx = null; let meterRaf = 0;

    async function listDevices() {
      let devs = [];
      try { devs = await navigator.mediaDevices.enumerateDevices(); } catch { devs = []; }
      const ins = devs.filter((d) => d.kind === 'audioinput');
      const outs = devs.filter((d) => d.kind === 'audiooutput');
      const fill = (sel, list, chosen, fallback) => {
        sel.innerHTML = '';
        const def = document.createElement('option'); def.value = ''; def.textContent = t('audioDefault'); sel.appendChild(def);
        list.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').forEach((d, i) => {
          const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || `${fallback} ${i + 1}`; sel.appendChild(o);
        });
        sel.value = [...sel.options].some((o) => o.value === chosen) ? chosen : '';
      };
      fill(inSel, ins, prefs.inputId, t('audioMicN'));
      fill(outSel, outs, prefs.outputId, t('audioOutN'));
      // Names need permission once; until then, offer to ask.
      $('audioAllow').hidden = ins.some((d) => d.label);
      $('audioOutRow').hidden = !canChooseOutput();
      $('audioOutNote').hidden = canChooseOutput();
    }

    async function startMeter() {
      stopMeter();
      try {
        meterStream = await navigator.mediaDevices.getUserMedia({ audio: constraints('call') });
      } catch { $('audioLevel').style.setProperty('--level', '0'); $('audioMeterNote').textContent = t('audioNoMic'); return; }
      $('audioMeterNote').textContent = '';
      $('audioAllow').hidden = true;
      listDevices();
      meterCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = meterCtx.createMediaStreamSource(meterStream);
      const an = meterCtx.createAnalyser(); an.fftSize = 1024; src.connect(an);
      const buf = new Float32Array(an.fftSize);
      const tick = () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        const level = Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-6) + 60) / 50)); // −60…−10 dBFS → 0…1
        $('audioLevel').style.setProperty('--level', level.toFixed(3));
        $('audioLevel').dataset.level = level.toFixed(2);
        meterRaf = requestAnimationFrame(tick);
      };
      tick();
    }
    function stopMeter() {
      cancelAnimationFrame(meterRaf); meterRaf = 0;
      if (meterStream) meterStream.getTracks().forEach((tr) => tr.stop());
      meterStream = null;
      if (meterCtx) meterCtx.close().catch(() => {});
      meterCtx = null;
      const lv = $('audioLevel'); if (lv) lv.style.setProperty('--level', '0');
    }

    // Test my mic: record 3 s, then play it back through the chosen output.
    async function testMic() {
      const btn = $('audioTestMic');
      if (btn.disabled) return;
      btn.disabled = true;
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: constraints('voice') }); } catch { btn.disabled = false; return osd(t('audioNoMic')); }
      const rec = new MediaRecorder(stream);
      const parts = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
      const status = $('audioTestStatus');
      rec.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const url = URL.createObjectURL(new Blob(parts, { type: rec.mimeType || 'audio/webm' }));
        const a = new Audio(url); route(a);
        status.textContent = t('audioPlayingBack'); status.dataset.state = 'playing';
        a.onended = () => { URL.revokeObjectURL(url); status.textContent = t('audioTestDone'); status.dataset.state = 'done'; btn.disabled = false; };
        try { await a.play(); } catch { status.textContent = ''; btn.disabled = false; }
      };
      rec.start();
      let n = 3;
      status.dataset.state = 'recording';
      status.textContent = t('audioRecording', n);
      const iv = setInterval(() => { n -= 1; if (n > 0) status.textContent = t('audioRecording', n); else { clearInterval(iv); rec.stop(); } }, 1000);
    }

    // The headphone test: a soft chime on the left, then the right, then both.
    async function testOutput() {
      const btn = $('audioTestOut');
      if (btn.disabled) return;
      btn.disabled = true;
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const dest = ctx.createMediaStreamDestination();
      const el = new Audio(); el.srcObject = dest.stream; route(el);
      try { await el.play(); } catch { /* fine: autoplay is user-started here */ }
      const chime = (at, pan) => {
        const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        for (const [f, d] of [[880, 0], [1320, 0.08]]) {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = f;
          g.gain.setValueAtTime(0, at + d); g.gain.linearRampToValueAtTime(0.18, at + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + d + 0.7);
          o.connect(g); if (p) { g.connect(p); } else g.connect(dest);
          o.start(at + d); o.stop(at + d + 0.75);
        }
        if (p) { p.pan.value = pan; p.connect(dest); }
      };
      const now = ctx.currentTime + 0.05;
      const status = $('audioOutStatus');
      const steps = [[0, -1, 'audioLeft'], [1.0, 1, 'audioRight'], [2.0, 0, 'audioBoth']];
      for (const [d, pan, label] of steps) { chime(now + d, pan); setTimeout(() => { status.textContent = t(label); status.dataset.state = label; }, d * 1000); }
      setTimeout(() => { status.textContent = t('audioOutDone'); status.dataset.state = 'done'; btn.disabled = false; ctx.close().catch(() => {}); el.srcObject = null; }, 3000);
    }

    inSel.addEventListener('change', () => { set({ inputId: inSel.value }); startMeter(); });
    outSel.addEventListener('change', () => set({ outputId: outSel.value }));
    $('audioAllow').addEventListener('click', () => startMeter());
    $('audioTestMic').addEventListener('click', testMic);
    $('audioTestOut').addEventListener('click', testOutput);
    const bind = (id, key) => { const c = $(id); c.checked = !!prefs[key]; c.addEventListener('change', () => { set({ [key]: c.checked }); if (key !== 'headphones') startMeter(); }); };
    bind('audioHeadphones', 'headphones'); bind('audioNoise', 'noiseSuppression'); bind('audioGain', 'autoGain');
    // The singing delay's fine-tune (D-184), added to the device's own estimate.
    const so = $('audioSingOffset'); const soOut = $('audioSingOffsetOut');
    if (so) {
      const show = () => { soOut.textContent = `${Number(so.value) > 0 ? '+' : ''}${so.value} ms`; };
      so.value = String(prefs.singOffsetMs || 0); show();
      so.addEventListener('input', () => { show(); set({ singOffsetMs: Number(so.value) }); });
    }
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', listDevices);
    return {
      // The meter runs only while Settings is open (the mic is released when it closes).
      open() { listDevices(); startMeter(); },
      close() { stopMeter(); },
    };
  }

  window.AudioPrefs = { get: () => ({ ...prefs }), set, constraints, follow, route, canChooseOutput, onChange: (fn) => listeners.add(fn), mountUI };
}());
