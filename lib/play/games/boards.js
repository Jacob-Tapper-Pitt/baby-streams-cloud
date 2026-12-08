// lib/play/games/boards.js — board games for two (spec 23.4.4, D-195, D-196):
// Gomoku (五子棋), Connect Four, Reversi, chess, Chinese chess (象棋). One
// frame for all: whose turn, undo by request (from snapshots of the game's own
// state), a draw offer, resign, an optional clock that waits while the player
// to move is away, and setting a game aside to resume it later. Each game is
// a core: its position, its moves, how it ends, what each player sees.
const Chess = require('../rules/chess');
const Xq = require('../rules/xiangqi');
const other = (r) => (r === 'host' ? 'guest' : 'host');
const clone = (o) => JSON.parse(JSON.stringify(o));

// A line of `n` through (x, y), or null (Gomoku, Connect Four).
function lineThrough(b, x, y, n, w, h) {
  const c = b[y * w + x]; if (!c || !n) return null;
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const cells = [[x, y]];
    for (const s of [1, -1]) { let cx = x + dx * s; let cy = y + dy * s; while (cx >= 0 && cy >= 0 && cx < w && cy < h && b[cy * w + cx] === c) { cells.push([cx, cy]); cx += dx * s; cy += dy * s; } }
    if (cells.length >= n) return cells.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  }
  return null;
}
const REV = {
  flips(b, x, y, c) { if (b[y * 8 + x]) return []; const out = []; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const run = []; let cx = x + dx; let cy = y + dy; while (cx >= 0 && cy >= 0 && cx < 8 && cy < 8 && b[cy * 8 + cx] === 3 - c) { run.push(cy * 8 + cx); cx += dx; cy += dy; } if (run.length && cx >= 0 && cy >= 0 && cx < 8 && cy < 8 && b[cy * 8 + cx] === c) out.push(...run); } return out; },
  legal(b, c) { const out = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (REV.flips(b, x, y, c).length) out.push([x, y]); return out; },
  init() { const b = new Array(64).fill(0); b[27] = 2; b[36] = 2; b[28] = 1; b[35] = 1; return b; },
};
// For the tests: the grid games' own helpers.
const RULES = { reversi: { init: () => REV.init(), legal: (b, c) => REV.legal(b, c), flips: (b, x, y, c) => REV.flips(b, x, y, c), play(b, m, c) { const f = REV.flips(b, m.x | 0, m.y | 0, c); if (!f.length) return null; const nb = b.slice(); nb[(m.y | 0) * 8 + (m.x | 0)] = c; for (const i of f) nb[i] = c; return { board: nb, at: [m.x | 0, m.y | 0], flipped: f.length }; } } };

