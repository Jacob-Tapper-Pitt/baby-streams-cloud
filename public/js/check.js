// public/js/check.js — the device check (spec 6.10). Runs in under a minute
// and reports what works on this phone to the host. It never joins the
// room, so it can't disturb a room open in another tab.
(function () {
  'use strict';
  const I18N = window.I18N;
  const t = I18N.t;
  const Compat = window.Compat;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const roomId = (params.get('room') || '').toUpperCase();
  const role = params.get('role') === 'host' ? 'host' : 'guest';
  const token = params.get('token') || '';
  const env = Compat.parse(navigator.userAgent);
  const feat = Compat.features(window);
  const items = [];
  const report = { items, env: {} };

  I18N.init(role === 'guest' ? 'zh' : 'en');
  $('langToggle').addEventListener('click', () => I18N.setLang(I18N.lang === 'en' ? 'zh' : 'en'));
  if (roomId && token) $('backLink').href = `player.html?room=${encodeURIComponent(roomId)}&role=${role}&token=${encodeURIComponent(token)}`;
  else $('noRoom').hidden = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const timeout = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error('timeout'); })]);

  function row(id) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="dot run"></span><span class="name"></span><span class="value"></span>';
    li.querySelector('.name').textContent = t(`check_${id}`);
    $('results').appendChild(li);
    return (status, value) => {
      li.querySelector('.dot').className = `dot ${status}`;
      li.querySelector('.value').textContent = value || '';
      items.push({ id, status, value: value || undefined });
    };
  }

  function deviceModel() {
    const ua = navigator.userAgent;
    const m = /;\s*([^;)]+?)\s+Build\//.exec(ua) || /HarmonyOS;\s*([A-Z0-9-]+);/.exec(ua);
    return m ? m[1] : (env.ios ? 'iPhone/iPad' : env.harmonyNext ? 'Huawei (HarmonyOS NEXT)' : '');
  }

  async function run() {
    $('runBtn').disabled = true;
    $('runBtn').textContent = t('checkRunning');
    $('results').innerHTML = '';
    items.length = 0;

    const chromium = (/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1];
    const ark = (/ArkWeb\/([\d.]+)/.exec(navigator.userAgent) || [])[1];
    const engine = ark ? `ArkWeb ${ark}` : env.xweb ? 'XWeb' : env.x5 ? 'X5' : env.ios ? 'WebKit' : chromium ? `Chromium ${chromium}` : '';
    report.env = {
      browser: env.browserName, engine, device: deviceModel(),
      os: env.harmonyNext ? `HarmonyOS NEXT ${env.harmonyVersion || ''}` : env.harmony ? `HarmonyOS (Android ${env.androidVersion || ''})` : env.ios ? `iOS ${env.iosVersion || ''}` : env.android ? `Android ${env.androidVersion || ''}` : navigator.platform,
      ua: navigator.userAgent, lang: navigator.language, screen: `${screen.width}x${screen.height}@${window.devicePixelRatio || 1}`,
      memoryGb: feat.memoryGb || '', cores: feat.cores || '', standalone: feat.standalone, inApp: !!env.inApp,
    };
    row('browser')('ok', [env.browserName, engine].filter(Boolean).join(', '));
    row('device')('ok', [report.env.device, report.env.os, feat.memoryGb ? `${feat.memoryGb} GB` : ''].filter(Boolean).join(', '));

    // Server reachability
    {
      const done = row('address');
      const times = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        try { const r = await timeout(fetch('/api/health', { cache: 'no-store' }), 5000); if (r.ok) times.push(performance.now() - t0); } catch { /* counted below */ }
      }
      times.sort((a, b) => a - b);
      const med = times.length ? Math.round(times[Math.floor(times.length / 2)]) : null;
      done(!med ? 'fail' : med < 500 ? 'ok' : med < 1500 ? 'warn' : 'fail', med ? `${med} ms (${times.length}/5)` : '—');
    }

    // Live connection + clock (no room join)
    let socket = null;
    {
      const done = row('socket');
      try {
        socket = window.io('/ws', { path: '/socket.io' });
        await timeout(new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', () => {}); }), 10000);
        await sleep(2500); // give it time to upgrade from long-polling
        const transport = socket.io && socket.io.engine && socket.io.engine.transport ? socket.io.engine.transport.name : 'websocket';
        done(transport === 'websocket' ? 'ok' : 'warn', transport);
      } catch { done('fail', '—'); }
    }
    {
      const done = row('clock');
      if (!socket || !socket.connected) done('fail', '—');
      else {
        const clock = new window.SyncCore.ClockSync({ now: () => performance.timeOrigin + performance.now() });
        for (let i = 0; i < 6; i++) {
          const t0 = clock.now();
          await new Promise((res) => socket.timeout(4000).emit('time', t0, (err, s) => { if (!err) clock.addSample(t0, s, clock.now()); res(); }));
        }
        const rtt = Math.round(clock.rtt);
        done(!clock.isReady() ? 'fail' : rtt < 600 ? 'ok' : 'warn', clock.isReady() ? `${rtt} ms` : '—');
      }
      if (socket) socket.disconnect();
    }

    // Token + sample video for the media tests
    let start = null;
    if (roomId && token) {
      try {
        const r = await fetch('/api/check/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId, role, token }) });
        start = r.ok ? await r.json() : null;
      } catch { start = null; }
    }

    // Download speed
    {
      const done = row('download');
      if (!start || !start.media) done('skip', '—');
      else {
        let mbps = null;
        for (const bytes of [1048576, 4194304]) {
          const t0 = performance.now();
          try {
            const r = await timeout(fetch(`/api/check/blob?bytes=${bytes}&t=${encodeURIComponent(start.media.token)}`, { cache: 'no-store' }), 20000);
            const buf = await r.arrayBuffer();
            mbps = (buf.byteLength * 8) / ((performance.now() - t0) / 1000) / 1e6;
            if (mbps < 2) break;
          } catch { break; }
        }
        done(mbps === null ? 'fail' : mbps >= 6 ? 'ok' : mbps >= 3 ? 'warn' : 'fail', mbps === null ? '—' : `${mbps.toFixed(1)} Mbps`);
      }
    }

    // Playback: the room's own video, muted, starting 10 s in
    const probe = $('probe');
    let tookOver = false;
    for (const ev of ['x5videoenterfullscreen', 'webkitbeginfullscreen']) probe.addEventListener(ev, () => { tookOver = true; });
    {
      const done = row('mp4');
      const doneMuted = row('mutedAutoplay');
      if (!start || !start.sample) { done('skip', '—'); doneMuted('skip', '—'); }
      else {
        const url = `/api/video/${encodeURIComponent(start.sample.videoId)}/${encodeURIComponent(start.sample.variantId)}?t=${encodeURIComponent(start.media.token)}#t=10`;
        probe.muted = true;
        probe.src = url;
        const t0 = performance.now();
        let played = false;
        try {
          await timeout(probe.play(), 12000);
          played = true;
          await timeout(new Promise((res) => {
            const startT = probe.currentTime;
            const check = () => (probe.currentTime > startT + 0.3 ? res() : setTimeout(check, 100));
            check();
          }), 12000);
          done('ok', `${Math.round(performance.now() - t0)} ms`);
          doneMuted('ok');
        } catch (e) {
          done(played ? 'fail' : 'warn', e && e.name ? e.name : 'timeout');
          doneMuted(played ? 'ok' : e && e.name === 'NotAllowedError' ? 'fail' : 'warn', e && e.name);
        }
        // Unmuted autoplay is expected to be refused on phones; the app then starts muted.
        const doneSound = row('autoplay');
        probe.pause();
        probe.muted = false;
        try { await timeout(probe.play(), 4000); doneSound('ok'); } catch (e2) { doneSound('warn', e2 && e2.name === 'NotAllowedError' ? (I18N.lang === 'zh' ? '会先静音播放' : 'starts muted') : e2 && e2.name); }
        probe.pause();
        probe.removeAttribute('src');
        probe.load();
      }
      row('inline')(tookOver ? 'warn' : 'ok', tookOver ? (I18N.lang === 'zh' ? '浏览器接管了视频' : 'browser took over the video') : '');
    }

    row('hlsNative')(feat.nativeHls ? 'ok' : 'skip', feat.nativeHls ? 'yes' : 'no');
    row('mse')(feat.mse ? 'ok' : 'warn', feat.managedMse ? 'ManagedMediaSource' : feat.mse ? 'MediaSource' : 'no');

    {
      const done = row('serviceWorker');
      let reg = null;
      try { reg = feat.serviceWorker ? await navigator.serviceWorker.getRegistration('/') : null; } catch { reg = null; }
      done(reg && reg.active ? 'ok' : feat.serviceWorker ? 'warn' : 'warn', reg && reg.active ? 'active' : feat.serviceWorker ? 'not installed yet' : 'unsupported');
    }
    {
      const done = row('storage');
      let ls = false;
      try { localStorage.setItem('bs.check', '1'); ls = localStorage.getItem('bs.check') === '1'; } catch { ls = false; }
      let persisted = null;
      try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch { persisted = null; }
      done(ls ? 'ok' : 'fail', ls ? (persisted ? 'persistent' : 'ok') : 'unavailable');
    }
    row('wakeLock')(feat.wakeLock ? 'ok' : 'warn', feat.wakeLock ? 'yes' : 'no');
    row('fullscreen')(feat.elementFullscreen ? 'ok' : 'warn', feat.elementFullscreen ? 'yes' : (I18N.lang === 'zh' ? '使用手机自带播放器' : 'uses the phone’s own player'));

    // Remember what works here for the player (spec 7.3).
    try { localStorage.setItem('bs.engineHint', JSON.stringify({ at: Date.now(), hls: Compat.preferredHlsEngine(env, feat), tookOver })); } catch { /* ignore */ }

    $('runBtn').textContent = t('checkDone');
    $('runBtn').disabled = false;
    if (roomId && token) {
      try {
        const r = await fetch('/api/check/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId, role, token, report }) });
        $('sentMsg').textContent = t(r.ok ? 'checkSent' : 'checkSendFailed');
      } catch { $('sentMsg').textContent = t('checkSendFailed'); }
      $('sentMsg').hidden = false;
      $('backLink').hidden = false;
    }
  }

  $('runBtn').addEventListener('click', run);
}());
