// lib/signing.js — signed, expiring media URLs (spec 16.3).
//
// A media URL carries `t=<roomId>.<role>.<expiresAt>.<signature>`. The
// signature is an HMAC over those fields, so a copied URL works only for
// that room, only until it expires, and can't be altered.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_TTL_MS = 12 * 3600 * 1000;

function loadOrCreateKey({ envKey, filePath, log = console }) {
  if (envKey && envKey.length >= 32) return Buffer.from(envKey);
  if (filePath) {
    try {
      const existing = fs.readFileSync(filePath);
      if (existing.length >= 32) return existing;
    } catch { /* create below */ }
    const key = crypto.randomBytes(32);
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, key, { mode: 0o600 });
      log.log(`[signing] Created a new media signing key at ${filePath}`);
    } catch (err) {
      log.error(`[signing] Could not save the signing key (${err.message}); media links will stop working after a restart`);
    }
    return key;
  }
  return crypto.randomBytes(32);
}

class MediaSigner {
  constructor(key, { now = Date.now, ttlMs = DEFAULT_TTL_MS } = {}) {
    this.key = key;
    this.now = now;
    this.ttlMs = ttlMs;
  }

  _mac(payload) {
    return crypto.createHmac('sha256', this.key).update(payload).digest('base64url').slice(0, 32);
  }

  issue(roomId, role) {
    const expiresAt = this.now() + this.ttlMs;
    const payload = `${roomId}.${role}.${expiresAt}`;
    return { token: `${payload}.${this._mac(payload)}`, expiresAt };
  }

  // Returns { roomId, role } when valid, otherwise null.
  verify(token) {
    if (typeof token !== 'string' || token.length > 200) return null;
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    const [roomId, role, exp, mac] = parts;
    const expiresAt = Number(exp);
    if (!Number.isFinite(expiresAt) || expiresAt < this.now()) return null;
    if (role !== 'host' && role !== 'guest') return null;
    const expected = this._mac(`${roomId}.${role}.${exp}`);
    const a = Buffer.from(mac);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return { roomId, role, expiresAt };
  }
}

module.exports = { MediaSigner, loadOrCreateKey };
