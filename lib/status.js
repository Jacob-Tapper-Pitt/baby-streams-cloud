// lib/status.js — the host's status page (spec 18.3).
//
// Problems: the last warnings and errors, captured from console.warn/error,
// with anything token-like masked so the debug report is safe to share.
// collectStatus(): one card per part of the system, each 'ok' | 'warn' | 'fail'
// with plain-language lines.

const fs = require('fs');
const path = require('path');

const MAX_PROBLEMS = 50;
// Long base64url-ish runs are tokens, keys or signatures: never shown.
const SECRETISH = /[A-Za-z0-9_-]{24,}/g;
const mask = (s) => String(s).replace(SECRETISH, (m) => `${m.slice(0, 4)}…`);

class Problems {
  constructor({ now = Date.now } = {}) { this.now = now; this.items = []; }
  add(level, args) {
    const text = mask(args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).slice(0, 400);
    this.items.unshift({ at: this.now(), level, text });
    if (this.items.length > MAX_PROBLEMS) this.items.length = MAX_PROBLEMS;
  }
  // Wraps console.warn / console.error so every warning is also recorded.
  capture(con = console) {
    for (const level of ['warn', 'error']) {
      const orig = con[level].bind(con);
      con[level] = (...args) => { try { this.add(level, args); } catch { /* never break logging */ } orig(...args); };
    }
    return this;
  }
  list() { return this.items.slice(); }
}

function dirSize(dir, limit = 20000) {
  let total = 0;
  let files = 0;
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files > limit) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { files++; try { total += fs.statSync(p).size; } catch { /* gone */ } }
    }
  };
  walk(dir);
  return total;
}
const fileSize = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;
const mb = (n) => (n >= 1024 ** 3 ? gb(n) : `${(n / 1024 ** 2).toFixed(1)} MB`);
const worst = (...xs) => (xs.includes('fail') ? 'fail' : xs.includes('warn') ? 'warn' : 'ok');

