// The behaviour the app relies on from lib/aws, checked against the fakes
// here, and against the real wrappers on the local stack in CI
// (AWS_CONTRACT=1 with the compose stack's endpoints set).
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeFakeAws } = require('./fixtures/fakeaws');

const targets = [['fake', () => makeFakeAws()]];
if (process.env.AWS_CONTRACT === '1') targets.push(['local stack', () => require('../lib/aws').makeAws()]);

for (const [name, make] of targets) {
  test(`dynamo (${name}): conditional put, structured update, prefix query, byTime, delete`, async () => {
    const { app } = make();
    const pk = `ROOM#T${Date.now() % 100000}`;
    assert.deepEqual(await app.put({ PK: pk, SK: 'META', v: 1 }, { condition: { notExists: true } }), { ok: true });
    assert.deepEqual(await app.put({ PK: pk, SK: 'META', v: 2 }, { condition: { notExists: true } }), { ok: false, reason: 'condition' });
    const u = await app.update(pk, 'META', { set: { name: 'x' }, add: { n: 2 }, condition: { equals: { v: 1 } } });
    assert.equal(u.ok, true); assert.equal(u.item.n, 2); assert.equal(u.item.name, 'x');
    assert.equal((await app.update(pk, 'META', { set: { v: 9 }, condition: { equals: { v: 7 } } })).ok, false);
    assert.equal((await app.update(pk, 'META', { add: { n: -1 }, condition: { atLeast: { n: 2 } } })).ok, true);
    assert.equal((await app.update(pk, 'META', { add: { n: -5 }, condition: { atLeast: { n: 5 } } })).ok, false, 'a reservation larger than what is left is refused');
    await app.put({ PK: pk, SK: 'HIST#b', ts: 2 }); await app.put({ PK: pk, SK: 'HIST#a', ts: 3 }); await app.put({ PK: pk, SK: 'WL#1' });
    assert.deepEqual((await app.query(pk, { prefix: 'HIST#' })).map((i) => i.SK), ['HIST#a', 'HIST#b']);
    assert.deepEqual((await app.query(pk, { index: 'byTime', desc: true })).map((i) => i.SK), ['HIST#a', 'HIST#b'], 'newest first by ts');
    assert.equal((await app.query(pk, { prefix: 'HIST#', limit: 1 })).length, 1);
    await app.delete(pk, 'WL#1'); assert.equal(await app.get(pk, 'WL#1'), null);
    await app.batchWrite({ deletes: [[pk, 'META'], [pk, 'HIST#a'], [pk, 'HIST#b']] });
    assert.equal((await app.query(pk, {})).length, 0);
  });

  test(`s3 (${name}): objects, listing, missing keys, multipart`, async () => {
    const { media } = make();
    const p = `test/${Date.now()}/`;
    assert.equal(await media.getBuffer(`${p}none`), null);
    await media.put(`${p}a.json`, JSON.stringify({ a: 1 }), { contentType: 'application/json' });
    assert.deepEqual(await media.getJson(`${p}a.json`), { a: 1 });
    assert.equal((await media.head(`${p}a.json`)).size, 7);
    assert.deepEqual((await media.list(p)).map((o) => o.key), [`${p}a.json`]);
    assert.match(await media.presignGet(`${p}a.json`), /^https?:\/\//);
    if (media.multipart._uploadPart) {
      const id = await media.multipart.start(`${p}v.mkv`, 'video/x-matroska');
      const e1 = media.multipart._uploadPart(id, 1, Buffer.from('hello ')); const e2 = media.multipart._uploadPart(id, 2, Buffer.from('world'));
      assert.deepEqual((await media.multipart.parts(`${p}v.mkv`, id)).map((x) => x.n), [1, 2], 'resume: the parts already sent');
      await media.multipart.complete(`${p}v.mkv`, id, [{ n: 2, etag: e2 }, { n: 1, etag: e1 }]);
      assert.equal(await media.getText(`${p}v.mkv`), 'hello world');
    }
    await media.delete(`${p}a.json`); assert.equal(await media.head(`${p}a.json`), null);
  });

  test(`sqs (${name}): send, receive hides the message, delete removes it`, async () => {
    const aws = make();
    const url = aws.cfg.queues.high;
    if (!url) return;
    await aws.sqs.send(url, { kind: 'translate', titleKey: 'up-x' });
    const [m] = await aws.sqs.receive(url, { max: 1, waitSeconds: 1, visibilitySeconds: 30 });
    assert.equal(m.body.kind, 'translate');
    assert.equal((await aws.sqs.receive(url, { max: 1, waitSeconds: 0 })).length, 0, 'invisible while being worked on');
    await aws.sqs.delete(url, m.receipt);
  });
}

test('cognito (fake): sign up, confirm, log in, refresh, sign out everywhere', async () => {
  const { cognito } = makeFakeAws();
  const s = await cognito.signUp('a@example.com', 'long-password');
  assert.ok(s.ok && s.sub);
  assert.equal((await cognito.login('a@example.com', 'long-password')).error, 'UserNotConfirmedException');
  assert.equal((await cognito.confirm('a@example.com', '000000')).error, 'CodeMismatchException');
  assert.ok((await cognito.confirm('a@example.com', '123456')).ok);
  const t = await cognito.login('a@example.com', 'long-password');
  assert.ok(t.ok && t.idToken && t.refreshToken);
  assert.ok((await cognito.refresh(t.refreshToken)).ok);
  assert.ok((await cognito.signOutEverywhere(t.accessToken)).ok);
  assert.equal((await cognito.refresh(t.refreshToken)).ok, false, 'signed out everywhere: refresh tokens stop working');
});

test('metrics: an EMF line names its namespace, dimensions and units', () => {
  const lines = [];
  const m = require('../lib/aws/services').makeMetrics({ namespace: 'BabyStreams', service: 'core', write: (l) => lines.push(JSON.parse(l)) });
  m.emit({ ActiveRooms: 3, SyncGapMs: 120 }, { Room: 'x' });
  const cw = lines[0]._aws.CloudWatchMetrics[0];
  assert.equal(cw.Namespace, 'BabyStreams');
  assert.deepEqual(cw.Dimensions, [['Service', 'Room']]);
  assert.deepEqual(cw.Metrics, [{ Name: 'ActiveRooms', Unit: 'Count' }, { Name: 'SyncGapMs', Unit: 'Milliseconds' }]);
  assert.equal(lines[0].ActiveRooms, 3);
});
