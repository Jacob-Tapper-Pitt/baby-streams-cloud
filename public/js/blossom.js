// public/js/blossom.js — the plum blossom tree (梅花) and its falling petals.
// The tree is a picture (public/img/plum-tree.webp, from the owner's own
// artwork, cut out and recolored for the night-plum page); it sways a little
// from its roots, and petals in its own reds and pinks drift down the page.
// CSS transforms only (phones stay smooth); nothing moves when the device
// asks for reduced motion.
//
//   <div class="blossom" data-size="hero|corner"></div>
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const PETALS = ['#E8435D', '#F06B86', '#F4A7B9'];

  function tree(size) {
    const pic = document.createElement('picture');
    const src = document.createElement('source');
    src.type = 'image/webp';
    src.srcset = size === 'corner' ? 'img/plum-tree-small.webp 1x, img/plum-tree.webp 2x' : 'img/plum-tree.webp';
    const img = document.createElement('img');
    img.src = 'img/plum-tree.png';
    img.alt = '';
    img.decoding = 'async';
    img.width = 1000; img.height = 1000;
    img.className = 'blossom-tree';
    pic.append(src, img);
    return pic;
  }

  // A petal like the tree's own: rounded, a little heart-shaped.
  function petal(color) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('class', 'petal-shape'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M10 18 C 3 13, 1 8, 4.5 4.5 C 7 2, 9.5 3.5, 10 6 C 10.5 3.5, 13 2, 15.5 4.5 C 19 8, 17 13, 10 18 Z');
    p.setAttribute('fill', color);
    s.appendChild(p);
    return s;
  }

  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  function mount(host) {
    if (!host || host.dataset.mounted) return;
    host.dataset.mounted = '1';
    host.appendChild(tree(host.dataset.size));
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || document.querySelector('.petals')) return; // one set of petals per page
    const field = document.createElement('div');
    field.className = 'petals';
    field.setAttribute('aria-hidden', 'true');
    const count = window.innerWidth < 700 ? 9 : 15;
    const rand = rng(7);
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      p.className = 'petal';
      p.style.setProperty('--x', `${Math.round(rand() * 100)}%`);
      p.style.setProperty('--drift', `${Math.round(-60 - rand() * 160)}px`);
      p.style.setProperty('--size', `${(11 + rand() * 9).toFixed(0)}px`);
      p.style.setProperty('--dur', `${(13 + rand() * 11).toFixed(1)}s`);
      p.style.setProperty('--delay', `${(-rand() * 24).toFixed(1)}s`);
      p.style.setProperty('--spin', `${Math.round(180 + rand() * 360)}deg`);
      p.appendChild(petal(PETALS[i % 3]));
      field.appendChild(p);
    }
    document.body.appendChild(field);
  }

  window.BSBlossom = { mount };
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('.blossom').forEach(mount));
}());
