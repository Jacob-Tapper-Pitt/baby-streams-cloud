// lib/live/screenshare.js — the host's screen, live, over plain HTTPS
// (spec 11.2).
//
//   host browser: getDisplayMedia → MediaRecorder (WebM, 500 ms chunks)
//     → POST /api/screen/:id/chunk (on localhost: never through Cloudflare)
//   here: chunks → ffmpeg stdin → H.264/AAC live HLS, 1 s segments, a
//     6-segment window, program date-time on every segment (exact live sync)
//   guest: /live/:id/index.m3u8 (signed, like all media)
//
// Encoder: NVENC when the app container can use the GPU (probed once),
// otherwise libx264 at a fast preset — one 720p/1080p stream costs about one
// CPU core. If ffmpeg dies mid-share, the host's recorder is asked to start
// a fresh stream (a WebM stream can't be resumed mid-cluster) and the new
// segments continue the same playlist after a discontinuity. Every
// recording has a generation number: chunks from an older generation (still
// in flight) or a gap in the sequence get "restart" with the current
// generation, so a restart can never loop.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

// Films are 24 fps: captured at a fixed 30 they judder (24 doesn't divide
// 30). So frames keep their own timing (variable frame rate, up to the
// preset's maximum), and a film stays at its natural cadence (D-71).
const PRESETS = {
  movie: { fps: 60, height: 1080, kbps: 6000 },   // films and shows: smooth, sharp
  light: { fps: 30, height: 720, kbps: 2500 },    // for a struggling connection
  text: { fps: 15, height: 1080, kbps: 2500 },    // documents, slides, code
};
const MAX_CHUNK = 4 * 1024 * 1024;
const IDLE_MS = 15_000;     // no chunks for this long: the share has ended
const MAX_RESTARTS = 5;
const ID_RE = /^[A-Za-z0-9_-]{12}$/;
const FILE_RE = /^(master\.m3u8|index\.m3u8|seg-\d+-\d{5}\.ts)$/;
const { execFile } = require('child_process');

let encoderCache = null;
function pickEncoder(ffmpeg = 'ffmpeg') {
  if (encoderCache) return encoderCache;
  const forced = process.env.SCREEN_ENCODER;
  if (forced === 'libx264' || forced === 'h264_nvenc') return (encoderCache = forced);
  // A real encode of a few frames: listing encoders says nothing about whether
  // the GPU is reachable from this container.
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=256x144:d=0.3', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { timeout: 10_000 });
  encoderCache = r.status === 0 ? 'h264_nvenc' : 'libx264';
  return encoderCache;
}

// Input settings, from most to least tuned. Newer ffmpeg builds reject
// some input options that older ones accept (reported: "Error opening input
// files: Invalid argument", exit 234, with the latest build), so the first
// variant that works in this container is found once and remembered (D-90).
const INPUT_VARIANTS = [
  ['-fflags', '+genpts', '-thread_queue_size', '512', '-analyzeduration', '1000000', '-probesize', '1000000', '-f', 'webm'],
  ['-fflags', '+genpts', '-analyzeduration', '1000000', '-probesize', '1000000', '-f', 'matroska'],
  ['-analyzeduration', '1000000', '-probesize', '1000000'],
  [],
];
let inputVariant = 0;

