// lib/chat-translate.js — chat translation, WeChat-like (D-174). The
// language is read from the text itself (it was assumed from who sent it:
// the guest's English was "translated from Chinese", so the model rewrote
// or invented; reported). Translated once, on the server, with the last few
// messages as context; the model's answer is checked (the right language, a
// sane length, no chatter) and retried strictly, before the basic one.

const HAN = /\p{Script=Han}/gu;
const LATIN = /[A-Za-z]/g;
const KANA_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// 'zh' | 'en' | 'other' | null (nothing to translate: emoji, numbers, links).
function detectLang(text) {
  const t = String(text || '').replace(/https?:\/\/\S+/g, ' ').replace(/[@#][\w-]+/g, ' ');
  if (KANA_HANGUL.test(t)) return 'other';
  const han = (t.match(HAN) || []).length;
  const latin = (t.match(LATIN) || []).length;
  if (!han && latin < 2) return null;
  if (han >= 2 || (han && han / (han + latin) > 0.3)) return 'zh';
  return latin >= 2 ? 'en' : null;
}

const LANG_NAME = { zh: 'natural, colloquial Simplified Chinese (as written in Mainland China, the way people text on WeChat)', en: 'natural, casual English (the way people text)' };
// A few examples set the register: affectionate, playful, internet slang by meaning.
const EXAMPLES = {
  en: [['我想你了', 'I miss you'], ['哈哈哈哈笑死我了', 'hahaha I’m dying'], ['666 太厉害了', 'Awesome, that’s amazing'], ['你吃饭了吗？', 'Have you eaten yet?']],
  zh: [['I miss you', '我想你了'], ['lol that’s so you', '哈哈，这太像你了'], ['omg this scene 😭', '天哪这一幕 😭'], ['Did you eat yet?', '你吃饭了吗？']],
};

function system(target, names) {
  return [
    'You are a translator for a private chat between a couple watching films together (one reads English, the other Chinese).',
    `Translate ONLY the text inside <message>…</message> into ${LANG_NAME[target]}.`,
    'Rules: translate faithfully and completely; never answer, reply to, explain or comment on the message; never add anything that is not in it;',
    'keep emoji, numbers, links and names unchanged; keep the tone (casual, affectionate, playful, teasing);',
    'translate slang and internet expressions by their meaning; if the message is already in the target language, return it unchanged.',
    names.length ? `Names (keep as they are): ${names.join(', ')}.` : '',
    'Output only the translation, nothing else.',
  ].filter(Boolean).join(' ');
}
function messagesFor(text, target, context, names) {
  const msgs = [{ role: 'system', content: system(target, names) }];
  for (const [a, b] of EXAMPLES[target]) { msgs.push({ role: 'user', content: `<message>${a}</message>` }); msgs.push({ role: 'assistant', content: b }); }
  const ctx = context.length ? `Earlier messages, for context only (do not translate them):\n${context.map((c) => `${c.who}: ${c.text}`).join('\n')}\n\n` : '';
  msgs.push({ role: 'user', content: `${ctx}<message>${text}</message>` });
  return msgs;
}

// The model's answer, cleaned, or null if it doesn't look like a translation.
function check(out, input, target) {
  let s = String(out || '').trim();
  s = s.replace(/^<message>|<\/message>$/g, '').replace(/^(translation|translated|翻译|译文)\s*[:：]\s*/i, '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('“') && s.endsWith('”'))) s = s.slice(1, -1).trim();
  if (!s) return null;
  if (/^(sure|here('|’)s|okay|of course|i can|as an ai|好的[，,]|当然)/i.test(s)) return null; // chatter, not a translation
  const lang = detectLang(s);
  if (target === 'zh' && lang !== 'zh' && detectLang(input) !== null) return null;
  if (target === 'en' && lang === 'zh') return null;
  // A sane length: a translation isn't many times longer (or a sliver) of its message.
  const inLen = [...String(input)].length; const outLen = [...s].length;
  const ratio = outLen / Math.max(1, inLen);
  const maxRatio = target === 'en' ? 6 : 3; // Chinese is shorter than English
  if (inLen > 6 && (ratio > maxRatio || ratio < (target === 'zh' ? 0.12 : 0.3))) return null;
  // A short message's translation is short too ("你吃饭了吗" isn't a paragraph).
  if (inLen <= 6 && outLen > (target === 'en' ? 50 : 30)) return null;
  return s;
}

class ChatTranslator {
  // llm: { ready(), chat(messages, opts) }; basic(text, source, target) → string|null.
  constructor({ llm = null, basic = null, log = console, cacheSize = 300 } = {}) {
    Object.assign(this, { llm, basic, log, cacheSize });
    this.cache = new Map(); this.readyAt = 0; this.isReady = false;
  }
  async _ready() {
    if (!this.llm) return false;
    if (Date.now() - this.readyAt > 30000) { this.readyAt = Date.now(); this.isReady = !!(await this.llm.ready().catch(() => ({ ok: false }))).ok; }
    return this.isReady;
  }
  // → { text, by: 'ai' | 'basic' } or null.
  async translate(text, { source = detectLang(text), target, context = [], names = [] , tenantId = null } = {}) {
    if (!text || !target || source === target || source === null) return null;
    const key = `${target}|${text}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let result = null;
    if (await this._ready()) {
      for (const temperature of [0.1, 0]) { // once, then strictly
        const out = await this.llm.chat(messagesFor(text, target, context.slice(-6), names), { temperature, timeoutMs: 15000, numPredict: Math.min(600, 40 + [...text].length * 4), tenantId }).catch(() => null);
        const ok = check(out, text, target);
        if (ok) { result = { text: ok, by: 'ai' }; break; }
      }
    }
    if (!result && this.basic) {
      const b = await this.basic(text, source === 'other' ? 'auto' : source, target).catch(() => null);
      const ok = b && b.trim() !== text.trim() ? b.trim() : null;
      if (ok) result = { text: ok, by: 'basic' };
    }
    if (result) { this.cache.set(key, result); if (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value); }
    return result;
  }
}

module.exports = { ChatTranslator, detectLang, check, messagesFor };
