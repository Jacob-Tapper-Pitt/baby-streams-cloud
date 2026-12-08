// lib/origin.js — this server's public address, and the watch-page links.
//
// In the cloud the address is fixed: PUBLIC_ORIGIN is the CloudFront
// domain (set by Terraform). Without it (tests, local development) the
// request's own Host header is used.

function originFromHeaders(headers = {}, port = 3000) {
  const proto = String(headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(headers['x-forwarded-host'] || headers.host || `localhost:${port}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

function publicOriginFrom({ configured = '', headers = {}, port = 3000 }) {
  return configured ? configured.replace(/\/+$/, '') : originFromHeaders(headers, port);
}

// Watch-page links. The path stays player.html: a guest's bookmarked link
// must keep working forever (spec 13.7, D-43).
function playerUrl(origin, room, role) {
  const token = role === 'host' ? room.hostToken : room.guestToken;
  return `${origin}/player.html?room=${room.id}&role=${role}&token=${encodeURIComponent(token)}`;
}

module.exports = { publicOriginFrom, originFromHeaders, playerUrl };