function ffmpegArgs({ encoder, preset, dir, gen, input = INPUT_VARIANTS[inputVariant], inputUrl = null }) {
  const p = PRESETS[preset] || PRESETS.movie;
  const video = encoder === 'h264_nvenc'
    ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr']
    // Quality first: 'zerolatency' turns off look-ahead and B-frames and made
    // the picture visibly worse (reported: "the bitrate is awful"); the cost
    // is well under a second of delay (D-94).
    : ['-c:v', 'libx264', '-preset', 'faster', '-bf', '2', '-rc-lookahead', '10'];
  return [
    '-hide_banner', '-loglevel', 'error',
    // Never '+nobuffer' (it drops the recording's first keyframe); analysis
    // capped at 1 s / 1 MB so the first picture isn't 5 s late (D-60).
    // OBS (spec 11.4, D-143): ffmpeg listens for its RTMP stream instead.
    ...(inputUrl ? ['-listen', '1', '-timeout', '-1', '-i', inputUrl] : [...input, '-i', 'pipe:0']),
    '-map', '0:v:0', '-map', '0:a:0?',
    // Even dimensions, at most the preset's height; each frame keeps its own
    // time (no fixed-rate resampling). The frame-rate cap is the capture's
    // own (the browser is asked for at most the preset's rate).
    '-vf', `scale=-2:'min(${p.height},ih)':flags=bicubic,format=yuv420p`,
    '-fps_mode', 'vfr',
    ...video,
    '-profile:v', 'high', '-level', p.height > 720 || p.fps > 30 ? '4.2' : '4.1',
    '-b:v', `${p.kbps}k`, '-maxrate', `${p.kbps}k`, '-bufsize', `${p.kbps * 2}k`,
    // A keyframe every second (by time, whatever the frame rate), so every
    // 1 s segment starts with one; no extra keyframes on scene cuts.
    '-g', String(p.fps * 10), '-keyint_min', '1', '-force_key_frames', 'expr:gte(t,n_forced*1)', '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000',
    // A 10 s window in the playlist, but segments stay on disk for another
    // 60 s: a guest who falls behind on a slow link must never ask for a
    // segment that's already been deleted (D-72).
    // 1 s segments: the delay is what matters most here (reported: "so
    // delayed"). The 2 s of D-81 were for Apple's own player, which only
    // iOS older than 17.1 still uses (D-79, D-94).
    '-f', 'hls', '-hls_time', '1', '-hls_list_size', '10', '-hls_delete_threshold', '60',
    '-hls_flags', 'delete_segments+program_date_time+independent_segments+omit_endlist+append_list+discont_start',
    '-hls_segment_type', 'mpegts',
    '-hls_segment_filename', path.join(dir, `seg-${gen}-%05d.ts`),
    path.join(dir, 'index.m3u8'),
  ];
}

// ffmpeg's last line ("Error opening input files: Invalid argument") hides
// the cause; the line naming an option or a stream says which it is.
function summarizeError(stderr) {
  const lines = String(stderr || '').trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const telling = lines.find((l) => /option|unrecognized|not found|invalid|unknown|no such|failed/i.test(l) && !/^Error opening (input|output) files/i.test(l));
  const last = lines[lines.length - 1] || '';
  return telling && telling !== last ? `${telling} — ${last}` : last;
}

