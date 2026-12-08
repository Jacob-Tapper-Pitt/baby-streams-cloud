// lib/media/register.js — a copy of lambda/pipeline/register.js (the Lambda
// package can't reach lib/): the catalog fields for a converted upload, used
// by the local pipeline. tests/pipeline.test.js keeps the two the same.
function registered({ tenantId, id, probe }) {
  const p = probe || {};
  const dur = Number(p.durationSeconds) || null;
  return {
    state: 'ready',
    hls: `/media/${tenantId}/${id}/master.m3u8`,
    // The second capture (20 s in) is rarely a black frame; very short videos only have the first.
    poster: `/media/${tenantId}/${id}/poster.${dur && dur > 21 ? '0000001' : '0000000'}.jpg`,
    runtimeSeconds: dur,
    sourceHeight: p.video ? p.video.height || null : null,
    audio: (p.audio || []).map((a) => ({ index: a.track, lang: a.lang || null, label: a.label || '' })),
    embeddedSubs: (p.embeddedSubs || []).map((s) => ({ key: s.key, language: s.lang || null, label: s.label || '' })),
    readyAt: Date.now(),
    error: null,
  };
}

function failed({ error }) {
  const e = error || {};
  return { state: 'failed', error: String(e.Cause || e.Error || e.message || e || 'conversion failed').slice(0, 300), failedAt: Date.now() };
}

// An S3 "Object Created" event (through EventBridge) → the upload, or null
// for anything that isn't an original (the probe's own extracted subtitles).
const KEY_RE = /^uploads\/([A-Za-z0-9-]{1,64})\/(up-[A-Za-z0-9_-]{12})\/source\.[a-z0-9]{2,5}$/;
function parseEvent(event) {
  const d = (event && event.detail) || {};
  const bucket = d.bucket && d.bucket.name;
  const key = d.object && decodeURIComponent(String(d.object.key || '').replace(/\+/g, ' '));
  const m = KEY_RE.exec(key || '');
  return bucket && m ? { bucket, key, tenantId: m[1], id: m[2] } : null;
}

module.exports = { registered, failed, parseEvent };
