// public/js/pitch.js — a singer's pitch from the mic (D-189): YIN, as the
// server reads the song's melody. Float samples in, MIDI (fractional) or 0.
(function (root) {
  function yinPitch(buf, rate, { fmin = 80, fmax = 1000, threshold = 0.15 } = {}) {
    // Half the rate: plenty for a voice, and light enough for a phone.
    const n = Math.floor(buf.length / 2); const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = (buf[2 * i] + buf[2 * i + 1]) / 2;
    const sr = rate / 2;
    let rms = 0; for (let i = 0; i < n; i++) rms += x[i] * x[i]; rms = Math.sqrt(rms / n);
    if (rms < 0.01) return 0; // quiet: not singing
    const tmin = Math.floor(sr / fmax); const tmax = Math.min(Math.ceil(sr / fmin), Math.floor(n / 2)); const w = n - tmax;
    const d = new Float32Array(tmax + 1);
    for (let tau = 1; tau <= tmax; tau++) { let s = 0; for (let i = 0; i < w; i++) { const v = x[i] - x[i + tau]; s += v * v; } d[tau] = s; }
    let run = 0; d[0] = 1;
    for (let tau = 1; tau <= tmax; tau++) { run += d[tau]; d[tau] = run ? (d[tau] * tau) / run : 1; }
    for (let tau = tmin; tau < tmax; tau++) {
      if (d[tau] < threshold) {
        while (tau + 1 < tmax && d[tau + 1] < d[tau]) tau++;
        const a = d[tau - 1], b = d[tau], c = d[tau + 1]; const den = a + c - 2 * b;
        const t = den ? tau + (a - c) / (2 * den) : tau;
        return 69 + 12 * Math.log2(sr / t / 440);
      }
    }
    return 0;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { yinPitch };
  else root.yinPitch = yinPitch;
}(typeof window !== 'undefined' ? window : globalThis));
