// How Well Do You Know Me, the Daily Question, board games, setting a game aside (D-195).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlayEngine } = require('../lib/play/engine');
const knowme = require('../lib/play/games/knowme');
const boards = require('../lib/play/games/boards');
const { Daily, nextOpen } = require('../lib/play/daily');

const seeded = () => { let x = 0.37; return () => (x = (x * 9301 + 0.49297) % 1); };
function rig(games) {
  let now = 1793000000000; const log = [];
  const eng = new PlayEngine({ games, now: () => now, rng: seeded(), store: { recordGame: (r, x) => log.push(x), playStats: () => ({}) } });
  return { eng, log, room: { id: 'R' }, tick: (ms) => { now += ms; }, now: () => now };
}
const step = (eng, room, role, a) => { const v = eng.view(room, role).game; return eng.act(room, role, { gid: v.id, seq: v.seq, ...a }); };

test('Know Me: who it’s about alternates; answers hidden until both are in; a free answer judged by its subject; the pair’s score', () => {
  const { eng, room } = rig({ knowme });
  eng.start(room, 'host', 'knowme', { rounds: 5 });
  const st = eng.current(room).state;
  // Make the first two a choice and a free one, to walk both kinds.
  const pack = require('../lib/data/play/knowme.json').questions;
  st.qs[0] = pack.find((q) => q.t === 'choice'); st.qs[1] = pack.find((q) => q.t === 'free'); st.qs[2] = pack.find((q) => q.t === 'likely');
  let v = eng.view(room, 'guest').game;
  assert.equal(v.subject, 'host', 'the first is about the one who started');
  step(eng, room, 'host', { type: 'answer', choice: 1 });
  v = eng.view(room, 'guest').game;
  assert.equal(v.otherIn, true); assert.equal(v.reveal, null);
  assert.equal(JSON.stringify(v).includes('"host":1'), false, 'the host’s answer isn’t in the guest’s view');
  step(eng, room, 'guest', { type: 'answer', choice: 1 });
  v = eng.view(room, 'host').game; assert.equal(v.reveal.points, 1, 'predicted right');
  step(eng, room, 'host', { type: 'next' });
  v = eng.view(room, 'host').game; assert.equal(v.subject, 'guest', 'then about the other');
  step(eng, room, 'guest', { type: 'answer', text: 'hot pot' }); step(eng, room, 'host', { type: 'answer', text: 'dumplings' });
  v = eng.view(room, 'host').game; assert.equal(v.phase, 'judge'); assert.deepEqual([v.reveal.host, v.reveal.guest], ['dumplings', 'hot pot']);
  assert.equal(step(eng, room, 'host', { type: 'judge', v: 'yes' }).error, 'not_now', 'only its subject judges');
  step(eng, room, 'guest', { type: 'judge', v: 'close' });
  v = eng.view(room, 'host').game; assert.equal(v.reveal.points, 0.5);
  step(eng, room, 'host', { type: 'next' });
  assert.equal(step(eng, room, 'host', { type: 'answer', choice: 'me' }).error, 'bad_answer', '“who’s more likely”: Host, Guest, Both or Neither');
  step(eng, room, 'host', { type: 'answer', choice: 'both' }); step(eng, room, 'guest', { type: 'answer', choice: 'guest' });
  v = eng.view(room, 'host').game; assert.equal(v.reveal.points, 0); assert.equal(v.got, 1.5);
});

