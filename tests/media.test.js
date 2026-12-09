// Uploads to S3 (multipart, resumable), the uploads' catalog in bs-app, and
// the CloudFront cookies that play them (RFC 0001, phase D).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { AppTable } = require('../lib/store/app-table');
const { TableCatalog } = require('../lib/store/catalog-table');
const { Uploads, PART_SIZE } = require('../lib/uploads');
const { signedCookies, cookieHeaders, allows, parseCookies } = require('../lib/cdn-cookies');
const { Library } = require('../lib/library');
const { fakeS3, fakeDynamo } = require('./fixtures/fakeaws');

const quiet = { log() {}, warn() {}, error() {} };

test('catalog on the table: put, list per owner, remove; a restart and a refresh read what was written', async () => {
  const dyn = fakeDynamo('bs-app');
  const t1 = new AppTable({ dynamo: dyn, flushMs: 5, log: quiet });
  const c1 = new TableCatalog({ table: t1 });
  c1.put({ id: 'up-aaaaaaaaaaaa', tenantId: 't1', title: 'One', state: 'ready', hls: '/media/t1/up-aaaaaaaaaaaa/master.m3u8', createdAt: 1 });
  c1.put({ id: 'up-bbbbbbbbbbbb', tenantId: 't2', title: 'Two', state: 'processing', createdAt: 2 });
  assert.deepEqual(c1.list('t1').map((x) => x.id), ['up-aaaaaaaaaaaa']);
  assert.equal(c1.list().length, 2);
  await t1.flush();
  const t2 = new AppTable({ dynamo: dyn, log: quiet }); await t2.load();
  const c2 = new TableCatalog({ table: t2 });
  assert.equal(c2.get('up-bbbbbbbbbbbb').state, 'processing');
  // The pipeline's register step writes DynamoDB directly, then core refreshes.
  await dyn.update('TITLE#up-bbbbbbbbbbbb', 'META', { set: { state: 'ready', hls: '/media/t2/up-bbbbbbbbbbbb/master.m3u8', runtimeSeconds: 600 } });
  const v = c2.version;
  const fresh = await c2.refresh('up-bbbbbbbbbbbb');
  assert.equal(fresh.state, 'ready'); assert.equal(fresh.runtimeSeconds, 600); assert.ok(c2.version > v, 'the library rebuilds its shows');
  const lib = new Library({ catalog: c2, log: quiet });
  assert.equal(lib.describe('up-bbbbbbbbbbbb').hls, '/media/t2/up-bbbbbbbbbbbb/master.m3u8');
  assert.equal(lib.tenantOf('up-bbbbbbbbbbbb'), 't2');
  assert.ok(c2.remove('up-aaaaaaaaaaaa')); assert.equal(c2.get('up-aaaaaaaaaaaa'), null);
});

test('uploads: validated, cut into 16 MB parts, resumable, joined by S3, then "processing"', async () => {
  const s3 = fakeS3('bs-media'); const table = new AppTable();
  const catalog = new TableCatalog({ table });
  const up = new Uploads({ s3, catalog, table, maxBytes: 100 * 1024 * 1024, log: quiet });
  assert.equal((await up.start('t1', { fileName: 'notes.txt', size: 10 })).error, 'not_video');
  assert.equal((await up.start('t1', { fileName: 'film.mkv', size: 0 })).error, 'bad_size');
  assert.equal((await up.start('t1', { fileName: 'film.mkv', size: 200 * 1024 * 1024 })).error, 'too_large');
  const size = PART_SIZE * 2 + 10;
  const r = await up.start('t1', { fileName: 'Friends.S01E02.The.One.mkv', size, contentType: 'video/x-matroska', folder: 'Friends S01' });
  assert.ok(r.ok); assert.equal(r.partCount, 3); assert.match(r.id, /^up-[\w-]{12}$/);
  const item = catalog.get(r.id);
  assert.equal(item.state, 'uploading'); assert.equal(item.tenantId, 't1'); assert.equal(item.title, 'Friends S01E02 The One');
  assert.equal(item.sourceKey, `uploads/t1/${r.id}/source.mkv`);
  assert.equal((await up.partUrls('t2', r.id, [1])).error, 'not_found', 'another owner’s upload');
  assert.equal((await up.partUrls('t1', r.id, [0, 4])).error, 'bad_parts');
  const urls = (await up.partUrls('t1', r.id, [1, 2, 3])).urls;
  assert.match(urls[2], /partNumber=2/);
  // The browser sends two parts, then the page is closed…
  const uploadId = table.get(`TITLE#${r.id}`, 'UPLOAD').uploadId;
  const e1 = s3.multipart._uploadPart(uploadId, 1, Buffer.from('a')); const e2 = s3.multipart._uploadPart(uploadId, 2, Buffer.from('b'));
  // …and comes back: S3 says which it has.
  const st = await up.status('t1', r.id);
  assert.deepEqual(st.done.map((x) => x.n), [1, 2]);
  assert.deepEqual(up.list('t1').map((x) => x.id), [r.id]);
  assert.equal((await up.complete('t1', r.id)).error, 'missing_parts', 'S3 has only two of three');
  const e3 = s3.multipart._uploadPart(uploadId, 3, Buffer.from('c'));
  assert.ok(e3 && (await up.complete('t1', r.id)).ok, 'S3’s own list of parts and ETags');
  assert.equal(await s3.getText(item.sourceKey), 'abc');
  assert.equal(catalog.get(r.id).state, 'processing');
  assert.equal(table.get(`TITLE#${r.id}`, 'UPLOAD'), null);
  assert.equal((await up.status('t1', r.id)).state, 'processing');
  // Abort: the upload and its title are gone.
  const r2 = await up.start('t1', { fileName: 'other.mp4', size: 5 });
  assert.ok((await up.abort('t1', r2.id)).ok);
  assert.equal(catalog.get(r2.id), null);
});

