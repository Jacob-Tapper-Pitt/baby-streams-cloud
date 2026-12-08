#!/usr/bin/env node
// scripts/smoke.js — after a deploy, every path from the outside (RFC 0001):
//   node scripts/smoke.js https://<distribution>.cloudfront.net
// Each line names the link it proves, so a failure says which one is broken.
// Retries for a few minutes while CloudFront and the core task settle.
const base = (process.argv[2] || process.env.SITE_URL || '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) { console.error('usage: node scripts/smoke.js https://<site>'); process.exit(2); }

const CHECKS = [
  ['the site (CloudFront → S3)', '/', (r, t) => r.status === 200 && /Baby Streams/.test(t)],
  ['the app’s code (CloudFront → S3)', '/js/auth.js', (r) => r.status === 200],
  ['hls.js copied with the site', '/vendor/hls/hls.min.js', (r) => r.status === 200],
  ['the API (CloudFront → API Gateway → VPC link → ALB → core)', '/api/health', (r, t) => r.status === 200 && /"ok":true/.test(t)],
  ['sign-in is public (API Gateway, no authorizer)', '/api/auth/me', (r, t) => r.status === 200 && /"signedIn":false/.test(t)],
  ['an owner’s page needs a login (Cognito authorizer)', '/api/home', (r) => r.status === 401 || r.status === 403],
  ['a room’s page needs a token (Lambda authorizer)', '/api/videos', (r) => r.status === 401 || r.status === 403],
  ['the rooms’ socket (CloudFront → VPC origin → ALB → core)', '/socket.io/?EIO=4&transport=polling', (r, t) => r.status === 200 && /"sid"/.test(t)],
  ['videos need the signed cookies (CloudFront key group)', '/media/nobody/up-xxxxxxxxxxxx/master.m3u8', (r) => r.status === 403],
];

async function check([name, path, ok]) {
  let last = '';
  for (let attempt = 0; attempt < (Number(process.env.SMOKE_TRIES) || 18); attempt++) {
    try {
      const r = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const t = await r.text();
      if (ok(r, t)) return { name, ok: true, detail: String(r.status) };
      last = `${r.status} ${t.slice(0, 120).replace(/\s+/g, ' ')}`;
    } catch (err) { last = err.message; }
    if (attempt + 1 < (Number(process.env.SMOKE_TRIES) || 18)) await new Promise((res) => setTimeout(res, 10000));
  }
  return { name, ok: false, detail: last };
}

(async () => {
  const results = [];
  for (const c of CHECKS) { const r = await check(c); results.push(r); console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}  (${r.detail})`); }
  const failed = results.filter((r) => !r.ok);
  if (process.env.GITHUB_STEP_SUMMARY) {
    require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n#### Smoke test\n${results.map((r) => `- ${r.ok ? '✅' : '❌'} ${r.name} (${r.detail})`).join('\n')}\n`);
  }
  process.exit(failed.length ? 1 : 0);
})();
