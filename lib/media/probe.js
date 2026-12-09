// lib/media/probe.js — what's in an uploaded video (its length, picture,
// audio languages and text subtitles), for the worker's conversion
// (lib/media/convert.js).
const { spawn } = require('child_process');

// A tool run to its end: its output, or an error with its last line.
function run(bin, args, { timeoutMs = 10 * 60 * 1000, onLine = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    let partial = '';
    child.stdout.on('data', (d) => {
      if (onLine) { partial += d; const lines = partial.split('\n'); partial = lines.pop(); for (const l of lines) onLine(l); return; }
      out += d; if (out.length > 8 * 1024 * 1024) child.kill('SIGKILL');
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(out); else reject(new Error(`${require('path').basename(bin)} exited ${code}: ${err.trim().split('\n').pop() || ''}`)); });
  });
}

const ISO1 = { eng: 'en', chi: 'zh', zho: 'zh', cmn: 'zh', yue: 'zh', jpn: 'ja', kor: 'ko', ita: 'it', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', spa: 'es', por: 'pt', rus: 'ru', tha: 'th', vie: 'vi' };
const lang2 = (l) => { const s = String(l || '').toLowerCase(); return /^[a-z]{2}$/.test(s) ? s : ISO1[s] || null; };
const lang3 = (l) => { const s = String(l || '').toLowerCase(); return /^[a-z]{3}$/.test(s) && s !== 'und' ? s : null; };
const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

function ffprobeArgs(input) {
  return ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input];
}

// ffprobe's JSON → what the pipeline needs.
function summarize(j) {
  const streams = Array.isArray(j && j.streams) ? j.streams : [];
  const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const duration = Number(j && j.format && j.format.duration) || Number(v && v.duration) || null;
  const audio = streams.filter((s) => s.codec_type === 'audio').slice(0, 8).map((s, i) => {
    const tags = s.tags || {};
    return { track: i + 1, lang3: lang3(tags.language), lang: lang2(tags.language), label: String(tags.title || '').slice(0, 40), channels: s.channels || 2, isDefault: !!(s.disposition && s.disposition.default) };
  });
  const subtitles = streams.filter((s) => s.codec_type === 'subtitle').slice(0, 20).map((s) => {
    const tags = s.tags || {};
    return { stream: s.index, codec: s.codec_name, text: TEXT_SUBS.has(s.codec_name), lang: lang2(tags.language), label: String(tags.title || '').slice(0, 40) };
  });
  return {
    durationSeconds: duration ? Math.round(duration * 1000) / 1000 : null,
    video: v ? { width: v.width, height: v.height, codec: v.codec_name } : null,
    audio, subtitles,
  };
}

// One text subtitle track out as SRT (the worker uploads it next to the original).
function extractSubtitleArgs(input, stream, out) {
  return ['-v', 'error', '-y', '-i', input, '-map', `0:${stream}`, '-c:s', 'srt', out];
}

module.exports = { run, ffprobeArgs, summarize, extractSubtitleArgs, lang2, lang3 };
