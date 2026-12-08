// Learn (D-201): FSRS, the dictionary, the learners' decks and sessions.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/learn/fsrs');
const { Cedict, marks } = require('../lib/learn/cedict');
const { Learn } = require('../lib/learn/store');
const DAY = 86400000;

test('FSRS: intervals grow with Good; Easy longer, Hard shorter; Again back in ten minutes, a lapse', () => {
  let c = {}; let now = 0; const gaps = [];
  for (let i = 0; i < 5; i++) { c = F.review(c, 3, now); gaps.push((c.due - now) / DAY); now = c.due; }
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] >= gaps[i - 1], `growing: ${gaps}`);
  assert.ok(gaps[4] > 30, `after five Goods, over a month (${gaps[4]})`);
  const base = F.review(F.review({}, 3, 0), 3, 3 * DAY);
  const hard = F.review(F.review({}, 3, 0), 2, 3 * DAY); const easy = F.review(F.review({}, 3, 0), 4, 3 * DAY);
  assert.ok(hard.due < base.due && base.due < easy.due, 'Hard < Good < Easy');
  const again = F.review(base, 1, base.due);
  assert.equal(again.due - base.due, 10 * 60000); assert.equal(again.lapses, 1); assert.equal(again.state, 'learning');
  assert.ok(again.s < base.s, 'forgotten: less stable');
  assert.ok(F.retrievability(base, base.last) > 0.99 && F.retrievability(base, base.due) < 0.91, 'retrievability falls to about 90 % by the due date');
});

const DICT = ['你好 你好 [ni3 hao3] /hello/hi/', '吃飯 吃饭 [chi1 fan4] /to eat a meal/', '吃 吃 [chi1] /to eat/', '飯 饭 [fan4] /cooked rice/', '火鍋 火锅 [huo3 guo1] /hotpot/', '綠色 绿色 [lu:4 se4] /green/', '謝謝 谢谢 [xie4 xie5] /to thank/thanks/'].join('\n'); // traditional first, as CC-CEDICT
test('the dictionary: CC-CEDICT read; the longest match first; tone marks; English back to Chinese; fetched once', async () => {
  let fetched = 0;
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cedict-'));
  const d = new Cedict({ dir, url: 'http://x/c.txt.gz', fetchImpl: async () => { fetched++; return { ok: true, arrayBuffer: async () => require('zlib').gzipSync(DICT) }; }, log: { warn() {} } });
  assert.equal(await d.load(), true);
  assert.deepEqual(d.segment('我们吃饭吧，吃火锅！'), ['吃饭', '吃', '火锅'], 'the longest match (吃饭, not 吃 + 饭)');
  assert.equal(d.lookup('绿色').py, 'lǜ sè'); assert.equal(d.lookup('谢谢').py, 'xiè xie'); assert.equal(d.lookup('火鍋').simp, '火锅', 'traditional too');
  assert.equal(d.reverse('hotpot').simp, '火锅'); assert.equal(d.reverse('eat').simp, '吃');
  const d2 = new Cedict({ dir, fetchImpl: async () => { fetched++; throw new Error('no network'); } });
  assert.equal(await d2.load(), true); assert.equal(fetched, 1, 'kept on disk: fetched once');
  assert.equal(marks('nu:3 er2'), 'nǚ ér');
});

