// Pinyin for Chinese lyrics (D-185).
const test = require('node:test');
const assert = require('node:assert/strict');
const { toPinyin } = require('../lib/pinyin');

test('pinyin: characters, everyday words read otherwise, and the 一 and 不 tone changes', () => {
  assert.equal(toPinyin('故事的小黄花'), 'gù shì de xiǎo huáng huā');
  assert.equal(toPinyin('我们一起长大'), 'wǒ men yì qǐ zhǎng dà', '一 before a 3rd tone: yì; 长大: zhǎng');
  assert.equal(toPinyin('天长地久'), 'tiān cháng dì jiǔ', 'but 长 is cháng here');
  assert.equal(toPinyin('不要说再见'), 'bú yào shuō zài jiàn', '不 before a 4th tone: bú');
  assert.equal(toPinyin('你不懂'), 'nǐ bù dǒng', 'otherwise bù');
  assert.equal(toPinyin('一个人'), 'yí gè rén');
  assert.equal(toPinyin('第一次'), 'dì yī cì', 'counting: yī');
  assert.equal(toPinyin('一月一日'), 'yī yuè yī rì', 'dates: yī');
  assert.equal(toPinyin('重新开始'), 'chóng xīn kāi shǐ');
  assert.equal(toPinyin('I love 你，baby'), 'I love nǐ baby', 'Latin words kept; punctuation a gap');
});
