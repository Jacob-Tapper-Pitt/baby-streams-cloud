// lib/subtitles/llm.js — translation by our own model (RFC 0001): a client of
// the llm-proxy (FastAPI in front of vLLM, its own ECS service), reached over
// Service Connect with the internal secret. The prompts, the structured
// output (exactly one line per input), the chat-first scheduling and the
// token metering all live in the proxy; this keeps the interface core used
// with the laptop's local model:
//
//   chat(messages, opts)                 core's chat translator (its own prompt)
//   translate(lines, context, opts)      subtitle lines (null: the caller falls back)
//   translateList(lines, source, target) lyrics or other lists
//   translateText(text, source, target)  one chat message
//   ready()                              { ok } once the model is loaded
//
// opts.tenantId names whose tokens they are (each owner's monthly quota).
// A 429 (out of tokens) or 503 (busy) is null too: Amazon Translate steps in.

function makeLlmTranslator({ url, secret = '', model = 'vLLM', fetchImpl = globalThis.fetch, timeoutMs = 120000 }) {
  if (!url) return null;
  const base = url.replace(/\/+$/, '');
  const post = async (path, body, t = timeoutMs) => {
    try {
      const r = await fetchImpl(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BS-Internal': secret }, body: JSON.stringify(body), signal: AbortSignal.timeout(t) });
      if (!r.ok) return null;
      const d = await r.json();
      return d && d.ok ? d : null;
    } catch { return null; }
  };
  const tenant = (o) => (o && o.tenantId) || 'system';
  return {
    model,
    async chat(messages, { temperature = 0.1, timeoutMs: t = 15000, numPredict = 400, tenantId } = {}) {
      const d = await post('/internal/chat', { messages, temperature, maxTokens: numPredict, timeoutSeconds: Math.ceil(t / 1000), tenantId: tenant({ tenantId }) }, t + 2000);
      return d && typeof d.text === 'string' ? d.text : null;
    },
    async translate(lines, context = [], { tenantId } = {}) {
      const d = await post('/internal/translate', { mode: 'subtitles', lines, context, source: 'en', target: 'zh', tenantId: tenant({ tenantId }) });
      return d && Array.isArray(d.lines) && d.lines.length === lines.length ? d.lines : null;
    },
    async translateList(lines, source, target, { tenantId } = {}) {
      const d = await post('/internal/translate', { mode: 'lyrics', lines, source, target, tenantId: tenant({ tenantId }) });
      return d && Array.isArray(d.lines) && d.lines.length === lines.length ? d.lines : null;
    },
    async translateText(text, source, target, { timeoutMs: t = 6000, tenantId } = {}) {
      const d = await post('/internal/translate', { mode: 'text', text, source, target, timeoutSeconds: Math.ceil(t / 1000), tenantId: tenant({ tenantId }) }, t + 2000);
      return d && typeof d.text === 'string' ? d.text : null;
    },
    async ready() {
      try {
        const r = await fetchImpl(`${base}/healthz`, { signal: AbortSignal.timeout(3000) });
        if (r.ok) return { ok: true };
        return { ok: false, reason: r.status === 503 ? 'model_loading' : 'unreachable' };
      } catch (err) {
        const code = (err && err.cause && err.cause.code) || (err && err.code) || '';
        return { ok: false, reason: /ENOTFOUND|EAI_AGAIN/.test(code) ? 'not_running' : 'unreachable', code };
      }
    },
  };
}

module.exports = { makeLlmTranslator };
