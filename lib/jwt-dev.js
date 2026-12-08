// lib/jwt-dev.js — HS256 tokens shaped like Cognito's ID tokens, for local
// development and the tests only (AUTH_DEV_SECRET). In AWS, owners' tokens
// come from Cognito and are checked with aws-jwt-verify (lib/identity.js).
const crypto = require('crypto');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function signDev(claims, secret, { ttlSeconds = 3600, now = Date.now } = {}) {
  const iat = Math.floor(now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'bs-dev', token_use: 'id', iat, exp: iat + ttlSeconds, ...claims })}`;
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

function verifyDev(token, secret, { now = Date.now } = {}) {
  if (typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url'));
  const got = Buffer.from(parts[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
  if (!claims || claims.iss !== 'bs-dev' || !(claims.exp > now() / 1000) || typeof claims.sub !== 'string') return null;
  return claims;
}

module.exports = { signDev, verifyDev };