function kv() { const m = new Map(); return { _get: (k, d) => (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : d), _set: (k, v) => m.set(k, JSON.parse(JSON.stringify(v))) }; }
test('a learner’s session: the course’s first words, their own accepted words first; choices with the right one and three others; typed pinyin without tones counts; due ones come back', () => {
  let now = Date.UTC(2026, 9, 28, 12); const L = new Learn({ store: kv(), now: () => now });
  L.setLearner('R', 'host', { target: 'zh', perDay: 5 });
  assert.equal(L.suggest('R', 'host', [{ w: '火锅', r: 'huǒ guō', m: 'hotpot', lang: 'zh', src: 'chat' }, { w: 'pizza', m: '披萨', lang: 'en' }]), 1, 'only words in the language they learn');
  const sug = L.suggestions('R', 'host'); assert.equal(sug[0].w, '火锅');
  assert.equal(L.suggest('R', 'host', [{ w: '火锅', m: 'hotpot', lang: 'zh' }]), 0, 'not twice');
  L.decide('R', 'host', sug[0].id, true);
  let s = L.session('R', 'host');
  assert.equal(s.cards.length, 5, 'five new a day'); assert.equal(s.cards[0].w, '火锅', 'their own word first');
  assert.deepEqual(s.cards.slice(1).map((c) => c.w), ['你好', '谢谢', '不客气', '对不起'], 'then the course, in order');
  for (const c of s.cards) { assert.equal(c.kind, 'recognise'); assert.equal(c.choices.length, 4); assert.ok(c.choices.includes(c.m)); assert.equal(new Set(c.choices).size, 4); }
  assert.equal(L.check({ w: '你好', r: 'nǐ hǎo' }, 'ni hao'), true); assert.equal(L.check({ w: '你好', r: 'nǐ hǎo' }, '你好'), true); assert.equal(L.check({ w: '你好', r: 'nǐ hǎo' }, 'ni ma'), false);
  for (const c of s.cards) L.review('R', 'host', c.id, c.w === '谢谢' ? 1 : 3);
  assert.equal(L.session('R', 'host').cards.length, 0, 'done for today (and nothing new left today)');
  now += 11 * 60000; s = L.session('R', 'host');
  assert.deepEqual(s.cards.map((c) => c.w), ['谢谢'], 'the forgotten one, ten minutes on');
  now += 4 * DAY; s = L.session('R', 'host');
  assert.ok(s.cards.filter((c) => !c.isNew).length >= 4, 'days later: the reviews due'); assert.ok(s.cards.some((c) => c.isNew), 'and new ones');
  assert.equal(L.stats('R', 'host').streak, 0, 'four days without a session: no streak');
  for (const c of s.cards) L.review('R', 'host', c.id, 3);
  const st = L.stats('R', 'host');
  assert.ok(st.learning >= 5); assert.equal(st.due, 0); assert.equal(st.streak, 1, 'a session today: one'); assert.equal(st.target, 'zh');
});

test('Learn’s voice: Polly’s neural voice, each phrase made once and kept in S3; nothing for other languages or a failure', async () => {
  const { Voice } = require('../lib/learn/tts');
  const { BlobStore } = require('../lib/store/blobs');
  const blobs = new BlobStore(); let calls = 0; let fail = false;
  const polly = { speak: async (text, lang) => { calls++; if (fail) throw Object.assign(new Error('throttled'), { name: 'ThrottlingException' }); return Buffer.from(`mp3:${lang}:${text}`); } };
  const v = new Voice({ polly, blobs, log: { warn() {} } });
  const [a, b] = await Promise.all([v.say('  你好  ', 'zh'), v.say('你好', 'zh')]);
  assert.equal(String(a), 'mp3:zh:你好'); assert.equal(String(b), 'mp3:zh:你好'); assert.equal(calls, 1, 'made once');
  assert.equal(String(await v.say('你好', 'zh')), 'mp3:zh:你好'); assert.equal(calls, 1, 'then read back from S3');
  assert.ok(await blobs.get(v.key('你好', 'zh')));
  assert.equal(await v.say('', 'zh'), null); assert.equal(await v.say('hi', 'fr'), null); assert.equal(await v.say('x'.repeat(201), 'en'), null);
  fail = true;
  assert.equal(await v.say('broken', 'en'), null, 'a failure: none (the page uses the device’s voice)');
  assert.match(v.status().failed, /ThrottlingException/);
});
test('a spoken answer: Chinese by its characters or its toneless pinyin (a homophone said right is right), close if a sound off; English likewise; speaking cards only when speech is there, the kinds taking turns', () => {
  const { compareSpoken, Learn: L } = require('../lib/learn/store');
  const { toPinyin } = require('../lib/pinyin');
  const nh = { w: '你好', r: 'nǐ hǎo' };
  assert.equal(compareSpoken(nh, '你好！', 'zh', toPinyin).right, true);
  assert.equal(compareSpoken(nh, '拟好', 'zh', toPinyin).right, true, 'other characters, the same sounds');
  assert.equal(compareSpoken({ w: '谢谢', r: 'xiè xie' }, '写写', 'zh', toPinyin).right, true, 'only the tones differ: right here (tones are the next step’s, L3)');
  const near = compareSpoken(nh, '李好', 'zh', toPinyin); assert.equal(near.right, false); assert.equal(near.close, true, 'lǐ hǎo for nǐ hǎo: a sound off, close');
  assert.equal(compareSpoken(nh, '再见', 'zh', toPinyin).close, false);
  assert.equal(compareSpoken({ w: 'beautiful' }, 'Beautiful!', 'en').right, true);
  assert.equal(compareSpoken({ w: 'beautiful' }, 'beatiful', 'en').close, true, 'a letter missing: close');
  assert.equal(compareSpoken({ w: 'cat' }, 'dog', 'en').close, false);
  const at = (reps, speak = true) => L.kindOf({ state: 'review', s: 30, reps }, { speak });
  assert.equal(L.kindOf({ state: 'new' }), 'recognise'); assert.equal(L.kindOf({ state: 'learning', s: 1, reps: 3 }, { speak: true }), 'recognise', 'just forgotten: recognise it again');
  assert.deepEqual([1, 2, 3, 4, 5].map((r) => at(r)), ['listen', 'recall', 'speak', 'type', 'listen'], 'a ladder by review, whatever its stability: saying it on the third');
  assert.ok([1, 2, 3, 4, 5, 6].every((r) => at(r, false) !== 'speak'), 'no speaking without speech');
});

