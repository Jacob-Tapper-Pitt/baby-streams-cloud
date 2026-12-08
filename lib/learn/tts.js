// lib/learn/tts.js — the server's voice for Learn (spec 23.6.4, D-202): the
// same clear voice on every device (a phone's own voice may have no Chinese,
// or a poor one). Cloud version (RFC 0001): Amazon Polly's neural voices
// (Zhiyu for Mandarin, Joanna for English), each phrase made once and kept in
// the media bucket at tts/<lang>/<sha1>.mp3.
const crypto = require('crypto');

const MAX_CHARS = 200;
const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

class Voice {
  constructor({ polly, blobs, log = console }) {
    this.polly = polly; this.blobs = blobs; this.log = log;
    this.making = new Map(); // key -> promise (two asks for one phrase make it once)
    this.failed = null;
  }
  status() { return { zh: true, en: true, installing: false, failed: this.failed }; }
  install() {} // nothing to fetch: Polly is a service
  key(text, lang) { return `tts/${lang}/${crypto.createHash('sha1').update(`polly-neural|${lang}|${text}`).digest('hex')}.mp3`; }

  // The phrase as MP3 (a Buffer), or null (the page then uses the device's voice).
  async say(text, lang) {
    const t = clean(text);
    if (!t || t.length > MAX_CHARS || (lang !== 'zh' && lang !== 'en')) return null;
    const k = this.key(t, lang);
    const have = await this.blobs.get(k).catch(() => null);
    if (have) return have;
    if (!this.making.has(k)) {
      this.making.set(k, (async () => {
        try {
          const audio = await this.polly.speak(t, lang);
          this.blobs.put(k, audio, 'audio/mpeg');
          this.failed = null;
          return audio;
        } catch (err) {
          this.failed = `${err.name || 'error'}: ${err.message}`;
          this.log.warn(`[learn] Polly could not say a ${lang} phrase (${this.failed})`);
          return null;
        } finally { setTimeout(() => this.making.delete(k), 1000).unref(); }
      })());
    }
    return this.making.get(k);
  }
}

module.exports = { Voice };
