#!/usr/bin/env node
// scripts/build-web.js — the website as it goes to S3 (RFC 0001; run by the
// deploy workflow before `aws s3 sync dist/web s3://<web bucket>`):
//   public/            → dist/web/
//   hls.js's dist      → dist/web/vendor/hls/   (served from our own address, never a CDN)
//   sw.js's VERSION    stamped from a hash of the files, so every deploy
//                      replaces the installed app's cache by itself (D-84)
// (Locally, core serves public/ and stamps sw.js itself.)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const out = process.argv[2] || path.join(root, 'dist', 'web');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
const hls = path.join(root, 'node_modules', 'hls.js', 'dist');
if (fs.existsSync(hls)) fs.cpSync(hls, path.join(out, 'vendor', 'hls'), { recursive: true });
else console.warn('[build-web] hls.js is not installed (npm ci first): the player will fall back to the browser’s own HLS');

const hash = crypto.createHash('sha256');
const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n !== 'sw.js') { hash.update(path.relative(out, p)); hash.update(fs.readFileSync(p)); } } };
walk(out);
const stamp = hash.digest('hex').slice(0, 12);
const sw = path.join(out, 'sw.js');
const text = fs.readFileSync(sw, 'utf8');
if (!/const VERSION = '[^']*';/.test(text)) throw new Error('sw.js has no VERSION line to stamp');
fs.writeFileSync(sw, text.replace(/const VERSION = '[^']*';/, `const VERSION = 'bs-shell-${stamp}';`));
console.log(`[build-web] ${out} (sw ${stamp})`);
