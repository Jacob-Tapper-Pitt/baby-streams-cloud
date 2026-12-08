// A small stand-in for abslink (D-135): just what JASSUB uses. Both sides
// (the page and JASSUB's worker) use this file, so the protocol is ours.
export const releaseProxy = Symbol.for('bs.abslink.release');
export const finalizer = Symbol.for('bs.abslink.finalizer');
export const proxyMarker = Symbol.for('bs.abslink.proxy');
const transfers = new WeakMap();
// A callback the other side may call (it gets a function that calls back here).
export function proxy(fn) { fn[proxyMarker] = true; return fn; }
// Objects to move, not copy (the OffscreenCanvas).
export function transfer(obj, list) { transfers.set(obj, list); return obj; }
export function takeTransfers(args) { const out = []; for (const a of args) { if (a && typeof a === 'object' && transfers.has(a)) out.push(...transfers.get(a)); } return out; }