class ScreenShares {
  constructor({ dir, ffmpeg = 'ffmpeg', now = Date.now, log = console, onEnded = () => {}, rtmpPort = Number(process.env.OBS_RTMP_PORT) || 1935 }) {
    this.dir = dir;
    this.rtmpPort = rtmpPort; // OBS's stream comes in here (D-143)
    this.ffmpeg = ffmpeg;
    this.now = now;
    this.log = log;
    this.onEnded = onEnded;                 // (session, reason)
    this.sessions = new Map();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* fresh */ }
    this.sweeper = setInterval(() => this._sweep(), 5000);
    if (this.sweeper.unref) this.sweeper.unref();
  }

  close() { clearInterval(this.sweeper); for (const s of [...this.sessions.values()]) this.stop(s.id, 'shutdown'); }

  start(roomId, { preset = 'movie', previous = null, source = 'browser' } = {}) {
    for (const s of this.sessions.values()) if (s.roomId === roomId) this.stop(s.id, 'replaced'); // one share per room
    const id = crypto.randomBytes(9).toString('base64url');
    const dir = path.join(this.dir, id);
    fs.mkdirSync(dir, { recursive: true });
    const session = {
      id, roomId, dir, preset: PRESETS[preset] ? preset : 'movie', encoder: pickEncoder(this.ffmpeg),
      previous, startedAt: this.now(), lastChunkAt: this.now(), gen: 0, restarts: 0, proc: null,
      expectSeq: 0, bytes: 0, stopped: false, stderr: '',
      // From OBS: a key of its own, on this computer only (127.0.0.1:1935).
      obs: source === 'obs' ? { key: crypto.randomBytes(12).toString('base64url') } : null,
    };
    this.sessions.set(id, session);
    this._spawn(session);
    return session;
  }

  get(id) { return ID_RE.test(id || '') ? this.sessions.get(id) || null : null; }

  // The host's page is still there (sent every few seconds). A still image
  // or a paused film produces almost no recording data, so silence in the
  // chunks alone must not end a share (D-87).
  alive(id) {
    const s = this.get(id);
    if (!s || s.stopped) return false;
    s.lastChunkAt = this.now();
    return true;
  }

  // The backup stream rests while the guest watches the direct picture
  // (D-140): ffmpeg stops (no work while nobody uses it); the share stays open.
  pauseBackup(id) {
    const s = this.sessions.get(id);
    if (!s || s.stopped) return { ok: false, error: 'no_session' };
    if (s.paused) return { ok: true, paused: true };
    s.paused = true;
    const proc = s.proc;
    s.proc = null; // its exit isn't a crash: no restart
    if (proc) { try { proc.stdin.end(); } catch { /* closed */ } try { proc.kill('SIGKILL'); } catch { /* gone */ } }
    s.lastChunkAt = this.now();
    return { ok: true, paused: true };
  }
  // Back on: a fresh generation; the host's recorder starts over into it.
  resumeBackup(id) {
    const s = this.sessions.get(id);
    if (!s || s.stopped) return { ok: false, error: 'no_session' };
    if (!s.paused) return { ok: true, gen: s.gen };
    s.paused = false;
    this._spawn(s);
    return { ok: true, gen: s.gen };
  }

  _spawn(s) {
    s.gen++;
    s.expectSeq = 0; // a fresh recording starts at chunk 0 (with its WebM header)
    s.stderr = '';
    const inputUrl = s.obs ? `rtmp://0.0.0.0:${this.rtmpPort || 1935}/live/${s.obs.key}` : null;
    const proc = spawn(this.ffmpeg, ffmpegArgs({ encoder: s.encoder, preset: s.preset, dir: s.dir, gen: s.gen, inputUrl }), { stdio: ['pipe', 'ignore', 'pipe'] });
    s.proc = proc;
    const spawnedAt = Date.now();
    proc.stdin.on('error', () => { /* ffmpeg went away; handled on exit */ });
    // ffmpeg missing or not startable: end the share cleanly, never crash the server.
    proc.on('error', (err) => {
      if (s.proc !== proc || s.stopped) return;
      this.log.error(`[screen] Could not start ffmpeg: ${err.message}`);
      s.proc = null;
      this.stop(s.id, 'encoder_failed');
    });
    proc.stderr.on('data', (d) => { s.stderr = (s.stderr + d.toString()).slice(-2000); });
    proc.on('exit', (code, signal) => {
      if (s.proc !== proc || s.stopped) return;
      s.proc = null;
      s.lastError = summarizeError(s.stderr) || `exit ${code === null ? signal : code}`;
      this.log.warn(`[screen] ffmpeg exited (${code === null ? signal : code}) for share ${s.id}: ${s.lastError}`);
      // NVENC failing mid-share (e.g. out of encoder sessions): drop to the CPU.
      if (s.encoder === 'h264_nvenc' && /nvenc|cuda|OpenEncodeSession/i.test(s.stderr)) s.encoder = 'libx264';
      // Arguments rejected at launch (exit 234 = invalid argument, before any
      // input): this ffmpeg wants simpler input settings (D-90).
      if (code === 234 && Date.now() - spawnedAt < 3000 && inputVariant < INPUT_VARIANTS.length - 1) {
        inputVariant++;
        this.log.warn(`[screen] ffmpeg rejected its input settings; trying simpler ones (variant ${inputVariant})`);
      }
      // OBS stopping its stream ends ffmpeg normally: listen again, no failure.
      if (s.obs && code === 0 && !/nvenc|cuda/i.test(s.stderr)) { s.restarts = 0; return this._spawn(s); }
      if (s.restarts++ >= MAX_RESTARTS) return this.stop(s.id, 'encoder_failed');
      this._spawn(s); // the host's next chunk learns the new generation and starts over
    });
  }

  _restart(s) {
    const old = s.proc;
    s.proc = null;
    if (old) { try { old.stdin.end(); old.kill('SIGKILL'); } catch { /* gone */ } }
    this._spawn(s);
  }

  // A chunk from the host's recorder: generation `gen`, sequence `seq`
  // (0 = the start of a recording, carrying the WebM header).
  chunk(id, gen, seq, buffer) {
    const s = this.get(id);
    if (!s || s.stopped) return { ok: false, error: 'no_session' };
    if (!buffer || !buffer.length) return { ok: false, error: 'empty' };
    if (buffer.length > MAX_CHUNK) return { ok: false, error: 'too_large' };
    if (!Number.isInteger(seq) || seq < 0 || !Number.isInteger(gen)) return { ok: false, error: 'bad_seq' };
    s.lastChunkAt = this.now();
    if (s.paused) return { ok: false, error: 'paused' }; // resting: the piece isn't needed
    if (gen !== s.gen) return { ok: false, error: 'restart', gen: s.gen };
    if (!s.proc) return { ok: false, error: 'restart', gen: s.gen };
    if (seq !== s.expectSeq) {
      // A lost chunk: this recording can't continue. A new generation.
      this._restart(s);
      return { ok: false, error: 'restart', gen: s.gen };
    }
    s.expectSeq++;
    s.bytes += buffer.length;
    s.proc.stdin.write(buffer);
    return { ok: true, gen: s.gen };
  }

  stop(id, reason = 'stopped') {
    const s = this.get(id) || this.sessions.get(id);
    if (!s || s.stopped) return null;
    s.stopped = true;
    if (reason !== 'stopped' && reason !== 'replaced') this.log.warn(`[screen] Share ${s.id} ended: ${reason}${s.lastError ? ` (${s.lastError})` : ''}; ${s.bytes} bytes received`);
    this.sessions.delete(s.id);
    if (s.proc) { try { s.proc.stdin.end(); } catch { /* closed */ } const p = s.proc; setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 1500); }
    s.proc = null;
    setTimeout(() => { try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch { /* gone */ } }, 3000);
    this.onEnded(s, reason);
    return s;
  }

  _sweep() {
    const now = this.now();
    for (const s of [...this.sessions.values()]) if (now - s.lastChunkAt > IDLE_MS) this.stop(s.id, 'idle');
  }

  // Serves the playlist (waiting up to 8 s for the first one, so the guest's
  // player doesn't error while ffmpeg starts) and segments.
  async serve(id, file, req, res) {
    const s = this.get(id);
    if (!s || !FILE_RE.test(file)) { res.writeHead(404); return res.end(); }
    const p = path.join(s.dir, file);
    const t = new URL(req.url, 'http://x').searchParams.get('t') || '';
    // A master playlist with the stream's real codecs and size, like
    // Jellyfin's, for players that want one (D-72).
    if (file === 'master.m3u8') {
      for (let i = 0; i < 40 && !fs.existsSync(path.join(s.dir, 'index.m3u8')); i++) await new Promise((r) => setTimeout(r, 200));
      const info = await this._probe(s);
      const attrs = [`BANDWIDTH=${(PRESETS[s.preset].kbps + 160) * 1000}`];
      if (info.width && info.height) attrs.push(`RESOLUTION=${info.width}x${info.height}`);
      if (info.codecs) attrs.push(`CODECS="${info.codecs}"`);
      if (info.fps) attrs.push(`FRAME-RATE=${info.fps.toFixed(3)}`);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
      return res.end(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:${attrs.join(',')}\nindex.m3u8?t=${encodeURIComponent(t)}\n`);
    }
    if (file === 'index.m3u8') {
      for (let i = 0; i < 40 && !fs.existsSync(p); i++) await new Promise((r) => setTimeout(r, 200));
      let text;
      try { text = fs.readFileSync(p, 'utf8'); } catch { res.writeHead(404); return res.end(); }
      // Segment URIs carry the same signed token as the playlist.
      text = text.replace(/^(seg-\d+-\d{5}\.ts)$/gm, (m) => `${m}?t=${encodeURIComponent(t)}`);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
      return res.end(text);
    }
    fs.stat(p, (err, st) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': st.size, 'Cache-Control': 'private, max-age=60' });
      const rs = fs.createReadStream(p);
      rs.on('error', () => res.destroy());
      rs.pipe(res);
    });
  }

  // Codecs and size, read once from the first segment (ffprobe is quick).
  _probe(s) {
    if (s.probe) return s.probe;
    s.probe = new Promise((resolve) => {
      const first = fs.readdirSync(s.dir).filter((f) => /^seg-\d+-\d{5}\.ts$/.test(f)).sort()[0];
      if (!first) { s.probe = null; return resolve({}); }
      execFile(this.ffprobe || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,profile,level,width,height,r_frame_rate', '-of', 'json', path.join(s.dir, first)], { timeout: 5000 }, (err, out) => {
        if (err) { s.probe = null; return resolve({}); }
        try {
          const streams = JSON.parse(out).streams || [];
          const v = streams.find((x) => x.codec_type === 'video');
          const a = streams.find((x) => x.codec_type === 'audio');
          const prof = { High: '6400', Main: '4d40', Baseline: '42e0', 'Constrained Baseline': '42e0' };
          const codecs = [];
          if (v && v.codec_name === 'h264') codecs.push(`avc1.${prof[v.profile] || '6400'}${Number(v.level || 41).toString(16).padStart(2, '0')}`);
          if (a && a.codec_name === 'aac') codecs.push('mp4a.40.2');
          const [n, dd] = String((v && v.r_frame_rate) || '0/1').split('/').map(Number);
          resolve({ width: v && v.width, height: v && v.height, codecs: codecs.join(','), fps: dd ? Math.min(60, n / dd) : null });
        } catch { s.probe = null; resolve({}); }
      });
    });
    return s.probe;
  }

  // A 4-second synthetic recording through the exact encoder command a
  // share uses, in this container. Tells the status page whether sharing
  // works before anyone tries it (D-87).
  async selfTest({ timeoutMs = 30000 } = {}) {
    let first = null;
    for (let v = 0; v < INPUT_VARIANTS.length; v++) {
      const r = await this._selfTestOnce(v, timeoutMs);
      if (!first) first = r;
      if (r.ok) {
        inputVariant = v;
        // Normal for some ffmpeg builds: a note, not a problem (it was listed
        // under Recent problems at every start, reported).
        if (v > 0) (this.log.info || this.log.log || (() => {})).call(this.log, `[screen] Using this ffmpeg's compatible input settings (variant ${v}); the usual ones: ${first.error}`);
        return { ...r, variant: v, firstError: v > 0 ? first.error : undefined };
      }
    }
    return { ...first, variant: null };
  }

  _selfTestOnce(variant, timeoutMs) {
    return new Promise((resolve) => {
      const dir = path.join(this.dir, `selftest-${Date.now()}`);
      fs.mkdirSync(dir, { recursive: true });
      const encoder = pickEncoder(this.ffmpeg);
      const started = Date.now();
      let err = '';
      const gen = spawn(this.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'libopus', '-shortest', '-f', 'matroska', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
      const enc = spawn(this.ffmpeg, ffmpegArgs({ encoder, preset: 'movie', dir, gen: 1, input: INPUT_VARIANTS[variant] }), { stdio: ['pipe', 'ignore', 'pipe'] });
      const done = (result) => {
        clearTimeout(timer);
        try { gen.kill('SIGKILL'); enc.kill('SIGKILL'); } catch { /* gone */ }
        setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } }, 500);
        resolve({ ...result, encoder, ms: Date.now() - started, at: Date.now() });
      };
      const timer = setTimeout(() => done({ ok: false, error: 'timed out' }), timeoutMs);
      gen.on('error', (e) => done({ ok: false, error: `ffmpeg not startable: ${e.message}` }));
      enc.on('error', (e) => done({ ok: false, error: `ffmpeg not startable: ${e.message}` }));
      gen.stdout.pipe(enc.stdin);
      enc.stdin.on('error', () => {});
      enc.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
      enc.on('exit', (code) => {
        let segs = 0;
        try { segs = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).length; } catch { /* none */ }
        done(segs > 0 && (code === 0 || code === null) ? { ok: true, segments: segs } : { ok: false, error: summarizeError(err) || `exit ${code}`, segments: segs });
      });
    });
  }

  describe(id) {
    const s = this.get(id);
    return s ? { id: s.id, preset: s.preset, encoder: s.encoder, startedAt: s.startedAt, bytes: s.bytes, restarts: s.restarts } : null;
  }
}

module.exports = { ScreenShares, PRESETS, ffmpegArgs, pickEncoder, summarizeError, INPUT_VARIANTS };
