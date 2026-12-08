// Stand-in for the socket.io package, so the real server.js can boot in a
// sandbox that can't install packages (tests/server-boot.test.js). Only the
// surface server.js touches; the real event handling is tested through the
// end-to-end harness's own socket shim.
class Namespace {
  constructor() { this.sockets = new Map(); }
  on() {}
  to() { return { emit() {} }; }
}
class Server {
  constructor() { this.namespaces = new Map(); }
  of(name) { if (!this.namespaces.has(name)) this.namespaces.set(name, new Namespace()); return this.namespaces.get(name); }
  close() {}
}
module.exports = { Server };
