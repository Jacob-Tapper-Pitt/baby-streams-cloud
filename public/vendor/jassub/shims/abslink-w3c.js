// The worker connection for JASSUB (D-135), in the shape abslink/w3c has:
// wrap(worker) on the page gives a class whose `new` (a promise) builds the
// object inside the worker; expose(Class) in the worker serves it.
import { proxyMarker, takeTransfers, releaseProxy, finalizer } from './abslink.js';

function encodeArgs(args, callbacks) {
  return args.map((a) => {
    if (typeof a === 'function' && a[proxyMarker]) { const id = callbacks.next++; callbacks.map.set(id, a); return { __bsCb: id }; }
    return a;
  });
}

export function wrap(worker) {
  let seq = 0;
  const pending = new Map();
  const callbacks = { next: 1, map: new Map() };
  worker.addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || m.__bs !== 1) return;
    if (m.t === 'ret') {
      const p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.inst ? instance(m.inst) : m.v); else p.reject(new Error(m.e || 'worker error'));
    } else if (m.t === 'cb') {
      const fn = callbacks.map.get(m.cb);
      try { const v = fn ? await fn(...(m.args || [])) : undefined; worker.postMessage({ __bs: 1, t: 'cbret', id: m.id, ok: true, v }, v && v.buffer instanceof ArrayBuffer ? [v.buffer] : []); }
      catch (err) { worker.postMessage({ __bs: 1, t: 'cbret', id: m.id, ok: false, e: String(err && err.message || err) }); }
    }
  });
  const send = (msg, args = []) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    const encoded = encodeArgs(args, callbacks);
    worker.postMessage({ __bs: 1, id, ...msg, args: encoded }, takeTransfers(args));
  });
  function instance(inst) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return undefined; // not a promise itself
        if (prop === releaseProxy) return () => send({ t: 'release', inst });
        if (typeof prop === 'symbol') return undefined;
        return (...args) => send({ t: 'call', inst, m: prop }, args);
      },
    });
  }
  return new Proxy(function Remote() {}, { construct: (_, args) => send({ t: 'new' }, args) });
}

export function expose(Cls, scope = self) {
  const instances = new Map();
  let nextInst = 1; let cbSeq = 0;
  const cbPending = new Map();
  const decode = (args) => (args || []).map((a) => (a && typeof a === 'object' && a.__bsCb ? (...cargs) => new Promise((resolve, reject) => {
    const id = ++cbSeq; cbPending.set(id, { resolve, reject });
    scope.postMessage({ __bs: 1, t: 'cb', id, cb: a.__bsCb, args: cargs });
  }) : a));
  scope.addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || m.__bs !== 1) return;
    if (m.t === 'cbret') { const p = cbPending.get(m.id); if (p) { cbPending.delete(m.id); m.ok ? p.resolve(m.v) : p.reject(new Error(m.e)); } return; }
    const reply = (ok, v, extra = {}) => scope.postMessage({ __bs: 1, t: 'ret', id: m.id, ok, ...(ok ? { v } : { e: String(v && v.message || v) }), ...extra });
    try {
      if (m.t === 'new') {
        const obj = await new Cls(...decode(m.args)); // its constructor resolves once ready
        const inst = nextInst++; instances.set(inst, obj);
        reply(true, undefined, { inst });
      } else if (m.t === 'call') {
        const obj = instances.get(m.inst);
        if (!obj || typeof obj[m.m] !== 'function') throw new Error(`no method ${m.m}`);
        const v = await obj[m.m](...decode(m.args));
        reply(true, v === undefined || typeof v === 'function' ? undefined : v);
      } else if (m.t === 'release') {
        const obj = instances.get(m.inst);
        instances.delete(m.inst);
        if (obj && typeof obj[finalizer] === 'function') await obj[finalizer]();
        reply(true);
      }
    } catch (err) { reply(false, err); }
  });
}
