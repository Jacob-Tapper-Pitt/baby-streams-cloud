// public/js/explain.js — "Explain this line" (RFC 0001): while the video is
// paused on a subtitle, a chip offers to explain it; the answer comes from
// our own model (the llm-proxy), streamed word by word, in the reader's
// language. Counted against the room's owner's monthly AI use.
(function () {
  'use strict';
  function create({ t, getLine, headers, target, anchor }) {
    const host = (anchor && anchor.parentElement) || document.body;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'explain-chip'; btn.hidden = true; btn.textContent = t('explainLine');
    const card = document.createElement('div');
    card.className = 'explain-card'; card.hidden = true; card.setAttribute('role', 'dialog');
    card.innerHTML = '<div class="explain-head"><span class="explain-line"></span><button type="button" class="icon-btn small explain-close" aria-label="Close">✕</button></div><p class="explain-text" aria-live="polite"></p>';
    host.appendChild(btn); host.appendChild(card);
    const out = card.querySelector('.explain-text');
    let ctl = null;

    async function explain() {
      const cur = getLine();
      if (!cur) return;
      card.hidden = false; btn.hidden = true;
      card.querySelector('.explain-line').textContent = cur.line;
      out.textContent = '…';
      if (ctl) ctl.abort();
      ctl = new AbortController();
      try {
        const r = await fetch('/api/v1/llm/explain', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify({ line: cur.line, context: cur.context, target: target() }), signal: ctl.signal });
        if (r.status === 429) { out.textContent = t('explainQuota'); return; }
        if (!r.ok || !r.body) { out.textContent = t('explainUnavailable'); return; }
        out.textContent = '';
        const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let k;
          while ((k = buf.indexOf('\n\n')) >= 0) {
            const ev = buf.slice(0, k); buf = buf.slice(k + 2);
            const data = ev.split('\n').find((l) => l.startsWith('data:'));
            if (!data) continue;
            let d; try { d = JSON.parse(data.slice(5)); } catch { continue; }
            if (d.t) out.textContent += d.t;
            if (d.error) out.textContent += ` (${t('explainUnavailable')})`;
          }
        }
      } catch (e) { if (e.name !== 'AbortError') out.textContent = t('explainUnavailable'); }
    }
    function hide() { card.hidden = true; if (ctl) { ctl.abort(); ctl = null; } }
    btn.addEventListener('click', explain);
    card.querySelector('.explain-close').addEventListener('click', hide);
    return {
      // Called when the video pauses or plays: the chip only while paused on a line.
      update({ paused }) {
        if (!paused) { btn.hidden = true; hide(); return; }
        btn.hidden = !card.hidden || !getLine();
      },
    };
  }
  window.ExplainUI = { create };
}());