test('the Daily Question: neither sees the other’s answer until both answered; translations; the next one at each person’s own 4 a.m.; a streak', async () => {
  const kv = new Map(); const store = { _get: (k, d) => (kv.has(k) ? JSON.parse(JSON.stringify(kv.get(k))) : d), _set: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v))) };
  let now = Date.UTC(2026, 9, 28, 14, 0); // 14:00 UTC: 22:00 in Shanghai (−480), 10:00 in New York (+240)
  const d = new Daily({ store, now: () => now, translate: async (text, { target }) => `[${target}] ${text}` });
  let h = d.view('R', 'host', 240); let g = d.view('R', 'guest', -480);
  assert.equal(h.qid, g.qid, 'the same question for both');
  await d.answer('R', 'host', 'Coffee with you', 240);
  g = d.view('R', 'guest', -480);
  assert.equal(g.otherIn, true); assert.equal(g.mine, null); assert.equal(JSON.stringify(g).includes('Coffee'), false, 'not shown before she answers');
  assert.equal((await d.answer('R', 'host', 'again', 240)).error, 'answered');
  const r = await d.answer('R', 'guest', '和你一起喝咖啡', -480);
  assert.equal(r.revealed, true);
  await new Promise((res) => setTimeout(res, 10));
  h = d.view('R', 'host', 240);
  assert.equal(h.last.host.text, 'Coffee with you'); assert.equal(h.last.guest.text, '和你一起喝咖啡');
  assert.equal(h.last.guest.tr, '[en] 和你一起喝咖啡'); assert.equal(h.last.host.tr, '[zh] Coffee with you', 'each with its translation');
  assert.ok(h.lockedUntil, 'the next one waits for the host’s 4 a.m.');
  assert.equal(h.lockedUntil, nextOpen(now, 240)); assert.equal(new Date(h.lockedUntil).getUTCHours(), 8, '4 a.m. in New York is 08:00 UTC');
  g = d.view('R', 'guest', -480); assert.equal(new Date(g.lockedUntil).getUTCHours(), 20, '4 a.m. in Shanghai is 20:00 UTC');
  assert.equal(h.streak, 1);
  assert.equal((await d.answer('R', 'host', 'too soon', 240)).error, 'not_yet');
  now += 20 * 3600000; await d.answer('R', 'host', 'b', 240); await d.answer('R', 'guest', 'c', -480);
  assert.equal(d.view('R', 'host', 240).streak, 2, 'two days in a row');
});

test('Gomoku: five in a row in any direction wins (six too); an occupied point is refused', () => {
  const { eng, room, log } = rig({ gomoku: boards.gomoku });
  eng.start(room, 'host', 'gomoku', { first: 'me' });
  const B = (role, x, y) => step(eng, room, role, { type: 'move', x, y });
  assert.equal(B('guest', 7, 7).error, 'not_your_turn');
  B('host', 7, 7); assert.equal(B('guest', 7, 7).error, 'illegal', 'taken');
  // A diagonal for the host: (7,7) (8,8) (9,9) (10,10) (11,11).
  for (let i = 1; i <= 4; i++) { B('guest', i, 0); B('host', 7 + i, 7 + i); }
  const v = eng.view(room, 'guest').game;
  assert.equal(v.winner, 'host'); assert.equal(v.winLine.length, 5); assert.equal(v.endedBy, 'line');
  assert.equal(log[0].winner, 'host');
  const b = new Array(15 * 15).fill(0); for (let x = 2; x <= 7; x++) b[3 * 15 + x] = 1;
  assert.equal(boards.lineThrough(b, 4, 3, 5, 15, 15).length, 6, 'six in a row counts (freestyle)');
});

test('Connect Four: a disc drops to the bottom; a full column is refused; four wins', () => {
  const { eng, room } = rig({ connect4: boards.connect4 });
  eng.start(room, 'guest', 'connect4', { first: 'me' });
  const D = (role, x) => step(eng, room, role, { type: 'move', x });
  D('guest', 3); let v = eng.view(room, 'host').game;
  assert.deepEqual(v.last, [3, 5], 'landed on the bottom row');
  for (let i = 0; i < 5; i++) D(i % 2 ? 'guest' : 'host', 3);
  assert.equal(D('guest', 3).error, 'illegal', 'the column is full');
  // A row for the guest along the bottom: columns 0, 1, 2 (+ the 3 already there).
  D('guest', 0); D('host', 0); D('guest', 1); D('host', 1); D('guest', 2);
  v = eng.view(room, 'host').game; assert.equal(v.winner, 'guest');
});

test('Reversi: the usual opening; flips; a pass when one can’t move; counted at the end', () => {
  const R = boards.RULES.reversi;
  const b = R.init(8, 8);
  assert.deepEqual(R.legal(b, 1, 8, 8).map((p) => p.join(',')).sort(), ['2,3', '3,2', '4,5', '5,4'], 'black’s four opening moves (d3, c4, f5, e6)');
  const r = R.play(b, { x: 2, y: 3 }, 1, 8, 8); assert.equal(r.flipped, 1); assert.equal(R.play(b, { x: 0, y: 0 }, 1, 8, 8), null, 'a move that flips nothing isn’t legal');
  const { eng, room } = rig({ reversi: boards.reversi });
  eng.start(room, 'host', 'reversi', { first: 'me' });
  const st = eng.current(room).state;
  // A board where white (the guest) has no move after the host's: the host goes again.
  st.board = new Array(64).fill(1); st.board[0] = 0; st.board[1] = 2; st.board[63] = 0; st.board[62] = 2; st.board[61] = 1;
  step(eng, room, 'host', { type: 'move', x: 0, y: 0 });
  let v = eng.view(room, 'host').game;
  assert.equal(v.note && v.note.pass, 'guest', 'the guest has to pass'); assert.equal(v.toMove, 'host');
  step(eng, room, 'host', { type: 'move', x: 7, y: 7 });
  v = eng.view(room, 'host').game; assert.equal(v.winner, 'host'); assert.equal(v.endedBy, 'count'); assert.equal(v.counts.host, 64);
});

