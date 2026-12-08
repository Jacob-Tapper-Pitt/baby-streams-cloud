// lib/http/kit.js — the few HTTP building blocks the app needs, on plain
// Node req/res: a router, body readers with size limits, static files with
// revalidation, per-address rate limits and security headers.
//
// No web framework: the same routes run in the real server and in the
// end-to-end test harness (which can't install packages), so the tests
// exercise the code that actually ships.

const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

function sendJson(res, status, obj, headers = {}) {
  if (res.headersSent) { try { res.end(); } catch { /* closed */ } return; }
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { reject(new HttpError(413, 'too_large')); req.resume(); return; }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > limit) { failed = true; reject(new HttpError(413, 'too_large')); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks)); });
    req.on('error', (err) => { if (!failed) { failed = true; reject(err); } });
  });
}

async function readJson(req, limit = 32 * 1024) {
  const buf = await readRaw(req, limit);
  if (!buf.length) return {};
  try {
    const v = JSON.parse(buf.toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch { throw new HttpError(400, 'bad_json'); }
}

// The visitor's address. Requests through Cloudflare carry the real one in
// CF-Connecting-IP (set by Cloudflare's edge, which overwrites anything a
// visitor sends); local requests come straight from the socket.
function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf && cf.length < 64) return cf.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff) { const parts = xff.split(',').map((s) => s.trim()).filter(Boolean); if (parts.length) return parts[parts.length - 1]; }
  return (req.socket && req.socket.remoteAddress) || '';
}

// Fixed-window limiter per (name, address). Returns true when allowed.
class RateLimiter {
  constructor({ now = Date.now } = {}) { this.now = now; this.windows = new Map(); this.lastSweep = 0; }
  allow(name, ip, max, windowMs = 60_000) {
    const now = this.now();
    const k = `${name}|${ip}`;
    let w = this.windows.get(k);
    if (!w || now - w.start >= windowMs) { w = { start: now, count: 0 }; this.windows.set(k, w); }
    w.count++;
    if (now - this.lastSweep > 60_000) {
      this.lastSweep = now;
      for (const [key, v] of this.windows) if (now - v.start > 10 * 60_000) this.windows.delete(key);
    }
    return w.count <= max;
  }
}

class Router {
  constructor() { this.routes = []; }
  add(methods, pattern, handler, opts = {}) {
    const re = new RegExp(`^${pattern.replace(/:([a-zA-Z]+)/g, '(?<$1>[^/]+)')}$`);
    this.routes.push({ methods: [].concat(methods), re, handler, opts });
    return this;
  }
  get(p, h, o) { return this.add(['GET', 'HEAD'], p, h, o); }
  post(p, h, o) { return this.add('POST', p, h, o); }
  put(p, h, o) { return this.add('PUT', p, h, o); }
  match(method, pathname) {
    let pathOnly = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      if (!r.methods.includes(method)) { pathOnly = true; continue; }
      const params = {};
      for (const [k, v] of Object.entries(m.groups || {})) {
        try { params[k] = decodeURIComponent(v); } catch { params[k] = v; }
      }
      return { route: r, params };
    }
    return pathOnly ? { methodNotAllowed: true } : null;
  }
}

// Static files. HTML/JS/CSS/JSON revalidate on every load (cheap 304s), so
// an update reaches everyone immediately.
function createStatic(rootDir, { aliases = {}, noCache = /\.(html|js|css|json|webmanifest)$/ } = {}) {
  const root = path.resolve(rootDir);
  return function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    let rel = aliases[pathname] || pathname;
    if (rel.endsWith('/')) rel += 'index.html';
    let decoded;
    try { decoded = decodeURIComponent(rel); } catch { return false; }
    if (decoded.includes('\0')) return false;
    const file = path.resolve(root, `.${path.posix.normalize(`/${decoded}`)}`);
    if (file !== root && !file.startsWith(root + path.sep)) return false;
    let st;
    try { st = fs.statSync(file); } catch { return false; }
    if (!st.isFile()) return false;
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', ETag: etag, 'Last-Modified': st.mtime.toUTCString() };
    if (noCache.test(file)) headers['Cache-Control'] = 'no-cache';
    // Large, unchanging vendor files (JASSUB's engine and the 3.4 MB Chinese
    // font): kept for 30 days, then rechecked by ETag (D-135).
    else if (/[\\/]vendor[\\/]/.test(file)) headers['Cache-Control'] = 'public, max-age=2592000';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true; }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return true; }
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return true;
  };
}

// CSP_CONNECT_EXTRA: origins the browser may also call — the storage the owner's
// browser uploads straight to (the local stack's RustFS; in AWS the bucket's
// address is in CloudFront's response headers policy instead).
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(self), geolocation=(), microphone=(self), display-capture=(self), picture-in-picture=(self)',
  // Spec 16.2. 'wasm-unsafe-eval' is only for the ASS subtitle renderer.
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "media-src 'self' blob:", `connect-src 'self' ws: wss:${process.env.CSP_CONNECT_EXTRA ? ` ${process.env.CSP_CONNECT_EXTRA}` : ''}`, "font-src 'self' data:",
    "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'",
  ].join('; '),
};
function setSecurityHeaders(res) { for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v); }

module.exports = { HttpError, sendJson, readRaw, readJson, clientIp, RateLimiter, Router, createStatic, setSecurityHeaders, MIME, SECURITY_HEADERS };
