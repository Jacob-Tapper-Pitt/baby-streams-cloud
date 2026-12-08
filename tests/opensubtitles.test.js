// OpenSubtitles client (spec 9.10): the hash, the API as documented, sorting.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { OpenSubtitles, movieHash } = require('../lib/subtitles/opensubtitles');
const { createFakeOpenSubtitles } = require('./fixtures/fake-opensubtitles');

test('the movie hash: size + 64 KiB head + 64 KiB tail as little-endian 64-bit words', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'h-')), 'f.bin');
  const data = crypto.randomBytes(300 * 1024);
  fs.writeFileSync(file, data);
  let sum = BigInt(data.length);
  for (const at of [0, data.length - 65536]) for (let i = 0; i < 65536; i += 8) sum = (sum + data.readBigUInt64LE(at + i)) % (1n << 64n);
  assert.equal(movieHash(file), sum.toString(16).padStart(16, '0'));
  const small = path.join(path.dirname(file), 's.bin');
  fs.writeFileSync(small, Buffer.alloc(1000));
  assert.equal(movieHash(small), null, 'too small to hash');
});

test('search: API key and user agent sent, parameters sorted and lower-case, exact matches first; download with login', async (t) => {
  const { server, state } = createFakeOpenSubtitles({ exactHash: 'abc123' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const client = new OpenSubtitles({ apiKey: 'test-key', username: 'u', password: 'p', baseUrl: `http://127.0.0.1:${server.address().port}/api/v1`, log: { warn() {} } });
  const byName = await client.search({ query: 'Weathering With You', year: 2019, languages: ['zh', 'en'] });
  const call = state.calls.find((c) => c.path === '/api/v1/subtitles');
  assert.equal(call.headers['api-key'], 'test-key');
  assert.match(call.headers['user-agent'], /BabyStreams/);
  assert.deepEqual(Object.keys(call.query), ['languages', 'query', 'year'], 'sorted');
  assert.equal(call.query.query, 'weathering with you', 'lower-case');
  assert.equal(call.query.languages, 'en,zh-cn');
  assert.deepEqual(byName.map((r) => [r.language, r.machineTranslated]), [['en', false], ['zh', true]], 'human-made before machine-translated');
  const byHash = await client.search({ hash: 'abc123', languages: ['zh'] });
  assert.equal(byHash[0].hashMatch, true);
  assert.equal(byHash[0].script, 'Hans');
  const d = await client.download(byHash[0].fileId);
  assert.match(d.buffer.toString(), /你好/);
  assert.equal(state.calls.find((c) => c.path === '/api/v1/download').headers.authorization, 'Bearer tok123', 'logged in for the bigger quota');
  await assert.rejects(new OpenSubtitles({ apiKey: 'wrong', baseUrl: `http://127.0.0.1:${server.address().port}/api/v1` }).search({ query: 'x' }), (e) => e.status === 401);
  assert.equal(new OpenSubtitles({}).configured, false);
});

