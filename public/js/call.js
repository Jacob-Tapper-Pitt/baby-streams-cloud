// public/js/call.js — talk while watching (D-111): a WebRTC voice call,
// camera optional, between the two people in a room. Signalling goes over
// the room's socket ('rtc' messages, relayed by the server to the other
// person only); media goes directly between the browsers, or through a TURN
// relay when one is set up (often needed on mobile networks in China).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function create(o) {
    let userMuted = false; let micHeld = false; // D-185
    const { socket, role, t, osd, nameOf } = o;
    const other = role === 'host' ? 'guest' : 'host';
    const els = { bar: $('callBar'), btn: $('callBtn'), video: $('callVideoBtn'), mic: $('callMicBtn'), cam: $('callCamBtn'), hang: $('callHangBtn'), status: $('callStatus'),
      incoming: $('callIncoming'), inText: $('callIncomingText'), answer: $('callAnswer'), answerVideo: $('callAnswerVideo'), decline: $('callDecline'),
      remoteAudio: $('callRemoteAudio'), remoteVideo: $('callRemoteVideo'), selfVideo: $('callSelfVideo'), videos: $('callVideos') };
    if (window.AudioPrefs) { window.AudioPrefs.follow(els.remoteAudio); window.AudioPrefs.follow(els.remoteVideo); } // the chosen output
    let state = 'idle'; // idle | calling | ringing | connecting | live
    let peerMuted = false;
    // The film steps back only while your own microphone is on: the echo is
    // your film's sound going into your mic. Muted, nothing can echo, so the
    // film is back at full volume (asked by the host) (D-128).
    function duck() {
      const tr = local && local.getAudioTracks()[0];
      const micOn = !!(tr && tr.enabled && tr.readyState === 'live');
      if (o.onDuck) o.onDuck((state === 'live' || state === 'connecting') && micOn);
    }
    let pc = null; let local = null; let remote = null; let pendingIce = []; let ringTimer = null; let startedAt = 0; let timer = null; let iceServers = null;

    function setState(s, text) {
      state = s;
      els.bar.dataset.state = s;
      const inCall = s === 'calling' || s === 'connecting' || s === 'live';
      // The round call buttons stay in the info row; in a call they show
      // it's on (the strip below has the controls) (D-125).
      els.btn.classList.toggle('active', inCall); els.video.classList.toggle('active', inCall);
      els.btn.disabled = inCall; els.video.disabled = inCall;
      els.mic.hidden = !inCall; els.cam.hidden = !inCall; els.hang.hidden = !inCall;
      els.status.textContent = text || '';
      els.incoming.hidden = s !== 'ringing';
      const hint = $('callHint');
      if (hint) hint.hidden = !inCall;
      duck();
      if (o.onActive) o.onActive(s === 'live' || s === 'connecting');
    }
    async function ice() {
      if (iceServers) return iceServers;
      try {
        const r = await fetch('/api/rtc/ice', { headers: { 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token } });
        const d = await r.json();
        iceServers = d.ok ? d.iceServers : [];
      } catch { iceServers = []; }
      return iceServers;
    }
    async function getMedia(video) {
      return navigator.mediaDevices.getUserMedia({
        // The chosen microphone and its settings (Audio settings, D-156).
        audio: window.AudioPrefs ? window.AudioPrefs.constraints('call') : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: video ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } : false,
      });
    }
    function showVideos() {
      const rv = remote && remote.getVideoTracks().some((tr) => tr.readyState === 'live');
      const lv = local && local.getVideoTracks().some((tr) => tr.enabled);
      els.remoteVideo.hidden = !rv;
      els.selfVideo.hidden = !lv;
      els.videos.hidden = !rv && !lv;
      if (lv) els.selfVideo.srcObject = local;
      els.cam.classList.toggle('active', !!lv);
      // Your own picture as in a mirror (what everyone expects), unless you
      // flipped it; the other person's always as their camera sees them.
      els.selfVideo.classList.toggle('mirrored', o.prefs ? o.prefs.get('callMirror', true) !== false : true);
      $('callRemoteName').textContent = nameOf(other);
      $('callSelfName').textContent = t('you');
    }
    async function makePc() {
      pc = new RTCPeerConnection({ iceServers: await ice() });
      remote = new MediaStream();
      els.remoteAudio.srcObject = remote;
      els.remoteVideo.srcObject = remote;
      pc.ontrack = (e) => { remote.addTrack(e.track); e.track.onended = showVideos; e.track.onunmute = showVideos; els.remoteAudio.play().catch(() => {}); showVideos(); };
      pc.onicecandidate = (e) => { if (e.candidate) socket.emit('rtc', { type: 'ice', candidate: e.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => {
        if (!pc) return;
        if (pc.connectionState === 'connected' && state !== 'live') {
          startedAt = Date.now();
          setState('live', t('callLive', '0:00'));
          speakingMeter();
          clearInterval(timer);
          timer = setInterval(() => { const s = Math.floor((Date.now() - startedAt) / 1000); els.status.textContent = t('callLive', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }, 1000);
        } else if (pc.connectionState === 'failed') {
          end({ notify: true, message: t('callFailed') });
        }
      };
      for (const tr of local.getTracks()) pc.addTrack(tr, local);
    }
    async function flushIce() { for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {}); }

    async function start(video) {
      if (state !== 'idle') return;
      if (!o.peerHere()) return osd(t('callNobody', nameOf(other)));
      try { local = await getMedia(video); } catch { return osd(t('callNoMic')); }
      setState('calling', t('callCalling', nameOf(other)));
      showVideos();
      socket.emit('rtc', { type: 'ring', video });
      ringTimer = setTimeout(() => { if (state === 'calling') end({ notify: true, message: t('callNoAnswer', nameOf(other)) }); }, 45000);
    }
    async function answer(video) {
      if (state !== 'ringing') return;
      try { local = await getMedia(video); } catch { socket.emit('rtc', { type: 'decline' }); setState('idle'); return osd(t('callNoMic')); }
      setState('connecting', t('callConnecting'));
      await makePc();
      showVideos();
      socket.emit('rtc', { type: 'accept' });
    }
    function end({ notify = true, message = '' } = {}) {
      if (notify && state !== 'idle') socket.emit('rtc', { type: 'hangup' });
      clearTimeout(ringTimer); clearInterval(timer);
      stopMeter();
      if (pc) { try { pc.close(); } catch { /* closed */ } }
      pc = null;
      peerMuted = false;
      $('callRemoteTile').classList.remove('peer-muted');
      if (local) local.getTracks().forEach((tr) => tr.stop());
      local = null; remote = null; pendingIce = [];
      els.remoteAudio.srcObject = null; els.remoteVideo.srcObject = null; els.selfVideo.srcObject = null;
      showVideos();
      setState('idle');
      if (message) osd(message);
    }
    async function renegotiate() {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('rtc', { type: 'offer', sdp: offer.sdp });
    }

    socket.on('rtc', async (m) => {
      if (!m || m.from !== other) return;
      try {
        if (m.type === 'ring') {
          if (state !== 'idle') return socket.emit('rtc', { type: 'decline' });
          setState('ringing');
          els.inText.textContent = t(m.video ? 'callIncomingVideo' : 'callIncoming', nameOf(other));
          if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        } else if (m.type === 'accept' && state === 'calling') {
          clearTimeout(ringTimer);
          setState('connecting', t('callConnecting'));
          await makePc();
          await renegotiate();
        } else if (m.type === 'offer' && pc) {
          await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
          await flushIce();
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          socket.emit('rtc', { type: 'answer', sdp: ans.sdp });
        } else if (m.type === 'answer' && pc) {
          await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
          await flushIce();
        } else if (m.type === 'ice') {
          if (pc && pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(() => {});
          else pendingIce.push(m.candidate);
        } else if (m.type === 'media') {
          // The other person muted or unmuted: shown on their picture.
          peerMuted = m.mic === false;
          $('callRemoteTile').classList.toggle('peer-muted', peerMuted);
          $('callRemoteName').textContent = peerMuted ? `${nameOf(other)} · ${t('callMutedTag')}` : nameOf(other);
          if (state === 'live') els.status.dataset.peerMuted = String(peerMuted);
        } else if (m.type === 'decline' && state === 'calling') {
          end({ notify: false, message: t('callDeclined', nameOf(other)) });
        } else if (m.type === 'hangup') {
          end({ notify: false, message: state === 'ringing' ? t('callMissed', nameOf(other)) : t('callEnded') });
        }
      } catch { end({ notify: true, message: t('callFailed') }); }
    });

    // Collapse the strip to one line (remembered).
    const collapse = $('callCollapse');
    const setCollapsed = (on) => { els.bar.classList.toggle('collapsed', on); collapse.setAttribute('aria-expanded', String(!on)); };
    setCollapsed(o.prefs ? o.prefs.get('callCollapsed', false) === true : false);
    collapse.addEventListener('click', () => { const on = !els.bar.classList.contains('collapsed'); setCollapsed(on); if (o.prefs) o.prefs.set('callCollapsed', on); });
    // Tap your own picture's button to flip it.
    $('callFlip').addEventListener('click', () => { if (o.prefs) o.prefs.set('callMirror', !(o.prefs.get('callMirror', true) !== false)); showVideos(); });
    // Who's speaking: an accent outline on their picture.
    let meter = null;
    function speakingMeter() {
      if (meter || !window.AudioContext || !remote || !local) return;
      try {
        const ac = new AudioContext();
        const make = (stream, tile) => { const src = ac.createMediaStreamSource(stream); const an = ac.createAnalyser(); an.fftSize = 512; src.connect(an); return { an, tile, buf: new Uint8Array(an.fftSize) }; };
        const parts = [make(remote, $('callRemoteTile')), make(local, $('callSelfTile'))];
        const tick = () => {
          if (!meter) return;
          for (const p of parts) { p.an.getByteTimeDomainData(p.buf); let m = 0; for (const v of p.buf) m = Math.max(m, Math.abs(v - 128)); p.tile.classList.toggle('speaking', m > 18); }
          meter.t = setTimeout(tick, 150);
        };
        meter = { ac, t: null };
        tick();
      } catch { meter = null; }
    }
    function stopMeter() { if (meter) { clearTimeout(meter.t); try { meter.ac.close(); } catch { /* closed */ } meter = null; } document.querySelectorAll('.call-tile.speaking').forEach((e) => e.classList.remove('speaking')); }

    els.btn.addEventListener('click', () => start(false));
    els.video.addEventListener('click', () => start(true));
    els.answer.addEventListener('click', () => answer(false));
    els.answerVideo.addEventListener('click', () => answer(true));
    els.decline.addEventListener('click', () => { socket.emit('rtc', { type: 'decline' }); setState('idle'); });
    els.hang.addEventListener('click', () => end({ notify: true }));
    els.mic.addEventListener('click', () => {
      const tr = local && local.getAudioTracks()[0];
      if (!tr) return;
      if (micHeld) return osd(t('callMicHeld')); // held while the other sings without headphones (D-185)
      tr.enabled = !tr.enabled;
      userMuted = !tr.enabled;
      els.mic.classList.toggle('muted', !tr.enabled);
      els.mic.setAttribute('aria-pressed', String(!tr.enabled));
      socket.emit('rtc', { type: 'media', mic: tr.enabled, video: !!(local.getVideoTracks()[0] && local.getVideoTracks()[0].enabled) });
      duck();
    });
    els.cam.addEventListener('click', async () => {
      if (!local || !pc) return;
      const v = local.getVideoTracks()[0];
      if (v) { v.enabled = !v.enabled; return showVideos(); }
      try {
        const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } });
        const tr = cam.getVideoTracks()[0];
        local.addTrack(tr);
        pc.addTrack(tr, local);
        showVideos();
        await renegotiate();
      } catch { osd(t('callNoCam')); }
    });
    // ---- The screen share's own direct connection (D-113) ------------------
    // The host sends; the guest only receives (no microphone, no ringing).
    let spc = null; let spending = [];
    async function screenPc() {
      const p = new RTCPeerConnection({ iceServers: await ice() });
      p.onicecandidate = (e) => { if (e.candidate) socket.emit('rtc', { type: 'sc-ice', candidate: e.candidate.toJSON() }); };
      return p;
    }
    async function startScreen(stream, preset) {
      stopScreen(false);
      spc = await screenPc();
      for (const tr of stream.getTracks()) {
        if (tr.kind === 'video') tr.contentHint = preset === 'text' ? 'detail' : 'motion';
        const sender = spc.addTrack(tr, stream);
        if (tr.kind === 'video') {
          const prm = sender.getParameters();
          prm.encodings = prm.encodings && prm.encodings.length ? prm.encodings : [{}];
          prm.encodings[0].maxBitrate = preset === 'light' ? 2_500_000 : 8_000_000;
          prm.degradationPreference = preset === 'text' ? 'maintain-resolution' : 'maintain-framerate';
          sender.setParameters(prm).catch(() => {});
        }
      }
      const offer = await spc.createOffer();
      await spc.setLocalDescription(offer);
      socket.emit('rtc', { type: 'sc-offer', sdp: offer.sdp });
    }
    function stopScreen(notify = true) {
      if (spc) { try { spc.close(); } catch { /* closed */ } spc = null; }
      spending = [];
      if (notify) socket.emit('rtc', { type: 'sc-stop' });
      if (o.onScreen) o.onScreen(null);
    }
    socket.on('rtc', async (m) => {
      if (!m || m.from !== other) return;
      try {
        if (m.type === 'sc-offer') {
          if (spc) { try { spc.close(); } catch { /* closed */ } }
          spc = await screenPc();
          const shown = new MediaStream();
          spc.ontrack = (e) => { shown.addTrack(e.track); if (o.onScreen) o.onScreen(shown); };
          spc.onconnectionstatechange = () => { if (spc && spc.connectionState === 'failed' && o.onScreen) o.onScreen(null, 'failed'); };
          await spc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
          for (const c of spending.splice(0)) await spc.addIceCandidate(c).catch(() => {});
          const ans = await spc.createAnswer();
          await spc.setLocalDescription(ans);
          socket.emit('rtc', { type: 'sc-answer', sdp: ans.sdp });
        } else if (m.type === 'sc-answer' && spc) {
          await spc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
          for (const c of spending.splice(0)) await spc.addIceCandidate(c).catch(() => {});
        } else if (m.type === 'sc-ice') {
          if (spc && spc.remoteDescription) await spc.addIceCandidate(m.candidate).catch(() => {});
          else spending.push(m.candidate);
        } else if (m.type === 'sc-stop') {
          stopScreen(false);
        }
      } catch { if (o.onScreen) o.onScreen(null, 'failed'); }
    });

    setState('idle');
    return {
      // Karaoke without headphones (D-185): the mic held for a take (the
      // person's own Mute still wins after), the other person quieted.
      holdMic(on) {
        micHeld = !!on;
        const tr = local && local.getAudioTracks()[0];
        if (!tr) return false;
        tr.enabled = on ? false : !userMuted;
        els.mic.classList.toggle('held', !!on);
        socket.emit('rtc', { type: 'media', mic: tr.enabled, video: !!(local.getVideoTracks()[0] && local.getVideoTracks()[0].enabled) });
        duck();
        return true;
      },
      quietRemote(on) { els.remoteAudio.muted = !!on; },
      live: () => state === 'live',
      startScreen, stopScreen: () => stopScreen(true),
      screenState: () => (spc ? spc.connectionState : 'none'),
      // The other person left the room: the call ends.
      peerLeft() { if (state !== 'idle') end({ notify: false, message: t('callEnded') }); },
      state: () => state,
      end: () => end({ notify: true }),
    };
  }
  window.CallUI = { create };
}());
