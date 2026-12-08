// lib/play/rules/chess.js — chess, complete (spec 23.4.4, D-196): legal moves
// (castling, en passant, promotion), check, checkmate, stalemate, the 50-move
// rule, threefold repetition, insufficient material, and standard notation.
// The board: 64 squares, a1 = index 0 … h8 = 63 (x = file, y = rank, from
// White's side); a piece is 'wP' … 'bK', or ''.
const FILES = 'abcdefgh';
const idx = (x, y) => y * 8 + x;
const xy = (i) => [i % 8, Math.floor(i / 8)];
const on = (x, y) => x >= 0 && y >= 0 && x < 8 && y < 8;
const sq = (i) => `${FILES[i % 8]}${Math.floor(i / 8) + 1}`;
const N8 = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const K8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]]; const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function initial() {
  const b = new Array(64).fill('');
  const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  for (let x = 0; x < 8; x++) { b[idx(x, 0)] = `w${back[x]}`; b[idx(x, 1)] = 'wP'; b[idx(x, 6)] = 'bP'; b[idx(x, 7)] = `b${back[x]}`; }
  return { board: b, side: 'w', castle: { wK: true, wQ: true, bK: true, bQ: true }, ep: -1, half: 0, full: 1 };
}
// From FEN (tests, and set positions).
function fromFen(fen) {
  const [rows, side, cas, ep, half, full] = fen.split(' ');
  const b = new Array(64).fill(''); let y = 7; let x = 0;
  for (const ch of rows) {
    if (ch === '/') { y--; x = 0; continue; }
    if (/\d/.test(ch)) { x += Number(ch); continue; }
    b[idx(x, y)] = `${ch === ch.toUpperCase() ? 'w' : 'b'}${ch.toUpperCase()}`; x++;
  }
  return { board: b, side, castle: { wK: cas.includes('K'), wQ: cas.includes('Q'), bK: cas.includes('k'), bQ: cas.includes('q') }, ep: ep === '-' ? -1 : idx(FILES.indexOf(ep[0]), Number(ep[1]) - 1), half: Number(half) || 0, full: Number(full) || 1 };
}
// Is square i attacked by side `by`?
function attacked(b, i, by) {
  const [x, y] = xy(i);
  const at = (cx, cy) => (on(cx, cy) ? b[idx(cx, cy)] : null);
  const dir = by === 'w' ? -1 : 1; // a pawn of `by` attacking (x, y) sits one rank behind it
  for (const dx of [-1, 1]) if (at(x + dx, y + dir) === `${by}P`) return true;
  for (const [dx, dy] of N8) if (at(x + dx, y + dy) === `${by}N`) return true;
  for (const [dx, dy] of K8) if (at(x + dx, y + dy) === `${by}K`) return true;
  for (const [ds, kinds] of [[DIAG, ['B', 'Q']], [ORTH, ['R', 'Q']]]) for (const [dx, dy] of ds) {
    let cx = x + dx; let cy = y + dy;
    while (on(cx, cy)) { const p = b[idx(cx, cy)]; if (p) { if (p[0] === by && kinds.includes(p[1])) return true; break; } cx += dx; cy += dy; }
  }
  return false;
}
const kingOf = (b, side) => b.indexOf(`${side}K`);
const inCheck = (s, side = s.side) => attacked(s.board, kingOf(s.board, side), side === 'w' ? 'b' : 'w');
// Pseudo-legal moves: { from, to, promo?, ep?, castle? }.
function pseudo(s) {
  const { board: b, side } = s; const opp = side === 'w' ? 'b' : 'w'; const out = [];
  for (let i = 0; i < 64; i++) {
    const p = b[i]; if (!p || p[0] !== side) continue;
    const [x, y] = xy(i); const k = p[1];
    if (k === 'P') {
      const fw = side === 'w' ? 1 : -1; const start = side === 'w' ? 1 : 6; const last = side === 'w' ? 7 : 0;
      const push = (to) => { if (Math.floor(to / 8) === last) for (const promo of ['Q', 'R', 'B', 'N']) out.push({ from: i, to, promo }); else out.push({ from: i, to }); };
      if (on(x, y + fw) && !b[idx(x, y + fw)]) { push(idx(x, y + fw)); if (y === start && !b[idx(x, y + 2 * fw)]) out.push({ from: i, to: idx(x, y + 2 * fw) }); }
      for (const dx of [-1, 1]) {
        if (!on(x + dx, y + fw)) continue;
        const t = idx(x + dx, y + fw);
        if (b[t] && b[t][0] === opp) push(t);
        else if (t === s.ep) out.push({ from: i, to: t, ep: true });
      }
    } else if (k === 'N' || k === 'K') {
      for (const [dx, dy] of k === 'N' ? N8 : K8) { if (!on(x + dx, y + dy)) continue; const t = idx(x + dx, y + dy); if (!b[t] || b[t][0] === opp) out.push({ from: i, to: t }); }
      if (k === 'K') {
        // Castling: rights, empty squares between, and not out of, through or into check.
        const r = side === 'w' ? 0 : 7;
        if (i === idx(4, r) && !attacked(b, i, opp)) {
          if (s.castle[`${side}K`] && !b[idx(5, r)] && !b[idx(6, r)] && b[idx(7, r)] === `${side}R` && !attacked(b, idx(5, r), opp) && !attacked(b, idx(6, r), opp)) out.push({ from: i, to: idx(6, r), castle: 'K' });
          if (s.castle[`${side}Q`] && !b[idx(3, r)] && !b[idx(2, r)] && !b[idx(1, r)] && b[idx(0, r)] === `${side}R` && !attacked(b, idx(3, r), opp) && !attacked(b, idx(2, r), opp)) out.push({ from: i, to: idx(2, r), castle: 'Q' });
        }
      }
    } else {
      const ds = k === 'B' ? DIAG : k === 'R' ? ORTH : [...DIAG, ...ORTH];
      for (const [dx, dy] of ds) { let cx = x + dx; let cy = y + dy; while (on(cx, cy)) { const t = idx(cx, cy); if (b[t]) { if (b[t][0] === opp) out.push({ from: i, to: t }); break; } out.push({ from: i, to: t }); cx += dx; cy += dy; } }
    }
  }
  return out;
}
// The position after a move (pure).
function apply(s, m) {
  const b = s.board.slice(); const p = b[m.from]; const side = s.side; const opp = side === 'w' ? 'b' : 'w';
  const captured = m.ep ? b[m.to + (side === 'w' ? -8 : 8)] : b[m.to];
  b[m.to] = m.promo ? `${side}${m.promo}` : p; b[m.from] = '';
  if (m.ep) b[m.to + (side === 'w' ? -8 : 8)] = '';
  if (m.castle) { const r = side === 'w' ? 0 : 7; if (m.castle === 'K') { b[idx(5, r)] = b[idx(7, r)]; b[idx(7, r)] = ''; } else { b[idx(3, r)] = b[idx(0, r)]; b[idx(0, r)] = ''; } }
  const castle = { ...s.castle };
  if (p[1] === 'K') { castle[`${side}K`] = false; castle[`${side}Q`] = false; }
  for (const [corner, right] of [[0, 'wQ'], [7, 'wK'], [56, 'bQ'], [63, 'bK']]) if (m.from === corner || m.to === corner) castle[right] = false;
  const ep = p[1] === 'P' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1;
  return { board: b, side: opp, castle, ep, half: p[1] === 'P' || captured ? 0 : s.half + 1, full: s.full + (side === 'b' ? 1 : 0), captured: captured || '' };
}
function legal(s) { return pseudo(s).filter((m) => !inCheck(apply(s, m), s.side)); }
// A position's key, for repetition (board, side, castling, en passant).
const key = (s) => `${s.board.join(',')}|${s.side}|${['wK', 'wQ', 'bK', 'bQ'].filter((k) => s.castle[k]).join('')}|${s.ep}`;
function insufficient(b) {
  const ps = b.map((p, i) => [p, i]).filter(([p]) => p && p[1] !== 'K');
  if (!ps.length) return true;
  if (ps.length === 1 && ['B', 'N'].includes(ps[0][0][1])) return true;
  // Bishops only, all on squares of one colour.
  if (ps.every(([p]) => p[1] === 'B')) { const c = new Set(ps.map(([, i]) => (i % 8 + Math.floor(i / 8)) % 2)); return c.size === 1; }
  return false;
}
// Standard algebraic notation for a legal move in s.
function san(s, m, all = legal(s)) {
  const p = s.board[m.from]; let out;
  if (m.castle) out = m.castle === 'K' ? 'O-O' : 'O-O-O';
  else {
    const cap = m.ep || s.board[m.to];
    if (p[1] === 'P') out = `${cap ? `${FILES[m.from % 8]}x` : ''}${sq(m.to)}${m.promo ? `=${m.promo}` : ''}`;
    else {
      const rivals = all.filter((o) => o.to === m.to && o.from !== m.from && s.board[o.from] === p);
      let dis = '';
      if (rivals.length) {
        const sameFile = rivals.some((o) => o.from % 8 === m.from % 8); const sameRank = rivals.some((o) => Math.floor(o.from / 8) === Math.floor(m.from / 8));
        dis = !sameFile ? FILES[m.from % 8] : !sameRank ? String(Math.floor(m.from / 8) + 1) : sq(m.from);
      }
      out = `${p[1]}${dis}${cap ? 'x' : ''}${sq(m.to)}`;
    }
  }
  const after = apply(s, m);
  if (inCheck(after)) out += legal(after).length ? '+' : '#';
  return out;
}
function perft(s, depth) {
  if (!depth) return 1;
  const ms = legal(s); if (depth === 1) return ms.length;
  let n = 0; for (const m of ms) n += perft(apply(s, m), depth - 1);
  return n;
}
module.exports = { initial, fromFen, legal, apply, inCheck, key, insufficient, san, perft, sq, idx, xy };
