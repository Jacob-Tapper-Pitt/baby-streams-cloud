// lib/cdn-cookies.js — CloudFront signed cookies for an owner's videos
// (RFC 0001): one custom policy for https://<distribution>/media/<tenant>/*,
// valid 6 hours, signed with the private key whose public half is in the
// distribution's key group (the key pair id names it). Cookies, not query
// strings, so every player works (Apple's own HLS can't add a query string
// to the segments it asks for).
const crypto = require('crypto');

// CloudFront's own base64: + = / become - _ ~.
const cfSafe = (b64) => b64.replace(/\+/g, '-').replace(/=/g, '_').replace(/\//g, '~');
const cfUnsafe = (s) => String(s).replace(/-/g, '+').replace(/_/g, '=').replace(/~/g, '/');

function signedCookies({ resource, expiresAt, keyPairId, privateKey }) {
  const policy = JSON.stringify({ Statement: [{ Resource: resource, Condition: { DateLessThan: { 'AWS:EpochTime': Math.floor(expiresAt) } } }] });
  const signature = crypto.createSign('RSA-SHA1').update(policy).sign(privateKey, 'base64');
  return { 'CloudFront-Policy': cfSafe(Buffer.from(policy).toString('base64')), 'CloudFront-Signature': cfSafe(signature), 'CloudFront-Key-Pair-Id': keyPairId };
}

function cookieHeaders(cookies, { path = '/', maxAgeSeconds = 6 * 3600, secure = true } = {}) {
  return Object.entries(cookies).map(([k, v]) => `${k}=${v}; Path=${path}; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
}

// What CloudFront does with them (the tests, and the local stack's /media).
function allows(cookies, url, publicKey, nowSeconds = Date.now() / 1000) {
  try {
    const policy = Buffer.from(cfUnsafe(cookies['CloudFront-Policy']), 'base64').toString('utf8');
    const ok = crypto.createVerify('RSA-SHA1').update(policy).verify(publicKey, Buffer.from(cfUnsafe(cookies['CloudFront-Signature']), 'base64'));
    if (!ok) return false;
    const st = JSON.parse(policy).Statement[0];
    if (!(st.Condition.DateLessThan['AWS:EpochTime'] > nowSeconds)) return false;
    const re = new RegExp(`^${st.Resource.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return re.test(url);
  } catch { return false; }
}

const parseCookies = (header) => Object.fromEntries(String(header || '').split(';').map((p) => p.trim()).filter(Boolean).map((p) => { const i = p.indexOf('='); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)]; }));

module.exports = { signedCookies, cookieHeaders, allows, parseCookies };
