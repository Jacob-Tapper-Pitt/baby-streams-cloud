// Chess and Chinese chess (D-196): the rules against the standard perft counts, and through the game frame.
const test = require('node:test');
const assert = require('node:assert/strict');
const Chess = require('../lib/play/rules/chess');
const Xq = require('../lib/play/rules/xiangqi');
const boards = require('../lib/play/games/boards');
const { PlayEngine } = require('../lib/play/engine');

test('chess: legal moves match the standard perft counts (the start, Kiwipete, positions 3 and 4)', () => {
  assert.deepEqual([1, 2, 3].map((d) => Chess.perft(Chess.initial(), d)), [20, 400, 8902]);
  assert.deepEqual([1, 2].map((d) => Chess.perft(Chess.fromFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'), d)), [48, 2039]);
  assert.deepEqual([1, 2, 3].map((d) => Chess.perft(Chess.fromFen('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), d)), [14, 191, 2812]);
  assert.deepEqual([1, 2].map((d) => Chess.perft(Chess.fromFen('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1'), d)), [6, 264]);
});

test('Chinese chess: legal moves match the standard perft counts; the cannon, the horse’s leg, the elephant and the river, facing generals', () => {
  assert.deepEqual([1, 2, 3].map((d) => Xq.perft(Xq.initial(), d)), [44, 1920, 79666]);
  const s = Xq.initial(); const I = Xq.idx;
  const moves = (from) => Xq.legal(s).filter((m) => m.from === from).map((m) => m.to);
  assert.ok(moves(I(1, 2)).includes(I(1, 9)), 'the cannon captures the horse by jumping exactly one piece');
  assert.ok(moves(I(1, 2)).includes(I(1, 6)) && !moves(I(1, 2)).includes(I(1, 7)), 'it moves to empty points, but can’t capture the cannon facing it with nothing to jump');
  assert.deepEqual(moves(I(2, 0)).sort((a, b) => a - b), [I(0, 2), I(4, 2)], 'the elephant: two diagonally');
  // The horse with its leg blocked: a piece in front of it.
  const b = s.board.slice(); b[I(1, 1)] = 'rP'; const s2 = { board: b, side: 'r' };
  assert.ok(!Xq.legal(s2).some((m) => m.from === I(1, 0) && (m.to === I(0, 2) || m.to === I(2, 2))), 'the horse can’t jump its blocked leg');
  // An elephant never crosses the river.
  const e = new Array(90).fill(''); e[I(4, 0)] = 'rK'; e[I(3, 9)] = 'bK'; e[I(4, 4)] = 'rE';
  assert.ok(Xq.legal({ board: e, side: 'r' }).filter((m) => m.from === I(4, 4)).every((m) => Math.floor(m.to / 9) <= 4), 'the elephant stays on its side');
  // The generals never face each other on an open file.
  const f = new Array(90).fill(''); f[I(4, 0)] = 'rK'; f[I(3, 9)] = 'bK'; f[I(0, 5)] = 'rR';
  assert.ok(Xq.legal({ board: f, side: 'r' }).every((m) => !(m.from === I(4, 0) && m.to === I(3, 0))), 'the red general can’t step onto the black general’s open file');
  f[I(3, 5)] = 'rR';
  assert.ok(Xq.legal({ board: f, side: 'r' }).some((m) => m.from === I(4, 0) && m.to === I(3, 0)), 'with a piece between them, it can');
});

const seeded = () => { let x = 0.37; return () => (x = (x * 9301 + 0.49297) % 1); };
function rig(games) { let now = 1793000000000; const log = []; const eng = new PlayEngine({ games, now: () => now, rng: seeded(), store: { recordGame: (r, x) => log.push(x), playStats: () => ({}) } }); return { eng, log, room: { id: 'R' } }; }
const step = (eng, room, role, a) => { const v = eng.view(room, role).game; return eng.act(room, role, { gid: v.id, seq: v.seq, ...a }); };
const sqi = (s) => Chess.idx('abcdefgh'.indexOf(s[0]), Number(s[1]) - 1);

test('chess in the game: a scholar’s mate ends it (Qxf7#); an illegal move refused; undo puts the position back; the mover’s moves offered', () => {
  const { eng, room, log } = rig({ chess: boards.chess });
  eng.start(room, 'host', 'chess', { first: 'me' });
  const M = (role, a, b) => step(eng, room, role, { type: 'move', from: sqi(a), to: sqi(b) });
  let v = eng.view(room, 'host').game;
  assert.equal(Object.keys(v.moves).length, 10, 'white’s ten pieces that can move (8 pawns, 2 knights)');
  assert.equal(eng.view(room, 'guest').game.moves, null, 'not the guest’s turn: no moves offered');
  assert.equal(M('host', 'e2', 'e5').error, 'illegal');
  M('host', 'e2', 'e4'); M('guest', 'e7', 'e5'); M('host', 'f1', 'c4'); M('guest', 'b8', 'c6'); M('host', 'd1', 'h5');
  // Undo the queen move, then play it again.
  step(eng, room, 'host', { type: 'undo_ask' }); step(eng, room, 'guest', { type: 'undo_answer', yes: true });
  v = eng.view(room, 'host').game; assert.equal(v.pieces[sqi('d1')], 'wQ', 'the queen back on d1'); assert.equal(v.toMove, 'host');
  M('host', 'd1', 'h5'); M('guest', 'g8', 'f6'); M('host', 'h5', 'f7');
  v = eng.view(room, 'guest').game;
  assert.equal(v.winner, 'host'); assert.equal(v.endedBy, 'mate'); assert.equal(v.sans[v.sans.length - 1], 'Qxf7#');
  assert.deepEqual(v.sans.slice(0, 3), ['e4', 'e5', 'Bc4']);
  assert.deepEqual(v.taken[1], ['bP'], 'what white took');
  assert.equal(log[0].winner, 'host');
});

test('chess in the game: castling, promotion to a chosen piece, stalemate is a draw', () => {
  const { eng, room } = rig({ chess: boards.chess });
  eng.start(room, 'host', 'chess', { first: 'me' });
  const st = eng.current(room).state;
  st.pos = Chess.fromFen('4k3/P7/8/8/8/8/8/4K2R w K - 0 1');
  let r = step(eng, room, 'host', { type: 'move', from: sqi('e1'), to: sqi('g1') });
  assert.equal(r.ok, true); let v = eng.view(room, 'host').game;
  assert.equal(v.pieces[sqi('f1')], 'wR', 'castled: the rook beside the king'); assert.equal(v.sans[0], 'O-O');
  step(eng, room, 'guest', { type: 'move', from: sqi('e8'), to: sqi('d7') });
  step(eng, room, 'host', { type: 'move', from: sqi('a7'), to: sqi('a8'), promo: 'N' });
  v = eng.view(room, 'host').game; assert.equal(v.pieces[sqi('a8')], 'wN', 'promoted to the knight chosen');
  const { eng: e2, room: r2 } = rig({ chess: boards.chess });
  e2.start(r2, 'host', 'chess', { first: 'me' });
  e2.current(r2).state.pos = Chess.fromFen('7k/8/6Q1/8/8/8/8/K7 w - - 0 1');
  step(e2, r2, 'host', { type: 'move', from: sqi('g6'), to: sqi('f7') });
  v = e2.view(r2, 'host').game; assert.equal(v.winner, 'draw'); assert.equal(v.endedBy, 'stalemate');
});

test('Chinese chess in the game: Red first; a side with no legal move loses', () => {
  const { eng, room } = rig({ xiangqi: boards.xiangqi });
  eng.start(room, 'guest', 'xiangqi', { first: 'me' });
  let v = eng.view(room, 'guest').game;
  assert.equal(v.side, 'r'); assert.equal(v.toMove, 'guest'); assert.equal(Object.values(v.moves).flat().length, 44);
  const I = Xq.idx;
  assert.equal(step(eng, room, 'guest', { type: 'move', from: I(1, 2), to: I(4, 2) }).ok, true, 'the cannon to the centre (炮二平五)');
  // Black's general trapped: the side to move has no move and loses.
  const st = eng.current(room).state;
  // Boxed in by its own advisors and a soldier; a red cannon comes onto its file with the soldier as its screen.
  const b = new Array(90).fill(''); b[I(3, 0)] = 'rK'; b[I(4, 9)] = 'bK'; b[I(3, 9)] = 'bA'; b[I(5, 9)] = 'bA'; b[I(4, 8)] = 'bP'; b[I(0, 4)] = 'rC';
  st.pos = { board: b, side: 'r' }; st.turn = st.first === 'guest' ? 1 : 2;
  assert.equal(step(eng, room, 'guest', { type: 'move', from: I(0, 4), to: I(4, 4) }).ok, true);
  v = eng.view(room, 'host').game;
  assert.equal(v.winner, 'guest');
});
