// public/js/art.js — generated artwork for titles without a poster (D-107):
// initials on a gradient whose colours come from the title, so a title
// always gets the same tile and different titles look different.
(function (root) {
  'use strict';
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function initials(title) {
    const t = String(title || '').replace(/\s+[—-]\s+.*$/, '').replace(/[\[\(].*?[\]\)]/g, '').trim();
    if (/[\u3400-\u9fff]/.test(t)) return Array.from(t.replace(/[^\u3400-\u9fff]/g, '')).slice(0, 2).join('');
    const words = t.split(/[\s._:-]+/).filter((w) => /^[\p{L}\p{N}]/u.test(w) && !/^(the|a|an|of|and)$/i.test(w));
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  }
  // Fills `el` with the tile.
  function fill(el, title) {
    const h = hash(String(title || ''));
    const a = h % 360;
    const b = (a + 35 + (h >> 9) % 50) % 360;
    el.classList.add('gen-art');
    el.style.background = `linear-gradient(135deg, hsl(${a} 55% 42%), hsl(${b} 60% 24%))`;
    el.textContent = initials(title);
    return el;
  }
  root.Art = { fill, initials };
}(typeof window !== 'undefined' ? window : globalThis));
