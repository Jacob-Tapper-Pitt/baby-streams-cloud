// lambda/authorizer/decide.js — who a request is from, for API Gateway
// (RFC 0001). No AWS calls here (index.js passes them in), so the tests run
// it as is. A request proves itself one of two ways:
//
//   Authorization: Bearer <Cognito ID token>     an owner
//   X-Room-Id + X-Role + X-Token                 a room's host or guest (the invite link)
//
// The answer is the identity, or null (API Gateway then answers 401).
// Token comparison matches lib/rooms.js: constant-time, host or guest token only.
const crypto = require('crypto');

const ROOM_RE = /^[A-Z2-9]{6}$/;
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a); const bb = Buffer.from(b);
  if (ab.length !== bb.length) { crypto.timingSafeEqual(ab, ab); return false; }
  return crypto.timingSafeEqual(ab, bb);
}
const header = (headers, name) => {
  if (!headers) return '';
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name) return typeof v === 'string' ? v : '';
  return '';
};

async function decide({ headers }, { getRoom, verifyIdToken }) {
  const auth = /^Bearer\s+(\S+)$/i.exec(header(headers, 'authorization'));
  if (auth) {
    const claims = await verifyIdToken(auth[1]).catch(() => null);
    if (claims && typeof claims.sub === 'string') return { principal: claims.sub, tenantId: claims.sub, email: String(claims.email || ''), role: 'owner', roomId: '' };
    return null;
  }
  const roomId = header(headers, 'x-room-id'); const role = header(headers, 'x-role'); const token = header(headers, 'x-token');
  if (!ROOM_RE.test(roomId) || (role !== 'host' && role !== 'guest') || !token || token.length > 200) return null;
  const room = await getRoom(roomId);
  if (!room || !room.tenantId) return null;
  if (!safeEqual(token, role === 'host' ? room.hostToken : room.guestToken)) return null;
  return { principal: `${roomId}:${role}`, tenantId: room.tenantId, email: '', role, roomId };
}

// API Gateway's REST authorizer answer: allowed for the whole API (the
// answer is per caller, not per route), with the identity as context for
// the integration's X-BS-* headers.
function policy(who, methodArn) {
  const [arnBase, stage] = String(methodArn).split('/');
  return {
    principalId: who.principal,
    policyDocument: { Version: '2012-10-17', Statement: [{ Action: 'execute-api:Invoke', Effect: 'Allow', Resource: `${arnBase}/${stage}/*` }] },
    context: { tenantId: who.tenantId, email: who.email, role: who.role, roomId: who.roomId },
  };
}

module.exports = { decide, policy, safeEqual };
