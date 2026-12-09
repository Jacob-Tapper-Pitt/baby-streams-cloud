// public/js/play-arcade.js — Play's arcade: games made for two people, each on
// their own device. The page runs its own character (or its own moves) and the
// server only passes messages between the two seats ('play:rt', lib/realtime.js),
// so a platformer doesn't wait for a round trip to the other side of the world.
//   Lantern Path   co-op platformer: plates, gates, bridges, both to the gate
//   Four in a Row  versus: drop discs, four in a line
//   Memory Pairs   versus: turn two cards; a pair scores and you go again
// One look with the rest of the room: night plum; the host in rose, the guest
// in lilac; gold for stars, wins and plates; jade for the other plates.
(function () {
  'use strict';
  const C = { night: '#1F1226', wine: '#2D1A33', up: '#3A2342', up2: '#45294D', line: '#4C2D52', ink: '#F7E9EF', soft: '#CDB3C6', muted: '#9C8399',
    rose: '#F4A7B9', roseDeep: '#E57A97', lilac: '#B9A0E6', lilacDeep: '#9F84D6', gold: '#F3CF91', goldDeep: '#D9A441', jade: '#8FD6C8', jadeDeep: '#5FB3A3', thorn: '#E0556F', seal: '#C2364D', bark: '#5A2B42' };
  const ROLE = { host: { c: C.rose, deep: C.roseDeep }, guest: { c: C.lilac, deep: C.lilacDeep } };
  const LEVELS = [{"name": {"en": "Hand in hand", "zh": "手牵手"}, "hint": {"en": "Stand on a gold plate to open the gate for your partner, then swap.", "zh": "站在金色踏板上为对方打开门，然后交换。"}, "rows": ["################################", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#.......*.......A......*.......#", "#......###......A.....###......#", "#...............A...........EE.#", "#..R.L.......a..A..a......*.EE.#", "################################", "################################"]}, {"name": {"en": "Bridge of petals", "zh": "花瓣桥"}, "hint": {"en": "A jade plate raises the bridge while someone stands on it.", "zh": "有人站在玉色踏板上时，桥才会出现。"}, "rows": ["################################", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#........................A.....#", "#.....*..............*...A.....#", "#....###.................A.....#", "#...............*........A...EE#", "#.R.L.....b..........b.a.A.a.EE#", "#############BBBBBB#############", "#############^^^^^^#############"]}, {"name": {"en": "Lanterns rise", "zh": "灯笼升起"}, "hint": {"en": "Hold the jade plate so your partner can climb, then hold the one up top for them.", "zh": "先按住玉色踏板让对方爬上去，再由对方在上面按住踏板。"}, "rows": ["################################", "#.......................A......#", "#.......................A......#", "#.......................A......#", "#.......................A......#", "#.......................A.*....#", "#.......................A....EE#", "#.................b..a..A..a.EE#", "#............*..################", "#..............................#", "#...........BB.................#", "#..............................#", "#..*...........................#", "#.###....BB....................#", "#..............................#", "#.R.L.b...........^^^^^^^^^^^^.#", "################################", "################################"]}, {"name": {"en": "Two keys", "zh": "两把钥匙"}, "hint": {"en": "A bridge, then a gate: whoever crosses first holds the plate on the far side.", "zh": "先过桥，再过门：先过去的人在对面按住踏板。"}, "rows": ["################################", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#...................A..........#", "#.................*.A....*.....#", "#.........*.........A...###....#", "#...................A.......EE.#", "#.RL.b.........b.a..A..a....EE.#", "########BBBBBB##################", "########^^^^^^##################"]}, {"name": {"en": "Seesaw", "zh": "跷跷板"}, "hint": {"en": "You start apart. The host opens the guest’s bridge; the guest opens the host’s gate.", "zh": "你们从两边出发：房主为对方架桥，对方为房主开门。"}, "rows": ["################################", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#........A.....................#", "#....*...A.................*...#", "#...###..A...........*....###..#", "#........A.....EE..............#", "#.R..b...A..a..EE............L.#", "###################BBBBBB#######", "###################^^^^^^#######"]}, {"name": {"en": "Lantern relay", "zh": "灯笼接力"}, "hint": {"en": "Three crossings in a row: take turns holding, then climb to the gate together.", "zh": "连续三道关：轮流按住踏板，最后一起爬上灯笼门。"}, "rows": ["################################", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A..............#", "#...............A............*.#", "#...............A............EE#", "#...............A............EE#", "#.......*.......A......*....####", "#...............A..............#", "#RL.b........ba.A.ab........b..#", "######BBBBBB#########BBBBBB#####", "######^^^^^^#########^^^^^^#####"]}];
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const svg = (markup, cls) => { const s = document.createElement('span'); s.className = cls || 'arc-ic'; s.innerHTML = markup; return s; };
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // ---- sound: small tones made in the browser (nothing to download) ----------
  const Sfx = (() => {
    let ctx = null; let on = true;
    const tone = (f, d = 0.08, type = 'sine', v = 0.05, slide = 0) => {
      if (!on) return;
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        const o = ctx.createOscillator(); const g = ctx.createGain(); const t = ctx.currentTime;
        o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t + d);
        g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + d + 0.02);
      } catch { /* no audio */ }
    };
    return {
      get on() { return on; }, set on(v) { on = !!v; },
      jump: () => tone(460, 0.12, 'triangle', 0.035, 260), land: () => tone(160, 0.06, 'sine', 0.04),
      coin: () => { tone(988, 0.07, 'square', 0.022); setTimeout(() => tone(1319, 0.1, 'square', 0.022), 65); },
      click: () => tone(660, 0.04, 'triangle', 0.03), drop: () => tone(300, 0.09, 'sine', 0.05, -120),
      flip: () => tone(720, 0.05, 'triangle', 0.025), plate: () => tone(392, 0.08, 'triangle', 0.04, 80),
      hurt: () => tone(220, 0.22, 'sawtooth', 0.03, -140), tick: () => tone(880, 0.06, 'sine', 0.04),
      go: () => tone(1175, 0.18, 'triangle', 0.05),
      win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'triangle', 0.045), i * 110)),
      lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.2, 'triangle', 0.04), i * 140)),
    };
  })();

  // ---- the games' icons (drawn, so they're the same on every device) -------------
  const ICON = {
    tea: '<svg viewBox="0 0 48 48"><path d="M9 20h26v6a13 13 0 0 1-26 0z" fill="#F4A7B9"/><path d="M35 22h3a5 5 0 0 1 0 10h-4" stroke="#F4A7B9" stroke-width="3" fill="none"/><path d="M16 9c-2 3 2 4 0 8M23 9c-2 3 2 4 0 8M30 9c-2 3 2 4 0 8" stroke="#CDB3C6" stroke-width="2" fill="none" stroke-linecap="round"/><rect x="7" y="38" width="30" height="3" rx="1.5" fill="#B9A0E6"/></svg>',
    gomoku: '<svg viewBox="0 0 48 48"><rect x="5" y="5" width="38" height="38" rx="6" fill="#3A2342"/><g stroke="#5A3A5E" stroke-width="1.5"><path d="M12 9v30M20 9v30M28 9v30M36 9v30M9 12h30M9 20h30M9 28h30M9 36h30"/></g><circle cx="20" cy="20" r="4.5" fill="#F4A7B9"/><circle cx="28" cy="28" r="4.5" fill="#F4A7B9"/><circle cx="28" cy="20" r="4.5" fill="#B9A0E6"/><circle cx="36" cy="36" r="4.5" fill="#F4A7B9"/><circle cx="20" cy="28" r="4.5" fill="#B9A0E6"/></svg>',
    boxes: '<svg viewBox="0 0 48 48"><g fill="#CDB3C6"><circle cx="10" cy="10" r="3"/><circle cx="24" cy="10" r="3"/><circle cx="38" cy="10" r="3"/><circle cx="10" cy="24" r="3"/><circle cx="24" cy="24" r="3"/><circle cx="38" cy="24" r="3"/><circle cx="10" cy="38" r="3"/><circle cx="24" cy="38" r="3"/><circle cx="38" cy="38" r="3"/></g><rect x="13" y="13" width="8" height="8" rx="2" fill="#F4A7B9"/><path d="M10 10h14M10 10v14M24 10v14M10 24h14" stroke="#F4A7B9" stroke-width="3" stroke-linecap="round"/><path d="M24 24h14M38 24v14" stroke="#B9A0E6" stroke-width="3" stroke-linecap="round"/></svg>',
    lantern: '<svg viewBox="0 0 48 48"><path d="M24 5v5" stroke="#F3CF91" stroke-width="2.5" stroke-linecap="round"/><rect x="17" y="10" width="14" height="4" rx="1.5" fill="#F3CF91"/><ellipse cx="24" cy="26" rx="13" ry="12" fill="#C2364D"/><path d="M24 14v24M16 17c-3 6-3 12 0 18M32 17c3 6 3 12 0 18" stroke="#9A0F27" stroke-width="2" fill="none"/><rect x="18" y="37" width="12" height="4" rx="1.5" fill="#F3CF91"/><path d="M24 41v4" stroke="#F3CF91" stroke-width="2.5" stroke-linecap="round"/></svg>',
    four: '<svg viewBox="0 0 48 48"><rect x="5" y="9" width="38" height="32" rx="6" fill="#3A2342"/><g fill="#1F1226"><circle cx="14" cy="18" r="4"/><circle cx="24" cy="18" r="4"/><circle cx="34" cy="18" r="4"/><circle cx="14" cy="32" r="4"/></g><circle cx="24" cy="32" r="4" fill="#F4A7B9"/><circle cx="34" cy="32" r="4" fill="#B9A0E6"/><circle cx="24" cy="25" r="4" fill="#F4A7B9"/><circle cx="34" cy="25" r="4" fill="#B9A0E6"/><circle cx="14" cy="25" r="4" fill="#F4A7B9"/></svg>',
    pairs: '<svg viewBox="0 0 48 48"><rect x="6" y="10" width="20" height="28" rx="4" fill="#3A2342" transform="rotate(-8 16 24)"/><rect x="22" y="10" width="20" height="28" rx="4" fill="#F4A7B9" transform="rotate(8 32 24)"/><circle cx="32" cy="24" r="5" fill="#C2364D" transform="rotate(8 32 24)"/></svg>',
  };
  // Memory Pairs' eight symbols.
  const GLYPH = [
    '<svg viewBox="0 0 40 40"><path d="M26 6a14 14 0 1 0 8 25A16 16 0 0 1 26 6z" fill="#F3CF91"/></svg>',
    '<svg viewBox="0 0 40 40"><g fill="#F4A7B9"><circle cx="20" cy="11" r="6"/><circle cx="29" cy="17" r="6"/><circle cx="26" cy="28" r="6"/><circle cx="14" cy="28" r="6"/><circle cx="11" cy="17" r="6"/></g><circle cx="20" cy="20" r="4" fill="#C2364D"/></svg>',
    '<svg viewBox="0 0 40 40"><ellipse cx="20" cy="21" rx="11" ry="12" fill="#C2364D"/><rect x="14" y="7" width="12" height="4" rx="1.5" fill="#F3CF91"/><rect x="14" y="31" width="12" height="4" rx="1.5" fill="#F3CF91"/></svg>',
    '<svg viewBox="0 0 40 40"><path d="M7 16h22v6a11 11 0 0 1-22 0z" fill="#B9A0E6"/><path d="M29 18h3a4 4 0 0 1 0 8h-3" stroke="#B9A0E6" stroke-width="3" fill="none"/><path d="M13 7c-2 3 2 4 0 7M20 7c-2 3 2 4 0 7" stroke="#CDB3C6" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
    '<svg viewBox="0 0 40 40"><path d="M6 30C10 18 15 12 20 12s10 6 14 18z" fill="#8FD6C8"/><path d="M14 30c2-6 4-9 6-9s4 3 6 9" fill="#5FB3A3"/></svg>',
    '<svg viewBox="0 0 40 40"><path d="M20 6l13 13-13 15L7 19z" fill="#E57A97"/><path d="M20 34v4" stroke="#CDB3C6" stroke-width="2"/></svg>',
    '<svg viewBox="0 0 40 40"><path d="M20 33S6 24 6 15a7 7 0 0 1 14-2 7 7 0 0 1 14 2c0 9-14 18-14 18z" fill="#F4A7B9"/></svg>',
    '<svg viewBox="0 0 40 40"><path d="M20 5l4.4 9.5 10.3 1.2-7.6 7 2 10.2L20 28l-9.1 4.9 2-10.2-7.6-7 10.3-1.2z" fill="#F3CF91"/></svg>',
  ];

  const HOW = {
    lantern: { en: ['Each of you steers your own lantern spirit, on your own screen.', 'Gold plates open gold gates; jade plates raise jade bridges.', 'Hold a plate for your partner, then swap. Reach the lantern gate together.'], zh: ['你们各自在自己的屏幕上操控自己的灯笼精灵。', '金色踏板打开金色大门，玉色踏板升起玉色桥。', '为对方按住踏板，再交换。一起走到灯笼门。'] },
    tea: { en: ['The host makes the teas; the guest makes the snacks.', 'Tap an item: it goes on the oldest ticket that needs it.', 'Serve every ticket before its time runs out. Quick service builds a combo.'], zh: ['房主泡茶，对方做点心。', '点一下：它会放到最早需要它的那张单子上。', '在时间用完前上齐每一单，越快连击越高。'] },
    four: { en: ['Take turns dropping a disc into a column.', 'Four in a line, across, down or diagonally, wins the round.'], zh: ['轮流把棋子投进一列。', '横、竖、斜连成四个就赢这一局。'] },
    gomoku: { en: ['Take turns placing a stone on a crossing.', 'Five in a line wins. Block your partner’s four before it’s five.'], zh: ['轮流在交叉点落子。', '先连成五子就赢。对方连成四子时要堵住。'] },
    boxes: { en: ['Take turns drawing one line between two dots.', 'Close a box to claim it, and draw again. Most boxes wins.'], zh: ['轮流在两点之间画一条线。', '围成一个格子就归你，并且再画一次。格子多的人赢。'] },
    pairs: { en: ['Take turns turning two cards.', 'A pair scores and you go again; a miss passes the turn.'], zh: ['轮流翻两张牌。', '配对得分并继续，没配上就换人。'] },
  };
  const CONTROLS = {
    lantern: { keys: { en: 'Keys: ← → or A D to move; ↑, W or Space to jump.', zh: '按键：← → 或 A D 移动；↑、W 或空格跳。' }, touch: { en: 'The buttons under the picture: left, right, and jump.', zh: '用画面下方的按钮：左、右、跳。' } },
  };
  function create(o) {
    const { socket, role } = o;
    const zh = () => window.I18N && /^zh/.test(window.I18N.lang);
    const T = (en, cn) => (zh() ? cn : en);
    const pick = (pair) => (zh() ? pair.zh : pair.en);
    const other = role === 'host' ? 'guest' : 'host';
    const nameOf = (r) => (o.nameOf ? o.nameOf(r) : r);
    let session = null;

    const GAMES = [
      { id: 'lantern', icon: ICON.lantern, kind: 'coop', name: { en: 'Lantern Path', zh: '灯笼小径' },
        blurb: { en: 'A platformer for two. Hold the plates, open the gates, reach the lantern gate together.', zh: '双人闯关：踩住踏板、打开大门，一起走到灯笼门。' }, make: lanternPath },
      { id: 'tea', icon: ICON.tea, kind: 'coop', name: { en: 'Tea House', zh: '茶馆' },
        blurb: { en: 'Run a tea house together for 90 seconds: one makes the teas, one the snacks.', zh: '一起开 90 秒茶馆：一人泡茶，一人做点心。' }, make: teaHouse },
      { id: 'four', icon: ICON.four, kind: 'versus', name: { en: 'Four in a Row', zh: '四子连珠' },
        blurb: { en: 'Drop discs in turn. Four in a line, any way, wins the round.', zh: '轮流落子，横竖斜连成四个就赢。' }, make: fourInARow },
      { id: 'gomoku', icon: ICON.gomoku, kind: 'versus', name: { en: 'Gomoku', zh: '五子棋' },
        blurb: { en: 'Stones on the crossings, in turn. Five in a line wins.', zh: '轮流在交叉点落子，先连成五子就赢。' }, make: gomoku },
      { id: 'boxes', icon: ICON.boxes, kind: 'versus', name: { en: 'Dots and Boxes', zh: '点格棋' },
        blurb: { en: 'Draw a line in turn. Close a box to claim it and go again.', zh: '轮流画线，围成一个格子就归你，并再画一次。' }, make: dotsAndBoxes },
      { id: 'pairs', icon: ICON.pairs, kind: 'versus', name: { en: 'Memory Pairs', zh: '记忆翻牌' },
        blurb: { en: 'Turn two cards. A pair scores and you go again; a miss passes the turn.', zh: '每次翻两张：配对得分并继续，没配上就换人。' }, make: memoryPairs },
    ];

    // ---- the hub: the arcade's cards, at the top of Play's shelf -----------------------
    const shelf = document.getElementById('playShelf');
    const stage = document.getElementById('playStage');
    const hub = el('section', 'arcade');
    const head = el('div', 'arc-hub-head');
    head.append(el('h2', 'arc-hub-title', T('Play together', '一起玩')), el('p', 'arc-hub-sub', T('Played live, each of you on your own screen. For a move a day across your time zones, the board games are further down.', '实时对玩，各用自己的屏幕。想隔着时差一天下一步，往下看棋类游戏。')));
    const grid = el('div', 'arc-cards');
    for (const g of GAMES) {
      const card = el('article', `arc-card kind-${g.kind}`); card.dataset.game = g.id;
      { const art = el('div', 'nm-art'); art.innerHTML = window.NightMarket ? window.NightMarket.art(g.id) : ''; if (!art.innerHTML) art.append(svg(g.icon, 'arc-card-icon')); card.append(art); }
      const txt = el('div', 'arc-card-text');
      const tag = el('span', 'arc-tag', g.kind === 'coop' ? T('Live co-op', '实时合作') : T('Live versus', '实时对战'));
      txt.append(tag, el('h3', 'arc-card-name', pick(g.name)), el('p', 'arc-card-blurb', pick(g.blurb)));
      const go = el('button', 'arc-btn primary', T('Play', '开始'));
      go.type = 'button';
      go.addEventListener('click', () => start(g.id));
      card.append(txt, go);
      grid.append(card);
    }
    hub.append(head, grid);
    if (shelf) shelf.insertBefore(hub, shelf.firstChild);

    // ---- a game's frame: header, body, countdown, banners ------------------------------
    const frame = el('div', 'arc-frame'); frame.hidden = true;
    const fHead = el('header', 'arc-head');
    const back = el('button', 'arc-icon-btn'); back.type = 'button'; back.setAttribute('aria-label', T('Leave the game', '离开游戏'));
    back.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const title = el('h3', 'arc-title');
    const score = el('div', 'arc-score');
    const sound = el('button', 'arc-icon-btn'); sound.type = 'button';
    const paintSound = () => { sound.setAttribute('aria-label', Sfx.on ? T('Sound off', '关闭声音') : T('Sound on', '打开声音')); sound.innerHTML = Sfx.on ? '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'; };
    paintSound();
    sound.addEventListener('click', () => { Sfx.on = !Sfx.on; paintSound(); });
    const full = el('button', 'arc-icon-btn'); full.type = 'button';
    const paintFull = () => { const on = frame.classList.contains('arc-max'); full.setAttribute('aria-label', on ? T('Leave full screen', '退出全屏') : T('Full screen', '全屏')); full.innerHTML = on ? '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'; };
    // Real full screen where the browser allows it; a full-window frame where it doesn't (iPhones).
    function setFull(on) {
      frame.classList.toggle('arc-max', on); document.documentElement.classList.toggle('arc-max-open', on);
      try {
        if (on && frame.requestFullscreen) frame.requestFullscreen({ navigationUI: 'hide' }).then(() => { if (screen.orientation && screen.orientation.lock && session && session.game === 'lantern' && innerWidth < 820) screen.orientation.lock('landscape').catch(() => {}); }).catch(() => {});
        else if (on && frame.webkitRequestFullscreen) frame.webkitRequestFullscreen();
        else if (!on && (document.fullscreenElement || document.webkitFullscreenElement)) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } catch { /* the frame alone */ }
      paintFull(); window.dispatchEvent(new Event('resize'));
    }
    full.addEventListener('click', () => setFull(!frame.classList.contains('arc-max')));
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && frame.classList.contains('arc-max')) { frame.classList.remove('arc-max'); document.documentElement.classList.remove('arc-max-open'); paintFull(); } });
    paintFull();
    fHead.append(back, title, score, full, sound);
    const body = el('div', 'arc-body');
    const count = el('div', 'arc-count'); count.hidden = true;
    const banner = el('div', 'arc-banner'); banner.hidden = true;
    const fx = el('canvas', 'arc-fx');
    frame.append(fHead, body, count, banner, fx);
    if (stage) stage.append(frame);
    back.addEventListener('click', () => leaveTable());

    // confetti on the frame's own canvas
    let parts = []; let raf = 0;
    const COLS = [C.rose, C.lilac, C.gold, C.jade, C.roseDeep];
    function confetti(big) {
      if (reduce()) return;
      const n = big ? 140 : 60;
      for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.0; const sp = 0.006 + Math.random() * 0.012; parts.push({ x: 0.2 + 0.6 * Math.random(), y: 1.02, vx: Math.cos(a) * sp * 0.6, vy: Math.sin(a) * sp * 1.45, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, s: 6 + Math.random() * 7, c: COLS[i % COLS.length], life: 80 + Math.random() * 50 }); }
      if (!raf) raf = requestAnimationFrame(fxFrame);
    }
    function fxFrame() {
      raf = parts.length ? requestAnimationFrame(fxFrame) : 0;
      const d = devicePixelRatio || 1; const w = fx.width = fx.clientWidth * d; const h = fx.height = fx.clientHeight * d; const c = fx.getContext('2d');
      c.clearRect(0, 0, w, h);
      parts = parts.filter((q) => (q.life -= 1) > 0);
      for (const q of parts) { q.x += q.vx; q.y += q.vy; q.vy += 0.00028; q.r += q.vr; c.save(); c.globalAlpha = Math.min(1, q.life / 30); c.translate(q.x * w, q.y * h); c.rotate(q.r); c.fillStyle = q.c; c.fillRect(-q.s * d / 2, -q.s * d / 4, q.s * d, q.s * d / 2); c.restore(); }
    }
    function showBanner({ big, sub = '', tone = 'win', actions = [] }) {
      banner.innerHTML = ''; banner.className = `arc-banner tone-${tone}`;
      const card = el('div', 'arc-banner-card');
      card.append(el('p', 'arc-banner-big', big));
      if (sub) card.append(el('p', 'arc-banner-sub', sub));
      if (actions.length) { const row = el('div', 'arc-banner-actions'); for (const a of actions) { const b = el('button', `arc-btn ${a.primary ? 'primary' : ''}`, a.label); b.type = 'button'; b.addEventListener('click', a.run); row.append(b); } card.append(row); }
      banner.append(card); banner.hidden = false;
      card.animate && !reduce() && card.animate([{ transform: 'scale(0.85)', opacity: 0 }, { transform: 'scale(1.03)', opacity: 1, offset: 0.7 }, { transform: 'scale(1)', opacity: 1 }], { duration: 360, easing: 'ease-out' });
    }
    const hideBanner = () => { banner.hidden = true; };
    function countdown(then) {
      let n = 3; count.hidden = false;
      const step = () => {
        if (!session) { count.hidden = true; return; }
        count.textContent = n > 0 ? String(n) : T('Go!', '开始！');
        count.classList.remove('pop'); void count.offsetWidth; count.classList.add('pop');
        (n > 0 ? Sfx.tick : Sfx.go)();
        if (n-- > 0) setTimeout(step, 700); else setTimeout(() => { count.hidden = true; then(); }, 500);
      };
      step();
    }

    // ---- a session: one game, both screens -----------------------------------------------
    const send = (t, d) => { if (session) socket.emit('play:rt', { g: session.id, t, d }); };
    // ---- the table (one game at a time for the two of you) ---------------------------------
    // Where each of you is (browsing, in a lobby, playing), an invitation the
    // other answers, a lobby where both say they're ready, and back to the
    // games together afterwards.
    let table = { phase: 'idle', game: null, by: null, ready: { host: false, guest: false }, opts: {} };
    let mate = { view: 'away', game: null, seen: 0 };
    const sendT = (t, d = {}) => socket.emit('play:rt', { g: 'table', t, d });
    const gameOf = (id) => GAMES.find((x) => x.id === id);
    function whereNow() { if (session) return { view: 'game', game: session.game }; if (table.phase === 'lobby' || table.phase === 'inviting') return { view: 'lobby', game: table.game }; return { view: 'hub' }; }
    const announce = () => sendT('where', whereNow());
    function start(id) { invite(id); }
    function invite(id) {
      if (table.phase === 'invited' && table.game === id) return accept();
      table = { phase: 'inviting', game: id, by: role, ready: { host: false, guest: false }, opts: { level: 0 } };
      sendT('invite', { game: id }); openLobby(); announce(); paintTogether();
    }
    function accept() {
      if (table.phase !== 'invited') return;
      table.phase = 'lobby'; sendT('accept', { game: table.game }); openLobby(); announce(); paintTogether();
    }
    function decline() { if (table.phase !== 'invited') return; sendT('decline', { game: table.game }); table = { phase: 'idle', ready: {}, opts: {} }; paintTogether(); }
    function leaveTable(quiet) {
      if (session) { socket.emit('play:rt', { g: session.id, t: 'arcade:quit', d: {} }); }
      if (table.phase !== 'idle' && !quiet) sendT('leave', { game: table.game });
      table = { phase: 'idle', ready: {}, opts: {} }; close(); announce(); paintTogether();
    }
    function setReady(on) { table.ready[role] = on; sendT('ready', { ready: on, game: table.game }); paintLobby(); maybeGo(); }
    function maybeGo() {
      if (table.phase !== 'lobby' || !table.ready.host || !table.ready.guest || table.by !== role) return;
      const sid = `${table.game}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`; const seed = Math.floor(Math.random() * 2 ** 31);
      sendT('go', { game: table.game, sid, seed, opts: table.opts }); go(table.game, seed, sid, table.by, table.opts);
    }
    function go(id, seed, sid, by, opts) { table.phase = 'playing'; open(id, seed, sid, by, opts || {}); announce(); paintTogether(); }
    // the lobby, in the game's frame
    let lobbyEls = null;
    function openLobby() {
      const g = gameOf(table.game); if (!g) return;
      if (session && session.inst && session.inst.destroy) session.inst.destroy(); session = null;
      body.innerHTML = ''; score.innerHTML = ''; hideBanner(); count.hidden = true;
      title.textContent = pick(g.name); frame.hidden = false; frame.dataset.game = g.id; stage && stage.classList.add('arc-open');
      const box = el('div', 'arc-lobby');
      const head = el('div', 'arc-lobby-head'); head.append(svg(g.icon, 'arc-lobby-icon'));
      const ht = el('div', 'arc-lobby-titles'); ht.append(el('span', `arc-tag kind-${g.kind}`, g.kind === 'coop' ? T('Live co-op', '实时合作') : T('Live versus', '实时对战')), el('h3', 'arc-lobby-name', pick(g.name)), el('p', 'arc-lobby-blurb', pick(g.blurb)));
      head.append(ht);
      const how = el('ul', 'arc-how'); for (const line of (HOW[g.id] ? (zh() ? HOW[g.id].zh : HOW[g.id].en) : [])) how.append(el('li', '', line));
      const ctrl = el('p', 'arc-controls', CONTROLS[g.id] ? (matchMedia('(pointer: coarse)').matches ? pick(CONTROLS[g.id].touch) : pick(CONTROLS[g.id].keys)) : '');
      const seats = el('div', 'arc-seats');
      const seat = (r) => { const d = el('div', `arc-seat role-${r}`); d.append(el('span', 'arc-seat-dot'), el('span', 'arc-seat-name', r === role ? T('You', '你') : nameOf(r)), el('span', 'arc-seat-state')); return d; };
      const sMe = seat(role); const sThem = seat(other); seats.append(sMe, sThem);
      const opts = el('div', 'arc-lobby-opts');
      if (g.id === 'lantern') {
        opts.append(el('span', 'arc-opt-label', T('Start at level', '从这一关开始')));
        const row = el('div', 'lp-levels');
        LEVELS.forEach((L, n) => { const b = el('button', 'lp-level', String(n + 1)); b.type = 'button'; b.title = pick(L.name); b.addEventListener('click', () => { table.opts.level = n; sendT('opt', { level: n }); paintLobby(); }); row.append(b); });
        opts.append(row);
      }
      const actions = el('div', 'arc-lobby-actions');
      const readyBtn = el('button', 'arc-btn primary big'); readyBtn.type = 'button'; readyBtn.addEventListener('click', () => setReady(!table.ready[role]));
      const leave = el('button', 'arc-btn'); leave.type = 'button'; leave.textContent = T('Back to games', '回到游戏列表'); leave.addEventListener('click', () => leaveTable());
      actions.append(readyBtn, leave);
      box.append(head, how, ctrl, opts, seats, actions); body.append(box);
      lobbyEls = { sMe, sThem, readyBtn, opts };
      paintLobby();
    }
    function paintLobby() {
      if (!lobbyEls || session) return;
      const { sMe, sThem, readyBtn, opts } = lobbyEls;
      const here = table.phase === 'lobby';
      const st = (r, el2) => { const s2 = el2.querySelector('.arc-seat-state'); const ok = !!table.ready[r];
        s2.textContent = r !== role && !here ? T('Invited…', '已邀请…') : ok ? T('Ready', '准备好了') : T('Not ready', '还没准备'); el2.classList.toggle('ready', ok); el2.classList.toggle('waiting', r !== role && !here); };
      st(role, sMe); st(other, sThem);
      readyBtn.textContent = table.ready[role] ? T('Not ready yet', '还没准备好') : T("I'm ready", '我准备好了');
      readyBtn.disabled = !here && table.by === role ? false : false;
      for (const [n, b] of [...opts.querySelectorAll('.lp-level')].entries()) b.classList.toggle('on', (table.opts.level || 0) === n);
    }
    // the bar above the games: where your partner is, and an invitation to answer
    const together = el('div', 'arc-together');
    function paintTogether() {
      together.innerHTML = '';
      const g = table.game ? gameOf(table.game) : null;
      if (table.phase === 'invited' && g) {
        together.className = 'arc-together invite';
        together.append(svg(g.icon, 'arc-together-icon'), el('span', 'arc-together-text', T(`${nameOf(other)} wants to play ${pick(g.name)}`, `${nameOf(other)} 想玩「${pick(g.name)}」`)));
        const j = el('button', 'arc-btn primary', T('Join', '加入')); j.type = 'button'; j.addEventListener('click', accept);
        const n = el('button', 'arc-btn', T('Not now', '现在不了')); n.type = 'button'; n.addEventListener('click', decline);
        together.append(j, n); return;
      }
      together.className = 'arc-together';
      const fresh = Date.now() - mate.seen < 45000;
      const mg = mate.game ? gameOf(mate.game) : null;
      const text = !fresh || mate.view === 'away' ? T(`${nameOf(other)} isn't in Play right now`, `${nameOf(other)} 现在不在游戏区`)
        : mate.view === 'game' && mg ? T(`${nameOf(other)} is playing ${pick(mg.name)}`, `${nameOf(other)} 正在玩「${pick(mg.name)}」`)
        : mate.view === 'lobby' && mg ? T(`${nameOf(other)} is waiting in ${pick(mg.name)}`, `${nameOf(other)} 在「${pick(mg.name)}」等你`)
        : T(`${nameOf(other)} is looking at the games`, `${nameOf(other)} 正在看游戏`);
      together.append(el('span', `arc-presence ${fresh && mate.view !== 'away' ? 'on' : ''}`), el('span', 'arc-together-text', text));
      if (fresh && mate.view === 'lobby' && mg && table.phase === 'idle') { const j = el('button', 'arc-btn primary', T('Join', '加入')); j.type = 'button'; j.addEventListener('click', () => { table = { phase: 'invited', game: mg.id, by: other, ready: { host: false, guest: false }, opts: {} }; accept(); }); together.append(j); }
      // each card says when the other is there
      for (const c of grid.querySelectorAll('.arc-card')) c.classList.toggle('mate-here', fresh && (mate.view === 'lobby' || mate.view === 'game') && c.dataset.game === mate.game);
    }
    hub.insertBefore(together, grid);
    paintTogether();
    setInterval(() => { if (document.body.dataset.mode === 'play' && !document.hidden) announce(); paintTogether(); }, 15000);
    setTimeout(() => { sendT('hello'); announce(); }, 600);
    function open(id, seed, sid, by, opts = {}) {
      const g = GAMES.find((x) => x.id === id);
      if (!g) return;
      if (session && session.inst && session.inst.destroy) session.inst.destroy();
      body.innerHTML = ''; score.innerHTML = ''; hideBanner();
      title.textContent = pick(g.name);
      session = { id: sid, game: id, seed, by };
      frame.hidden = false; frame.dataset.game = id; stage && stage.classList.add('arc-open');
      Sfx.click();
      session.inst = g.make({ body, score, send, role, other, seed, rand: rng(seed), T, pick, nameOf, Sfx, confetti, showBanner, hideBanner, countdown, startedBy: by, opts, alive: () => !!session && session.id === sid });
    }
    function close(note) {
      if (frame.classList.contains('arc-max')) setFull(false);
      lobbyEls = null;
      if (session && session.inst && session.inst.destroy) session.inst.destroy();
      session = null; frame.hidden = true; body.innerHTML = ''; hideBanner(); count.hidden = true;
      stage && stage.classList.remove('arc-open');
      if (note && o.osd) o.osd(note);
    }
    socket.on('play_rt', (m) => {
      if (!m || m.from === role || typeof m.t !== 'string') return;
      if (m.g === 'table') {
        const d = m.d || {};
        if (m.t === 'hello') { announce(); if (table.phase === 'inviting') sendT('invite', { game: table.game }); }
        else if (m.t === 'where') { mate = { view: d.view || 'hub', game: d.game || null, seen: Date.now() }; paintTogether(); }
        else if (m.t === 'invite' && gameOf(d.game)) {
          if (table.phase === 'inviting' && table.game === d.game) { table.phase = 'lobby'; sendT('accept', { game: d.game }); paintLobby(); paintTogether(); return; } // both chose it
          if (session) return; // playing: it waits on the bar
          table = { phase: 'invited', game: d.game, by: m.from, ready: { host: false, guest: false }, opts: { level: 0 } }; paintTogether(); Sfx.tick();
          if (o.osd) o.osd(T(`${nameOf(m.from)} invites you to ${pick(gameOf(d.game).name)}`, `${nameOf(m.from)} 邀请你玩「${pick(gameOf(d.game).name)}」`));
        }
        else if (m.t === 'accept' && table.phase === 'inviting' && table.game === d.game) { table.phase = 'lobby'; paintLobby(); paintTogether(); Sfx.tick(); }
        else if (m.t === 'decline' && table.phase === 'inviting') { table = { phase: 'idle', ready: {}, opts: {} }; close(T(`${nameOf(m.from)} said not now`, `${nameOf(m.from)} 说现在不了`)); paintTogether(); }
        else if (m.t === 'ready' && table.game === d.game) { table.ready[m.from] = !!d.ready; paintLobby(); maybeGo(); }
        else if (m.t === 'opt' && table.game) { table.opts.level = Math.max(0, Math.min(LEVELS.length - 1, +d.level || 0)); paintLobby(); }
        else if (m.t === 'go' && gameOf(d.game) && (table.phase === 'lobby' || table.phase === 'inviting')) go(d.game, +d.seed || 1, String(d.sid || ''), m.from, d.opts || {});
        else if (m.t === 'leave' && table.phase !== 'idle') { table = { phase: 'idle', ready: {}, opts: {} }; close(T(`${nameOf(m.from)} went back to the games`, `${nameOf(m.from)} 回到了游戏列表`)); paintTogether(); }
        return;
      }
      if (!session || m.g !== session.id) return;
      if (m.t === 'arcade:quit') { table = { phase: 'idle', ready: {}, opts: {} }; paintTogether(); return close(T(`${nameOf(m.from)} left the game`, `${nameOf(m.from)} 离开了游戏`)); }
      if (session.inst && session.inst.receive) session.inst.receive(m.t, m.d || {});
    });
    return { close, open, invite, accept, games: GAMES.map((g) => g.id), _session: () => session, _table: () => table, _mate: () => mate };
  }

  // =====================================================================================
  // Lantern Path: a co-op platformer
  // =====================================================================================
  function lanternPath(api) {
    const TS = 30; const W = 32; const H = 18; const PW = 20; const PH = 26;
    const G = 2200; const SPEED = 250; const JV = 720; const MAXF = 900;
    const wrap = el('div', 'lp-wrap');
    const cv = el('canvas', 'lp-canvas'); cv.setAttribute('aria-label', api.T('Lantern Path', '灯笼小径'));
    const hint = el('p', 'lp-hint');
    const pad = el('div', 'lp-pad');
    const mk = (cls, label, svgPath) => { const b = el('button', `lp-key ${cls}`); b.type = 'button'; b.setAttribute('aria-label', label); b.innerHTML = `<svg viewBox="0 0 24 24">${svgPath}</svg>`; return b; };
    const kL = mk('left', api.T('Left', '左'), '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>');
    const kR = mk('right', api.T('Right', '右'), '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>');
    const kJ = mk('jump', api.T('Jump', '跳'), '<path d="M5 15l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>');
    const lr = el('div', 'lp-lr'); lr.append(kL, kR); pad.append(lr, kJ);
    // Any level, chosen by either of you (the furthest one finished is remembered here).
    const picker = el('div', 'lp-levels');
    const doneKey = 'bs.lantern.done';
    const doneSet = () => { try { return new Set(JSON.parse(localStorage.getItem(doneKey) || '[]')); } catch { return new Set(); } };
    const markDone = (n) => { try { const d = doneSet(); d.add(n); localStorage.setItem(doneKey, JSON.stringify([...d])); } catch { /* private mode */ } };
    function paintPicker() {
      picker.innerHTML = ''; const d = doneSet();
      LEVELS.forEach((L, n) => {
        const b = el('button', `lp-level${n === lvl ? ' on' : ''}${d.has(n) ? ' done' : ''}`, String(n + 1)); b.type = 'button';
        b.title = api.pick(L.name); b.setAttribute('aria-label', `${api.T('Level', '关卡')} ${n + 1}: ${api.pick(L.name)}`);
        b.addEventListener('click', () => { if (n === lvl && running) return; api.send('level', { n }); next(n); });
        picker.append(b);
      });
    }
    wrap.append(cv, pad); api.body.append(wrap, hint, picker);
    const ctx = cv.getContext('2d');

    const input = { l: false, r: false, j: false, jPressedAt: -1 };
    const keyMap = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'j', KeyW: 'j', Space: 'j' };
    const onKey = (down) => (e) => {
      const k = keyMap[e.code]; if (!k) return;
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      e.preventDefault();
      if (k === 'j' && down && !input.j) input.jPressedAt = now();
      input[k] = down;
    };
    const kd = onKey(true); const ku = onKey(false);
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    const hold = (btn, k) => {
      const dn = (e) => { e.preventDefault(); if (k === 'j' && !input.j) input.jPressedAt = now(); input[k] = true; btn.classList.add('on'); if (navigator.vibrate) navigator.vibrate(k === 'j' ? 12 : 6); try { btn.setPointerCapture(e.pointerId); } catch { /* fine */ } };
      const up = (e) => { e.preventDefault(); input[k] = false; btn.classList.remove('on'); };
      btn.addEventListener('pointerdown', dn); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('pointerleave', up);
    };
    hold(kL, 'l'); hold(kR, 'r'); hold(kJ, 'j');
    const now = () => performance.now() / 1000;

    let lvl = 0; let map = []; let stars = []; let starTotal = 0; let starGot = 0; let starsAll = 0; let gateOpen = 0; let bridgeOn = 0;
    let me = null; let mate = null; const snaps = []; let running = false; let won = false; let lastSend = 0; let particles = [];
    let spawn = { host: { x: 0, y: 0 }, guest: { x: 0, y: 0 } }; let plateA = false; let plateB = false; let prevA = false; let prevB = false;
    function load(n) {
      lvl = n; const L = LEVELS[n]; map = L.rows.map((r) => r.split('')); stars = []; starGot = 0; won = false; particles = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = map[y][x];
        if (c === 'R' || c === 'L') { spawn[c === 'R' ? 'host' : 'guest'] = { x: x * TS + (TS - PW) / 2, y: (y + 1) * TS - PH }; map[y][x] = '.'; }
        if (c === '*') { stars.push({ x: x * TS + TS / 2, y: y * TS + TS / 2, got: false, t: Math.random() * 6 }); map[y][x] = '.'; }
      }
      starTotal = stars.length;
      me = body(api.role); mate = body(api.other); snaps.length = 0;
      hint.textContent = `${api.pick(L.name)}: ${api.pick(L.hint)}`;
      paintScore();
    }
    function body(r) { const s = spawn[r]; return { r, x: s.x, y: s.y, vx: 0, vy: 0, g: false, f: 1, coyote: 0, sq: 1, dead: 0, inExit: false }; }
    function paintScore() { if (typeof paintPicker === 'function') paintPicker(); api.score.innerHTML = `<span class="arc-chip">${api.T('Level', '关卡')} ${lvl + 1}/${LEVELS.length}</span><span class="arc-chip gold">★ ${starGot}/${starTotal}</span>`; }
    const tile = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? '#' : map[y][x]);
    const solidAt = (c) => c === '#' || (c === 'A' && gateOpen < 0.5) || (c === 'B' && bridgeOn > 0.5);
    function collide(b, axis) {
      const x0 = Math.floor(b.x / TS); const x1 = Math.floor((b.x + PW - 0.01) / TS); const y0 = Math.floor(b.y / TS); const y1 = Math.floor((b.y + PH - 0.01) / TS);
      for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
        if (!solidAt(tile(tx, ty))) continue;
        if (axis === 'x') { if (b.vx > 0) b.x = tx * TS - PW; else if (b.vx < 0) b.x = (tx + 1) * TS; b.vx = 0; }
        else { if (b.vy > 0) { b.y = ty * TS - PH; if (!b.g) { b.sq = 0.7; dust(b.x + PW / 2, b.y + PH, 6); Sfx.land(); } b.g = true; } else if (b.vy < 0) b.y = (ty + 1) * TS; b.vy = 0; }
      }
    }
    function over(b, cond) {
      const x0 = Math.floor(b.x / TS); const x1 = Math.floor((b.x + PW - 0.01) / TS); const y0 = Math.floor(b.y / TS); const y1 = Math.floor((b.y + PH - 0.01) / TS);
      for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) if (cond(tile(tx, ty), tx, ty)) return true;
      return false;
    }
    function step(dt) {
      const b = me;
      if (b.dead > 0) { b.dead -= dt; if (b.dead <= 0) { const s = spawn[b.r]; Object.assign(b, { x: s.x, y: s.y, vx: 0, vy: 0 }); } return; }
      const dir = (input.r ? 1 : 0) - (input.l ? 1 : 0);
      if (dir) b.f = dir;
      b.vx += (dir * SPEED - b.vx) * Math.min(1, dt * (b.g ? 16 : 8));
      b.coyote = b.g ? 0.1 : Math.max(0, b.coyote - dt);
      const buffered = now() - input.jPressedAt < 0.12;
      if (buffered && (b.g || b.coyote > 0)) { b.vy = -JV; b.g = false; b.coyote = 0; input.jPressedAt = -1; b.sq = 1.3; Sfx.jump(); dust(b.x + PW / 2, b.y + PH, 4); }
      b.vy = Math.min(MAXF, b.vy + G * dt * (!input.j && b.vy < 0 ? 2.2 : 1));
      b.x += b.vx * dt; collide(b, 'x');
      const wasG = b.g; b.g = false; b.y += b.vy * dt; collide(b, 'y'); if (!b.g && wasG && b.vy >= 0) b.coyote = 0.1;
      b.sq += (1 - b.sq) * Math.min(1, dt * 12);
      // thorns
      if (over(b, (c, tx, ty) => c === '^' && b.y + PH > ty * TS + 14)) { die(b); api.send('die', {}); }
      if (b.y > H * TS) { die(b); api.send('die', {}); }
      // stars
      for (let i = 0; i < stars.length; i++) { const s = stars[i]; if (!s.got && Math.abs(b.x + PW / 2 - s.x) < 18 && Math.abs(b.y + PH / 2 - s.y) < 20) { collect(i); api.send('star', { i }); } }
    }
    function die(b) { if (b.dead > 0) return; b.dead = 0.7; burst(b.x + PW / 2, b.y + PH / 2, ROLE[b.r].c, 22); Sfx.hurt(); }
    function collect(i) { const s = stars[i]; if (!s || s.got) return; s.got = true; starGot++; starsAll++; burst(s.x, s.y, C.gold, 16); Sfx.coin(); paintScore(); }
    function dust(x, y, n) { if (reduce()) return; for (let i = 0; i < n; i++) particles.push({ x, y, vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 80, life: 0.35, max: 0.35, c: C.soft, s: 3 }); }
    function burst(x, y, c, n) { if (reduce()) return; for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2; const sp = 60 + Math.random() * 160; particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.6, max: 0.6, c, s: 4 }); } }
    // the other person, drawn ~120 ms behind (smooth between their updates)
    function mateNow() {
      const t = now() - 0.12;
      if (snaps.length < 2) return snaps[0] || null;
      let a = snaps[0]; let b2 = snaps[snaps.length - 1];
      for (let i = 0; i < snaps.length - 1; i++) if (snaps[i].t <= t && snaps[i + 1].t >= t) { a = snaps[i]; b2 = snaps[i + 1]; break; }
      const k = b2.t === a.t ? 1 : Math.max(0, Math.min(1, (t - a.t) / (b2.t - a.t)));
      return { x: a.x + (b2.x - a.x) * k, y: a.y + (b2.y - a.y) * k, f: b2.f, g: b2.g, d: b2.d };
    }
    function boxOnCell(bx, by, tx, ty) { return bx < (tx + 1) * TS && bx + PW > tx * TS && by + PH > ty * TS + TS - 10 && by < (ty + 1) * TS; }
    function plates() {
      const m = mateNow();
      const bodies = [me.dead > 0 ? null : me, m && !m.d ? m : null].filter(Boolean);
      let a = false; let b = false;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = map[y][x]; if (c !== 'a' && c !== 'b') continue;
        if (bodies.some((q) => boxOnCell(q.x, q.y, x, y))) { if (c === 'a') a = true; else b = true; }
      }
      if (a && !prevA) Sfx.plate(); if (b && !prevB) Sfx.plate();
      prevA = a; prevB = b; plateA = a; plateB = b;
    }
    function inExit(bx, by) { const cx = bx + PW / 2; const cy = by + PH / 2; return tile(Math.floor(cx / TS), Math.floor(cy / TS)) === 'E'; }

    let last = now(); let rafId = 0;
    function frame() {
      rafId = requestAnimationFrame(frame);
      const t = now(); let dt = Math.min(0.05, t - last); last = t;
      if (running && !won) { while (dt > 0) { const h = Math.min(1 / 120, dt); plates(); gateOpen += ((plateA ? 1 : 0) - gateOpen) * Math.min(1, h * 10); bridgeOn += ((plateB ? 1 : 0) - bridgeOn) * Math.min(1, h * 12); step(h); dt -= h; } }
      else { plates(); gateOpen += ((plateA ? 1 : 0) - gateOpen) * 0.15; bridgeOn += ((plateB ? 1 : 0) - bridgeOn) * 0.15; }
      for (const p of particles) { p.x += p.vx / 60; p.y += p.vy / 60; p.vy += 6; p.life -= 1 / 60; }
      particles = particles.filter((p) => p.life > 0);
      for (const s of stars) s.t += 1 / 60;
      if (running && t - lastSend > 0.066) { lastSend = t; api.send('p', { x: Math.round(me.x), y: Math.round(me.y), f: me.f, g: me.g ? 1 : 0, d: me.dead > 0 ? 1 : 0 }); }
      // the host decides the level is done (it sees both)
      if (running && !won && api.role === 'host') { const m = mateNow(); if (m && !m.d && me.dead <= 0 && inExit(me.x, me.y) && inExit(m.x, m.y)) { api.send('win', { lvl }); finish(); } }
      draw();
    }
    function finish() {
      if (won) return; won = true; running = false; markDone(lvl); paintPicker(); Sfx.win(); api.confetti(lvl === LEVELS.length - 1);
      const lastLevel = lvl === LEVELS.length - 1;
      api.showBanner({ big: lastLevel ? api.T('You made it, together!', '你们一起做到了！') : api.T('Level complete', '过关！'),
        sub: lastLevel ? api.T(`${starsAll} stars across ${LEVELS.length} levels`, `${LEVELS.length} 关共收集 ${starsAll} 颗星`) : api.T(`${starGot} of ${starTotal} stars`, `收集了 ${starGot}/${starTotal} 颗星`),
        actions: lastLevel ? [{ label: api.T('Play again', '再玩一次'), primary: true, run: () => { api.send('level', { n: 0, again: 1 }); next(0, true); } }] : [] });
      if (!lastLevel && api.role === 'host') setTimeout(() => { if (!api.alive()) return; api.send('level', { n: lvl + 1 }); next(lvl + 1); }, 2600);
    }
    function next(n, again) { if (again) starsAll = 0; api.hideBanner(); load(n); running = false; api.countdown(() => { running = true; }); }
    function draw() {
      const d = devicePixelRatio || 1; const cw = cv.clientWidth; const ch = cv.clientHeight;
      if (cv.width !== Math.round(cw * d) || cv.height !== Math.round(ch * d)) { cv.width = Math.round(cw * d); cv.height = Math.round(ch * d); }
      const s = Math.min(cv.width / (W * TS), cv.height / (H * TS));
      ctx.setTransform(s, 0, 0, s, (cv.width - W * TS * s) / 2, (cv.height - H * TS * s) / 2);
      ctx.fillStyle = C.night; ctx.fillRect(0, 0, W * TS, H * TS);
      ctx.fillStyle = C.up; ctx.beginPath(); ctx.arc(W * TS * 0.78, 120, 80, 0, Math.PI * 2); ctx.fill();
      const t = now();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = map[y][x]; const px = x * TS; const py = y * TS;
        if (c === '#') {
          ctx.fillStyle = C.up; ctx.fillRect(px, py, TS, TS);
          if (y > 0 && !solidAt(tile(x, y - 1)) && tile(x, y - 1) !== 'A') { ctx.fillStyle = C.bark; ctx.fillRect(px, py, TS, 5); if ((x * 7 + y * 3) % 5 === 0) { ctx.fillStyle = C.rose; ctx.beginPath(); ctx.arc(px + 9, py + 3, 3, 0, Math.PI * 2); ctx.fill(); } }
        } else if (c === 'A') {
          const h = TS * (1 - gateOpen);
          if (h > 1) { ctx.fillStyle = 'rgba(243,207,145,0.14)'; ctx.fillRect(px + 4, py, TS - 8, h); ctx.strokeStyle = C.gold; ctx.lineWidth = 2; ctx.strokeRect(px + 5, py + 1, TS - 10, h - 2); ctx.beginPath(); ctx.moveTo(px + TS / 2, py); ctx.lineTo(px + TS / 2, py + h); ctx.stroke(); }
        } else if (c === 'B') {
          if (bridgeOn > 0.05) { ctx.globalAlpha = bridgeOn; ctx.fillStyle = C.jadeDeep; ctx.fillRect(px + 1, py, TS - 2, 10); ctx.fillStyle = C.jade; ctx.fillRect(px + 1, py, TS - 2, 4); ctx.globalAlpha = 1; }
          else { ctx.strokeStyle = 'rgba(143,214,200,0.35)'; ctx.setLineDash([4, 4]); ctx.strokeRect(px + 2, py + 1, TS - 4, 8); ctx.setLineDash([]); }
        } else if (c === '^') {
          ctx.fillStyle = C.thorn; for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(px + k * 10, py + TS); ctx.lineTo(px + k * 10 + 5, py + 12); ctx.lineTo(px + k * 10 + 10, py + TS); ctx.fill(); }
        } else if (c === 'a' || c === 'b') {
          const on = c === 'a' ? plateA : plateB; const col = c === 'a' ? C.gold : C.jade;
          if (on) { ctx.shadowColor = col; ctx.shadowBlur = 14; }
          ctx.fillStyle = col; ctx.fillRect(px + 3, py + TS - (on ? 4 : 7), TS - 6, on ? 4 : 7); ctx.shadowBlur = 0;
        }
      }
      // the lantern gate
      drawExit();
      for (const s of stars) if (!s.got) { const bob = Math.sin(s.t * 3) * 3; star(s.x, s.y + bob, 9, s.t); }
      const m = mateNow();
      if (m && !m.d) spirit(m.x, m.y, api.other, m.f, 1, api.nameOf(api.other));
      if (me && me.dead <= 0) spirit(me.x, me.y, api.role, me.f, me.sq, api.T('You', '你'));
      for (const p of particles) { ctx.globalAlpha = Math.max(0, p.life / p.max); ctx.fillStyle = p.c; ctx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s); }
      ctx.globalAlpha = 1;
      void t;
    }
    function drawExit() {
      let ex = null; let ey = null; let ex2 = 0; let ey2 = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map[y][x] === 'E') { if (ex === null) { ex = x; ey = y; } ex2 = x; ey2 = y; }
      if (ex === null) return;
      const x0 = ex * TS; const y0 = ey * TS; const w = (ex2 - ex + 1) * TS; const h = (ey2 - ey + 1) * TS;
      const m = mateNow(); const meIn = me && me.dead <= 0 && inExit(me.x, me.y); const mateIn = m && !m.d && inExit(m.x, m.y);
      ctx.fillStyle = (meIn && mateIn) ? 'rgba(243,207,145,0.28)' : 'rgba(194,54,77,0.22)'; ctx.fillRect(x0, y0 - 8, w, h + 8);
      ctx.strokeStyle = C.seal; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x0, y0 + h); ctx.lineTo(x0, y0 - 6); ctx.lineTo(x0 + w, y0 - 6); ctx.lineTo(x0 + w, y0 + h); ctx.stroke();
      ctx.fillStyle = C.gold; ctx.fillRect(x0 - 4, y0 - 12, w + 8, 6);
      const lamp = (lx, on, col) => { ctx.fillStyle = on ? col : C.up2; if (on) { ctx.shadowColor = col; ctx.shadowBlur = 16; } ctx.beginPath(); ctx.ellipse(lx, y0 - 22, 7, 8, 0, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; };
      lamp(x0 + w * 0.28, api.role === 'host' ? meIn : mateIn, C.rose); lamp(x0 + w * 0.72, api.role === 'guest' ? meIn : mateIn, C.lilac);
    }
    function star(x, y, r, t) { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 1.5) * 0.2); ctx.shadowColor = C.gold; ctx.shadowBlur = 10; ctx.fillStyle = C.gold; ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5; const rr = i % 2 ? r * 0.45 : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); ctx.restore(); }
    function spirit(x, y, r, f, sq, label) {
      const col = ROLE[r]; const cx = x + PW / 2; const by = y + PH; const bob = Math.sin(now() * 6 + (r === 'host' ? 0 : 1.5)) * 0.8;
      const w = PW * (2 - sq) * 0.56; const h = PH * sq * 0.56;
      ctx.save(); ctx.translate(cx, by - h + bob);
      ctx.shadowColor = col.c; ctx.shadowBlur = 12;
      ctx.fillStyle = col.c; ctx.beginPath(); ctx.ellipse(0, 0, w, h, 0, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
      ctx.fillStyle = col.deep; ctx.fillRect(-w * 0.5, -h - 3, w, 4);
      ctx.fillStyle = C.night; ctx.beginPath(); ctx.arc(f * 3 - 4, -2, 2.2, 0, Math.PI * 2); ctx.arc(f * 3 + 4, -2, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(229,122,151,0.55)'; ctx.beginPath(); ctx.arc(f * 3 - 7, 3, 2, 0, Math.PI * 2); ctx.arc(f * 3 + 7, 3, 2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = col.c; ctx.fillText(label, cx, y - 10);
    }

    load(Math.max(0, Math.min(LEVELS.length - 1, (api.opts && +api.opts.level) || 0))); rafId = requestAnimationFrame(frame);
    api.countdown(() => { running = true; });
    return {
      receive(t, d) {
        if (t === 'p') { snaps.push({ t: now(), x: +d.x || 0, y: +d.y || 0, f: d.f === -1 ? -1 : 1, g: !!d.g, d: !!d.d }); while (snaps.length > 12) snaps.shift(); }
        else if (t === 'star') collect(+d.i);
        else if (t === 'die') { const m = mateNow(); if (m) burst(m.x + PW / 2, m.y + PH / 2, ROLE[api.other].c, 22); }
        else if (t === 'win') finish();
        else if (t === 'level') next(Math.max(0, Math.min(LEVELS.length - 1, +d.n || 0)), !!d.again);
      },
      destroy() { cancelAnimationFrame(rafId); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); },
      _debug: { get me() { return me; }, get mate() { return mateNow(); }, get plates() { return { a: plateA, b: plateB }; }, load, input, get running() { return running; }, set running(v) { running = v; } },
    };
  }


  // =====================================================================================
  // Tea House: co-op, against the clock. The host makes teas, the guest makes
  // snacks; a tap puts the item on the oldest ticket that needs it. The host's
  // page runs the orders and the clock and sends the state; the guest's sends
  // what it made.
  // =====================================================================================
  const TEA_ITEMS = {
    green: { en: 'Green tea', zh: '绿茶', c: '#8FD6C8', svg: '<svg viewBox="0 0 40 40"><path d="M8 16h22v5a11 11 0 0 1-22 0z" fill="#8FD6C8"/><path d="M30 18h2.5a4 4 0 0 1 0 8H30" stroke="#8FD6C8" stroke-width="2.5" fill="none"/><path d="M15 6c-2 3 2 4 0 7M22 6c-2 3 2 4 0 7" stroke="#CDB3C6" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>' },
    jasmine: { en: 'Jasmine', zh: '茉莉花茶', c: '#F3CF91', svg: '<svg viewBox="0 0 40 40"><path d="M8 16h22v5a11 11 0 0 1-22 0z" fill="#F3CF91"/><path d="M30 18h2.5a4 4 0 0 1 0 8H30" stroke="#F3CF91" stroke-width="2.5" fill="none"/><g fill="#F7E9EF"><circle cx="19" cy="9" r="2.4"/><circle cx="16" cy="11.5" r="2.4"/><circle cx="22" cy="11.5" r="2.4"/></g></svg>' },
    oolong: { en: 'Oolong', zh: '乌龙茶', c: '#E0A36B', svg: '<svg viewBox="0 0 40 40"><path d="M8 16h22v5a11 11 0 0 1-22 0z" fill="#E0A36B"/><path d="M30 18h2.5a4 4 0 0 1 0 8H30" stroke="#E0A36B" stroke-width="2.5" fill="none"/><path d="M14 12c3-5 8-5 11 0-4 2-7 2-11 0z" fill="#8FD6C8"/></svg>' },
    dumpling: { en: 'Dumplings', zh: '饺子', c: '#F7E9EF', svg: '<svg viewBox="0 0 40 40"><path d="M6 24c0-8 6-13 14-13s14 5 14 13z" fill="#F7E9EF"/><path d="M10 20l3-3 3 3 3-3 3 3 3-3 3 3 3-3" stroke="#CDB3C6" stroke-width="1.8" fill="none"/><rect x="5" y="24" width="30" height="3" rx="1.5" fill="#B9A0E6"/></svg>' },
    bun: { en: 'Buns', zh: '包子', c: '#FBE3C8', svg: '<svg viewBox="0 0 40 40"><ellipse cx="20" cy="22" rx="13" ry="10" fill="#FBE3C8"/><path d="M14 16c3 3 9 3 12 0M20 12v6" stroke="#E0A36B" stroke-width="2" fill="none" stroke-linecap="round"/></svg>' },
    mooncake: { en: 'Mooncake', zh: '月饼', c: '#E0A36B', svg: '<svg viewBox="0 0 40 40"><circle cx="20" cy="21" r="13" fill="#E0A36B"/><circle cx="20" cy="21" r="8" fill="none" stroke="#B8763E" stroke-width="2"/><path d="M20 15v12M14 21h12" stroke="#B8763E" stroke-width="2"/></svg>' },
  };
  const TEAS = ['green', 'jasmine', 'oolong']; const SNACKS = ['dumpling', 'bun', 'mooncake'];
  function teaHouse(api) {
    const host = api.role === 'host'; const ROUND = 90;
    const mine = host ? TEAS : SNACKS;
    const wrap = el('div', 'th-wrap');
    const bar = el('div', 'th-bar'); const clock = el('span', 'th-clock'); const combo = el('span', 'th-combo'); bar.append(clock, combo);
    const counter = el('div', 'th-counter');
    const station = el('div', 'th-station');
    const label = el('p', 'th-station-label', host ? api.T('Your station: the teas', '你负责：泡茶') : api.T('Your station: the snacks', '你负责：点心'));
    for (const k of mine) {
      const it = TEA_ITEMS[k]; const b = el('button', 'th-item'); b.type = 'button'; b.dataset.k = k;
      b.innerHTML = `${it.svg}<span>${api.pick(it)}</span>`; b.style.setProperty('--c', it.c); station.append(b);
    }
    wrap.append(bar, counter, label, station); api.body.append(wrap);
    // the host's state: what both pages show
    let st = { orders: [], score: 0, combo: 0, served: 0, missed: 0, left: ROUND * 1000, over: false }; let rand = api.rand; let nextId = 1; let lastSpawn = 0; let startedAt = 0; let running = false; let tick = 0; let lastBroadcast = 0;
    const ticketEls = new Map();
    function render() {
      const s = Math.ceil(st.left / 1000); clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; clock.classList.toggle('low', s <= 10 && !st.over);
      combo.textContent = st.combo >= 2 ? api.T(`Combo ×${st.combo}`, `连击 ×${st.combo}`) : '';
      api.score.innerHTML = `<span class="arc-chip gold">${api.T('Score', '得分')} ${st.score}</span><span class="arc-chip">${api.T('Served', '已上')} ${st.served}</span>`;
      const seen = new Set();
      for (const o of st.orders) {
        seen.add(o.id);
        let t = ticketEls.get(o.id);
        if (!t) {
          t = el('div', 'th-ticket'); t.dataset.id = o.id;
          const items = el('div', 'th-ticket-items');
          for (const k of [o.tea, o.snack].filter(Boolean)) { const it = TEA_ITEMS[k]; const slot = el('span', `th-slot k-${k}`); slot.innerHTML = it.svg; slot.title = api.pick(it); items.append(slot); }
          const timer = el('span', 'th-timer'); timer.append(el('i'));
          t.append(items, timer); counter.append(t); ticketEls.set(o.id, t);
        }
        const frac = Math.max(0, 1 - (o.age / o.life));
        t.querySelector('.th-timer i').style.width = `${frac * 100}%`; t.classList.toggle('late', frac < 0.3);
        if (o.tea) t.querySelector(`.k-${o.tea}`).classList.toggle('done', !!o.hasTea);
        if (o.snack) t.querySelector(`.k-${o.snack}`).classList.toggle('done', !!o.hasSnack);
      }
      for (const [id, t] of ticketEls) if (!seen.has(id)) { ticketEls.delete(id); t.classList.add(t.classList.contains('served') ? 'gone-served' : 'gone-missed'); setTimeout(() => t.remove(), 450); }
      station.classList.toggle('off', st.over || !running);
    }
    // ---- the host runs the tea house
    function spawn(now) {
      const elapsed = (now - startedAt) / 1000; const roll = rand();
      const o = { id: nextId++, tea: roll < 0.8 ? TEAS[Math.floor(rand() * 3)] : null, snack: roll > 0.2 ? SNACKS[Math.floor(rand() * 3)] : null, age: 0, life: Math.max(13000, 24000 - elapsed * 110), hasTea: false, hasSnack: false };
      if (!o.tea && !o.snack) o.tea = 'green';
      st.orders.push(o);
    }
    function make(k, who) {
      if (st.over || !running) return;
      const isTea = TEAS.includes(k); const o = st.orders.find((x) => (isTea ? x.tea === k && !x.hasTea : x.snack === k && !x.hasSnack));
      if (!o) { st.combo = 0; broadcast(); if (who === api.role) { api.Sfx.hurt(); flashWrong(k); } return; }
      if (isTea) o.hasTea = true; else o.hasSnack = true;
      if ((!o.tea || o.hasTea) && (!o.snack || o.hasSnack)) {
        st.combo++; st.served++; const bonus = Math.round(10 * Math.max(0, 1 - o.age / o.life)); st.score += 10 + bonus + (st.combo >= 3 ? 5 : 0);
        const t = ticketEls.get(o.id); if (t) t.classList.add('served');
        st.orders = st.orders.filter((x) => x !== o); api.Sfx.coin();
      } else api.Sfx.click();
      broadcast();
    }
    function hostTick() {
      if (!running || st.over) return;
      const now = performance.now(); const dt = now - tick; tick = now;
      st.left = Math.max(0, ROUND * 1000 - (now - startedAt));
      const gap = Math.max(3200, 6500 - ((now - startedAt) / 1000) * 40);
      if ((now - lastSpawn > gap && st.orders.length < 5) || st.orders.length === 0) { lastSpawn = now; spawn(now); }
      for (const o of st.orders) o.age += dt;
      const late = st.orders.filter((o) => o.age >= o.life);
      if (late.length) { st.missed += late.length; st.combo = 0; st.orders = st.orders.filter((o) => o.age < o.life); api.Sfx.lose(); }
      if (st.left <= 0) { st.over = true; finish(); }
      if (now - lastBroadcast > 400 || late.length) broadcast();
      render();
    }
    function broadcast() { lastBroadcast = performance.now(); if (host) api.send('st', { orders: st.orders.map((o) => ({ id: o.id, tea: o.tea, snack: o.snack, age: Math.round(o.age), life: Math.round(o.life), hasTea: o.hasTea ? 1 : 0, hasSnack: o.hasSnack ? 1 : 0 })), score: st.score, combo: st.combo, served: st.served, missed: st.missed, left: Math.round(st.left), over: st.over ? 1 : 0 }); render(); }
    function stars() { return st.score >= 260 ? 3 : st.score >= 160 ? 2 : st.score >= 70 ? 1 : 0; }
    function finish() {
      running = false; render(); const n = stars(); (n ? api.Sfx.win : api.Sfx.lose)(); if (n >= 2) api.confetti(n === 3);
      api.showBanner({ big: '★'.repeat(n) + '☆'.repeat(3 - n), tone: n ? 'win' : 'lose',
        sub: api.T(`${st.score} points: ${st.served} served, ${st.missed} missed`, `${st.score} 分：上了 ${st.served} 单，错过 ${st.missed} 单`),
        actions: [{ label: api.T('Open again', '再开一次'), primary: true, run: () => { if (host) restart(); else api.send('again', {}); } }] });
    }
    function restart() { st = { orders: [], score: 0, combo: 0, served: 0, missed: 0, left: ROUND * 1000, over: false }; nextId = 1; for (const t of ticketEls.values()) t.remove(); ticketEls.clear(); api.hideBanner(); if (host) api.send('restart', {}); render(); api.countdown(go); }
    function go() { running = true; startedAt = performance.now(); tick = startedAt; lastSpawn = startedAt - 10000; }
    let flashT = 0;
    function flashWrong(k) { const b = station.querySelector(`[data-k="${k}"]`); if (!b) return; b.classList.remove('nope'); void b.offsetWidth; b.classList.add('nope'); clearTimeout(flashT); flashT = setTimeout(() => b.classList.remove('nope'), 400); }
    station.addEventListener('click', (e) => {
      const b = e.target.closest('.th-item'); if (!b || st.over || !running) return;
      b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
      if (host) make(b.dataset.k, 'host');
      else { api.send('make', { k: b.dataset.k }); api.Sfx.click(); }
    });
    let loop = 0;
    if (host) loop = setInterval(hostTick, 100);
    render(); api.countdown(go);
    return {
      receive(t, d) {
        if (host) {
          if (t === 'make' && typeof d.k === 'string' && SNACKS.includes(d.k)) make(d.k, 'guest');
          else if (t === 'again' && st.over) restart();
        } else {
          if (t === 'st') { const wasOver = st.over; st = { orders: Array.isArray(d.orders) ? d.orders.slice(0, 8) : [], score: +d.score || 0, combo: +d.combo || 0, served: +d.served || 0, missed: +d.missed || 0, left: +d.left || 0, over: !!d.over };
            if (st.over && !wasOver) finish(); else render(); }
          else if (t === 'restart') { st.over = false; st.orders = []; for (const tk of ticketEls.values()) tk.remove(); ticketEls.clear(); api.hideBanner(); render(); api.countdown(go); }
        }
      },
      destroy() { clearInterval(loop); },
      _debug: { get st() { return st; } },
    };
  }
  // =====================================================================================
  // Four in a Row: versus
  // =====================================================================================
  function fourInARow(api) {
    const COLS = 7; const ROWS = 6;
    let grid; let turn; let moves; let done; let round = 0; const wins = { host: 0, guest: 0 };
    const wrap = el('div', 'fr-wrap'); const status = el('p', 'fr-status');
    const board = el('div', 'fr-board'); const cells = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const cell = el('div', 'fr-cell'); cell.dataset.c = c; board.append(cell); cells.push(cell); }
    const hover = el('div', 'fr-hover'); board.append(hover);
    wrap.append(status, board); api.body.append(wrap);
    const at = (r, c) => cells[r * COLS + c];
    function reset() {
      grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null)); moves = 0; done = false;
      turn = round % 2 === 0 ? 'host' : 'guest';
      for (const cell of cells) { cell.innerHTML = ''; cell.classList.remove('win'); }
      api.hideBanner(); paint();
    }
    function paint() {
      api.score.innerHTML = `<span class="arc-chip role-host">${api.nameOf('host')} ${wins.host}</span><span class="arc-chip role-guest">${api.nameOf('guest')} ${wins.guest}</span>`;
      if (done) { status.textContent = api.T('Round over', '本局结束'); status.className = 'fr-status'; board.classList.remove('my-turn'); return; }
      const mine = turn === api.role;
      status.textContent = mine ? api.T('Your turn: pick a column', '轮到你了：选一列') : api.T(`${api.nameOf(turn)}'s turn…`, `轮到 ${api.nameOf(turn)}…`);
      status.className = `fr-status turn-${turn}${mine ? ' mine' : ''}`;
      board.classList.toggle('my-turn', mine);
      hover.className = `fr-hover role-${turn}`;
    }
    function drop(c, who) {
      let r = -1; for (let i = ROWS - 1; i >= 0; i--) if (!grid[i][c]) { r = i; break; }
      if (r < 0) return false;
      grid[r][c] = who; moves++;
      const disc = el('div', `fr-disc role-${who}`); at(r, c).append(disc);
      if (disc.animate && !reduce()) disc.animate([{ transform: `translateY(${-(r + 1) * 110}%)` }, { transform: 'translateY(0)', offset: 0.72 }, { transform: 'translateY(-14%)', offset: 0.86 }, { transform: 'translateY(0)' }], { duration: 380 + r * 45, easing: 'cubic-bezier(.4,0,.7,1)' });
      setTimeout(() => api.Sfx.drop(), 260 + r * 40);
      const line = winLine(r, c, who);
      if (line) { done = true; setTimeout(() => { line.forEach(([rr, cc]) => at(rr, cc).classList.add('win')); wins[who]++; paint(); const mine = who === api.role; (mine ? api.Sfx.win : api.Sfx.lose)(); if (mine) api.confetti(false); api.showBanner({ big: mine ? api.T('You win!', '你赢了！') : api.T(`${api.nameOf(who)} wins`, `${api.nameOf(who)} 赢了`), tone: mine ? 'win' : 'lose', sub: api.T(`${api.nameOf('host')} ${wins.host} : ${wins.guest} ${api.nameOf('guest')}`, `${api.nameOf('host')} ${wins.host} : ${wins.guest} ${api.nameOf('guest')}`), actions: [{ label: api.T('Next round', '下一局'), primary: true, run: () => { api.send('next', {}); nextRound(); } }] }); }, 520 + r * 45); }
      else if (moves === ROWS * COLS) { done = true; setTimeout(() => api.showBanner({ big: api.T('A draw', '平局'), tone: 'lose', actions: [{ label: api.T('Next round', '下一局'), primary: true, run: () => { api.send('next', {}); nextRound(); } }] }), 500); }
      else { turn = who === 'host' ? 'guest' : 'host'; paint(); }
      return true;
    }
    function winLine(r, c, who) {
      for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const line = [[r, c]];
        for (const s of [1, -1]) { let rr = r + dr * s; let cc = c + dc * s; while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && grid[rr][cc] === who) { line.push([rr, cc]); rr += dr * s; cc += dc * s; } }
        if (line.length >= 4) return line;
      }
      return null;
    }
    function nextRound() { round++; reset(); }
    board.addEventListener('pointermove', (e) => { const cell = e.target.closest('.fr-cell'); if (!cell) return; hover.style.setProperty('--c', cell.dataset.c); });
    board.addEventListener('click', (e) => {
      const cell = e.target.closest('.fr-cell'); if (!cell || done || turn !== api.role) return;
      const c = +cell.dataset.c; const n = moves;
      if (drop(c, api.role)) api.send('move', { c, n }); else api.Sfx.hurt();
    });
    reset();
    api.countdown(() => {});
    return {
      receive(t, d) {
        if (t === 'move' && !done && turn === api.other && +d.n === moves) drop(Math.max(0, Math.min(COLS - 1, +d.c)), api.other);
        else if (t === 'next') nextRound();
      },
      destroy() {},
      _debug: { get grid() { return grid; }, get turn() { return turn; }, get wins() { return wins; } },
    };
  }

  // =====================================================================================
  // Memory Pairs: versus
  // =====================================================================================
  function memoryPairs(api) {
    let deck; let turn; let open; let matched; let busy; let game = 0; const pts = { host: 0, guest: 0 }; let rand = api.rand;
    const wrap = el('div', 'mp-wrap'); const status = el('p', 'fr-status'); const grid = el('div', 'mp-grid');
    wrap.append(status, grid); api.body.append(wrap);
    function deal(seed) {
      if (seed !== undefined) rand = rng(seed);
      deck = []; for (let i = 0; i < 8; i++) deck.push(i, i);
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      open = []; matched = new Set(); busy = false; pts.host = 0; pts.guest = 0; turn = game % 2 === 0 ? 'host' : 'guest';
      grid.innerHTML = '';
      deck.forEach((g, i) => {
        const card = el('button', 'mp-card'); card.type = 'button'; card.dataset.i = i; card.setAttribute('aria-label', api.T(`Card ${i + 1}`, `第 ${i + 1} 张`));
        const inner = el('span', 'mp-inner'); const back = el('span', 'mp-face mp-back'); const front = el('span', 'mp-face mp-front'); front.innerHTML = GLYPH[g];
        back.innerHTML = '<svg viewBox="0 0 40 40"><g fill="none" stroke="#4C2D52" stroke-width="2"><circle cx="20" cy="20" r="9"/><circle cx="20" cy="20" r="15"/></g></svg>';
        inner.append(back, front); card.append(inner); grid.append(card);
        if (card.animate && !reduce()) card.animate([{ transform: 'translateY(16px) scale(0.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: i * 25, easing: 'ease-out', fill: 'backwards' });
      });
      api.hideBanner(); paint();
    }
    function paint() {
      api.score.innerHTML = `<span class="arc-chip role-host">${api.nameOf('host')} ${pts.host}</span><span class="arc-chip role-guest">${api.nameOf('guest')} ${pts.guest}</span>`;
      const mine = turn === api.role;
      status.textContent = matched.size === 16 ? '' : mine ? api.T('Your turn: turn two cards', '轮到你：翻两张牌') : api.T(`${api.nameOf(turn)} is turning cards…`, `${api.nameOf(turn)} 正在翻牌…`);
      status.className = `fr-status turn-${turn}${mine ? ' mine' : ''}`;
      grid.classList.toggle('my-turn', mine);
    }
    const cardEl = (i) => grid.children[i];
    function flip(i, who) {
      if (busy || matched.has(i) || open.includes(i) || open.length >= 2) return false;
      open.push(i); cardEl(i).classList.add('up', `by-${who}`); api.Sfx.flip();
      if (open.length === 2) {
        busy = true; const [a, b] = open;
        if (deck[a] === deck[b]) {
          setTimeout(() => {
            matched.add(a); matched.add(b); pts[who]++; [a, b].forEach((k) => { cardEl(k).classList.add('matched', `role-${who}`); }); api.Sfx.coin();
            open = []; busy = false; paint();
            if (matched.size === 16) end();
          }, 420);
        } else {
          setTimeout(() => { [a, b].forEach((k) => cardEl(k).classList.remove('up', 'by-host', 'by-guest')); open = []; busy = false; turn = turn === 'host' ? 'guest' : 'host'; paint(); }, 950);
        }
      }
      return true;
    }
    function end() {
      const w = pts.host === pts.guest ? null : pts.host > pts.guest ? 'host' : 'guest';
      const mine = w === api.role;
      (w ? (mine ? api.Sfx.win : api.Sfx.lose) : api.Sfx.win)(); if (mine || !w) api.confetti(false);
      api.showBanner({ big: !w ? api.T('A tie!', '平手！') : mine ? api.T('You win!', '你赢了！') : api.T(`${api.nameOf(w)} wins`, `${api.nameOf(w)} 赢了`), tone: mine || !w ? 'win' : 'lose',
        sub: `${api.nameOf('host')} ${pts.host} : ${pts.guest} ${api.nameOf('guest')}`,
        actions: [{ label: api.T('Play again', '再来一局'), primary: true, run: () => { const seed = Math.floor(Math.random() * 2 ** 31); api.send('again', { seed }); game++; deal(seed); } }] });
    }
    grid.addEventListener('click', (e) => {
      const card = e.target.closest('.mp-card'); if (!card || turn !== api.role) return;
      const i = +card.dataset.i;
      if (flip(i, api.role)) api.send('flip', { i });
    });
    deal();
    api.countdown(() => {});
    return {
      receive(t, d) {
        if (t === 'flip' && turn === api.other) flip(Math.max(0, Math.min(15, +d.i)), api.other);
        else if (t === 'again') { game++; deal(+d.seed); }
      },
      destroy() {},
      _debug: { get deck() { return deck; }, get turn() { return turn; }, get pts() { return pts; } },
    };
  }

  // =====================================================================================
  // Gomoku (五子棋): versus
  // =====================================================================================
  function gomoku(api) {
    const N = 15; let grid; let turn; let moves; let done; let round = 0; let lastEl = null; const wins = { host: 0, guest: 0 };
    const wrap = el('div', 'fr-wrap'); const status = el('p', 'fr-status'); const board = el('div', 'gm-board'); const pts = [];
    const STAR = new Set([3, 7, 11].flatMap((r) => [3, 7, 11].map((c) => r * N + c)));
    for (let i = 0; i < N * N; i++) { const b = el('button', `gm-pt${STAR.has(i) ? ' star' : ''}`); b.type = 'button'; b.dataset.i = i; b.setAttribute('aria-label', `${Math.floor(i / N) + 1}, ${(i % N) + 1}`); board.append(b); pts.push(b); }
    wrap.append(status, board); api.body.append(wrap);
    function reset() { grid = Array(N * N).fill(null); moves = 0; done = false; lastEl = null; turn = round % 2 === 0 ? 'host' : 'guest'; for (const p of pts) { p.innerHTML = ''; p.classList.remove('win'); } api.hideBanner(); paint(); }
    function paint() {
      api.score.innerHTML = `<span class="arc-chip role-host">${api.nameOf('host')} ${wins.host}</span><span class="arc-chip role-guest">${api.nameOf('guest')} ${wins.guest}</span>`;
      if (done) { status.textContent = api.T('Round over', '本局结束'); status.className = 'fr-status'; board.classList.remove('my-turn'); return; } const mine = turn === api.role;
      status.textContent = mine ? api.T('Your turn: place a stone', '轮到你落子') : api.T(`${api.nameOf(turn)}'s turn…`, `轮到 ${api.nameOf(turn)}…`);
      status.className = `fr-status turn-${turn}${mine ? ' mine' : ''}`; board.classList.toggle('my-turn', mine);
      board.style.setProperty('--hover', `var(--c-${api.role})`);
    }
    function line(i, who) {
      const r = Math.floor(i / N); const c = i % N;
      for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const out = [i];
        for (const sgn of [1, -1]) { let rr = r + dr * sgn; let cc = c + dc * sgn; while (rr >= 0 && rr < N && cc >= 0 && cc < N && grid[rr * N + cc] === who) { out.push(rr * N + cc); rr += dr * sgn; cc += dc * sgn; } }
        if (out.length >= 5) return out;
      }
      return null;
    }
    function place(i, who) {
      if (done || grid[i]) return false;
      grid[i] = who; moves++;
      if (lastEl) lastEl.classList.remove('last');
      const st = el('span', `gm-stone role-${who} last`); pts[i].append(st); lastEl = st; api.Sfx.drop();
      const w = line(i, who);
      if (w) { done = true; w.forEach((k) => pts[k].classList.add('win')); wins[who]++; paint(); const mine = who === api.role; (mine ? api.Sfx.win : api.Sfx.lose)(); if (mine) api.confetti(false);
        setTimeout(() => api.showBanner({ big: mine ? api.T('Five in a row!', '五子连珠！') : api.T(`${api.nameOf(who)} wins`, `${api.nameOf(who)} 赢了`), tone: mine ? 'win' : 'lose', sub: `${api.nameOf('host')} ${wins.host} : ${wins.guest} ${api.nameOf('guest')}`, actions: [{ label: api.T('Next round', '下一局'), primary: true, run: () => { api.send('next', {}); nextRound(); } }] }), 700); }
      else if (moves === N * N) { done = true; api.showBanner({ big: api.T('A draw', '平局'), tone: 'lose', actions: [{ label: api.T('Next round', '下一局'), primary: true, run: () => { api.send('next', {}); nextRound(); } }] }); }
      else { turn = who === 'host' ? 'guest' : 'host'; paint(); }
      return true;
    }
    function nextRound() { round++; reset(); }
    board.addEventListener('click', (e) => { const b = e.target.closest('.gm-pt'); if (!b || done || turn !== api.role) return; const i = +b.dataset.i; const n = moves; if (place(i, api.role)) api.send('move', { i, n }); });
    reset(); api.countdown(() => {});
    return {
      receive(t, d) { if (t === 'move' && !done && turn === api.other && +d.n === moves) place(Math.max(0, Math.min(N * N - 1, +d.i)), api.other); else if (t === 'next') nextRound(); },
      destroy() {}, _debug: { get grid() { return grid; }, get turn() { return turn; }, get wins() { return wins; } },
    };
  }

  // =====================================================================================
  // Dots and Boxes: versus (close a box, go again)
  // =====================================================================================
  function dotsAndBoxes(api) {
    const N = 4; let lines; let boxes; let turn; let moves; let game = 0; const pts = { host: 0, guest: 0 };
    const wrap = el('div', 'fr-wrap'); const status = el('p', 'fr-status'); const board = el('div', 'db-board'); board.style.setProperty('--n', N);
    const lineEls = {}; const boxEls = {};
    for (let r = 0; r <= 2 * N; r++) for (let c = 0; c <= 2 * N; c++) {
      if (r % 2 === 0 && c % 2 === 0) board.append(el('span', 'db-dot'));
      else if (r % 2 === 0 || c % 2 === 0) { const id = `${r}.${c}`; const b = el('button', `db-line ${r % 2 === 0 ? 'h' : 'v'}`); b.type = 'button'; b.dataset.id = id; board.append(b); lineEls[id] = b; }
      else { const id = `${r}.${c}`; const bx = el('span', 'db-box'); board.append(bx); boxEls[id] = bx; }
    }
    wrap.append(status, board); api.body.append(wrap);
    function deal() { lines = {}; boxes = {}; moves = 0; pts.host = 0; pts.guest = 0; turn = game % 2 === 0 ? 'host' : 'guest'; for (const b of Object.values(lineEls)) b.className = `db-line ${b.classList.contains('h') ? 'h' : 'v'}`; for (const b of Object.values(boxEls)) { b.className = 'db-box'; b.textContent = ''; } api.hideBanner(); paint(); }
    function paint() {
      api.score.innerHTML = `<span class="arc-chip role-host">${api.nameOf('host')} ${pts.host}</span><span class="arc-chip role-guest">${api.nameOf('guest')} ${pts.guest}</span>`;
      const over = Object.keys(boxes).length === N * N; const mine = turn === api.role;
      status.textContent = over ? '' : mine ? api.T('Your turn: draw a line', '轮到你画线') : api.T(`${api.nameOf(turn)} is drawing…`, `${api.nameOf(turn)} 正在画线…`);
      status.className = `fr-status turn-${turn}${mine ? ' mine' : ''}`; board.classList.toggle('my-turn', mine && !over); board.style.setProperty('--hover', `var(--c-${api.role})`);
    }
    function around(id) { const [r, c] = id.split('.').map(Number); return r % 2 === 0 ? [[r - 1, c], [r + 1, c]] : [[r, c - 1], [r, c + 1]]; }
    function closed(br, bc) { return [`${br - 1}.${bc}`, `${br + 1}.${bc}`, `${br}.${bc - 1}`, `${br}.${bc + 1}`].every((k) => lines[k]); }
    function draw(id, who) {
      if (lines[id] || !lineEls[id] || Object.keys(boxes).length === N * N) return false;
      lines[id] = who; moves++; const b = lineEls[id]; b.classList.add('on', `role-${who}`, 'fresh'); setTimeout(() => b.classList.remove('fresh'), 320); api.Sfx.click();
      let got = 0;
      for (const [br, bc] of around(id)) { const k = `${br}.${bc}`; if (boxEls[k] && !boxes[k] && closed(br, bc)) { boxes[k] = who; got++; boxEls[k].classList.add(`role-${who}`); boxEls[k].textContent = (api.nameOf(who) || who).slice(0, 1).toUpperCase(); } }
      if (got) { pts[who] += got; api.Sfx.coin(); } else turn = who === 'host' ? 'guest' : 'host';
      paint();
      if (Object.keys(boxes).length === N * N) end();
      return true;
    }
    function end() {
      const w = pts.host === pts.guest ? null : pts.host > pts.guest ? 'host' : 'guest'; const mine = w === api.role;
      (w && !mine ? api.Sfx.lose : api.Sfx.win)(); if (mine || !w) api.confetti(false);
      setTimeout(() => api.showBanner({ big: !w ? api.T('A tie!', '平手！') : mine ? api.T('You win!', '你赢了！') : api.T(`${api.nameOf(w)} wins`, `${api.nameOf(w)} 赢了`), tone: mine || !w ? 'win' : 'lose', sub: `${api.nameOf('host')} ${pts.host} : ${pts.guest} ${api.nameOf('guest')}`, actions: [{ label: api.T('Play again', '再来一局'), primary: true, run: () => { api.send('again', {}); game++; deal(); } }] }), 500);
    }
    board.addEventListener('click', (e) => { const b = e.target.closest('.db-line'); if (!b || turn !== api.role) return; const id = b.dataset.id; const n = moves; if (draw(id, api.role)) api.send('line', { id, n }); });
    deal(); api.countdown(() => {});
    return {
      receive(t, d) { if (t === 'line' && turn === api.other && +d.n === moves && typeof d.id === 'string') draw(d.id, api.other); else if (t === 'again') { game++; deal(); } },
      destroy() {}, _debug: { get lines() { return lines; }, get boxes() { return boxes; }, get turn() { return turn; }, get pts() { return pts; } },
    };
  }

  window.BSArcade = { create, _levels: LEVELS };
}());
