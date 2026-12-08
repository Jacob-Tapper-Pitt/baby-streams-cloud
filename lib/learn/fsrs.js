// lib/learn/fsrs.js — FSRS-5 spaced repetition (spec 23.6.3, D-201): each card's
// difficulty D (1–10), stability S (days until recall falls to 90 %) and
// retrievability R; the next review when R would reach the desired retention.
// Ratings: 1 Again, 2 Hard, 3 Good, 4 Easy. Its published default weights.
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const DECAY = -0.5; const FACTOR = 19 / 81; const DAY = 86400000;
const clampD = (d) => Math.min(10, Math.max(1, d));
const R = (tDays, S) => Math.pow(1 + (FACTOR * tDays) / S, DECAY);
const interval = (S, retention = 0.9) => Math.max(1, Math.round((S / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1)));
const initD = (g) => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);
function nextD(D, g) { const delta = -W[6] * (g - 3); const d1 = D + (delta * (10 - D)) / 9; return clampD(W[7] * initD(4) + (1 - W[7]) * d1); }
function successS(D, S, r, g) { const hard = g === 2 ? W[15] : 1; const easy = g === 4 ? W[16] : 1; return S * (Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * hard * easy + 1); }
function failS(D, S, r) { return Math.min(S, W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r))); }
const sameDayS = (S, g) => S * Math.exp(W[17] * (g - 3 + W[18]));
// A card after a review: { s, d, due, reps, lapses, state, last }.
function review(card, g, now, retention = 0.9) {
  g = Math.max(1, Math.min(4, g | 0));
  const c = { ...card };
  if (!c.reps || !c.s) { c.s = W[g - 1]; c.d = initD(g); }
  else {
    const elapsed = Math.max(0, (now - (c.last || now)) / DAY);
    if (elapsed < 1) c.s = sameDayS(c.s, g);
    else { const r = R(elapsed, c.s); c.s = g === 1 ? failS(c.d, c.s, r) : successS(c.d, c.s, r, g); }
    c.d = nextD(c.d, g);
  }
  c.reps = (c.reps || 0) + 1; if (g === 1) c.lapses = (c.lapses || 0) + 1;
  c.last = now;
  // Again: back in ten minutes (learning); otherwise the scheduled interval.
  if (g === 1) { c.state = 'learning'; c.due = now + 10 * 60000; }
  else { c.state = 'review'; c.due = now + interval(c.s, retention) * DAY; }
  return c;
}
const retrievability = (card, now) => (card.reps && card.s ? R(Math.max(0, (now - card.last) / DAY), card.s) : 0);
module.exports = { review, retrievability, interval, W };
