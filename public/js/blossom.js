// public/js/blossom.js — the plum blossom tree (梅花) and its falling petals.
// Flat shapes, solid colors only. The branches are fixed paths (crooked and
// angular, as plum branches are painted); the blossoms are placed along them
// by a seeded random generator, so the tree looks the same on every visit.
// Petals fall slowly (CSS transforms only, so phones stay smooth) and not at
// all when the device asks for reduced motion.
//
//   <div class="blossom" data-size="hero|corner"></div>  → BSBlossom.mount(el)
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const PINKS = ['#F4A7B9', '#F9CDD8', '#E57A97'];
  const BRANCH = '#5A2B42';
  const BRANCH_DEEP = '#4A2236';
  const CENTER = '#7A2E4A';

  // The trunk rises from the lower right; three limbs reach up and to the left.
  // [path, width]: drawn thickest first.
  const LIMBS = [
    ['M520 700 C 505 640, 470 610, 478 560 S 430 470, 455 420', 30],
    ['M455 420 C 470 370, 440 330, 405 300 S 330 250, 300 190', 18],
    ['M455 420 C 420 405, 360 410, 310 380 S 220 350, 160 365', 15],
    ['M478 560 C 430 548, 380 560, 330 530', 11],
    ['M405 300 C 420 250, 470 225, 500 170', 10],
    ['M300 190 C 280 150, 250 130, 210 120', 8],
    ['M300 190 C 320 150, 330 110, 315 70', 7],
    ['M310 380 C 300 340, 270 320, 240 300', 7],
    ['M160 365 C 120 360, 95 335, 70 330', 6],
    ['M160 365 C 140 395, 110 410, 85 440', 5],
    ['M330 530 C 300 515, 270 520, 245 500', 6],
    ['M500 170 C 515 140, 540 130, 560 105', 5],
    ['M210 120 C 190 100, 170 98, 150 80', 4],
    ['M240 300 C 220 285, 205 260, 200 240', 4],
    ['M405 300 C 380 285, 360 265, 350 240', 5],
  ];

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  const el = (name, attrs) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };

  function flower(g, x, y, r, color, rot) {
    const f = el('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(0)})` });
    for (let i = 0; i < 5; i++) {
      const a = (i * 72 * Math.PI) / 180;
      f.appendChild(el('circle', { cx: (Math.cos(a) * r * 0.62).toFixed(1), cy: (Math.sin(a) * r * 0.62).toFixed(1), r: (r * 0.55).toFixed(1), fill: color }));
    }
    f.appendChild(el('circle', { cx: 0, cy: 0, r: (r * 0.28).toFixed(1), fill: CENTER }));
    g.appendChild(f);
  }

  function tree() {
    const svg = el('svg', { viewBox: '0 0 600 700', 'aria-hidden': 'true', focusable: 'false', class: 'blossom-tree' });
    svg.appendChild(el('circle', { cx: 330, cy: 250, r: 170, fill: '#3A2342' })); // the moon, a solid disc
    const wood = el('g', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    LIMBS.forEach(([d, w], i) => wood.appendChild(el('path', { d, stroke: i < 3 ? BRANCH_DEEP : BRANCH, 'stroke-width': w })));
    svg.appendChild(wood);
    // Blossoms and buds along the branches (measured once the paths exist).
    const blooms = el('g', {});
    svg.appendChild(blooms);
    const rand = rng(1992);
    const probe = document.body.appendChild(el('svg', { width: 0, height: 0, style: 'position:absolute' }));
    LIMBS.forEach(([d, w], i) => {
      if (i === 0) return; // the trunk stays bare
      const p = probe.appendChild(el('path', { d }));
      const len = p.getTotalLength();
      const n = Math.max(3, Math.round(len / 24));
      for (let k = 0; k < n; k++) {
        const t = Math.min(1, (k + 0.4 + rand() * 0.5) / n);
        const pt = p.getPointAtLength(t * len);
        const side = rand() < 0.5 ? -1 : 1;
        const off = (w / 2 + 3) * side * (0.4 + rand());
        const r = 7 + rand() * 6 + (t > 0.8 ? 1.5 : 0);
        if (rand() < 0.22) blooms.appendChild(el('circle', { cx: (pt.x + off).toFixed(1), cy: (pt.y - off * 0.4).toFixed(1), r: (2.6 + rand() * 1.6).toFixed(1), fill: PINKS[2] }));
        else flower(blooms, pt.x + off, pt.y - off * 0.4, r, PINKS[Math.floor(rand() * 3)], rand() * 72);
      }
      // A full flower at each branch's tip.
      const tip = p.getPointAtLength(len);
      flower(blooms, tip.x, tip.y, 11, PINKS[0], rand() * 72);
    });
    probe.remove();
    return svg;
  }

  function petal(color) {
    const s = el('svg', { viewBox: '0 0 20 20', class: 'petal-shape', 'aria-hidden': 'true' });
    s.appendChild(el('path', { d: 'M10 1 C 16 5, 17 13, 10 19 C 3 13, 4 5, 10 1 Z', fill: color }));
    return s;
  }

  function mount(host) {
    if (!host || host.dataset.mounted) return;
    host.dataset.mounted = '1';
    host.appendChild(tree());
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || document.querySelector('.petals')) return; // one set of petals per page
    const field = document.createElement('div');
    field.className = 'petals';
    field.setAttribute('aria-hidden', 'true');
    const count = window.innerWidth < 700 ? 9 : 14;
    const rand = rng(7);
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      p.className = 'petal';
      p.style.setProperty('--x', `${Math.round(rand() * 100)}%`);
      p.style.setProperty('--drift', `${Math.round(-60 - rand() * 160)}px`);
      p.style.setProperty('--size', `${(10 + rand() * 9).toFixed(0)}px`);
      p.style.setProperty('--dur', `${(13 + rand() * 11).toFixed(1)}s`);
      p.style.setProperty('--delay', `${(-rand() * 24).toFixed(1)}s`);
      p.style.setProperty('--spin', `${Math.round(180 + rand() * 360)}deg`);
      p.appendChild(petal(PINKS[i % 3]));
      field.appendChild(p);
    }
    document.body.appendChild(field);
  }

  window.BSBlossom = { mount };
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('.blossom').forEach(mount));
}());