async function collectStatus(d) {
  const now = d.now ? d.now() : Date.now();
  const cards = [];
  const our = d.rooms.permanent(d.tenantId || null); // the owner's own room


  // Guest.
  {
    const lines = [];
    let st = 'ok';
    const pres = our && d.presence ? d.presence(our.id) : null;
    const here = !!(our && our.seats.guest);
    if (!here) { st = 'warn'; lines.push('Not in Our room right now.'); }
    if (here && pres && pres.guest) {
      const g = pres.guest;
      lines.push(`Player: ${g.phase}${g.quality ? `, ${g.quality}` : ''}${g.phase === 'playing' && Number.isFinite(g.drift) ? `, ${g.drift >= 0 ? '+' : ''}${g.drift.toFixed(2)} s from you` : ''}${Number.isFinite(g.rtt) ? `, round trip ${g.rtt} ms` : ''}${g.muted ? ', muted' : ''}${g.takeover ? ', browser took over the video' : ''}`);
      if (g.phase === 'blocked') { st = 'warn'; lines.push('Their browser is waiting for a tap to play.'); }
      if (Number.isFinite(g.drift) && Math.abs(g.drift) > 3) st = 'warn';
    }
    const rep = our && d.reports ? d.reports.latest(our.id) : null;
    if (rep) {
      const n = { ok: 0, warn: 0, fail: 0 };
      for (const it of rep.items || []) if (it.status in n) n[it.status]++;
      const env = rep.env || {};
      lines.push(`Device check ${new Date(rep.at).toLocaleString()}: ${n.ok} ok, ${n.warn} warnings, ${n.fail} problems — ${[env.browser, env.device].filter(Boolean).join(', ')}`);
      if (n.fail) st = worst(st, 'warn');
    } else lines.push('No device check yet (in their Settings: “Check this device”, 检测这台设备).');
    cards.push({ id: 'guest', title: 'Guest', status: st, lines });
  }

  // Library: the owner's uploads (the upload pipeline converts them).
  if (d.library && d.library.catalog) {
    const items = d.library.catalog.list(d.tenantId || null);
    const processing = items.filter((x) => x.state === 'processing').length;
    const failed = items.filter((x) => x.state === 'failed').length;
    const lines = [`${items.length} upload${items.length === 1 ? '' : 's'}${processing ? `, ${processing} being converted` : ''}${failed ? `, ${failed} failed` : ''}.`];
    cards.push({ id: 'library', title: 'Library', status: failed ? 'warn' : 'ok', lines });
  }

  // Translation and subtitles (RFC 0001): our own model (the llm-proxy in
  // front of vLLM), Amazon Translate when it can't, OpenSubtitles, Transcribe.
  {
    let st = 'ok';
    const lines = [];
    if (d.llm) {
      const r = await d.llm.ready().catch(() => ({ ok: false, reason: 'unreachable' }));
      if (r.ok) lines.push('AI translation: ready (our own model, through the LLM service).');
      else { st = 'warn'; lines.push(r.reason === 'model_loading' ? 'AI translation: the model is loading (a few minutes after the LLM service starts). Amazon Translate is used meanwhile.' : 'AI translation: the LLM service isn’t answering (it may be scaled down to save money). Amazon Translate is used meanwhile.'); }
    } else { st = 'warn'; lines.push('AI translation: not set up (LLM_URL). Amazon Translate is used.'); }
    lines.push(d.translatorConfigured ? 'Backup translation: Amazon Translate.' : 'Backup translation: off (Amazon Translate needs AWS’s paid plan; TRANSLATE_ENABLED=1). Our own model translates alone.');
    if (d.openSubtitlesConfigured !== undefined) lines.push(d.openSubtitlesConfigured ? 'OpenSubtitles: set up (subtitles can be searched and found automatically).' : 'OpenSubtitles: not set up (the OpenSubtitles secret is empty).');
    lines.push(!d.jobsConfigured ? 'Subtitles from speech: the job queues aren’t set up.' : d.transcribeOn === false ? 'Subtitles from speech: off (Amazon Transcribe needs AWS’s paid plan; TRANSCRIBE_ENABLED=1).' : 'Subtitles from speech: Amazon Transcribe, done by the worker service (for uploads).');
    cards.push({ id: 'translate', title: 'Translation and subtitles', status: st, lines });
  }

  // Screen sharing: the startup self-test (D-87).
  if (d.screenSelfTest) {
    const r = d.screenSelfTest();
    cards.push(!r ? { id: 'screen', title: 'Screen sharing', status: 'ok', lines: ['Self-test runs a few seconds after start…'] }
      : r.ok ? { id: 'screen', title: 'Screen sharing', status: 'ok', lines: [`Works: a test recording was converted by ${r.encoder === 'h264_nvenc' ? 'the GPU (NVENC)' : 'the CPU (libx264)'} in ${(r.ms / 1000).toFixed(1)} s.`, ...(r.variant ? ['It uses this ffmpeg’s compatible input settings: normal for some builds, nothing to do.'] : [])] }
        : { id: 'screen', title: 'Screen sharing', status: 'fail', lines: [`The self-test failed (${r.encoder}): ${r.error}`, 'Copy the debug report and send it; screen sharing won’t work until this is fixed.'] });
  }

  // Jobs (RFC 0001): this owner's, done by the worker service.
  if (d.jobs) {
    const j = d.jobs.list(d.tenantId);
    // Seconds under a minute, minutes under an hour, then hours and minutes.
    const mins = (ms) => { const s = Math.max(1, Math.round((ms || 0) / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`; };
    // Each line can carry buttons: cancel, retry (D-136).
    const lines = [];
    const pct = (p) => (Number.isFinite(p) ? ` · ${Math.round(p * 100)}%` : '');
    const logBtn = (id) => ({ label: 'Log', get: `/api/jobs/${id}/log` });
    if (j.running) lines.push({ text: `Running: ${j.running.label} — ${j.running.stage}${pct(j.running.progress)} (${mins(now - j.running.startedAt)} so far)`, actions: [logBtn(j.running.id), { label: 'Cancel', post: `/api/jobs/${j.running.id}/cancel` }] });
    for (const q of j.queued) lines.push({ text: `Waiting: ${q.label}`, actions: [{ label: 'Cancel', post: `/api/jobs/${q.id}/cancel` }] });
    for (const r of j.recent.slice(0, 6)) {
      const word = r.state === 'done' ? 'Done' : r.state === 'cancelled' ? 'Cancelled' : 'Failed';
      const detail = r.state === 'failed' ? ` — ${r.error}` : r.result ? ` — ${r.result}` : '';
      lines.push({ text: `${word}: ${r.label}${detail} (${mins(r.endedAt - r.startedAt)})`, actions: r.state === 'done' ? [logBtn(r.id)] : [logBtn(r.id), { label: 'Retry', post: `/api/jobs/${r.id}/retry` }] });
    }
    if (!lines.length) lines.push('Nothing yet. Subtitles from speech, translations and voice transcripts show up here while they run.');
    cards.push({ id: 'jobs', title: 'Jobs', status: j.recent.length && j.recent[0].state === 'failed' ? 'warn' : 'ok', lines });
  }

  const ago = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

  // Rooms and settings.
  {
    const all = [...d.rooms.rooms.values()];
    const lines = [`Our room: ${our ? our.id : '—'}${our && our.videoId ? `, playing ${(d.library.describe(our.videoId) || {}).title || our.videoId}` : ', nothing playing'}`];
    const sharing = all.filter((r) => r.videoId && r.videoId.startsWith('screen-'));
    for (const r of sharing) {
      const sh = d.library.screens && d.library.screens.describe(r.videoId.slice(7));
      if (sh) lines.push(`Screen share: ${sh.preset} preset, encoded by ${sh.encoder === 'h264_nvenc' ? 'the GPU (NVENC)' : 'the CPU (libx264)'}, ${Math.round(sh.bytes / 1024 / 1024)} MB received${sh.restarts ? `, ${sh.restarts} encoder restart(s)` : ''}`);
    }
    const others = all.filter((r) => r.kind !== 'permanent');
    if (others.length) lines.push(`Separate rooms: ${others.length} (${others.filter((r) => !d.rooms.isEmpty(r)).length} in use)`);
    let st = 'ok';
    cards.push({ id: 'rooms', title: 'Rooms', status: st, lines });
  }

  // Recent problems.
  {
    const items = d.problems ? d.problems.list() : [];
    const recent = items.filter((p) => now - p.at < 3600 * 1000);
    cards.push({
      id: 'problems', title: 'Recent problems', status: recent.some((p) => p.level === 'error') ? 'warn' : 'ok',
      lines: items.length ? items.slice(0, 50).map((p) => `${new Date(p.at).toLocaleTimeString()} ${p.level === 'error' ? 'Error' : 'Warning'}: ${p.text}`) : ['Nothing has gone wrong since the server started.'],
    });
  }

  // Versions, and how quickly the server answers (D-164).
  const resp = d.getResponsiveness ? d.getResponsiveness() : null;
  const rs = resp && resp.summary();
  const slow = rs && rs.worstMs > 300 && rs.running !== 'starting up';
  const when = rs && rs.at ? new Date(rs.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const respLine = !rs ? 'Responsiveness: measuring…' : rs.worstMs > 300
    ? `Responsiveness: ${slow ? 'slow — ' : ''}the server paused for ${rs.worstMs} ms at ${when}${rs.running ? ` (${rs.running === 'starting up' ? 'while starting up: normal' : rs.running})` : ''}`
    : `Responsiveness: smooth (its longest pause in the last 10 minutes: ${rs.worstMs} ms)`;
  // What this task is using (D-178): its memory and its helpers (screen sharing's ffmpeg).
  {
    const R = require('./resources');
    R.children(); await new Promise((r) => setTimeout(r, 400));
    const kids = R.children();
    const mbs = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
    const lines = [`This task: ${mbs(R.own().rss)} of memory`];
    if (kids.length) for (const k of kids.slice(0, 5)) lines.push(`${k.name === 'ffmpeg' ? 'ffmpeg (screen sharing)' : k.name}: ${k.cpu == null ? '…' : `${Math.round(k.cpu * 100)}% of a core`}, ${mbs(k.rss)}`);
    else lines.push('No helpers running');
    lines.push('Its CPU and memory over time, and the other services’: the CloudWatch dashboard.');
    cards.push({ id: 'resources', title: 'Resources', status: 'ok', lines });
  }

  cards.push({ id: 'versions', title: 'Versions', status: slow ? 'warn' : 'ok', lines: [
    respLine,
    `Baby Streams ${d.version}`, `Node ${process.versions.node}`, (d.table ? (() => { const t = d.table.stats(); return `Store: ${t.partitions} partitions in memory, ${t.writes} written, ${t.pending} waiting${t.failures ? `, ${t.failures} failed tries` : ''}`; })() : 'Store: in memory only'),
    `Up for ${Math.round(process.uptime() / 60)} min`,
  ].filter(Boolean) });

  return { ok: true, at: now, overall: worst(...cards.map((c) => c.status)), cards };
}

// The same, as text to paste into a message. No secrets: the collector
// never includes tokens or the password, and problems are masked.
function debugReport(status) {
  return [`Baby Streams status, ${new Date(status.at).toISOString()} — overall ${status.overall}`, ''].concat(
    ...status.cards.map((c) => [`[${c.status.toUpperCase()}] ${c.title}`, ...c.lines.map((l) => `  ${mask(typeof l === "string" ? l : l.text)}`), '']),
  ).join('\n');
}

module.exports = { Problems, collectStatus, debugReport, mask };
