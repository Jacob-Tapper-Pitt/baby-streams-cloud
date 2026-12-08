// lib/identity.js — who an owner's request is from (RFC 0001, "Security").
//
// 1. Through API Gateway: its Cognito authorizer has checked the owner's ID
//    token, and the gateway adds X-BS-Tenant (the token's `sub`, which is the
//    tenant id), X-BS-Email, and X-BS-Origin-Verify — a secret only the
//    gateway knows (the ALB rejects requests without it). Headers of those
//    names sent by a browser are overwritten by the gateway.
// 2. A Bearer token checked here, as a second line (and for anything that
//    reaches core another way): Cognito ID tokens, verified against the user
//    pool's keys (fetched once at start: init()); in local development,
//    tokens from the dev issuer (AUTH_DEV_SECRET, lib/jwt-dev.js).
//
// owner(req) is synchronous: { tenantId, email, via } or null.
const crypto = require('crypto');
const { verifyDev } = require('./jwt-dev');

const SUB_RE = /^[A-Za-z0-9-]{1,64}$/;
const safeEqual = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

class Identity {
  constructor({ originSecret = '', userPoolId = '', clientId = '', devSecret = '', log = console } = {}) {
    this.originSecret = originSecret;
    this.userPoolId = userPoolId;
    this.clientId = clientId;
    this.devSecret = devSecret;
    this.log = log;
    this.verifier = null;
  }

  async init() {
    if (!this.userPoolId || !this.clientId) return;
    const { CognitoJwtVerifier } = require('aws-jwt-verify');
    this.verifier = CognitoJwtVerifier.create({ userPoolId: this.userPoolId, tokenUse: 'id', clientId: this.clientId });
    await this.verifier.hydrate(); // the pool's keys, so checks can be synchronous
  }

  fromGateway(req) {
    if (!this.originSecret) return null;
    const v = req.headers['x-bs-origin-verify'];
    const t = req.headers['x-bs-tenant'];
    if (typeof v !== 'string' || typeof t !== 'string' || !safeEqual(v, this.originSecret) || !SUB_RE.test(t)) return null;
    return { tenantId: t, email: String(req.headers['x-bs-email'] || '').slice(0, 200), via: 'gateway' };
  }

  fromToken(token) {
    if (typeof token !== 'string' || token.length > 8192) return null;
    if (this.verifier) {
      try { const c = this.verifier.verifySync(token); if (SUB_RE.test(c.sub)) return { tenantId: c.sub, email: String(c.email || ''), via: 'cognito' }; } catch { /* not a valid Cognito token */ }
    }
    if (this.devSecret) {
      const c = verifyDev(token, this.devSecret);
      if (c && SUB_RE.test(c.sub)) return { tenantId: c.sub, email: String(c.email || ''), via: 'dev' };
    }
    return null;
  }

  owner(req) {
    const g = this.fromGateway(req);
    if (g) return g;
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    return m ? this.fromToken(m[1]) : null;
  }
}

module.exports = { Identity };
