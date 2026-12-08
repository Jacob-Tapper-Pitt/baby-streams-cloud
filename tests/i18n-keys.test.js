// Every wording key the pages use exists in English and in Chinese (D-184):
// twice, a key added with a stale anchor went in nowhere and the page showed
// its raw name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('every t(‘…’) key the pages use is in both languages', () => {
  global.window = { navigator: { language: 'en' } }; global.navigator = { language: 'en' }; global.document = { documentElement: {}, querySelectorAll: () => [] }; global.localStorage = { getItem: () => null, setItem() {} };
  const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/i18n.js'), 'utf8');
  const blocks = {};
  for (const lang of ['en', 'zh']) {
    const m = new RegExp(`\\n    ${lang}: \\{([\\s\\S]*?)\\n    \\},`).exec(src);
    assert.ok(m, `the ${lang} wording`);
    blocks[lang] = m[1];
    assert.ok(m[1].length > 20000, `the whole ${lang} wording was read (${m[1].length} characters)`);
  }
  const dir = path.join(__dirname, '..', 'public/js');
  const missing = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'i18n.js')) {
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    // t('key') or t(`key`), not createElement('…') and the like.
    for (const m of code.matchAll(/(?<![\w.$])t\(\s*['"]([A-Za-z][\w]*)['"]/g)) {
      for (const lang of ['en', 'zh']) if (!new RegExp(`(^|[\\s,{])${m[1]}\\s*:`).test(blocks[lang])) missing.push(`${f}: ${m[1]} (${lang})`);
    }
  }
  assert.deepEqual([...new Set(missing)], [], 'keys used but not in the wording');
});
