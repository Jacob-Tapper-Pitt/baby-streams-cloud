// public/js/status.js — the host's status page (spec 18.3). Refreshes every 5 s.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let session = '';
  const Auth = window.BSAuth; session = Auth.signedIn() ? 'yes' : '';
  let report = '';
  const LABEL = { ok: 'All good', warn: 'Needs a look', fail: 'Problem' };

  function render(s) {
    $('overall').textContent = LABEL[s.overall];
    $('overall').dataset.status = s.overall;
    $('updated').textContent = `Updated ${new Date(s.at).toLocaleTimeString()}`;
    const root = $('cards');
    root.innerHTML = '';
    for (const c of s.cards) {
      const sec = document.createElement('section');
      sec.className = `panel status-card ${c.status}`;
      sec.dataset.card = c.id;
      const h = document.createElement('h2');
      const dot = document.createElement('span');
      dot.className = 'status-dot';
      h.append(dot, document.createTextNode(c.title));
      const ul = document.createElement('ul');
      for (const line of c.lines) {
        const li = document.createElement('li');
        if (typeof line === 'string') { li.textContent = line; ul.appendChild(li); continue; }
        // A line with buttons (jobs: cancel, retry, resume; D-136).
        const text = document.createElement('span'); text.className = 'line-text'; text.textContent = line.text;
        li.className = `with-actions${(line.actions || []).length > 1 ? ' many' : ''}`;
        li.appendChild(text);
        for (const a of line.actions || []) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn small line-action'; b.textContent = a.label;
          b.addEventListener('click', async () => {
            // A job's log (D-145): opens under its line, closes on a second tap.
            if (a.get) {
              const open = li.nextElementSibling && li.nextElementSibling.classList.contains('job-log') ? li.nextElementSibling : null;
              if (open) { open.remove(); return; }
              const pre = document.createElement('li'); pre.className = 'job-log';
              const code = document.createElement('pre'); code.textContent = '…'; pre.appendChild(code);
              li.after(pre);
              try {
                const d = await Auth.fetch(a.get).then((r) => r.json());
                const hh = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                code.textContent = d.ok ? (d.lines.map((l) => `${hh(l.at)}  ${l.text}`).join('\n') || '(empty)') : 'This job’s log is no longer kept.';
              } catch { code.textContent = 'Couldn’t load the log.'; }
              return;
            }
            b.disabled = true;
            try { await Auth.fetch(a.post, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch { /* the refresh shows the state */ }
            load();
          });
          li.appendChild(b);
        }
        ul.appendChild(li);
      }
      sec.append(h, ul);
      root.appendChild(sec);
    }
  }

  async function load() {
    if (!session) { $('signedOut').hidden = false; $('updated').textContent = ''; return; }
    try {
      const r = await Auth.fetch('/api/status', { cache: 'no-store' });
      if (r.status === 401) { $('signedOut').hidden = false; $('cards').innerHTML = ''; return; }
      const s = await r.json();
      if (!s.ok) return;
      report = s.report;
      render(s);
    } catch {
      $('updated').textContent = 'Couldn’t reach the server.';
    }
  }

  $('copyReport').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(report); $('copyMsg').textContent = 'Copied — paste it into a message.'; } catch { $('copyMsg').textContent = 'Couldn’t copy.'; }
    setTimeout(() => { $('copyMsg').textContent = ''; }, 2500);
  });
  load();
  setInterval(() => { if (!document.hidden) load(); }, 5000);
}());
