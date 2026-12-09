// public/js/uploads.js — Add videos on the start page (RFC 0001): each video
// goes straight from this browser to S3 in 16 MB parts, three at a time
// (never through the server); a dropped connection retries by itself; a file
// chosen again carries on from the parts S3 already has, even after a reload.
// When S3 has it all, the upload pipeline converts it, and it appears in the
// library. Subtitle files chosen with videos are added to the video of the
// same name.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const panel = $('uploadPanel');
  if (!panel) return;
  const Auth = window.BSAuth;
  const api = async (method, path, body) => {
    const r = await Auth.fetch(path, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    return { status: r.status, ok: r.ok && d.ok !== false, data: d };
  };
  const mb = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, n / 1024 ** 2).toFixed(n >= 100 * 1024 ** 2 ? 0 : 1)} MB`);
  const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 90 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`);
  const VIDEO = /\.(mp4|m4v|mkv|mov|avi|webm|ts|m2ts|mts|mpg|mpeg)$/i;
  const SUBS = /\.(srt|ass|ssa|vtt)$/i;
  const base = (name) => name.replace(/\.[^.]+$/, '').replace(/\.(en|eng|zh|chi|chs|cht|sc|tc)$/i, '').toLowerCase();
  const ERRORS = {
    not_video: 'Not a video this can convert (mp4, mkv, mov, avi, webm, ts…).',
    too_large: 'Too large for one upload.',
    bad_size: 'This file is empty.',
    uploads_unavailable: 'Uploads aren’t set up on this server.',
    missing_parts: 'Some parts didn’t arrive. Choose the file again to carry on.',
  };
  let partial = [];
  const queue = [];
  let busy = false;
  let wake = null;

  async function load() {
    if (!Auth.signedIn()) { panel.hidden = true; return; }
    let r;
    try { r = await api('GET', '/api/uploads'); } catch { return; }
    if (r.status === 401) { panel.hidden = true; return; }
    panel.hidden = false;
    $('dropZone').classList.toggle('off', r.status === 503);
    $('dropSub').textContent = r.status === 503 ? ERRORS.uploads_unavailable : 'Videos and their subtitle files go straight to your space’s storage.';
    partial = r.ok ? r.data.uploads || [] : [];
    renderPartial();
  }

  // Unfinished uploads from before: choose the same file to carry on.
  function renderPartial() {
    for (const el of [...$('uploadList').querySelectorAll('.up-partial')]) el.remove();
    for (const p of partial) {
      if (queue.some((q) => q.id === p.id)) continue;
      const li = row(p.fileName, p.size);
      li.classList.add('up-partial');
      setStatus(li, 'Not finished. Choose this file again to carry on.');
      li.querySelector('.up-cancel').onclick = async () => { await api('POST', `/api/uploads/${p.id}/abort`, {}).catch(() => {}); li.remove(); };
      $('uploadList').appendChild(li);
    }
  }

  function row(name, size) {
    const li = document.createElement('li');
    li.className = 'up-item';
    li.innerHTML = '<div class="up-head"><span class="up-name"></span><span class="up-size"></span><button type="button" class="icon-btn small up-cancel" aria-label="Cancel" title="Cancel">✕</button></div><div class="up-bar"><span></span></div><p class="up-status"></p>';
    li.querySelector('.up-name').textContent = name;
    li.querySelector('.up-size').textContent = mb(size);
    return li;
  }
  const setBar = (li, f) => { li.querySelector('.up-bar span').style.width = `${Math.min(100, Math.max(0, f * 100)).toFixed(1)}%`; };
  const setStatus = (li, text, kind = '') => { const p = li.querySelector('.up-status'); p.textContent = text; p.dataset.kind = kind; };

  function add(files) {
    const videos = files.filter((f) => VIDEO.test(f.name));
    const subs = files.filter((f) => SUBS.test(f.name));
    for (const f of files.filter((x) => !VIDEO.test(x.name) && !SUBS.test(x.name))) { const li = row(f.name, f.size); setStatus(li, ERRORS.not_video, 'error'); $('uploadList').prepend(li); }
    for (const file of videos) {
      const li = row(file.name, file.size);
      const item = { file, li, cancelled: false, id: null, subs: subs.filter((s) => base(s.name) === base(file.name) || base(s.name).startsWith(base(file.name))) };
      li.querySelector('.up-cancel').onclick = async () => {
        item.cancelled = true;
        if (item.id) await api('POST', `/api/uploads/${item.id}/abort`, {}).catch(() => {});
        li.remove();
      };
      setStatus(li, 'Waiting…');
      $('uploadList').prepend(li);
      queue.push(item);
    }
    const lonely = subs.filter((s) => !videos.some((v) => base(s.name) === base(v.name) || base(s.name).startsWith(base(v.name))));
    for (const s of lonely) { const li = row(s.name, s.size); setStatus(li, 'A subtitle file on its own: add it from its video’s page.', 'warn'); $('uploadList').prepend(li); }
    pump();
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try { wake = navigator.wakeLock ? await navigator.wakeLock.request('screen').catch(() => null) : null; } catch { wake = null; }
    while (queue.length) {
      const item = queue.shift();
      if (!item.cancelled) await send(item).catch(() => setStatus(item.li, 'The upload stopped. Choose the file again to carry on.', 'error'));
    }
    busy = false;
    if (wake) { wake.release().catch(() => {}); wake = null; }
    load();
  }

  // One part to S3, retried with a growing wait; its ETag (S3's receipt) back.
  async function putPart(url, blob, item) {
    for (let failures = 0; !item.cancelled; failures++) {
      try {
        const r = await fetch(url, { method: 'PUT', body: blob });
        if (r.ok) return r.headers.get('ETag') || 'sent'; // the server asks S3 for the real list at the end
        if (r.status === 403 && failures >= 1) return null; // the address expired: ask for a new one
      } catch { /* the connection dropped */ }
      const wait = [1, 2, 5, 10][failures] || 15;
      setStatus(item.li, `Connection lost, retrying in ${wait} s…`, 'warn');
      await new Promise((res) => setTimeout(res, wait * 1000));
    }
    return null;
  }

  // Does this browser play the file as it is? Then it needn't be converted:
  // it is stored where it plays and is ready the moment it's uploaded. An MP4
  // must also be H.264 with AAC or MP3 sound (what every phone plays), not
  // HEVC or AC-3 (a Mac may play those; the other person's phone may not).
  async function playsAsIs(file) {
    if (!/\.(mp4|m4v|mov|webm)$/i.test(file.name)) return null;
    if (!/\.webm$/i.test(file.name)) {
      const head = new Uint8Array(await file.slice(0, 4 * 1024 * 1024).arrayBuffer());
      const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 4 * 1024 * 1024)).arrayBuffer());
      const has = (tag) => { const t = [...tag].map((c) => c.charCodeAt(0)); const scan = (b) => { for (let i = 0; i + 3 < b.length; i++) if (b[i] === t[0] && b[i + 1] === t[1] && b[i + 2] === t[2] && b[i + 3] === t[3]) return true; return false; }; return scan(head) || scan(tail); };
      if (!has('avc1') || has('hvc1') || has('hev1') || has('ac-3') || has('ec-3')) return null;
    }
    return new Promise((resolve) => {
      const v = document.createElement('video'); v.preload = 'auto'; v.muted = true;
      const url = URL.createObjectURL(file); let done = false;
      const finish = (r) => { if (done) return; done = true; v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(r); };
      v.onloadeddata = () => finish(v.videoWidth > 0 ? { durationSeconds: Number.isFinite(v.duration) ? v.duration : null, height: v.videoHeight } : null);
      v.onerror = () => finish(null);
      setTimeout(() => finish(null), 10000);
      v.src = url;
    });
  }

  async function send(item) {
    const { file, li } = item;
    // The same file unfinished from before: carry on with what S3 has.
    const old = partial.find((p) => p.fileName === file.name && p.size === file.size);
    let id; let partSize; let partCount; const done = new Map();
    if (old) {
      const st = await api('GET', `/api/uploads/${old.id}`);
      if (st.ok && st.data.state === 'uploading') {
        ({ partSize, partCount } = st.data); id = old.id;
        for (const p of st.data.done || []) done.set(p.n, p.etag);
        const row0 = [...$('uploadList').querySelectorAll('.up-partial')].find((x) => x.querySelector('.up-name').textContent === file.name);
        if (row0) row0.remove();
      }
    }
    if (!id) {
      const folder = (file.webkitRelativePath || '').split('/').slice(0, -1).join('/');
      setStatus(li, 'Checking the file…');
      const plays = await playsAsIs(file).catch(() => null);
      item.direct = !!plays;
      const r = await api('POST', '/api/uploads', { fileName: file.name, size: file.size, contentType: file.type || '', folder, direct: !!plays, durationSeconds: plays && plays.durationSeconds, height: plays && plays.height });
      if (!r.ok) { setStatus(li, ERRORS[r.data.error] || 'Couldn’t start this upload.', 'error'); return; }
      ({ id, partSize, partCount } = r.data);
    }
    item.id = id;
    const sent = () => [...done.keys()].reduce((n, k) => n + Math.min(partSize, file.size - (k - 1) * partSize), 0);
    if (done.size) setStatus(li, `Carrying on from ${Math.round((sent() / file.size) * 100)}%…`);
    setBar(li, sent() / file.size);
    const samples = [[performance.now(), sent()]];
    const todo = []; for (let n = 1; n <= partCount; n++) if (!done.has(n)) todo.push(n);
    let urls = {};
    const urlFor = async (n) => {
      if (!urls[n]) {
        const ask = todo.filter((k) => !done.has(k) && !urls[k]).slice(0, 20);
        if (!ask.includes(n)) ask.unshift(n);
        const r = await api('POST', `/api/uploads/${id}/parts`, { numbers: ask.slice(0, 20) });
        if (!r.ok) throw new Error(r.data.error || 'no part addresses');
        urls = { ...urls, ...r.data.urls };
      }
      return urls[n];
    };
    let next = 0;
    const lane = async () => {
      while (!item.cancelled && next < todo.length) {
        const n = todo[next++];
        const blob = file.slice((n - 1) * partSize, Math.min(file.size, n * partSize));
        let etag = await putPart(await urlFor(n), blob, item);
        if (!etag && !item.cancelled) { delete urls[n]; etag = await putPart(await urlFor(n), blob, item); }
        if (!etag) throw new Error('part failed');
        done.set(n, etag);
        const now = performance.now(); const bytes = sent();
        samples.push([now, bytes]); while (samples.length > 2 && now - samples[0][0] > 10000) samples.shift();
        const speed = (samples[samples.length - 1][1] - samples[0][1]) / Math.max(0.001, (samples[samples.length - 1][0] - samples[0][0]) / 1000);
        setBar(li, bytes / file.size);
        setStatus(li, `${Math.round((bytes / file.size) * 100)}%${speed > 0 ? `, ${mb(speed)}/s, about ${dur((file.size - bytes) / speed)} left` : ''}`);
      }
    };
    await Promise.all([lane(), lane(), lane()]);
    if (item.cancelled) return;
    const fin = await api('POST', `/api/uploads/${id}/complete`, {});
    if (!fin.ok) { setStatus(li, ERRORS[fin.data.error] || 'The upload stopped. Choose the file again to carry on.', 'error'); return; }
    // Its subtitle files, onto the new title.
    let subsOk = 0;
    for (const s of item.subs) {
      try {
        const r = await Auth.fetch(`/api/titles/${encodeURIComponent(id)}/subtitles/file`, { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(s.name) }, body: s });
        if ((await r.json()).ok) subsOk++;
      } catch { /* said below */ }
    }
    li.classList.add('done');
    setBar(li, 1);
    const withSubs = item.subs.length ? ` with ${subsOk} of ${item.subs.length} subtitle file${item.subs.length === 1 ? '' : 's'}` : '';
    setStatus(li, fin.data.state === 'ready'
      ? `Uploaded${withSubs}. Ready to watch in your library.`
      : `Uploaded${withSubs}. This file needs converting so every phone can play it; the library shows how far along it is.`, 'ok');
    li.querySelector('.up-cancel').remove();
  }

  const zone = $('dropZone');
  const input = $('uploadInput');
  input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  for (const ev of ['dragenter', 'dragover']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) zone.addEventListener(ev, () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); add([...(e.dataTransfer && e.dataTransfer.files) || []]); });
  // Leaving mid-upload: it can carry on later, but ask first.
  window.addEventListener('beforeunload', (e) => { if (busy) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('bs:signed-in', load);
  load();
}());
