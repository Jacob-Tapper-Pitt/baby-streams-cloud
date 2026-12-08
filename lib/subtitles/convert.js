// lib/subtitles/convert.js — Traditional → Simplified Chinese for subtitles
// (spec 9.10, D-108), with OpenCC's dictionaries (opencc-js, Taiwan/Hong
// Kong usage → Mainland: phrases as well as characters).
let converter = null;
function load() {
  if (converter !== null) return converter;
  try {
    const OpenCC = require('opencc-js');
    converter = OpenCC.Converter({ from: 'hk', to: 'cn' });
  } catch { converter = false; } // not installed: the feature is simply off
  return converter;
}
function available() { return !!load(); }
function toSimplified(text) { const c = load(); return c ? c(String(text)) : null; }
module.exports = { available, toSimplified, _set(c) { converter = c; } };
