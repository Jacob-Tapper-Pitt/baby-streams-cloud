// Every script compiles (D-204): the server's modules are loaded by their tests, but
// the pages' scripts weren't until a browser suite opened them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const ROOT = path.join(__dirname, '..');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'data', 'videos', '.git', 'vendor'].includes(e.name)) continue; // vendor: third-party ES modules, shipped as they are
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
test('every script compiles: the server’s and the pages’', () => {
  const files = [...walk(path.join(ROOT, 'lib')), ...walk(path.join(ROOT, 'public')), path.join(ROOT, 'server.js')];
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    // CommonJS modules as functions (their top-level return/require are legal there).
    try { new vm.Script(f.includes(`${path.sep}public${path.sep}`) ? src : `(function (exports, require, module, __filename, __dirname) {${src}\n})`, { filename: f }); }
    catch (err) { bad.push(`${path.relative(ROOT, f)}: ${err.message}`); }
  }
  assert.ok(files.length > 60, `${files.length} scripts`);
  assert.deepEqual(bad, []);
});