test('L4: a word a day for each other (one a day; a streak of days both sent); progress by week (known carried, reviews, tones, swaps); tone scores checked', () => {
  let now = Date.UTC(2026, 9, 26, 12); // a Monday
  const L = new Learn({ store: kv(), now: () => now });
  L.setLearner('R', 'host', { target: 'zh', perDay: 5 }); L.setLearner('R', 'guest', { target: 'en', perDay: 5 });
  const day = () => new Date(now).toISOString().slice(0, 10);
  assert.equal(L.gift('R', 'host', { w: 'hug', m: '拥抱' }, day()).ok, true);
  assert.equal(L.gift('R', 'host', { w: 'kiss', m: '吻' }, day()).error, 'sent_today', 'one a day');
  assert.equal(L.gifts('R', 'host', day()).streak, 0, 'only one of them: no streak yet');
  L.gift('R', 'guest', { w: '抱抱', m: 'hug' }, day());
  let g = L.gifts('R', 'host', day()); assert.equal(g.streak, 1); assert.equal(g.received.w, '抱抱'); assert.equal(g.sent.w, 'hug');
  now += 86400000; assert.equal(L.gifts('R', 'host', day()).streak, 1, 'the next morning: still one (today not sent yet)');
  L.gift('R', 'host', { w: 'a', m: 'b' }, day()); L.gift('R', 'guest', { w: 'c', m: 'd' }, day());
  assert.equal(L.gifts('R', 'guest', day()).streak, 2);
  now += 3 * 86400000; assert.equal(L.gifts('R', 'guest', day()).streak, 0, 'days missed: broken');
  // Weeks.
  now = Date.UTC(2026, 9, 5, 12);
  const s1 = L.session('R', 'host'); for (const c of s1.cards) L.review('R', 'host', c.id, 3);
  assert.equal(L.recordTones('R', 'host', 8, 10), true); assert.equal(L.recordTones('R', 'host', 11, 10), false, 'more right than asked: refused');
  L.recordSwap('R', 'host', 20);
  now = Date.UTC(2026, 9, 26, 12);
  const w = L.weeks('R', 'host');
  assert.equal(w.length, 8); assert.equal(w[7].week, '2026-10-26', 'this week, from its Monday');
  const wk = w.find((x) => x.week === '2026-10-05');
  assert.equal(wk.reviews, 5); assert.equal(wk.known, 5); assert.equal(wk.tones, 80); assert.equal(wk.swap, 20);
  assert.equal(w[7].known, 5, 'known carried to the weeks after'); assert.equal(w[7].reviews, 0);
  assert.equal(w[0].known, 0, 'before: none');
});
