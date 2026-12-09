// public/js/call.js — the screen share's direct connection (D-113): the host's
// shared screen reaches the guest over WebRTC, well under a second behind
// (the HLS chunks through the server are the fallback). Signalling goes over
// the room's socket ('rtc' messages, relayed by the server to the other
// person only). Voice and video calls were removed from this edition; the
// module keeps its name and the screen share's interface.
(function () {
  'use strict';

  function create(o) {
    const { socket, role } = o;
    const other = role === 'host' ? 'guest' : 'host';
    let iceServers = null;
    async function ice() {
      if (iceServers) return iceServers;
      try {
        const r = await fetch('/api/rtc/ice', { headers: { 'X-Room-Id': o.roomId, 'X-Role': role, 'X-Token': o.token } });
        const d = await r.json();
        iceServers = d.ok ? d.iceServers : [];
      } catch { iceServers = []; }
      return iceServers;
    }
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

    return {
      startScreen, stopScreen: () => stopScreen(true),
      screenState: () => (spc ? spc.connectionState : 'none'),
      // (no calls in this edition: these stay for the room's existing calls into the module)
      peerLeft() {}, live: () => false, state: () => 'idle', end() {}, holdMic: () => false, quietRemote() {},
    };
  }
  window.CallUI = { create };
}());