// ---- The cores -----------------------------------------------------------------------
// A core: w, h, init() → its state; move(s, a, c) → null (illegal) or the move
// made (s changed); after it, `end` (null | { winner: 1|2|'draw', how, line? })
// and `turn`; view(s, c) → what's shown; label(s, c) → the pieces' names.
function gridCore(kind, w, h, inRow, drop) {
  return {
    w, h,
    init: () => ({ board: new Array(w * h).fill(0) }),
    move(s, a, c) {
      const x = a.x | 0; let y = a.y | 0;
      if (x < 0 || x >= w) return null;
      if (drop) { y = -1; for (let yy = h - 1; yy >= 0; yy--) if (!s.board[yy * w + x]) { y = yy; break; } if (y < 0) return null; }
      else if (y < 0 || y >= h || s.board[y * w + x]) return null;
      s.board[y * w + x] = c; s.last = [x, y];
      const line = lineThrough(s.board, x, y, inRow, w, h);
      if (line) s.end = { winner: c, how: 'line', line };
      else if (!s.board.includes(0)) s.end = { winner: 'draw', how: 'full' };
      else s.turn = 3 - c;
      return { x, y };
    },
    view: (s) => ({ board: s.board, winLine: s.end && s.end.line ? s.end.line : null }),
  };
}
const reversiCore = {
  w: 8, h: 8,
  init: () => ({ board: REV.init() }),
  move(s, a, c) {
    const r = RULES.reversi.play(s.board, a, c); if (!r) return null;
    s.board = r.board; s.last = r.at; s.note = null;
    if (REV.legal(s.board, 3 - c).length) s.turn = 3 - c;
    else if (REV.legal(s.board, c).length) s.note = { passColour: 3 - c };
    else { const a1 = s.board.filter((x) => x === 1).length; const a2 = s.board.filter((x) => x === 2).length; s.end = { winner: a1 === a2 ? 'draw' : a1 > a2 ? 1 : 2, how: 'count' }; }
    return r.at;
  },
  view(s, c) {
    const n = (k) => s.board.filter((x) => x === k).length;
    return { board: s.board, legal: !s.end && s.turn === c ? REV.legal(s.board, c) : null, countsByColour: { 1: n(1), 2: n(2) } };
  },
};
// Chess and Chinese chess: a position from the rules module; a move { from, to, promo }.
function chessCore(kind) {
  const R = kind === 'chess' ? Chess : Xq; const w = kind === 'chess' ? 8 : 9; const h = kind === 'chess' ? 8 : 10;
  const sideOf = (c) => (kind === 'chess' ? (c === 1 ? 'w' : 'b') : (c === 1 ? 'r' : 'b'));
  const toXY = (i) => [i % w, Math.floor(i / w)];
  return {
    w, h,
    init: () => ({ pos: R.initial(), reps: {}, sans: [], taken: { 1: [], 2: [] } }),
    move(s, a, c) {
      if (sideOf(c) !== s.pos.side) return null;
      const from = (a.from | 0); const to = (a.to | 0);
      const promo = ['Q', 'R', 'B', 'N'].includes(a.promo) ? a.promo : 'Q';
      const all = R.legal(s.pos);
      const m = all.find((x) => x.from === from && x.to === to && (!x.promo || x.promo === promo));
      if (!m) return null;
      if (kind === 'chess') s.sans.push(Chess.san(s.pos, m, all));
      const next = R.apply(s.pos, m);
      if (next.captured) s.taken[c].push(next.captured);
      delete next.captured;
      s.pos = next; s.last = [...toXY(from), ...toXY(to)]; s.lastMove = { from, to };
      const k = R.key(s.pos); s.reps[k] = (s.reps[k] || 0) + 1;
      // How it ends.
      const moves = R.legal(s.pos);
      if (!moves.length) {
        if (kind === 'xiangqi' || R.inCheck(s.pos)) s.end = { winner: c, how: R.inCheck(s.pos) ? 'mate' : 'stalemate' }; // Chinese chess: no move is a loss
        else s.end = { winner: 'draw', how: 'stalemate' };
      } else if (s.reps[k] >= 3) s.end = { winner: 'draw', how: 'repetition' };
      else if (kind === 'chess' && s.pos.half >= 100) s.end = { winner: 'draw', how: 'fifty' };
      else if (kind === 'chess' && Chess.insufficient(s.pos.board)) s.end = { winner: 'draw', how: 'material' };
      else s.turn = 3 - c;
      return { from, to };
    },
    view(s, c) {
      const mine = !s.end && s.turn === c;
      // The mover's legal moves, by square: tap a piece, see where it can go.
      const moves = {};
      if (mine) for (const m of R.legal(s.pos)) (moves[m.from] = moves[m.from] || []).push(m.promo ? `${m.to}:${m.promo}` : String(m.to));
      return { pieces: s.pos.board, check: R.inCheck(s.pos) ? s.pos.board.indexOf(`${s.pos.side}K`) : -1, moves: mine ? moves : null, lastMove: s.lastMove || null, sans: s.sans.slice(-200), taken: s.taken, side: s.pos.side };
    },
  };
}
const CORES = { gomoku: gridCore('gomoku', 15, 15, 5, false), connect4: gridCore('connect4', 7, 6, 4, true), reversi: reversiCore, chess: chessCore('chess'), xiangqi: chessCore('xiangqi') };

