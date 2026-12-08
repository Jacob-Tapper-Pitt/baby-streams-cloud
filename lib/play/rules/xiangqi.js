// lib/play/rules/xiangqi.js — Chinese chess (象棋), complete moves (spec
// 23.4.4, D-196): the general and advisors in the palace; elephants two
// diagonally, blocked at the eye, never across the river; horses blocked at
// the leg; chariots; cannons capture by jumping exactly one piece; soldiers
// forward, and sideways once across the river; the generals never face each
// other on an open file. A side with no legal move loses (checkmate or
// stalemate, as the rules say). The board: 9 files × 10 ranks, x 0..8, y 0..9
// from Red's side; Red ('r') at the bottom moves first.
const W = 9; const H = 10;
const idx = (x, y) => y * W + x;
const xy = (i) => [i % W, Math.floor(i / W)];
const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
const inPalace = (side, x, y) => x >= 3 && x <= 5 && (side === 'r' ? y <= 2 : y >= 7);
const ownHalf = (side, y) => (side === 'r' ? y <= 4 : y >= 5);
const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]]; const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function initial() {
  const b = new Array(W * H).fill('');
  const back = ['R', 'H', 'E', 'A', 'K', 'A', 'E', 'H', 'R'];
  for (let x = 0; x < W; x++) { b[idx(x, 0)] = `r${back[x]}`; b[idx(x, 9)] = `b${back[x]}`; }
  for (const x of [1, 7]) { b[idx(x, 2)] = 'rC'; b[idx(x, 7)] = 'bC'; }
  for (const x of [0, 2, 4, 6, 8]) { b[idx(x, 3)] = 'rP'; b[idx(x, 6)] = 'bP'; }
  return { board: b, side: 'r' };
}
// Every square a piece at i could move to (captures included), ignoring check.
function targets(b, i) {
  const p = b[i]; const side = p[0]; const k = p[1]; const [x, y] = xy(i); const out = [];
  const free = (cx, cy) => on(cx, cy) && (!b[idx(cx, cy)] || b[idx(cx, cy)][0] !== side);
  if (k === 'K') { for (const [dx, dy] of ORTH) if (inPalace(side, x + dx, y + dy) && free(x + dx, y + dy)) out.push(idx(x + dx, y + dy)); }
  else if (k === 'A') { for (const [dx, dy] of DIAG) if (inPalace(side, x + dx, y + dy) && free(x + dx, y + dy)) out.push(idx(x + dx, y + dy)); }
  else if (k === 'E') { for (const [dx, dy] of DIAG) { const tx = x + 2 * dx; const ty = y + 2 * dy; if (on(tx, ty) && ownHalf(side, ty) && !b[idx(x + dx, y + dy)] && free(tx, ty)) out.push(idx(tx, ty)); } }
  else if (k === 'H') {
    for (const [lx, ly] of ORTH) {
      if (!on(x + lx, y + ly) || b[idx(x + lx, y + ly)]) continue; // the leg is blocked
      const opts = lx ? [[2 * lx, 1], [2 * lx, -1]] : [[1, 2 * ly], [-1, 2 * ly]];
      for (const [dx, dy] of opts) if (free(x + dx, y + dy)) out.push(idx(x + dx, y + dy));
    }
  } else if (k === 'R' || k === 'C') {
    for (const [dx, dy] of ORTH) {
      let cx = x + dx; let cy = y + dy; let screen = false;
      while (on(cx, cy)) {
        const q = b[idx(cx, cy)];
        if (k === 'R') { if (q) { if (q[0] !== side) out.push(idx(cx, cy)); break; } out.push(idx(cx, cy)); }
        else if (!screen) { if (q) screen = true; else out.push(idx(cx, cy)); }
        else if (q) { if (q[0] !== side) out.push(idx(cx, cy)); break; }
        cx += dx; cy += dy;
      }
    }
  } else if (k === 'P') {
    const fw = side === 'r' ? 1 : -1;
    if (free(x, y + fw)) out.push(idx(x, y + fw));
    if (!ownHalf(side, y)) for (const dx of [-1, 1]) if (free(x + dx, y)) out.push(idx(x + dx, y));
  }
  return out;
}
// The generals facing each other on an open file.
function facing(b) {
  const r = b.indexOf('rK'); const k = b.indexOf('bK'); if (r < 0 || k < 0 || r % W !== k % W) return false;
  for (let i = r + W; i < k; i += W) if (b[i]) return false;
  return true;
}
function attacked(b, i, by) { for (let j = 0; j < b.length; j++) if (b[j] && b[j][0] === by && targets(b, j).includes(i)) return true; return false; }
const kingOf = (b, side) => b.indexOf(`${side}K`);
const inCheck = (s, side = s.side) => attacked(s.board, kingOf(s.board, side), side === 'r' ? 'b' : 'r') || facing(s.board);
function applyMove(s, m) { const b = s.board.slice(); const captured = b[m.to]; b[m.to] = b[m.from]; b[m.from] = ''; return { board: b, side: s.side === 'r' ? 'b' : 'r', captured }; }
function legal(s) {
  const out = [];
  for (let i = 0; i < s.board.length; i++) {
    const p = s.board[i]; if (!p || p[0] !== s.side) continue;
    for (const t of targets(s.board, i)) { const n = applyMove(s, { from: i, to: t }); if (!inCheck(n, s.side)) out.push({ from: i, to: t }); }
  }
  return out;
}
const key = (s) => `${s.board.join(',')}|${s.side}`;
function perft(s, depth) { if (!depth) return 1; const ms = legal(s); if (depth === 1) return ms.length; let n = 0; for (const m of ms) n += perft(applyMove(s, m), depth - 1); return n; }
module.exports = { initial, legal, apply: applyMove, inCheck, key, perft, facing, W, H, idx, xy };
