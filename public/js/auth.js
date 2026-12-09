// public/js/auth.js — the owner's sign-in (RFC 0001): Cognito's tokens, kept
// in this browser, through this site's own /api/auth/* (the browser never
// talks to Cognito itself). Shared by the start page, the watch page (the
// owner's extras) and the status page.
//
//   BSAuth.fetch(path, opts)   fetch with the owner's token; refreshed when it's
//                              about to expire, and once more on a 401
//   BSAuth.headers()           { Authorization } for code that fetches itself
//   BSAuth.login / signup / confirm / signOutEverywhere / forget / signedIn
(function (root) {
  'use strict';
  const KEY = 'bs.auth';
  const load = () => { try { return JSON.parse(root.localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const save = (t) => { try { if (t) root.localStorage.setItem(KEY, JSON.stringify(t)); else root.localStorage.removeItem(KEY); } catch { /* private mode */ } };
  let tokens = load();
  try { root.localStorage.removeItem('bs.hostSession'); root.localStorage.removeItem('babyStreamsHostPassword'); } catch { /* the laptop version's */ }

  async function post(path, body) {
    const r = await root.fetch(path, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, ok: r.ok && data.ok !== false, data };
  }
  function keep(d, email) {
    tokens = { idToken: d.idToken, accessToken: d.accessToken, refreshToken: d.refreshToken || (tokens && tokens.refreshToken) || null, expiresAt: Date.now() + (Number(d.expiresIn) || 3600) * 1000, email: email || (tokens && tokens.email) || '' };
    save(tokens);
  }
  let refreshing = null;
  function refresh() {
    if (!tokens || !tokens.refreshToken) return Promise.resolve(false);
    if (!refreshing) {
      refreshing = post('/api/auth/refresh', { refreshToken: tokens.refreshToken })
        .then((r) => { if (r.ok) { keep(r.data); return true; } if (r.status === 401) { tokens = null; save(null); } return false; })
        .catch(() => false)
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  const BSAuth = {
    signedIn: () => !!(tokens && tokens.idToken),
    headers: () => (tokens && tokens.idToken ? { Authorization: `Bearer ${tokens.idToken}` } : {}),
    async ensureFresh() { if (tokens && tokens.expiresAt - Date.now() < 2 * 60 * 1000) await refresh(); },
    async fetch(path, opts = {}) {
      await BSAuth.ensureFresh();
      const go = () => root.fetch(path, { ...opts, headers: { ...(opts.headers || {}), ...BSAuth.headers() } });
      let r = await go();
      if (r.status === 401 && tokens && await refresh()) r = await go();
      return r;
    },
    async login(email, password) { const r = await post('/api/auth/login', { email, password }); if (r.ok) keep(r.data, email); return r; },
    email: () => (tokens && tokens.email) || '',
    signup: (email, password) => post('/api/auth/signup', { email, password }),
    confirm: (email, code) => post('/api/auth/confirm', { email, code }),
    async signOutEverywhere() {
      const t = tokens; tokens = null; save(null);
      if (t && t.accessToken) await post('/api/auth/logout', { accessToken: t.accessToken }).catch(() => {});
    },
    forget() { tokens = null; save(null); },
  };
  root.BSAuth = BSAuth;
  // No "add to home screen": the link (and its QR code) is how people come back.
  if (root.addEventListener) root.addEventListener('beforeinstallprompt', (e) => e.preventDefault());
}(typeof window !== 'undefined' ? window : globalThis));
