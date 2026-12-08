// lib/resources.js — what the app is using, for the Status page (D-178): its
// own memory, every helper it's running (ffmpeg) with CPU and
// memory, and the AI models loaded (on the graphics card or in RAM). Linux's
// /proc; elsewhere just the app's own figures.
const fs = require('fs');

const CLK = 100; // Linux clock ticks per second (USER_HZ)
let prev = new Map(); // pid → { ticks, at }

function children(rootPid = process.pid) {
  if (process.platform !== 'linux') return [];
  let pids = []; try { pids = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)); } catch { return []; }
  const info = new Map();
  for (const pid of pids) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      const comm = stat.slice(stat.indexOf('(') + 1, close);
      const f = stat.slice(close + 2).split(' ');
      const ppid = Number(f[1]); const ticks = Number(f[11]) + Number(f[12]);
      const rss = Number((/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8')) || [])[1] || 0) * 1024;
      info.set(Number(pid), { pid: Number(pid), ppid, comm, ticks, rss });
    } catch { /* gone */ }
  }
  // Everything under the app (its helpers' own helpers too).
  const mine = new Set([rootPid]); let grew = true;
  while (grew) { grew = false; for (const p of info.values()) if (!mine.has(p.pid) && mine.has(p.ppid)) { mine.add(p.pid); grew = true; } }
  mine.delete(rootPid);
  const now = Date.now(); const next = new Map(); const out = [];
  for (const pid of mine) {
    const p = info.get(pid); if (!p) continue;
    const before = prev.get(pid);
    const cpu = before && now > before.at ? Math.max(0, ((p.ticks - before.ticks) / CLK) / ((now - before.at) / 1000)) : null;
    next.set(pid, { ticks: p.ticks, at: now });
    out.push({ pid, name: p.comm, cpu, rss: p.rss });
  }
  prev = next;
  return out.sort((a, b) => (b.cpu || 0) - (a.cpu || 0) || b.rss - a.rss);
}

// The AI models loaded right now (Ollama and speaches both answer /api/ps).

function own() {
  const m = process.memoryUsage();
  return { rss: m.rss, heap: m.heapUsed, uptime: process.uptime() };
}

module.exports = { children, own };
