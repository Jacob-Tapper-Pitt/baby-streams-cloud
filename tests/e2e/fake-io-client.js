// Browser stand-in for the socket.io client, used only by the end-to-end
// harness (socket.io itself isn't installable in the test sandbox). Speaks
// a tiny JSON protocol over a raw WebSocket and implements just the client
// API the player uses: on, emit (with acks), timeout().emit, connected,
// connect, disconnect, io.reconnection.
(function () {
  function io() {
    const s = { connected: false, _h: {}, _acks: {}, _n: 0, _reconnect: true, _manual: false };
    s.io = { reconnection(v) { s._reconnect = v; }, on() {} };
    s.on = (ev, fn) => { (s._h[ev] = s._h[ev] || []).push(fn); return s; };
    const fire = (ev, ...args) => (s._h[ev] || []).forEach((f) => f(...args));
    function open() {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/fake-ws`);
      s._ws = ws;
      ws.onopen = () => { s.connected = true; fire('connect'); };
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.t === 'e') fire(msg.ev, ...msg.args);
        else if (msg.t === 'a') { const cb = s._acks[msg.id]; delete s._acks[msg.id]; if (cb) cb(...msg.args); }
      };
      ws.onclose = () => {
        const was = s.connected;
        s.connected = false;
        if (was) fire('disconnect', 'transport close');
        else fire('connect_error', new Error('connection failed'));
        if (s._reconnect && !s._manual) setTimeout(open, 800);
      };
    }
    s.emit = (ev, ...args) => {
      let ack = null;
      if (typeof args[args.length - 1] === 'function') ack = args.pop();
      const msg = { t: 'e', ev, args };
      if (ack) { const id = ++s._n; s._acks[id] = ack; msg.ack = id; }
      if (s.connected) s._ws.send(JSON.stringify(msg));
      return s;
    };
    s.timeout = (ms) => ({
      emit(ev, ...args) {
        const cb = args.pop();
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; cb(new Error('timeout')); } }, ms);
        s.emit(ev, ...args, (...r) => { if (done) return; done = true; clearTimeout(timer); cb(null, ...r); });
        return s;
      },
    });
    s.disconnect = () => { s._manual = true; if (s._ws) s._ws.close(); return s; };
    s.connect = () => { s._manual = false; if (!s.connected) open(); return s; };
    // test hook: simulate a dropped connection that recovers by itself
    s._drop = () => { if (s._ws) s._ws.close(); };
    window.__socket = s;
    open();
    return s;
  }
  window.io = io;
}());
