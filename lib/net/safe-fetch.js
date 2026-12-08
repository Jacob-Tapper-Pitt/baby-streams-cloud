// lib/net/safe-fetch.js — fetch a URL the host pasted, without letting it
// reach anything private (spec 7.5, 16.1).
//
// The resolved address is checked at the moment of connecting (a custom DNS
// lookup), so a hostname that resolves to a public address when checked and
// a private one when used (DNS rebinding) is still refused. Literal IP
// addresses in the URL are checked directly (Node skips DNS for them).
// Every redirect is checked again.
//
//   safeOpen(url, opts)  -> { res, url, type }  streaming (for video)
//   safeFetch(url, opts) -> { body, url, type, headers, status }  buffered, size-limited
//
// `allowPrivate` exists only so tests can use a local server; the app never
// sets it.

const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');

function ipv4ToInt(ip) { return ip.split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0; }
const V4_BLOCKS = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [ipv4ToInt(base), (0xffffffff << (32 - bits)) >>> 0]);

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, mask]) => ((n & mask) >>> 0) === base);
  }
  if (net.isIPv6(ip)) {
    const a = ip.toLowerCase();
    if (a === '::' || a === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a) || /^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (/^::ffff:/.test(a) || /^64:ff9b:/.test(a)) return true;
    const first = parseInt(a.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true;   // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true;   // fe80::/10 link local
    if ((first & 0xff00) === 0xff00) return true;   // ff00::/8 multicast
    if (a.startsWith('2001:db8')) return true;      // documentation
    return false;
  }
  return true;
}

class FetchError extends Error {
  constructor(code, message, status) { super(message || code); this.code = code; this.status = status; }
}

// `allowPrivate` may be true, or a function(ip) → true for addresses that
// are allowed even though private (tests only).
const permitter = (allowPrivate) => (typeof allowPrivate === 'function' ? allowPrivate : () => allowPrivate === true);
const blocked = (ip, allowPrivate) => isPrivateAddress(ip) && !permitter(allowPrivate)(ip);

function guardedLookup(lookupImpl, allowPrivate) {
  return (hostname, options, cb) => {
    lookupImpl(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err);
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options.family || 4 }];
      const safe = list.filter((a) => !blocked(a.address, allowPrivate));
      if (!safe.length) return cb(new FetchError('private_address', `${hostname} points to a private address`));
      if (options.all) return cb(null, safe);
      return cb(null, safe[0].address, safe[0].family);
    });
  };
}

function safeOpen(rawUrl, {
  headers = {}, timeoutMs = 15000, maxRedirects = 5, lookup = dns.lookup, method = 'GET', allowPrivate = false,
} = {}) {
  return new Promise((resolve, reject) => {
    let redirects = 0;
    const go = (urlStr) => {
      let url;
      try { url = new URL(urlStr); } catch { return reject(new FetchError('bad_url')); }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return reject(new FetchError('bad_scheme'));
      if (url.username || url.password) return reject(new FetchError('bad_url'));
      const literal = url.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(literal) && blocked(literal, allowPrivate)) return reject(new FetchError('private_address', `${literal} is a private address`));
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request(url, {
        method,
        headers: { 'User-Agent': 'Mozilla/5.0 BabyStreams', Accept: '*/*', Connection: 'close', ...headers },
        agent: false,
        lookup: guardedLookup(lookup, allowPrivate),
        timeout: timeoutMs,
      }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (++redirects > maxRedirects) return reject(new FetchError('too_many_redirects'));
          return go(new URL(res.headers.location, url).toString());
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new FetchError('http_status', `HTTP ${res.statusCode}`, res.statusCode));
        }
        const type = (res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        resolve({ res, req, url: url.toString(), type, status: res.statusCode, headers: res.headers });
      });
      req.on('timeout', () => req.destroy(new FetchError('timeout')));
      req.on('error', (err) => reject(err instanceof FetchError ? err : new FetchError(err.code === 'private_address' ? 'private_address' : 'network', err.message)));
      req.end();
    };
    go(rawUrl);
  });
}

async function safeFetch(rawUrl, opts = {}) {
  const { maxBytes = 5 * 1024 * 1024, allowTypes = null } = opts;
  const { res, req, url, type, status, headers } = await safeOpen(rawUrl, opts);
  if (allowTypes && type && !allowTypes.some((t) => (t.endsWith('/') ? type.startsWith(t) : type === t))) {
    res.resume();
    throw new FetchError('bad_type', `Unexpected content type ${type}`);
  }
  if (Number(res.headers['content-length']) > maxBytes) { res.resume(); req.destroy(); throw new FetchError('too_large'); }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    res.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > maxBytes) { failed = true; reject(new FetchError('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    res.on('end', () => { if (!failed) resolve({ status, headers, body: Buffer.concat(chunks), url, type }); });
    res.on('error', (err) => { if (!failed) reject(err); });
  });
}

// Test-only helper kept for the existing tests.
async function __withLoopbackAllowed(fn) {
  const orig = module.exports.safeFetch;
  module.exports.safeFetch = (u, o = {}) => safeFetch(u, { ...o, allowPrivate: (ip) => ip === '127.0.0.1' });
  try { return await fn(); } finally { module.exports.safeFetch = orig; }
}

module.exports = { safeFetch, safeOpen, isPrivateAddress, FetchError, __withLoopbackAllowed };