test('board games: undo by request (one move or two); a draw by agreement; resign; a clock that runs out, and waits while the mover is away', () => {
  const { eng, room, tick } = rig({ gomoku: boards.gomoku });
  eng.start(room, 'host', 'gomoku', { first: 'me', clock: 3 });
  const B = (role, x, y) => step(eng, room, role, { type: 'move', x, y });
  B('host', 1, 1); B('guest', 2, 2);
  step(eng, room, 'host', { type: 'undo_ask' }); step(eng, room, 'guest', { type: 'undo_answer', yes: true });
  let v = eng.view(room, 'host').game;
  assert.equal(v.moves, 0, 'the host’s move and the guest’s since: both taken back'); assert.equal(v.toMove, 'host');
  B('host', 1, 1);
  step(eng, room, 'guest', { type: 'undo_ask' });
  assert.equal(step(eng, room, 'guest', { type: 'undo_answer', yes: true }).error, 'not_now', 'one doesn’t answer their own ask');
  // The clock: the guest to move, away for a minute (the clock waits), then 3 minutes pass with the guest here.
  const present = { host: true, guest: false };
  for (let i = 0; i < 60; i++) { tick(1000); eng.tick(room, { present: (r) => present[r] }); }
  v = eng.view(room, 'host').game; assert.equal(v.winner, null, 'away: the clock waited');
  present.guest = true;
  for (let i = 0; i < 181; i++) { tick(1000); eng.tick(room, { present: (r) => present[r] }); }
  v = eng.view(room, 'host').game; assert.equal(v.winner, 'host'); assert.equal(v.endedBy, 'time');
  eng.end(room, 'host');
  eng.start(room, 'host', 'gomoku', {});
  step(eng, room, 'host', { type: 'draw_ask' }); step(eng, room, 'guest', { type: 'draw_answer', yes: true });
  assert.equal(eng.view(room, 'host').game.winner, 'draw');
  eng.end(room, 'guest'); eng.start(room, 'host', 'gomoku', {});
  step(eng, room, 'guest', { type: 'resign' }); assert.equal(eng.view(room, 'host').game.winner, 'host');
});

test('setting a board game aside: another game starts; it waits on the shelf ("your move"); resumed where it was', () => {
  const games = { gomoku: boards.gomoku, knowme };
  const { eng, room } = rig(games);
  eng.start(room, 'host', 'gomoku', { first: 'me' });
  step(eng, room, 'host', { type: 'move', x: 7, y: 7 });
  const gid = eng.current(room).id;
  assert.equal(eng.start(room, 'guest', 'knowme', {}).ok, true, 'a board game in progress doesn’t block');
  let p = eng.view(room, 'guest').parked;
  assert.equal(p.length, 1); assert.equal(p[0].kind, 'gomoku'); assert.equal(p[0].yourMove, true, 'the guest’s move');
  assert.equal(eng.view(room, 'host').parked[0].yourMove, false);
  assert.equal(eng.start(room, 'host', 'gomoku', {}).error, 'game_on', 'Know Me in progress isn’t set aside');
  eng.end(room, 'host');
  assert.equal(eng.resume(room, 'guest', gid).ok, true);
  const v = eng.view(room, 'guest').game;
  assert.equal(v.kind, 'gomoku'); assert.equal(v.moves, 1); assert.equal(v.toMove, 'guest');
  assert.equal(eng.view(room, 'guest').parked.length, 0);
  assert.equal(eng.end(room, 'guest', { keep: true }).parked, true, '“set aside” from the game itself');
  assert.equal(eng.view(room, 'host').parked.length, 1);
});

