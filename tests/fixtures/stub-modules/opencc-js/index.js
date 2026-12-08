// Test stand-in for opencc-js (the real one is installed in the image):
// same API, a few characters' worth of table.
const T = { 漢: '汉', 語: '语', 這: '这', 個: '个', 電: '电', 影: '影', 們: '们', 說: '说', 話: '话', 嗎: '吗', 後: '后', 來: '来' };
module.exports = { Converter: () => (s) => Array.from(String(s)).map((c) => T[c] || c).join('') };
