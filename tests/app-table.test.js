// lib/store/app-table.js: memory now, DynamoDB soon; a restart reads it all back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { AppTable, kvLocation } = require('../lib/store/app-table');
const { fakeDynamo } = require('./fixtures/fakeaws');
const { RoomKV, History, Watchlist } = require('../lib/history');
const { RoomStore } = require('../lib/rooms');

const quiet = { log() {}, warn() {}, error() {} };

test('app table: writes reach DynamoDB in the background; a restart loads everything back', async () => {
  const dyn = fakeDynamo('bs-app');
  const t1 = new AppTable({ dynamo: dyn, flushMs: 5, log: quiet });
  await t1.load();
  const rooms = new RoomStore({ table: t1, log: quiet });
  const room = rooms.create('up-movie');
  rooms.saveNow();
  new History({ table: t1 }).record(room.id, 'up-movie', 120, { duration: 3600, force: true });
  new Watchlist({ table: t1 }).add(room.id, { titleKey: 'up-next', addedBy: 'guest' });
  new RoomKV({ table: t1 })._set(`playlog:${room.id}`, [{ kind: 'wyr', at: 1 }]);
  assert.equal(dyn.rows.size, 0, 'not written yet: memory first');
  assert.ok(await t1.flush());
  assert.ok(dyn.rows.size >= 5);

  const t2 = new AppTable({ dynamo: dyn, log: quiet });
  const loaded = await t2.load();
  assert.equal(loaded.partitions, 1);
  const back = new RoomStore({ table: t2, log: quiet }).get(room.id);
  assert.equal(back.videoId, 'up-movie');
  assert.equal(back.guestToken, room.guestToken);
  assert.equal(new History({ table: t2 }).get(room.id, 'up-movie').position, 120);
  assert.equal(new Watchlist({ table: t2 }).list(room.id)[0].titleKey, 'up-next');
  assert.deepEqual(new RoomKV({ table: t2 })._get(`playlog:${room.id}`, []), [{ kind: 'wyr', at: 1 }]);
});

test('app table: many writes to one item become one; deletes win over earlier puts', async () => {
  const dyn = fakeDynamo('bs-app'); let calls = 0;
  const orig = dyn.batchWrite; dyn.batchWrite = async (x) => { calls += 1; return orig(x); };
  const t = new AppTable({ dynamo: dyn, flushMs: 5, log: quiet });
  for (let i = 0; i < 50; i++) t.put({ PK: 'ROOM#AAAAAA', SK: 'META', n: i });
  t.put({ PK: 'ROOM#AAAAAA', SK: 'GONE' }); t.delete('ROOM#AAAAAA', 'GONE');
  await t.flush();
  assert.equal(calls, 1, 'one batch');
  assert.equal((await dyn.get('ROOM#AAAAAA', 'META')).n, 49, 'the last value');
  assert.equal(await dyn.get('ROOM#AAAAAA', 'GONE'), null);
});

test('app table: a value over the item limit is split, read back whole, and only changed chunks rewritten', async () => {
  const dyn = fakeDynamo('bs-app');
  const t = new AppTable({ dynamo: dyn, flushMs: 5, chunkChars: 1000, log: quiet });
  const deck = Array.from({ length: 200 }, (_, i) => ({ id: `c${i}`, w: '你好'.repeat(3), due: 0 }));
  t.putValue('ROOM#BBBBBB', 'KV#learncards#host', deck);
  assert.ok(t.get('ROOM#BBBBBB', 'KV#learncards#host').chunks > 3, 'stored in chunks');
  assert.deepEqual(t.getValue('ROOM#BBBBBB', 'KV#learncards#host'), deck);
  await t.flush();
  const before = new Map([...dyn.rows].map(([k, v]) => [k, v.v]));
  deck[deck.length - 1].due = 9; // a review near the end
  t.putValue('ROOM#BBBBBB', 'KV#learncards#host', deck);
  await t.flush();
  const changed = [...dyn.rows].filter(([k, v]) => before.get(k) !== v.v).length;
  assert.ok(changed <= 2, `only the last chunk changed (${changed})`);
  const t2 = new AppTable({ dynamo: dyn, log: quiet }); await t2.load();
  assert.deepEqual(t2.getValue('ROOM#BBBBBB', 'KV#learncards#host'), deck);
  // Smaller again: back to one item, the chunks deleted.
  t.putValue('ROOM#BBBBBB', 'KV#learncards#host', deck.slice(0, 2)); await t.flush();
  assert.equal([...dyn.rows.values()].filter((r) => r.SK.includes('#c0')).length, 0);
});

test('app table: a failed write is kept and retried; nothing newer is overwritten', async () => {
  const dyn = fakeDynamo('bs-app'); let fail = 2; const errors = [];
  const orig = dyn.batchWrite; dyn.batchWrite = async (x) => { if (fail-- > 0) throw Object.assign(new Error('throttled'), { name: 'ProvisionedThroughputExceededException' }); return orig(x); };
  const t = new AppTable({ dynamo: dyn, flushMs: 5, log: { ...quiet, error: (m) => errors.push(m) } });
  t.put({ PK: 'ROOM#CCCCCC', SK: 'META', v: 1 });
  await t.flush();
  assert.equal((await dyn.get('ROOM#CCCCCC', 'META')).v, 1);
  assert.equal(errors.length, 2, 'each failure is a Recent problem');
  assert.equal(t.stats().failures, 0);
});

test('app table: deleting a partition removes it and its index entry; reload reads what someone else wrote', async () => {
  const dyn = fakeDynamo('bs-app');
  const t = new AppTable({ dynamo: dyn, flushMs: 5, log: quiet });
  t.put({ PK: 'ROOM#DDDDDD', SK: 'META' }); t.put({ PK: 'ROOM#DDDDDD', SK: 'HIST#x', ts: 1 });
  await t.flush();
  t.deletePartition('ROOM#DDDDDD'); await t.flush();
  assert.equal(dyn.rows.size, 0);
  // The upload pipeline registers a title (it writes DynamoDB directly)…
  await dyn.put({ PK: 'TITLE#t1#up-abc', SK: 'META', title: 'Film' });
  assert.equal(t.get('TITLE#t1#up-abc', 'META'), null);
  await t.reload('TITLE#t1#up-abc');
  assert.equal(t.get('TITLE#t1#up-abc', 'META').title, 'Film');
});

test('key–value names map to the room’s partition', () => {
  assert.deepEqual(kvLocation('playlog:ABC234'), { pk: 'ROOM#ABC234', sk: 'KV#playlog' });
  assert.deepEqual(kvLocation('learncards:ABC234:host'), { pk: 'ROOM#ABC234', sk: 'KV#learncards#host' });
  assert.deepEqual(kvLocation('learn:ABC234:guest'), { pk: 'ROOM#ABC234', sk: 'KV#learn#guest' });
  assert.deepEqual(kvLocation('something-global'), { pk: 'KV', sk: 'something-global' });
});