// ---- The frame --------------------------------------------------------------------------
function make(kind) {
  const core = CORES[kind];
  const roleOf = (s, c) => (c === 1 ? s.first : other(s.first));
  const colourOf = (s, role) => (role === s.first ? 1 : 2);
  function options(o = {}) { return { firstPick: ['me', 'you', 'random'].includes(o.first) ? o.first : 'random', clockMin: [0, 3, 5, 10, 15].includes(Number(o.clock)) ? Number(o.clock) : 0 }; }
  function setup(o, { rng, now, by }) {
    const first = o.firstPick === 'me' ? by : o.firstPick === 'you' ? other(by) : (rng() < 0.5 ? 'host' : 'guest');
    const s = { kind, w: core.w, h: core.h, first, turn: 1, moves: 0, last: null, end: null, offers: { undo: null, draw: null }, snaps: [], mover: [], note: null, ...core.init() };
    if (o.clockMin) s.clock = { ms: { 1: o.clockMin * 60000, 2: o.clockMin * 60000 }, turnStart: now, lastTick: now };
    return s;
  }
  const SNAP_SKIP = new Set(['snaps', 'clock', 'offers', 'mover']);
  const snapshot = (s) => { const o = {}; for (const k of Object.keys(s)) if (!SNAP_SKIP.has(k)) o[k] = s[k]; return clone(o); };
  function spend(s, now) { if (!s.clock) return; s.clock.ms[s.turn] = Math.max(0, s.clock.ms[s.turn] - (now - s.clock.turnStart)); s.clock.turnStart = now; s.clock.lastTick = now; }
  function finish(s, winner, how) { s.end = { ...(s.end || {}), winner, how }; s.offers = { undo: null, draw: null }; }
  function act(s, role, a, { now }) {
    if (s.end) return { ok: false, error: 'over' };
    const me = colourOf(s, role);
    switch (a.type) {
      case 'move': {
        if (s.turn !== me) return { ok: false, error: 'not_your_turn' };
        const snap = snapshot(s); const clockBefore = s.clock ? { ...s.clock.ms } : null;
        spend(s, now);
        const r = core.move(s, a, me);
        if (!r) { Object.assign(s, clone(snap)); if (s.clock && clockBefore) s.clock.ms = clockBefore; return { ok: false, error: 'illegal' }; }
        s.snaps.push({ ...snap, clockMs: clockBefore }); if (s.snaps.length > 300) s.snaps.shift();
        s.mover.push(me); s.moves += 1; s.offers = { undo: null, draw: null };
        if (s.clock) s.clock.turnStart = now;
        return { ok: true };
      }
      case 'undo_ask':
        if (!s.moves || s.offers.undo || !s.mover.includes(me)) return { ok: false, error: 'not_now' };
        s.offers.undo = role; return { ok: true };
      case 'undo_answer': {
        if (!s.offers.undo || s.offers.undo === role) return { ok: false, error: 'not_now' };
        const asker = colourOf(s, s.offers.undo); s.offers.undo = null;
        if (!a.yes) { s.note = { undoDeclined: other(role) }; return { ok: true }; }
        // Back to before the asker's last move (one move, or two if the other has moved since).
        let back = 0; for (let i = s.mover.length - 1; i >= 0; i--) { back++; if (s.mover[i] === asker) break; }
        for (let k = 0; k < back && s.snaps.length; k++) {
          const p = s.snaps.pop(); const ms = p.clockMs; delete p.clockMs;
          for (const key of Object.keys(s)) if (!SNAP_SKIP.has(key)) delete s[key];
          Object.assign(s, p); if (s.clock && ms) s.clock.ms = ms; s.mover.pop();
        }
        s.offers = { undo: null, draw: null }; if (s.clock) s.clock.turnStart = now;
        return { ok: true };
      }
      case 'draw_ask': if (s.offers.draw) return { ok: false, error: 'not_now' }; s.offers.draw = role; return { ok: true };
      case 'draw_answer':
        if (!s.offers.draw || s.offers.draw === role) return { ok: false, error: 'not_now' };
        if (a.yes) finish(s, 'draw', 'agreed'); else { s.offers.draw = null; s.note = { drawDeclined: other(role) }; }
        return { ok: true };
      case 'resign': finish(s, 3 - me, 'resign'); return { ok: true };
      default: return { ok: false, error: 'bad_action' };
    }
  }
  const deadline = (s) => (s.clock && !s.end ? s.clock.turnStart + s.clock.ms[s.turn] : null);
  function timeout(s, { now }) { spend(s, now); if (s.clock.ms[s.turn] <= 0) finish(s, 3 - s.turn, 'time'); }
  function away(s, { now, present }) { if (!s.clock || s.end) return; if (!present(roleOf(s, s.turn))) s.clock.turnStart += now - (s.clock.lastTick || now); s.clock.lastTick = now; }
  const isOver = (s) => !!s.end;
  function view(s, role, { now }) {
    const me = colourOf(s, role);
    const v = core.view(s, me);
    const clock = s.clock ? { host: s.clock.ms[colourOf(s, 'host')], guest: s.clock.ms[colourOf(s, 'guest')], running: s.end ? null : roleOf(s, s.turn), since: s.clock.turnStart, now } : null;
    const note = s.note && s.note.passColour ? { pass: roleOf(s, s.note.passColour) } : s.note;
    const out = {
      w: s.w, h: s.h, colours: { host: colourOf(s, 'host'), guest: colourOf(s, 'guest') }, first: s.first,
      toMove: s.end ? null : roleOf(s, s.turn), last: s.last, moves: s.moves,
      winner: !s.end ? null : s.end.winner === 'draw' ? 'draw' : roleOf(s, s.end.winner), endedBy: s.end ? s.end.how : null,
      offers: s.offers, note, clock, ...v,
    };
    if (v.countsByColour) { out.counts = { host: v.countsByColour[colourOf(s, 'host')], guest: v.countsByColour[colourOf(s, 'guest')] }; delete out.countsByColour; }
    return out;
  }
  function summary(s) { const w = !s.end || s.end.winner === 'draw' ? null : roleOf(s, s.end.winner); return { winner: w, draw: !!s.end && s.end.winner === 'draw', moves: s.moves, endedBy: s.end ? s.end.how : null }; }
  const toMove = (s) => (s.end ? null : roleOf(s, s.turn));
  const moveCount = (s) => s.moves;
  return { options, setup, act, deadline, timeout, away, isOver, view, summary, toMove, moveCount, parkable: true };
}

module.exports = { gomoku: make('gomoku'), connect4: make('connect4'), reversi: make('reversi'), chess: make('chess'), xiangqi: make('xiangqi'), lineThrough, RULES };
