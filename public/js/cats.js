// public/js/cats.js — the cast: Mochi, Boba and Sesame (spec 22.4.8, D-155).
// One drawing function for all three (same proportions, line weight, eyes and
// blush), each cat's own colours and accessory, shared props, and scenes
// animated with gentle CSS loops (4–8 s). Original art.
(function () {
  'use strict';

  // ---- The style sheet, in code -------------------------------------------
  const CAST = {
    mochi: { fill: '#FFF1DC', line: '#D8BC9C', inner: '#FFD3DF', cheek: '#FF9FBF', eye: '#3A2A40', accessory: 'bow', accent: '#FF8FBB' },
    boba: { fill: '#BDB4C9', line: '#8D839C', inner: '#E7C9F2', cheek: '#F5A9C8', eye: '#3A2A40', accessory: 'scarf', accent: '#C9A3F0', stripes: '#9F86C9' },
    sesame: { fill: '#3B3141', line: '#231C28', inner: '#6B5470', cheek: '#C9708E', eye: '#F2CF5B', pupil: '#2A2030', accessory: 'bell', accent: '#F2CF5B' },
  };
  const LW = 2; // line weight at 1×, always a darker shade of the fill

  // ---- One cat ---------------------------------------------------------------
  // Origin at the cat's base centre; facing the viewer. opts: { pose: 'sit' |
  // 'sleep' | 'peek', eyes: 'open' | 'closed' | 'happy', mouth: 'w' | 'open',
  // paw: 'down' | 'up', cls: extra classes for the head / paw / tail groups }.
  function cat(name, o = {}) {
    const c = CAST[name];
    const pose = o.pose || 'sit';
    const stroke = `stroke="${c.line}" stroke-width="${LW}" stroke-linejoin="round" stroke-linecap="round"`;
    const eyes = (cx, cy) => {
      if (o.eyes === 'closed') return `<path d="M${cx - 13},${cy} q4,3 8,0 M${cx + 5},${cy} q4,3 8,0" fill="none" ${stroke}/>`;
      if (o.eyes === 'happy') return `<path d="M${cx - 13},${cy + 1} q4,-5 8,0 M${cx + 5},${cy + 1} q4,-5 8,0" fill="none" ${stroke}/>`;
      const one = (x) => name === 'sesame'
        ? `<ellipse cx="${x}" cy="${cy}" rx="4.6" ry="5" fill="${c.eye}"/><ellipse cx="${x}" cy="${cy}" rx="1.8" ry="3.6" fill="${c.pupil}"/><circle cx="${x + 1.4}" cy="${cy - 1.8}" r="1.3" fill="#fff"/>`
        : `<circle cx="${x}" cy="${cy}" r="4.3" fill="${c.eye}"/><circle cx="${x + 1.4}" cy="${cy - 1.5}" r="1.4" fill="#fff"/>`;
      return `<g class="cat-eyes">${one(cx - 9)}${one(cx + 9)}</g>`;
    };
    const mouth = (cx, cy) => (o.mouth === 'open'
      ? `<ellipse class="cat-mouth" cx="${cx}" cy="${cy + 3}" rx="3.4" ry="4" fill="#B5576F" ${stroke}/>`
      : `<path d="M${cx - 5},${cy + 1} q2.5,3 5,0 q2.5,3 5,0" fill="none" ${stroke}/>`);
    const face = (cx, cy) => `${eyes(cx, cy)}
      <ellipse cx="${cx - 17}" cy="${cy + 9}" rx="5" ry="3" fill="${c.cheek}" opacity=".55"/>
      <ellipse cx="${cx + 17}" cy="${cy + 9}" rx="5" ry="3" fill="${c.cheek}" opacity=".55"/>
      <path d="M${cx - 2},${cy + 5} h4 l-2,2.4 z" fill="${c.cheek}" ${stroke} stroke-width="1.2"/>
      ${mouth(cx, cy + 7)}`;
    const head = (cx, cy, r = 27) => `
      <path d="M${cx - r + 4},${cy - r * 0.35} L${cx - r + 6},${cy - r - 9} Q${cx - r + 8},${cy - r - 12} ${cx - r + 12},${cy - r - 9} L${cx - 7},${cy - r + 2} Z" fill="${c.fill}" ${stroke}/>
      <path d="M${cx + r - 4},${cy - r * 0.35} L${cx + r - 6},${cy - r - 9} Q${cx + r - 8},${cy - r - 12} ${cx + r - 12},${cy - r - 9} L${cx + 7},${cy - r + 2} Z" fill="${c.fill}" ${stroke}/>
      <path d="M${cx - r + 9},${cy - r - 2} L${cx - r + 10},${cy - r - 5} L${cx - 10},${cy - r + 4} Z" fill="${c.inner}"/>
      <path d="M${cx + r - 9},${cy - r - 2} L${cx + r - 10},${cy - r - 5} L${cx + 10},${cy - r + 4} Z" fill="${c.inner}"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${r + 2}" ry="${r - 1}" fill="${c.fill}" ${stroke}/>
      ${c.stripes ? `<path d="M${cx - 6},${cy - r + 2} q2,7 0,11 M${cx},${cy - r + 1} q2,8 0,12 M${cx + 6},${cy - r + 2} q2,7 0,11" fill="none" stroke="${c.stripes}" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>` : ''}
      ${face(cx, cy + 1)}`;
    const accessory = (cx, cy) => {
      if (c.accessory === 'bow') return `<g transform="translate(${cx + 17},${cy - 27}) rotate(18)"><path d="M0,0 l-9,-6 q-3,6 0,12 z M0,0 l9,-6 q3,6 0,12 z" fill="${c.accent}" ${stroke} stroke="${'#E2729E'}"/><circle r="2.6" fill="${c.accent}" stroke="#E2729E" stroke-width="1.5"/></g>`;
      if (c.accessory === 'scarf') return `<path d="M${cx - 22},${cy + 22} q22,10 44,0 l-1,7 q-21,10 -42,0 z" fill="${c.accent}" stroke="#A27FCF" stroke-width="${LW}" stroke-linejoin="round"/><path d="M${cx + 10},${cy + 28} l4,16 l8,-2 l-4,-15" fill="${c.accent}" stroke="#A27FCF" stroke-width="${LW}" stroke-linejoin="round"/>`;
      return `<path d="M${cx - 20},${cy + 23} q20,8 40,0" fill="none" stroke="#C9A43B" stroke-width="3.5" stroke-linecap="round"/><circle cx="${cx}" cy="${cy + 30}" r="5" fill="${c.accent}" stroke="#C9A43B" stroke-width="1.6"/><path d="M${cx - 3},${cy + 31} h6" stroke="#9C7E22" stroke-width="1.2"/>`;
    };
    const cls = o.cls || {};
    if (pose === 'peek') {
      // Only the head and two paws, above an edge at y = 0.
      return `<g class="cat cat-${name} ${cls.root || ''}">
        <g class="cat-head ${cls.head || ''}">${head(0, -26)}${accessory(0, -26)}</g>
        <ellipse cx="-14" cy="-2" rx="8" ry="5" fill="${c.fill}" ${stroke}/><ellipse cx="14" cy="-2" rx="8" ry="5" fill="${c.fill}" ${stroke}/>
      </g>`;
    }
    if (pose === 'sleep') {
      return `<g class="cat cat-${name} ${cls.root || ''}">
        <g class="cat-breathe">
          <path d="M34,10 q22,-2 16,-20" fill="none" stroke="${c.line}" stroke-width="9" stroke-linecap="round"/>
          <path d="M34,10 q22,-2 16,-20" fill="none" stroke="${c.fill}" stroke-width="5.5" stroke-linecap="round"/>
          <ellipse cx="4" cy="0" rx="44" ry="21" fill="${c.fill}" ${stroke}/>
          ${c.stripes ? `<path d="M8,-18 q3,8 0,14 M18,-17 q3,8 0,14" fill="none" stroke="${c.stripes}" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>` : ''}
          <g transform="translate(-26,-6) rotate(-8) scale(.88)">${head(0, 0)}${accessory(0, 0)}</g>
          <path d="M-44,16 q-4,-14 14,-10 M30,18 q-48,10 -64,-4" fill="none" stroke="${c.line}" stroke-width="${LW}" stroke-linecap="round"/>
        </g>
      </g>`;
    }
    // Sitting.
    return `<g class="cat cat-${name} ${cls.root || ''}">
      <g class="cat-tail ${cls.tail || ''}">
        <path d="M24,22 q30,4 28,-24 q-1,-10 -8,-12" fill="none" stroke="${c.line}" stroke-width="10" stroke-linecap="round"/>
        <path d="M24,22 q30,4 28,-24 q-1,-10 -8,-12" fill="none" stroke="${c.fill}" stroke-width="6.5" stroke-linecap="round"/>
      </g>
      <g class="cat-body ${cls.body || ''}">
        <path d="M-30,30 q-6,-44 30,-46 q36,2 30,46 z" fill="${c.fill}" ${stroke}/>
        ${c.stripes ? `<path d="M-24,4 q7,2 9,-4 M22,6 q-7,2 -9,-4 M-26,16 q7,2 9,-4" fill="none" stroke="${c.stripes}" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>` : ''}
        <ellipse cx="0" cy="12" rx="13" ry="14" fill="${c.inner}" opacity=".55"/>
      </g>
      <g class="cat-paw-l ${cls.pawL || ''}"><ellipse cx="-12" cy="28" rx="8.5" ry="5.5" fill="${c.fill}" ${stroke}/></g>
      <g class="cat-paw-r ${cls.pawR || ''}">${o.paw === 'up'
        ? `<path d="M16,6 q16,-6 22,-24" fill="none" stroke="${c.line}" stroke-width="12" stroke-linecap="round"/><path d="M16,6 q16,-6 22,-24" fill="none" stroke="${c.fill}" stroke-width="8.5" stroke-linecap="round"/><circle cx="38" cy="-20" r="7" fill="${c.fill}" ${stroke}/>`
        : `<ellipse cx="12" cy="28" rx="8.5" ry="5.5" fill="${c.fill}" ${stroke}/>`}</g>
      <g class="cat-head ${cls.head || ''}">${head(0, -38)}${accessory(0, -38)}</g>
    </g>`;
  }

  // ---- Props (shared, so they look the same wherever they appear) ----------
  const P = {
    note: (x, y, s = 1, cls = '') => `<g class="${cls}" transform="translate(${x},${y}) scale(${s})"><path d="M0,0 v-22 q10,3 12,12" fill="none" stroke="#9CCBFF" stroke-width="3.2" stroke-linecap="round"/><ellipse cx="-4.5" cy="1" rx="6" ry="4.5" transform="rotate(-20 -4.5 1)" fill="#9CCBFF"/></g>`,
    mic: (x, y, s = 1) => `<g transform="translate(${x},${y}) scale(${s})"><rect x="-3.5" y="0" width="7" height="26" rx="3.5" fill="#5A4B63" stroke="#2D2433" stroke-width="2"/><circle cx="0" cy="-6" r="9" fill="#D9D2E0" stroke="#8D839C" stroke-width="2"/><path d="M-6,-8 h12 M-6,-4 h12 M-4,-12 h8" stroke="#A79DB4" stroke-width="1.3"/></g>`,
    headphones: (cx, cy) => `<path d="M${cx - 30},${cy + 4} q0,-40 30,-40 q30,0 30,40" fill="none" stroke="#6FB8FF" stroke-width="6" stroke-linecap="round"/><rect x="${cx - 39}" y="${cy - 6}" width="14" height="22" rx="7" fill="#6FB8FF" stroke="#3F86C9" stroke-width="2"/><rect x="${cx + 25}" y="${cy - 6}" width="14" height="22" rx="7" fill="#6FB8FF" stroke="#3F86C9" stroke-width="2"/>`,
    popcorn: (x, y) => `<g transform="translate(${x},${y})">
      <g fill="#FFF6E2" stroke="#E7CFA8" stroke-width="1.6">${[[-30, -6], [-16, -12], [0, -14], [16, -11], [30, -5], [-22, 0], [-6, -4], [10, -3], [24, 2]].map(([a, b]) => `<circle cx="${a}" cy="${b}" r="9"/>`).join('')}</g>
      <path d="M-42,0 L-32,64 L32,64 L42,0 Z" fill="#FFF1F4" stroke="#E2729E" stroke-width="2" stroke-linejoin="round"/>
      <path d="M-26,0 L-20,64 M0,0 V64 M26,0 L20,64" stroke="#FF8FBB" stroke-width="7"/>
      <path d="M-42,0 L-32,64 L32,64 L42,0 Z" fill="none" stroke="#E2729E" stroke-width="2" stroke-linejoin="round"/></g>`,
    box: (x, y) => `<g transform="translate(${x},${y})"><path class="box-flap-l" d="M-46,0 l-14,-14 l40,0 l14,14 z" fill="#E9C9A0" stroke="#B48A5E" stroke-width="2" stroke-linejoin="round"/><path class="box-flap-r" d="M46,0 l14,-14 l-40,0 l-14,14 z" fill="#E9C9A0" stroke="#B48A5E" stroke-width="2" stroke-linejoin="round"/><rect x="-46" y="0" width="92" height="56" rx="5" fill="#DDB487" stroke="#B48A5E" stroke-width="2"/><path d="M-10,0 v18 M10,0 v18" stroke="#C99E6E" stroke-width="2"/></g>`,
    glowstick: (color) => `<rect x="-3.5" y="-34" width="7" height="34" rx="3.5" fill="${color}" filter="url(#cat-glow)"/>`,
    zzz: () => `<g class="cat-zzz" fill="none" stroke="#C9A3F0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${[0, 1, 2].map((i) => `<path class="z z${i}" d="M0,0 h8 l-8,9 h8" transform="translate(${i * 10},${-i * 12}) scale(${1 - i * 0.18})"/>`).join('')}</g>`,
  };
  const DEFS = `<defs><filter id="cat-glow" x="-200%" y="-50%" width="500%" height="200%"><feGaussianBlur stdDeviation="2.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <radialGradient id="cat-screen" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="#BFE0FF"/><stop offset="1" stop-color="#6FB8FF"/></radialGradient></defs>`;
  const ground = (y = 186) => `<ellipse cx="150" cy="${y}" rx="120" ry="7" fill="rgba(0,0,0,0.22)"/>`;

  // ---- Scenes ---------------------------------------------------------------
  const SCENES = {
    // Cinema
    'mochi-popcorn': { ctx: 'cinema', svg: () => `${ground()}${P.popcorn(150, 118)}<g transform="translate(156,98) scale(1.05)">${cat('mochi', { pose: 'sleep', eyes: 'closed' })}</g><g transform="translate(96,52) scale(1.5)">${P.zzz()}</g>` },
    'blanket-screen': { ctx: 'cinema', svg: () => `${ground()}<g class="tiny-screen"><rect x="196" y="96" width="76" height="54" rx="9" fill="#2A2232" stroke="#4B3E55" stroke-width="2"/><rect class="screen-glow" x="203" y="103" width="62" height="40" rx="6" fill="url(#cat-screen)"/><path d="M224,150 l-6,18 M244,150 l6,18" stroke="#4B3E55" stroke-width="3" stroke-linecap="round"/></g>
      <g transform="translate(96,150) scale(.78)">${cat('boba', { cls: { root: 'lean-a' } })}</g><g transform="translate(150,154) scale(.72)">${cat('sesame', { cls: { root: 'lean-b' } })}</g>
      <path d="M58,186 q6,-62 62,-58 q32,2 62,4 q20,2 18,54 z" fill="#FFB3C9" stroke="#E2729E" stroke-width="2" stroke-linejoin="round"/><path d="M80,170 q40,-14 90,-6 M74,154 q50,-16 104,-8" fill="none" stroke="#FF8FBB" stroke-width="3" stroke-linecap="round" opacity=".6"/>` },
    // Music
    'boba-headphones': { ctx: 'music', svg: () => `${ground()}<g transform="translate(150,156)">${cat('boba', { eyes: 'happy', cls: { head: 'bob' } }).replace('<g class="cat-head bob">', `<g class="cat-head bob">${P.headphones(0, -40)}`)}</g>${P.note(200, 70, 0.8, 'float-note n1')}${P.note(98, 82, 0.6, 'float-note n2')}` },
    'mochi-note': { ctx: 'music', svg: () => `${ground()}<g transform="translate(128,156)">${cat('mochi', { paw: 'up', cls: { pawR: 'swipe' } })}</g>${P.note(196, 78, 1.1, 'batted-note')}` },
    // Karaoke
    'sesame-mic': { ctx: 'karaoke', svg: () => `${ground()}<g class="sway" transform="translate(150,156)">${cat('sesame', { eyes: 'happy', mouth: 'open', paw: 'up' })}${P.mic(40, -30, 0.8)}</g><g class="sparkles" fill="#F2CF5B">${[[92, 70], [214, 60], [226, 112]].map(([x, y], i) => `<path class="spark s${i}" d="M${x},${y - 7} q1,6 7,7 q-6,1 -7,7 q-1,-6 -7,-7 q6,-1 7,-7z"/>`).join('')}</g>` },
    'glowsticks': { ctx: 'karaoke', svg: () => `${ground()}<g transform="translate(104,156)">${cat('mochi', { eyes: 'happy', paw: 'up', cls: { pawR: 'wave-a' } }).replace('<g class="cat-paw-r wave-a">', `<g class="cat-paw-r wave-a"><g transform="translate(39,-20) rotate(14)">${P.glowstick('#FF8FBB')}</g>`)}</g>
      <g transform="translate(198,156)">${cat('boba', { eyes: 'happy', paw: 'up', cls: { pawR: 'wave-b' } }).replace('<g class="cat-paw-r wave-b">', `<g class="cat-paw-r wave-b"><g transform="translate(39,-20) rotate(14)">${P.glowstick('#F2CF5B')}</g>`)}</g>` },
    // Any mode
    'boba-box': { ctx: 'any', svg: () => `${ground()}<clipPath id="box-clip"><rect x="0" y="0" width="300" height="130"/></clipPath><g clip-path="url(#box-clip)"><g class="peek" transform="translate(150,130)">${cat('boba', { pose: 'peek', cls: { head: 'look' } })}</g></g>${P.box(150, 130)}` },
    'mochi-stretch': { ctx: 'any', svg: () => `${ground()}<g transform="translate(150,156)"><g class="stretch">${cat('mochi', { mouth: 'open', eyes: 'closed' })}</g></g>` },
    'trio-scarf': { ctx: 'any', svg: () => `${ground()}<g transform="translate(86,158) scale(.72)" class="sway-a">${cat('mochi')}</g><g transform="translate(150,158) scale(.72)" class="sway-b">${cat('boba')}</g><g transform="translate(214,158) scale(.72)" class="sway-c">${cat('sesame')}</g>
      <path d="M62,124 q24,12 48,2 q16,-6 40,2 q24,8 40,-2 q24,-10 50,2 l-2,9 q-24,-10 -48,1 q-18,8 -40,0 q-22,-8 -40,0 q-24,10 -48,-4 z" fill="#C9A3F0" stroke="#A27FCF" stroke-width="2" stroke-linejoin="round"/><path d="M238,128 l6,26 l9,-3 l-5,-24" fill="#C9A3F0" stroke="#A27FCF" stroke-width="2" stroke-linejoin="round"/>` },
  };

  function scenesFor(context) { return Object.keys(SCENES).filter((k) => SCENES[k].ctx === context || SCENES[k].ctx === 'any'); }
  // The last few scenes shown, across every screen: none comes back soon, even
  // across a switch to another mode and back (it could, after one step).
  const recent = [];
  // Render a scene for a context into an element: random, never the same twice in a row.
  function show(el, context, { scene = null } = {}) {
    if (!el) return null;
    const pool = scenesFor(context);
    let pick = scene && SCENES[scene] ? scene : pool[Math.floor(Math.random() * pool.length)];
    if (!scene && pool.length > 1) {
      const fresh = pool.filter((x) => !recent.includes(x));
      if (recent.includes(pick)) {
        // Something not shown lately; with only a few scenes, anything but the last one.
        const choices = fresh.length ? fresh : pool.filter((x) => x !== recent[recent.length - 1]);
        pick = choices[Math.floor(Math.random() * choices.length)] || pool[0];
      }
    }
    recent.push(pick); if (recent.length > 3) recent.shift();
    el.innerHTML = `<svg class="cats-svg scene-${pick}" viewBox="0 0 300 200" role="img" aria-label="Mochi, Boba and Sesame">${DEFS}${SCENES[pick].svg()}</svg>`;
    el.dataset.scene = pick;
    return pick;
  }
  window.Cats = { show, scenesFor, SCENES, CAST };
}());
