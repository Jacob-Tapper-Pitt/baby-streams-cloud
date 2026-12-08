// Socket handlers driven directly (no browser): what the guest may see.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { RoomStore } = require('../lib/rooms');
const { Library } = require('../lib/library');
const { MemoryCatalog } = require('../lib/catalog');
const { History, Watchlist, HiddenTitles } = require('../lib/history');
const { attachRealtime } = require('../lib/realtime');

const quiet = { log() {}, warn() {}, error() {} };
function world() {
  const handlers = [];
  const nsp = { sockets: new Map(), on: (ev, fn) => { if (ev === 'connection') handlers.push(fn); }, to: () => ({ emit() {} }) };
  const catalog = new MemoryCatalog(['movie-a', 'movie-b'].map((id) => ({ id, tenantId: 't1', title: id, hls: `/media/t1/${id}/master.m3u8` })));
  const rooms = new RoomStore({ log: quiet });
  const deps = { rooms, library: new Library({ catalog, log: quiet }), history: new History(), watchlist: new Watchlist(), hidden: new HiddenTitles(), playerUrl: () => '', publicOrigin: () => '', signer: null, reports: null, safetyBroadcastMs: 60_000 };
  attachRealtime(nsp, deps);
  const connect = () => {
    const on = {};
    const sock = { id: crypto.randomBytes(4).toString('hex'), handshake: { headers: {} }, on: (ev, fn) => { on[ev] = fn; }, emit() {}, join() {}, leave() {}, to: () => ({ emit() {} }), disconnect() {} };
    nsp.sockets.set(sock.id, sock);
    handlers.forEach((h) => h(sock));
    const call = (ev, msg) => new Promise((r) => on[ev](msg, r));
    return { call };
  };
  return { ...deps, connect };
}

test('the guest can open only titles it may see; hidden ones never', async () => {
  const w = world();
  const room = w.rooms.create('movie-a', { tenantId: 't1' });
  const host = w.connect(); const guest = w.connect();
  assert.ok((await host.call('join', { roomId: room.id, role: 'host', token: room.hostToken })).ok);
  assert.ok((await guest.call('join', { roomId: room.id, role: 'guest', token: room.guestToken })).ok);
  assert.ok((await guest.call('title:info', { titleKey: 'movie-a' })).ok, 'what is playing');
  assert.equal((await guest.call('title:info', { titleKey: 'movie-b' })).error, 'not_allowed', 'not watched together, browsing off');
  assert.ok((await host.call('title:info', { titleKey: 'movie-b' })).ok, 'the host sees everything');
  // Browsing allowed: visible — until hidden.
  await host.call('settings', { guestBrowsesLibrary: true });
  assert.ok((await guest.call('title:info', { titleKey: 'movie-b' })).ok);
  assert.ok((await host.call('title:hide', { titleKey: 'movie-b', hidden: true })).ok);
  assert.equal((await guest.call('title:info', { titleKey: 'movie-b' })).error, 'not_allowed');
  const lib = await guest.call('library', {});
  assert.deepEqual(lib.items.map((i) => i.id), ['movie-a'], 'hidden titles are left out of the guest’s library');
  const hostLib = await host.call('library', {});
  assert.equal(hostLib.items.find((i) => i.id === 'movie-b').hidden, true, 'the host sees them marked');
  assert.equal((await guest.call('title:hide', { titleKey: 'movie-a', hidden: true })).error, 'not_allowed', 'only the host hides');
});
