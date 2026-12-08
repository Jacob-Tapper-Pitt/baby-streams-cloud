// Default audio and subtitles per person (D-100): the host prefers English,
// the guest Chinese — exactly as the host asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/js/lang-prefs');

const T = (...langs) => langs.map((lang, index) => ({ index, lang: L.normalize(lang), isDefault: index === 0 }));
const subs = (...langs) => langs.map((l, i) => ({ id: `s${i}`, language: l.split('-')[0], script: l.includes('Hant') ? 'Hant' : undefined }));
function pick(role, audio, subList) {
  const a = L.chooseAudio(audio, role);
  const chosen = audio.find((t) => t.index === a);
  const wish = L.subtitleWish(role, chosen ? chosen.lang : null, audio.length);
  return { audio: chosen ? chosen.lang : null, sub: L.chooseSubtitle(subList, wish) };
}

test('language codes from Jellyfin, HLS and titles', () => {
  assert.equal(L.normalize('eng'), 'en'); assert.equal(L.normalize('en-US'), 'en');
  assert.equal(L.normalize('chi'), 'zh'); assert.equal(L.normalize('zho'), 'zh'); assert.equal(L.normalize('cmn'), 'zh'); assert.equal(L.normalize('zh-Hans'), 'zh');
  assert.equal(L.normalize('', 'Mandarin - AAC - Stereo'), 'zh'); assert.equal(L.normalize('chi', 'Cantonese'), 'yue'); assert.equal(L.normalize('yue'), 'yue');
  assert.equal(L.normalize('jpn'), 'ja'); assert.equal(L.normalize(''), 'und');
});

test('guest: Chinese audio when there is one, and then no subtitles', () => {
  assert.deepEqual(pick('guest', T('eng', 'chi'), subs('en', 'zh')), { audio: 'zh', sub: null });
});
test('guest: no Chinese audio → English audio with Chinese subtitles (Simplified first)', () => {
  assert.deepEqual(pick('guest', T('jpn', 'eng'), subs('en', 'zh-Hant', 'zh')), { audio: 'en', sub: 's2' });
});
test('guest: no Chinese subtitles either → English subtitles', () => {
  assert.deepEqual(pick('guest', T('eng'), subs('en', 'fr')), { audio: 'en', sub: 's0' });
});
test('guest: Cantonese only counts after English (it isn’t Mandarin)', () => {
  assert.equal(pick('guest', T('yue', 'eng'), []).audio, 'en');
  assert.equal(pick('guest', T('yue', 'jpn'), []).audio, 'yue');
});
test('host: English audio, no subtitles', () => {
  assert.deepEqual(pick('host', T('chi', 'eng'), subs('en', 'zh')), { audio: 'en', sub: null });
});
test('host: several audio tracks, none English → English subtitles if any, else none', () => {
  assert.deepEqual(pick('host', T('jpn', 'chi'), subs('zh', 'en')), { audio: 'ja', sub: 's1' });
  assert.deepEqual(pick('host', T('jpn', 'chi'), subs('zh')), { audio: 'ja', sub: null });
});
test('host: a single audio track (most likely English) → no subtitles, whatever it’s labelled', () => {
  assert.deepEqual(pick('host', T('und'), subs('en')), { audio: 'und', sub: null });
  assert.deepEqual(pick('host', T('jpn'), subs('en')), { audio: 'ja', sub: null });
});
test('no audio information (links, prepared files): host none, guest Chinese then English', () => {
  assert.equal(L.chooseSubtitle(subs('en', 'zh'), L.subtitleWish('guest', null, 0)), 's1');
  assert.equal(L.chooseSubtitle(subs('en', 'zh'), L.subtitleWish('host', null, 0)), null);
});
