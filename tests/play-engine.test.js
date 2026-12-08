// Play's engine and Would You Rather (D-193).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlayEngine } = require('../lib/play/engine');
const wyr = require('../lib/play/games/wyr');

function store() {
  const log = [];
  return { log, recordGame: (room, r) => log.push(r), playStats: () => ({ games: log.length }), recentlySeen: () => [] };
}

test('the engine: one game at a time; actions for an older state refused; each player’s own view; a result recorded', () => {
  const st = store(); let changes = 0;
  const eng = new PlayEngine({ games: { wyr }, store: st, onChange: () => { changes++; }, rng: (() => { let x = 0.3; return () => (x = (x * 9301 + 0.49297) % 1); })() });
  const room = { id: 'R' };
  const s = eng.start(room, 'guest', 'wyr', { category: 'food', rounds: 3 });
  assert.equal(s.ok, true);
  assert.equal(eng.start(room, 'host', 'wyr', {}).error, 'game_on', 'one game at a time');
  let v = eng.view(room, 'host').game;
  assert.equal(v.rounds, 3); assert.equal(v.by, 'guest'); assert.ok(v.q.a.en && v.q.a.zh && v.q.b.en && v.q.b.zh, 'both languages');
  const gid = v.id;
  assert.equal(eng.act(room, 'host', { gid, seq: v.seq, type: 'pick', choice: 'a' }).ok, true);
  // The guest's view: that the host picked, not what.
  const g = eng.view(room, 'guest').game;
  assert.equal(g.otherPicked, true); assert.equal(g.reveal, null); assert.equal(g.mine, null);
  assert.equal(JSON.stringify(g).includes('"host":"a"'), false, 'the host’s pick isn’t in the guest’s view');
  assert.equal(eng.act(room, 'guest', { gid, seq: v.seq, type: 'pick', choice: 'a' }).error, 'stale', 'an action for an older state');
  assert.equal(eng.act(room, 'host', { gid, seq: g.seq, type: 'pick', choice: 'b' }).error, 'not_now', 'picked already');
  assert.equal(eng.act(room, 'guest', { gid, seq: g.seq, type: 'next' }).error, 'not_now', 'no next before the reveal');
  assert.equal(eng.act(room, 'guest', { gid, seq: g.seq, type: 'pick', choice: 'a' }).ok, true);
  v = eng.view(room, 'guest').game;
  assert.deepEqual(v.reveal, { host: 'a', guest: 'a', match: true }, 'both picked: both shown');
  // Two more rounds: one match of the next two.
  for (const [h, gu] of [['a', 'b'], ['b', 'b']]) {
    v = eng.view(room, 'host').game; eng.act(room, 'host', { gid, seq: v.seq, type: 'next' });
    v = eng.view(room, 'host').game; eng.act(room, 'host', { gid, seq: v.seq, type: 'pick', choice: h });
    v = eng.view(room, 'host').game; eng.act(room, 'guest', { gid, seq: v.seq, type: 'pick', choice: gu });
  }
  v = eng.view(room, 'host').game; eng.act(room, 'host', { gid, seq: v.seq, type: 'next' });
  v = eng.view(room, 'host').game;
  assert.equal(v.over, true); assert.equal(v.summary.sync, 67, 'two of three in sync'); assert.equal(v.summary.coop, true);
  assert.equal(st.log.length, 1); assert.equal(st.log[0].kind, 'wyr'); assert.equal(st.log[0].seen.length, 3);
  assert.equal(eng.act(room, 'host', { gid, seq: v.seq, type: 'next' }).error, 'over');
  assert.equal(eng.end(room, 'host').ok, true); assert.equal(eng.view(room, 'host').game, null);
  assert.ok(changes > 5, 'pages told of each change');
});

test('ending a game midway: recorded as abandoned; questions seen lately not asked again', () => {
  const st = store();
  const eng = new PlayEngine({ games: { wyr }, store: st });
  const room = { id: 'R' };
  eng.start(room, 'host', 'wyr', { category: 'silly', rounds: 5 });
  const first = eng.view(room, 'host').game.q.id;
  eng.end(room, 'guest');
  assert.equal(st.log[0].abandoned, true);
  const silly = require('../lib/data/play/wyr.json').categories.silly.map((q) => q.id);
  const seen = silly.slice(0, 10);
  eng.start(room, 'host', 'wyr', { category: 'silly', rounds: 5, seen });
  const ids = eng.current(room).state.qs.map((q) => q.id);
  assert.equal(ids.filter((id) => seen.includes(id)).length, 0, 'none of the ten seen lately');
  assert.ok(first);
});

test('the history store: per game, wins, best co-operative score, game nights, a win streak', () => {
  const { MusicLog } = require('../lib/history');
  const kv = new Map(); const log = Object.create(MusicLog.prototype);
  log._get = (k, d) => (kv.has(k) ? kv.get(k) : d); log._set = (k, v) => kv.set(k, v); log.now = () => 0;
  const day = 86400000;
  log.recordGame('R', { kind: 'wyr', at: 1 * day, coop: true, sync: 60 });
  log.recordGame('R', { kind: 'wyr', at: 1 * day + 100, coop: true, sync: 80 });
  log.recordGame('R', { kind: 'gomoku', at: 2 * day, winner: 'guest' });
  log.recordGame('R', { kind: 'gomoku', at: 3 * day, winner: 'guest' });
  log.recordGame('R', { kind: 'gomoku', at: 3 * day + 5, abandoned: true });
  const s = log.playStats('R');
  assert.equal(s.per.wyr.plays, 2); assert.equal(s.per.wyr.best, 80);
  assert.deepEqual(s.wins, { host: 0, guest: 2 }); assert.deepEqual(s.streak, { who: 'guest', n: 2 });
  assert.equal(s.nights, 3); assert.equal(s.games, 4, 'an abandoned game doesn’t count');
});
