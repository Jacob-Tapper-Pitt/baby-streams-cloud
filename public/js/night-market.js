// public/js/night-market.js — Play's look: a night market (夜市) that's also an
// arcade. One neon sign at the top (where the other is, an invitation), then
// stalls grouped by how you play: together, face to face, talking, a move a day.
// It moves the shelf's existing pieces into those groups (nothing is copied, so
// every button keeps working) and paints a scene for each game's stall.
(function () {
  'use strict';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const zh = () => window.I18N && /^zh/.test(window.I18N.lang);
  const T = (en, cn) => (zh() ? cn : en);
  const sky = (id) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2E1838"/><stop offset="1" stop-color="#1F1226"/></linearGradient><radialGradient id="${id}g" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#F3CF91" stop-opacity="0.55"/><stop offset="1" stop-color="#F3CF91" stop-opacity="0"/></radialGradient></defs><rect width="320" height="180" fill="url(#${id})"/>`;
  const lantern = (x, y, s, id) => `<g transform="translate(${x} ${y}) scale(${s})"><circle r="26" fill="url(#${id}g)"/><path d="M0-22v-8" stroke="#F3CF91" stroke-width="2"/><rect x="-8" y="-20" width="16" height="4" rx="1.5" fill="#F3CF91"/><ellipse rx="13" ry="12" fill="#C2364D"/><path d="M0-12v24M-6-10c-3 6-3 14 0 20M6-10c3 6 3 14 0 20" stroke="#8A1C30" stroke-width="1.4" fill="none"/><rect x="-6" y="11" width="12" height="3" rx="1.2" fill="#F3CF91"/><path d="M0 14v8" stroke="#F3CF91" stroke-width="1.5"/></g>`;
  const eaves = '<path d="M0 150 L30 150 L38 138 L70 138 L78 150 L120 150 L126 132 L170 132 L176 150 L210 150 L216 140 L256 140 L262 150 L320 150 L320 180 L0 180Z" fill="#170C1C"/><path d="M28 151 Q54 128 80 151M118 151 Q148 120 178 151M208 151 Q236 130 264 151" fill="none" stroke="#2D1A33" stroke-width="3"/>';
  const spirit = (x, y, c, d) => `<g transform="translate(${x} ${y})"><ellipse rx="12" ry="11" fill="${c}"/><ellipse rx="12" ry="11" fill="none" stroke="${d}" stroke-width="1.5" opacity="0.5"/><circle cx="-4" cy="-2" r="1.8" fill="#1F1226"/><circle cx="4" cy="-2" r="1.8" fill="#1F1226"/><circle cx="-7" cy="3" r="1.6" fill="#E57A97" opacity="0.6"/><circle cx="7" cy="3" r="1.6" fill="#E57A97" opacity="0.6"/></g>`;
  const ART = {
    lantern: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('lpS')}<circle cx="258" cy="46" r="26" fill="#3A2342"/><path d="M0 22 Q80 44 160 26 T320 30" fill="none" stroke="#5A3A5E" stroke-width="1.2"/>${lantern(40, 40, 0.9, 'lpS')}${lantern(105, 46, 1.05, 'lpS')}${lantern(175, 38, 0.95, 'lpS')}${lantern(236, 44, 0.85, 'lpS')}${eaves}<rect x="60" y="128" width="96" height="9" rx="3" fill="#3A2342"/><rect x="60" y="128" width="96" height="3" rx="1.5" fill="#5A2B42"/>${spirit(88, 116, '#F4A7B9', '#E57A97')}${spirit(124, 116, '#B9A0E6', '#9F84D6')}<g transform="translate(268 118)"><rect x="-16" y="-26" width="32" height="38" fill="#C2364D" opacity="0.25"/><path d="M-16 12V-26H16V12" stroke="#C2364D" stroke-width="3" fill="none"/><rect x="-20" y="-31" width="40" height="5" rx="2" fill="#F3CF91"/></g></svg>`,
    tea: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('thS')}<circle cx="70" cy="40" r="60" fill="url(#thSg)"/><rect x="0" y="118" width="320" height="62" fill="#3A2342"/><rect x="0" y="118" width="320" height="6" fill="#5A2B42"/><g transform="translate(110 98)"><path d="M-34 0c0-22 15-34 34-34s34 12 34 34c0 14-15 22-34 22s-34-8-34-22z" fill="#8FD6C8"/><path d="M-34 0c0-22 15-34 34-34s34 12 34 34" fill="none" stroke="#5FB3A3" stroke-width="3"/><path d="M34-6c14-2 22 8 18 18" stroke="#8FD6C8" stroke-width="6" fill="none" stroke-linecap="round"/><path d="M-34-8c-12-6-24-2-26 8" stroke="#8FD6C8" stroke-width="5" fill="none" stroke-linecap="round"/><rect x="-10" y="-42" width="20" height="9" rx="4" fill="#5FB3A3"/><path d="M-10-56c-4 6 4 8 0 14M4-60c-4 6 4 8 0 14" stroke="#CDB3C6" stroke-width="2" fill="none" stroke-linecap="round" opacity="0.7"/></g><g transform="translate(200 110)"><path d="M-14 0h28l-4 14h-20z" fill="#F7E9EF"/><path d="M-14 0h28" stroke="#E0A36B" stroke-width="2"/></g><g transform="translate(250 108)"><ellipse cx="0" cy="8" rx="28" ry="9" fill="#C9975B"/><rect x="-28" y="-6" width="56" height="14" fill="#B8824A"/><ellipse cx="0" cy="-6" rx="28" ry="9" fill="#D9AA6A"/><path d="M-16-8c3-5 8-5 11 0M2-8c3-5 8-5 11 0" stroke="#F7E9EF" stroke-width="3" fill="none"/></g><g transform="translate(270 40) rotate(6)"><rect x="-22" y="-24" width="44" height="52" rx="3" fill="#F7E9EF"/><rect x="-22" y="-24" width="44" height="7" rx="3" fill="#C2364D"/><rect x="-14" y="-8" width="28" height="4" rx="2" fill="#CDB3C6"/><rect x="-14" y="2" width="20" height="4" rx="2" fill="#CDB3C6"/><rect x="-14" y="14" width="28" height="4" rx="2" fill="#5FB3A3"/></g></svg>`,
    four: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('frS')}<rect x="70" y="40" width="180" height="128" rx="14" fill="#3A2342"/>${[0,1,2,3,4,5,6].map((c) => [0,1,2,3,4].map((r) => `<circle cx="${92 + c * 23}" cy="${60 + r * 23}" r="8.5" fill="#1F1226"/>`).join('')).join('')}${[[3,4,'#F4A7B9'],[3,3,'#F4A7B9'],[4,4,'#B9A0E6'],[2,4,'#B9A0E6'],[3,2,'#F4A7B9'],[4,3,'#B9A0E6'],[5,4,'#F4A7B9']].map(([c,r,col]) => `<circle cx="${92 + c * 23}" cy="${60 + r * 23}" r="8.5" fill="${col}"/>`).join('')}<circle cx="${92 + 3 * 23}" cy="22" r="8.5" fill="#F4A7B9"/><path d="M161 4v8M155 8v6M167 8v6" stroke="#F4A7B9" stroke-width="2" stroke-linecap="round" opacity="0.6"/></svg>`,
    gomoku: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('gmS')}<rect x="60" y="20" width="200" height="150" rx="10" fill="#C9975B"/><g stroke="#8A6234" stroke-width="1">${[0,1,2,3,4,5,6,7].map((i) => `<path d="M${76 + i * 24} 34V158M76 ${34 + i * 17.7}H244"/>`).join('')}</g>${[[1,2,'#F4A7B9'],[2,3,'#F4A7B9'],[3,4,'#F4A7B9'],[4,5,'#F4A7B9'],[2,2,'#B9A0E6'],[3,3,'#B9A0E6'],[5,3,'#B9A0E6'],[4,2,'#B9A0E6']].map(([c,r,col]) => `<circle cx="${76 + c * 24}" cy="${34 + r * 17.7}" r="8" fill="${col}" stroke="#1F1226" stroke-opacity="0.25"/>`).join('')}<circle cx="${76 + 5 * 24}" cy="${34 + 6 * 17.7}" r="8" fill="#F4A7B9" stroke="#F3CF91" stroke-width="2.5"/></svg>`,
    boxes: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('dbS')}<rect x="112" y="40" width="46" height="46" rx="5" fill="#F4A7B9"/><rect x="162" y="90" width="46" height="46" rx="5" fill="#B9A0E6"/><g stroke-width="5" stroke-linecap="round"><path d="M110 38h50M110 38v50M160 38v50M110 88h50" stroke="#F4A7B9"/><path d="M160 88h50M160 88v50M210 88v50M160 138h50" stroke="#B9A0E6"/><path d="M210 38h50" stroke="#F4A7B9" opacity="0.5"/></g>${[0,1,2,3].map((c) => [0,1,2,3].map((r) => `<circle cx="${110 + c * 50}" cy="${38 + r * 50}" r="5" fill="#CDB3C6"/>`).join('')).join('')}</svg>`,
    pairs: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('mpS')}<g transform="translate(120 96) rotate(-14)"><rect x="-30" y="-42" width="60" height="84" rx="8" fill="#3A2342" stroke="#4C2D52" stroke-width="2"/><circle r="14" fill="none" stroke="#4C2D52" stroke-width="2"/></g><g transform="translate(160 90)"><rect x="-30" y="-42" width="60" height="84" rx="8" fill="#2D1A33" stroke="#F4A7B9" stroke-width="2.5"/><path d="M8-18a16 16 0 1 0 9 28A18 18 0 0 1 8-18z" fill="#F3CF91"/></g><g transform="translate(200 96) rotate(14)"><rect x="-30" y="-42" width="60" height="84" rx="8" fill="#2D1A33" stroke="#F4A7B9" stroke-width="2.5"/><path d="M8-18a16 16 0 1 0 9 28A18 18 0 0 1 8-18z" fill="#F3CF91"/></g></svg>`,
    draw: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('dwS')}<path d="M120 170L150 40M200 170L170 40" stroke="#8A5A78" stroke-width="6"/><rect x="110" y="34" width="100" height="76" rx="4" fill="#FFFDF7"/><circle cx="148" cy="80" r="14" fill="none" stroke="#2D1A33" stroke-width="3"/><circle cx="148" cy="60" r="9" fill="none" stroke="#2D1A33" stroke-width="3"/><path d="M176 64c8-6 16-2 18 6" stroke="#E57A97" stroke-width="3" fill="none" stroke-linecap="round"/><g transform="translate(238 96) rotate(40)"><rect x="-4" y="-30" width="8" height="44" rx="3" fill="#F3CF91"/><path d="M-4 14h8l-4 12z" fill="#2D1A33"/></g><g transform="translate(70 70)"><path d="M-22-14h44a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H-6l-10 9v-9h-6a8 8 0 0 1-8-8v-16a8 8 0 0 1 8-8z" fill="#3A2342"/><text x="0" y="6" text-anchor="middle" font-size="16" font-weight="700" fill="#B9A0E6">?</text></g></svg>`,
    canvas: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('dtS')}<rect x="70" y="30" width="180" height="120" rx="8" fill="#FFFDF7"/><path d="M96 120c20-50 50-60 70-40s40 10 60-30" stroke="#E57A97" stroke-width="6" fill="none" stroke-linecap="round"/><path d="M100 70c30 10 50 40 90 40s40-20 40-20" stroke="#9F84D6" stroke-width="6" fill="none" stroke-linecap="round"/><circle cx="226" cy="50" r="7" fill="#E57A97"/><circle cx="230" cy="90" r="7" fill="#9F84D6"/></svg>`,
    wyr: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('wyS')}<g transform="translate(160 96)"><rect x="-4" y="-30" width="8" height="84" fill="#5A2B42"/><path d="M-6-34h-74l-14 14 14 14h74z" fill="#F4A7B9"/><path d="M6-4h74l14 14-14 14H6z" fill="#B9A0E6"/><circle cx="-46" cy="-20" r="5" fill="#1F1226" opacity="0.5"/><circle cx="46" cy="10" r="5" fill="#1F1226" opacity="0.5"/></g></svg>`,
    know: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('kmS')}<g transform="translate(120 82)"><path d="M-40-26h80a12 12 0 0 1 12 12v28a12 12 0 0 1-12 12H-6l-14 14V26h-20a12 12 0 0 1-12-12v-28a12 12 0 0 1 12-12z" fill="#F4A7B9"/></g><g transform="translate(204 104)"><path d="M-40-26h80a12 12 0 0 1 12 12v28a12 12 0 0 1-12 12H20v14L6 26h-46a12 12 0 0 1-12-12v-28a12 12 0 0 1 12-12z" fill="#B9A0E6"/><path d="M0 14S-14 4-14-4a7 7 0 0 1 14-2 7 7 0 0 1 14 2c0 8-14 18-14 18z" fill="#1F1226" opacity="0.55"/></g><text x="120" y="88" text-anchor="middle" font-size="22" font-weight="700" fill="#1F1226" opacity="0.55">?</text></svg>`,
    board: () => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${sky('bgS')}<g transform="translate(110 96)">${[0,1,2,3].map((c) => [0,1,2,3].map((r) => `<rect x="${-56 + c * 28}" y="${-56 + r * 28}" width="28" height="28" fill="${(c + r) % 2 ? '#8A5A78' : '#EBD9E2'}"/>`).join('')).join('')}<path d="M-6 30h28c0-14-4-22-10-30 8-4 10-14 4-22-10-10-24-6-30 8l-10 6 6 8 8-4c4 8-4 14 4 34z" fill="#1F1226" transform="translate(-14 -40) scale(0.9)"/></g><g transform="translate(228 92)"><circle r="34" fill="#F7E9EF" stroke="#C2364D" stroke-width="3"/><circle r="27" fill="none" stroke="#C2364D" stroke-width="1.5"/><text y="11" text-anchor="middle" font-size="32" font-weight="700" fill="#C2364D" font-family="Songti SC, STSong, Noto Serif CJK SC, serif">马</text></g></svg>`,
  };
  window.NightMarket = { art: (id) => (ART[id] ? ART[id]() : '') };

  // The shelf, rearranged into the market (once the arcade has made its stalls).
  function arrange() {
    const shelf = document.getElementById('playShelf');
    const arcade = shelf && shelf.querySelector('.arcade');
    if (!shelf || !arcade || shelf.dataset.market) return false;
    shelf.dataset.market = '1';
    shelf.classList.add('nm-market');
    // the marquee: the sign, where the other is (and invitations), the rivalry
    const marquee = el('header', 'nm-marquee');
    const sign = el('div', 'nm-sign'); sign.setAttribute('aria-label', 'Night Market');
    sign.append(el('span', 'nm-sign-zh', '夜市'), el('span', 'nm-sign-en', 'Night Market'));
    const side = el('div', 'nm-marquee-side');
    const together = arcade.querySelector('.arc-together'); if (together) side.append(together);
    const rivalry = document.getElementById('playRivalry'); if (rivalry) side.append(rivalry);
    marquee.append(sign, side);
    const group = (cls, title, sub) => { const g = el('section', `nm-group ${cls}`); const h = el('div', 'nm-group-head'); h.append(el('h2', 'nm-group-title', title)); if (sub) h.append(el('p', 'nm-group-sub', sub)); const row = el('div', 'nm-row'); g.append(h, row); return { g, row }; };
    const together2 = group('nm-together', T('Together tonight', '今晚一起'), T('Co-op: you win or lose as a team.', '合作：一起赢，一起输。'));
    const face = group('nm-face', T('Face off', '一对一'), T('Live, head to head.', '实时对战。'));
    const talk = group('nm-talk', T('Talk and guess', '聊聊猜猜'), T('Games about each other, in either language.', '关于彼此的游戏，用哪种语言都行。'));
    const slow = group('nm-slow', T('A move a day', '一天一步'), T('Board games you can set aside and come back to, across your time zones.', '可以先放一边、隔着时差慢慢下的棋。'));
    for (const card of [...arcade.querySelectorAll('.arc-card')]) (card.classList.contains('kind-coop') ? together2.row : face.row).append(card);
    const take = (id) => document.getElementById(id);
    for (const id of ['drawCard', 'canvasCard', 'wyrCard', 'knowCard']) { const c = take(id); if (c) { c.classList.add('nm-stall'); talk.row.append(c); } }
    const daily = take('playDaily'); if (daily) { daily.classList.add('nm-daily'); talk.g.append(daily); }
    const board = take('boardCard'); if (board) { board.classList.add('nm-stall', 'nm-wide'); slow.row.append(board); }
    const parked = take('playParked'); if (parked) slow.g.append(parked);
    const head = arcade.querySelector('.arc-hub-head'); if (head) head.remove();
    shelf.prepend(marquee, together2.g, face.g, talk.g, slow.g);
    // (after the groups are in the page: getElementById only finds what's attached)
    // a painted scene on each stall
    const ARTMAP = { drawCard: 'draw', canvasCard: 'canvas', wyrCard: 'wyr', knowCard: 'know', boardCard: 'board' };
    for (const [id, art] of Object.entries(ARTMAP)) {
      const c = take(id); if (!c || c.querySelector('.nm-art')) continue;
      const a = el('div', 'nm-art'); a.innerHTML = ART[art](); c.prepend(a);
      // its settings folded away: the stall shows its scene, name and Play
      const opts = [...c.querySelectorAll(':scope > .pc-opts')];
      if (opts.length) { const d = el('details', 'nm-opts'); d.append(el('summary', '', T('Game options', '游戏设置'))); for (const x of opts) d.append(x); const go = c.querySelector(':scope > .btn.primary, :scope > .pc-go, :scope > button.btn'); if (go) c.insertBefore(d, go); else c.append(d); }
    }
    const oldCards = shelf.querySelector('.play-cards'); if (oldCards && !oldCards.children.length) oldCards.remove();
    if (!arcade.children.length || !arcade.querySelector('.arc-card')) arcade.hidden = true;
    return true;
  }
  window.NightMarket.arrange = arrange;
  // The arcade makes its stalls when the room joins: arrange right after.
  const tries = setInterval(() => { try { if (arrange()) clearInterval(tries); } catch (err) { clearInterval(tries); console.error('[night-market]', err && err.stack ? err.stack : err); } }, 250);
  setTimeout(() => clearInterval(tries), 20000);
}());
