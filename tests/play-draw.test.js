// Draw & Guess and Draw together (D-194).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlayEngine } = require('../lib/play/engine');
const draw = require('../lib/play/games/draw');

function rig() {
  let now = 1000000; const saved = []; const log = [];
  const store = { playSave: (room, kind, it) => saved.push(it), recordGame: (r, x) => log.push(x), playStats: () => ({}) };
  const eng = new PlayEngine({ games: { draw, canvas: draw.canvas }, store, now: () => now, rng: (() => { let x = 0.42; return () => (x = (x * 9301 + 0.49297) % 1); })() });
  return { eng, saved, log, room: { id: 'R' }, tick: (ms) => { now += ms; }, at: () => now };
}

test('Draw & Guess: only the drawer sees the words; strokes only from the drawer; close told to the guesser only; a right guess scores both; turns swap; the drawing kept', () => {
  const { eng, saved, log, room, tick } = rig();
  eng.start(room, 'host', 'draw', { rounds: 1 });
  let h = eng.view(room, 'host').game; let g = eng.view(room, 'guest').game;
  assert.equal(h.phase, 'choose'); assert.equal(h.drawer, 'host'); assert.equal(h.offer.length, 3);
  assert.deepEqual(h.offer.map((w) => w.d), [1, 2, 3], 'easy, medium, hard');
  assert.equal(g.offer, undefined, 'the guesser doesn’t see the choices');
  assert.equal(eng.act(room, 'guest', { gid: h.id, seq: h.seq, type: 'choose', i: 0 }).error, 'not_now');
  eng.act(room, 'host', { gid: h.id, seq: h.seq, type: 'choose', i: 1 });
  h = eng.view(room, 'host').game; g = eng.view(room, 'guest').game;
  const word = h.word;
  assert.ok(word.en && word.zh, 'the drawer sees the word in both languages');
  assert.equal(g.word, undefined); assert.ok(/^[_ ]+$/.test(g.hint.en) && /^_+$/.test(g.hint.zh), 'the guesser sees only blanks at first');
  assert.equal(JSON.stringify(g).includes(word.en), false, 'the word isn’t anywhere in the guesser’s view');
  // Strokes: from the drawer only, kept for a page that comes back.
  assert.equal(eng.stream(room, 'guest', { gid: h.id, op: 'add', id: 's1', c: '#ff0000', w: 6, pts: [1, 2, 3, 4] }), null);
  const out = eng.stream(room, 'host', { gid: h.id, op: 'add', id: 's1', c: '#ff0000', w: 6, pts: [10, 20, 30, 40] });
  assert.deepEqual(out.pts, [10, 20, 30, 40]);
  eng.stream(room, 'host', { gid: h.id, op: 'more', id: 's1', pts: [50, 60] });
  assert.deepEqual(eng.view(room, 'guest', { full: true }).game.strokes[0].pts, [10, 20, 30, 40, 50, 60], 'the whole drawing for a page that’s back');
  // The hint grows with time (never the whole word).
  tick(61000); g = eng.view(room, 'guest').game;
  assert.ok((g.hint.en.match(/[^_ ]/g) || []).length >= 1, 'letters show as time runs out');
  // A wrong guess, then the right one (in Chinese).
  g = eng.view(room, 'guest').game;
  assert.equal(eng.act(room, 'guest', { gid: g.id, seq: g.seq, type: 'guess', text: 'zzzz' }).verdict, 'no');
  g = eng.view(room, 'guest').game;
  const r = eng.act(room, 'guest', { gid: g.id, seq: g.seq, type: 'guess', text: word.zh });
  assert.equal(r.verdict, 'yes');
  h = eng.view(room, 'host').game;
  assert.equal(h.phase, 'reveal'); assert.ok(h.scores.guest > 0 && h.scores.host > 0, 'both score'); assert.ok(h.scores.guest > h.scores.host, 'the guesser more');
  assert.equal(saved.length, 1); assert.equal(saved[0].word.en, word.en); assert.equal(saved[0].strokes.length, 1, 'the drawing kept for the gallery');
  // Next turn: the guest draws; the choice times out to the easy word.
  eng.act(room, 'host', { gid: h.id, seq: h.seq, type: 'next' });
  h = eng.view(room, 'host').game;
  assert.equal(h.drawer, 'guest'); assert.equal(h.phase, 'choose');
  const easy = eng.view(room, 'guest').game.offer[0];
  tick(16000); eng.tick(room);
  assert.equal(eng.view(room, 'guest').game.word.en, easy.en, 'no choice in 15 s: the easy one');
  // Nobody guesses: time runs out, nothing scored; then the game ends.
  tick(81000); eng.tick(room);
  h = eng.view(room, 'host').game; assert.equal(h.phase, 'reveal'); assert.equal(h.last.guessed, false);
  tick(6000); eng.tick(room);
  h = eng.view(room, 'host').game;
  assert.equal(h.over, true); assert.equal(h.summary.winner, 'guest'); assert.equal(log.length, 1);
});

test('Draw together: both draw; each undoes their own; saved to the gallery; not counted as a game', () => {
  const { eng, saved, log, room } = rig();
  eng.start(room, 'guest', 'canvas', {});
  const v = eng.view(room, 'host').game;
  eng.stream(room, 'host', { gid: v.id, op: 'add', id: 'h1', c: '#0000ff', w: 4, pts: [1, 1, 2, 2] });
  eng.stream(room, 'guest', { gid: v.id, op: 'add', id: 'g1', c: '#ff00ff', w: 4, pts: [3, 3, 4, 4] });
  eng.act(room, 'host', { gid: v.id, seq: v.seq, type: 'undo' });
  const full = eng.view(room, 'guest', { full: true }).game;
  assert.deepEqual(full.strokes.map((s) => s.id), ['g1'], 'the host’s undo took the host’s own stroke');
  eng.act(room, 'guest', { gid: v.id, seq: full.seq, type: 'save' });
  assert.equal(saved.length, 1); assert.equal(saved[0].together, true);
  eng.end(room, 'host');
  assert.equal(log.length, 0, 'a free canvas isn’t a game in the record');
});
