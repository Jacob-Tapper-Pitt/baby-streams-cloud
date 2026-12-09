// lib/media/convert.js — an upload converted for smooth playback, by the
// worker (RFC 0001, as built: Fargate has no GPU and the free AWS plan has no
// MediaConvert, so ffmpeg on the worker's CPU does it, in AWS and locally):
//   H.264 at the source's size up to 720p (keyframes every 2 s), fMP4 HLS in
//   4 s segments, and one AAC rendition per audio language (up to 4) the
//   player can switch between; a poster. Into s3://…/media/<tenant>/<id>/.
// Returns the catalog's fields (lib/media/register.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run, ffprobeArgs, summarize, extractSubtitleArgs } = require('./probe');
const { registered } = require('./register');

const TYPES = { m3u8: 'application/vnd.apple.mpegurl', m4s: 'video/iso.segment', mp4: 'video/mp4', jpg: 'image/jpeg' };

function ffmpegArgs(src, out, probe) {
  const audio = (probe.audio || []).slice(0, 4);
  const args = ['-v', 'error', '-y', '-i', src, '-map', '0:v:0'];
  audio.forEach((_, i) => args.push('-map', `0:a:${i}`));
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-vf', "scale=-2:'min(720,ih)'", '-pix_fmt', 'yuv420p',
    '-g', '48', '-keyint_min', '48', '-sc_threshold', '0', '-force_key_frames', 'expr:gte(t,n_forced*2)');
  if (audio.length) args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
  const map = audio.length
    ? ['v:0,agroup:aud,name:v', ...audio.map((a, i) => `a:${i},agroup:aud,name:a${i + 1}${a.lang3 ? `,language:${a.lang3}` : ''}${i === 0 ? ',default:yes' : ''}`)].join(' ')
    : 'v:0,name:v';
  args.push('-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init_%v.mp4', '-master_pl_name', 'master.m3u8', '-var_stream_map', map,
    '-hls_segment_filename', path.join(out, '%v_%05d.m4s'), path.join(out, '%v.m3u8'));
  return args;
}

async function convertUpload({ s3, upload, ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', heartbeat = () => {}, onProgress = () => {}, log = console }) {
  const { tenantId, id, key } = upload;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-'));
  const beat = setInterval(() => { try { heartbeat(); } catch { /* best effort */ } }, 60000);
  try {
    const src = path.join(dir, `source${path.extname(key) || '.mp4'}`);
    await s3.download(key, src);
    const probe = summarize(JSON.parse(await run(ffprobe, ffprobeArgs(src))));
    if (!probe.video) throw Object.assign(new Error('There is no video in this file'), { code: 'not_video' });
    // Text subtitle tracks in the file, next to the original (core imports them).
    const embeddedSubs = [];
    for (const sub of probe.subtitles.filter((x) => x.text).slice(0, 10)) {
      const f = path.join(dir, `sub-${sub.stream}.srt`);
      try {
        await run(ffmpeg, extractSubtitleArgs(src, sub.stream, f), { timeoutMs: 15 * 60 * 1000 });
        if (!fs.statSync(f).size) continue;
        const k = `uploads/${tenantId}/${id}/subtitles/${sub.stream}.srt`;
        await s3.uploadFile(k, f, { contentType: 'application/x-subrip' });
        embeddedSubs.push({ key: k, lang: sub.lang, label: sub.label });
      } catch (err) { log.warn(`[convert] ${id}: subtitle stream ${sub.stream} not extracted (${err.message})`); }
    }
    const out = path.join(dir, 'out'); fs.mkdirSync(out);
    // How far it has got (ffmpeg's -progress), for the library's percentage.
    const total = (probe.durationSeconds || 0) * 1e6; let lastSent = 0;
    const args = ['-progress', 'pipe:1', '-nostats', ...ffmpegArgs(src, out, probe)];
    await run(ffmpeg, args, { timeoutMs: 6 * 3600 * 1000, onLine: (l) => {
      const m = /^out_time_us=(\d+)/.exec(l);
      if (!m || !total) return;
      const pct = Math.min(99, (Number(m[1]) / total) * 100);
      if (Date.now() - lastSent > 10000) { lastSent = Date.now(); try { onProgress(pct); } catch { /* best effort */ } }
    } });
    const at = probe.durationSeconds && probe.durationSeconds > 21 ? 20 : 0;
    await run(ffmpeg, ['-v', 'error', '-y', '-ss', String(at), '-i', src, '-frames:v', '1', '-vf', 'scale=-2:360', path.join(out, at ? 'poster.0000001.jpg' : 'poster.0000000.jpg')]).catch((err) => log.warn(`[convert] ${id}: no poster (${err.message})`));
    for (const f of fs.readdirSync(out)) await s3.uploadFile(`media/${tenantId}/${id}/${f}`, path.join(out, f), { contentType: TYPES[f.split('.').pop()] || 'application/octet-stream' });
    return registered({ tenantId, id, probe: { ...probe, audio: probe.audio.slice(0, 4), embeddedSubs } });
  } finally { clearInterval(beat); fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { convertUpload, ffmpegArgs };
