// The local stack's stand-ins (lib/aws/local-stubs.js; docker-compose only).
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyLocalStubs } = require('../lib/aws/local-stubs');
const { Identity } = require('../lib/identity');

test('local stubs: a real sign-up flow (code in the log, dev-signed tokens core accepts); Translate echoes; Polly and Transcribe say they aren’t here', async () => {
  const lines = []; const aws = applyLocalStubs({ app: 'kept' }, { devSecret: 'dev-s', log: { log: (l) => lines.push(l) } });
  assert.equal(aws.app, 'kept', 'the real stand-ins (DynamoDB Local, MinIO, ElasticMQ) stay');
  assert.equal((await aws.cognito.signUp('a@example.com', 'short')).error, 'InvalidPasswordException');
  assert.ok((await aws.cognito.signUp('a@example.com', 'long-enough-1')).ok);
  const code = /is (\d{6})$/.exec(lines[0])[1];
  assert.equal((await aws.cognito.login('a@example.com', 'long-enough-1')).error, 'UserNotConfirmedException');
  assert.ok((await aws.cognito.confirm('a@example.com', code)).ok);
  const t = await aws.cognito.login('a@example.com', 'long-enough-1');
  const who = new Identity({ devSecret: 'dev-s' }).fromToken(t.idToken);
  assert.equal(who.email, 'a@example.com'); assert.equal(who.via, 'dev');
  assert.equal(await aws.translate.translate('hello', 'en', 'zh'), 'hello');
  await assert.rejects(aws.polly.speak('hi', 'en'), /isn’t available on the local stack/);
  await assert.rejects(aws.transcribe.start({}), /Transcribe/);
});
