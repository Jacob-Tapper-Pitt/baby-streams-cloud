// Voice clips and photos: S3 files listed in the room's partition, kept
// (no automatic deleting), served in ranges.
const test = require('node:test');
const assert = require('node:assert/strict');
const { VoiceStore } = require('../lib/voice');
const { AppTable } = require('../lib/store/app-table');
const { BlobStore } = require('../lib/store/blobs');
const { fakeS3, fakeDynamo } = require('./fixtures/fakeaws');

const quiet = { log() {}, warn() {}, error() {} };
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(996, 7)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
function fakeRes() { const r = { status: 0, headers: {}, body: null, writeHead(s, h) { r.status = s; Object.assign(r.headers, h || {}); }, end(b) { r.body = b || null; } }; return r; }

test('voice and photos: kept in S3 under the room, back after a restart, served in ranges', async () => {
  const s3 = fakeS3('bs-media'); const dyn = fakeDynamo('bs-app');
  const t1 = new AppTable({ dynamo: dyn, flushMs: 5, log: quiet }); const b1 = new BlobStore({ s3, flushMs: 5, log: quiet });
  const voice = new VoiceStore({ table: t1, blobs: b1, log: quiet });
  const photos = new VoiceStore({ table: t1, blobs: b1, log: quiet, kind: 'photo' });
  const v = voice.add('ABC234', { buffer: webm, duration: 3.2, by: 'guest' });
  const p = photos.add('ABC234', { buffer: jpeg, by: 'host' });
  assert.ok(v.ok && p.ok);
  assert.equal(voice.add('ABC234', { buffer: jpeg }).error, 'not_audio');
  assert.equal(photos.add('bad', { buffer: jpeg }).error, 'bad_room');
  await Promise.all([t1.flush(), b1.flush()]);
  assert.ok(await s3.head(`voice/ABC234/${v.id}.webm`));
  assert.ok(await s3.head(`photos/ABC234/${p.id}.jpg`));

  const t2 = new AppTable({ dynamo: dyn, log: quiet }); await t2.load();
  const again = new VoiceStore({ table: t2, blobs: new BlobStore({ s3, log: quiet }), log: quiet });
  const item = again.get(v.id);
  assert.equal(item.roomId, 'ABC234'); assert.equal(item.duration, 3.2); assert.equal(item.by, 'guest');
  const res = fakeRes(); await again.serve(item, { headers: { range: 'bytes=0-99' }, method: 'GET' }, res);
  assert.equal(res.status, 206); assert.equal(res.headers['Content-Range'], 'bytes 0-99/1000'); assert.equal(res.body.length, 100);
  const all = fakeRes(); await again.serve(item, { headers: {}, method: 'GET' }, all);
  assert.equal(all.status, 200); assert.equal(all.body.length, 1000);
  assert.equal(again.get('nope'), null);
  assert.equal(typeof again.sweep, 'undefined', 'nothing deletes them (the professor’s review)');
});
