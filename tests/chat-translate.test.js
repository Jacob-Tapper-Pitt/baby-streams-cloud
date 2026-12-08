// Chat translation (D-174).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatTranslator, detectLang, check, messagesFor } = require('../lib/chat-translate');
const { makeLlmTranslator } = require('../lib/subtitles/llm');

test('the language comes from the text, not who sent it', () => {
  assert.equal(detectLang('我想你了'), 'zh');
  assert.equal(detectLang('Did you see that?!'), 'en');
  assert.equal(detectLang('哈哈 ok'), 'zh');
  assert.equal(detectLang('this scene 太好笑了'), 'zh', 'mostly Chinese characters: Chinese');
  assert.equal(detectLang('so cute 哦'), 'en', 'one Chinese character in English: English');
  assert.equal(detectLang('ありがとう'), 'other'); assert.equal(detectLang('사랑해'), 'other');
  assert.equal(detectLang('😂😂😂'), null); assert.equal(detectLang('123 !!'), null); assert.equal(detectLang('https://youtu.be/x'), null);
});

test('the model’s answer is checked: chatter, the wrong language, made-up length and labels are refused', () => {
  assert.equal(check('I miss you', '我想你了', 'en'), 'I miss you');
  assert.equal(check('Translation: I miss you', '我想你了', 'en'), 'I miss you');
  assert.equal(check('“我想你了”', 'I miss you', 'zh'), '我想你了');
  assert.equal(check('Sure! Here is the translation: I miss you', '我想你了', 'en'), null, 'chatter');
  assert.equal(check('我想你了', 'I miss you', 'en'), null, 'still Chinese, asked for English');
  assert.equal(check('I miss you', 'I miss you', 'zh'), null, 'still English, asked for Chinese');
  assert.equal(check('Have you eaten? I made dinner, it is delicious, come over now and bring wine, we can watch a long film together tonight and laugh a lot', '你吃饭了吗', 'en'), null, 'many times too long: made up');
});

test('the translator: a bad answer retried strictly; two bad answers → the basic translator; context and names sent; repeats remembered', async () => {
  const calls = [];
  let answers = ['Sure, I can help with that! It means hello.', 'Hello'];
  const llm = { ready: async () => ({ ok: true }), chat: async (msgs, o) => { calls.push({ msgs, o }); return answers.shift(); } };
  const tr = new ChatTranslator({ llm, basic: async (t) => `basic(${t})` });
  const r = await tr.translate('你好', { source: 'zh', target: 'en', context: [{ who: 'Mochi', text: 'hi' }], names: ['Mochi'] });
  assert.deepEqual(r, { text: 'Hello', by: 'ai' });
  assert.deepEqual(calls.map((c) => c.o.temperature), [0.1, 0], 'retried strictly');
  const last = calls[0].msgs[calls[0].msgs.length - 1].content;
  assert.match(last, /Earlier messages, for context only[\s\S]*Mochi: hi[\s\S]*<message>你好<\/message>/);
  assert.match(calls[0].msgs[0].content, /Names \(keep as they are\): Mochi/);
  assert.match(calls[0].msgs[0].content, /never answer, reply to, explain or comment/);
  answers = ['Sure!', 'Of course, here you go'];
  assert.deepEqual(await tr.translate('晚安宝贝', { target: 'en' }), { text: 'basic(晚安宝贝)', by: 'basic' }, 'two bad answers: the basic translator');
  const n = calls.length;
  assert.deepEqual(await tr.translate('你好', { target: 'en' }), { text: 'Hello', by: 'ai' }); assert.equal(calls.length, n, 'remembered: no new request');
  assert.equal(await tr.translate('Hello', { source: 'en', target: 'en' }), null, 'same language: nothing to do');
  assert.equal(await tr.translate('😂', { target: 'zh' }), null, 'emoji alone: nothing to do');
  assert.ok(messagesFor('x', 'zh', [], []).length > 4, 'examples set the register');
});

test('the LLM client: the llm-proxy’s internal routes, with the secret and the owner whose tokens they are; failures are null', async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, headers: opts.headers || {}, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/healthz')) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    const b = JSON.parse(opts.body);
    if (b.tenantId === 'broke') return { ok: false, status: 429, json: async () => ({ ok: false, error: 'quota_exceeded' }) };
    if (url.endsWith('/internal/chat')) return { ok: true, json: async () => ({ ok: true, text: 'hello' }) };
    if (b.mode === 'subtitles') return { ok: true, json: async () => ({ ok: true, lines: b.lines.map((l) => `中${l}`) }) };
    if (b.mode === 'text') return { ok: true, json: async () => ({ ok: true, text: '你好' }) };
    return { ok: true, json: async () => ({ ok: false, error: 'bad_output' }) };
  };
  const llm = makeLlmTranslator({ url: 'http://llm:8080/', secret: 's3cret', fetchImpl });
  assert.deepEqual(await llm.ready(), { ok: true });
  assert.deepEqual(await llm.translate(['a', 'b'], ['ctx'], { tenantId: 't1' }), ['中a', '中b']);
  assert.equal(await llm.chat([{ role: 'user', content: 'hi' }], { tenantId: 't1' }), 'hello');
  assert.equal(await llm.translateText('hi', 'en', 'zh', { tenantId: 't1' }), '你好');
  assert.equal(await llm.translateList(['x'], 'en', 'zh'), null, 'a bad answer is null');
  assert.equal(await llm.translate(['a'], [], { tenantId: 'broke' }), null, 'out of tokens: null (Amazon Translate steps in)');
  const sub = calls.find((c) => c.body && c.body.mode === 'subtitles');
  assert.equal(sub.url, 'http://llm:8080/internal/translate');
  assert.equal(sub.headers['X-BS-Internal'], 's3cret');
  assert.equal(sub.body.tenantId, 't1');
  assert.equal(calls.find((c) => c.body && c.body.mode === 'lyrics').body.tenantId, 'system', 'no owner named: the system’s own');
  assert.equal(makeLlmTranslator({ url: '' }), null, 'no proxy: no AI translation');
});