test('cookies: one policy for the owner’s /media/<tenant>/*, 6 hours; CloudFront’s check passes only there', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const now = Math.floor(Date.now() / 1000);
  const c = signedCookies({ resource: 'https://d111.cloudfront.net/media/t1/*', expiresAt: now + 6 * 3600, keyPairId: 'K2ABCDEF', privateKey });
  assert.equal(c['CloudFront-Key-Pair-Id'], 'K2ABCDEF');
  assert.ok(!/[+=/]/.test(c['CloudFront-Policy'] + c['CloudFront-Signature']), 'CloudFront’s base64 (- _ ~)');
  assert.ok(allows(c, 'https://d111.cloudfront.net/media/t1/up-x/master.m3u8', publicKey, now));
  assert.ok(!allows(c, 'https://d111.cloudfront.net/media/t2/up-y/master.m3u8', publicKey, now), 'another owner’s');
  assert.ok(!allows(c, 'https://d111.cloudfront.net/media/t1/up-x/master.m3u8', publicKey, now + 7 * 3600), 'expired');
  assert.ok(!allows({ ...c, 'CloudFront-Signature': c['CloudFront-Signature'].replace(/^./, (x) => (x === 'A' ? 'B' : 'A')) }, 'https://d111.cloudfront.net/media/t1/a', publicKey, now), 'tampered');
  const h = cookieHeaders(c, { path: '/media/t1/', maxAgeSeconds: 21600 });
  assert.equal(h.length, 3);
  assert.match(h[0], /; Path=\/media\/t1\/; Max-Age=21600; HttpOnly; SameSite=Lax; Secure$/);
  assert.deepEqual(parseCookies(h.map((x) => x.split(';')[0]).join('; ')), c);
});

test('uploads that play as they are: stored under media/, ready when complete, no conversion; others still converted', async () => {
  const s3 = fakeS3('bs-media'); const table = new AppTable();
  const catalog = new TableCatalog({ table });
  const up = new Uploads({ s3, catalog, table, log: quiet });
  const r = await up.start('t1', { fileName: 'Holiday.mp4', size: 10, contentType: 'video/mp4', direct: true, durationSeconds: 95.4, height: 720 });
  assert.ok(r.ok); assert.equal(r.direct, true);
  assert.equal(catalog.get(r.id).sourceKey, `media/t1/${r.id}/source.mp4`, 'where CloudFront serves it (the pipeline only watches uploads/)');
  const uploadId = table.get(`TITLE#${r.id}`, 'UPLOAD').uploadId;
  s3.multipart._uploadPart(uploadId, 1, Buffer.from('mp4'));
  const done = await up.complete('t1', r.id);
  assert.equal(done.state, 'ready');
  const it = catalog.get(r.id);
  assert.equal(it.file, `/media/t1/${r.id}/source.mp4`); assert.equal(it.runtimeSeconds, 95); assert.equal(it.sourceHeight, 720);
  const lib = new Library({ catalog, log: quiet });
  assert.equal(lib.describe(r.id).file, `/media/t1/${r.id}/source.mp4`);
  assert.equal(lib.describe(r.id).pending, undefined, 'playable now');
  // An MKV is converted whatever the browser says.
  const m = await up.start('t1', { fileName: 'Film.mkv', size: 10, direct: true });
  assert.equal(m.direct, false); assert.match(catalog.get(m.id).sourceKey, /^uploads\//);
  s3.multipart._uploadPart(table.get(`TITLE#${m.id}`, 'UPLOAD').uploadId, 1, Buffer.from('x'));
  assert.equal((await up.complete('t1', m.id)).state, 'processing');
  assert.equal(catalog.get(m.id).progress, 0);
});

test('removing a title: its files leave S3 and it leaves the library; only its owner can', async () => {
  const s3 = fakeS3('bs-media'); const table = new AppTable();
  const catalog = new TableCatalog({ table });
  const up = new Uploads({ s3, catalog, table, log: quiet });
  const r = await up.start('t1', { fileName: 'Film.mkv', size: 10 });
  await s3.put(`uploads/t1/${r.id}/source.mkv`, Buffer.from('x'));
  await s3.put(`media/t1/${r.id}/master.m3u8`, Buffer.from('#EXTM3U'));
  await s3.put(`media/t1/${r.id}/v_00000.m4s`, Buffer.from('seg'));
  await s3.put('media/t1/up-otherotherx/master.m3u8', Buffer.from('#EXTM3U'));
  assert.equal((await up.remove('t2', r.id)).ok, false, 'another owner: not found');
  const done = await up.remove('t1', r.id);
  assert.equal(done.ok, true); assert.equal(done.removed, 3);
  assert.equal(catalog.get(r.id), null);
  assert.deepEqual((await s3.list(`media/t1/${r.id}/`)), []);
  assert.equal((await s3.list('media/t1/up-otherotherx/')).length, 1, 'other titles untouched');
});
