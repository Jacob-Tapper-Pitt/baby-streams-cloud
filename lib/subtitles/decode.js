// lib/subtitles/decode.js — turn subtitle file bytes into text (spec 9.4).
//
// Many Chinese subtitle files aren't UTF-8 but GBK/GB18030 (Simplified) or
// Big5 (Traditional). Decoding with the wrong one doesn't fail — it yields
// valid but unusual characters — so each candidate is scored by how much of
// the result is common text. Node's built-in TextDecoder (full ICU) handles
// all of these encodings; no extra package is needed.

// ~300 of the most frequent Chinese characters, in both scripts.
const COMMON_SIMPLIFIED = '的一是不了人我在有他这为之大来以个中上们到说国和地也子时道出而要于就下得可你年生自会那后能对着事其里所去行过家十用发天如然作方成者多日都三小军二无同么经法当起与好看学进种将还分此心前面又定见只主没公从知现己实已们点所把开没长再意吧呢吗啊哦嗯怎什样谁真想走回听觉得让给叫找问别啦妈爸哥姐弟妹朋友爱喜欢谢对不起没有关系知道现在今天明天晚上东西时候一起这里那里我们你们他们她们';
const COMMON_TRADITIONAL = '的一是不了人我在有他這為之大來以個中上們到說國和地也子時道出而要於就下得可你年生自會那後能對著事其裡所去行過家十用發天如然作方成者多日都三小軍二無同麼經法當起與好看學進種將還分此心前面又定見只主沒公從知現己實已們點所把開沒長再意吧呢嗎啊哦嗯怎什樣誰真想走回聽覺得讓給叫找問別啦媽爸哥姐弟妹朋友愛喜歡謝對不起沒有關係知道現在今天明天晚上東西時候一起這裡那裡我們你們他們她們';
const COMMON = new Set([...COMMON_SIMPLIFIED, ...COMMON_TRADITIONAL]);
const COMMON_KANA = new Set([...'のはにをがでとしたですますいるこれそれあるなかっ']);

const CANDIDATES = ['gb18030', 'big5', 'shift_jis', 'euc-kr', 'windows-1252'];

function score(text) {
  let common = 0;
  let cjk = 0;
  let bad = 0;
  let latin = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (ch === '\uFFFD') bad++;
    else if (COMMON.has(ch) || COMMON_KANA.has(ch)) { common++; cjk++; }
    else if ((code >= 0x3400 && code <= 0x9fff) || (code >= 0x3040 && code <= 0x30ff) || (code >= 0xac00 && code <= 0xd7af)) cjk++;
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) latin++;
    else if (code >= 0xe000 && code <= 0xf8ff) bad += 2; // private-use: a sure sign of the wrong decoder
  }
  // Mostly common characters, few replacements. Latin-only text decodes the
  // same everywhere, so it's a tie that windows-1252 wins harmlessly.
  return (cjk ? common / cjk : 0) * 100 + Math.min(latin, 50) * 0.01 - bad * 5;
}

function decode(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8' };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' };
  // UTF-16 without a byte-order mark: every other byte of ASCII is zero.
  const sample = buf.subarray(0, 2000);
  let zeroOdd = 0, zeroEven = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] === 0) (i % 2 ? zeroOdd++ : zeroEven++);
  if (zeroOdd > sample.length * 0.3) return { text: new TextDecoder('utf-16le').decode(buf), encoding: 'utf-16le' };
  if (zeroEven > sample.length * 0.3) return { text: new TextDecoder('utf-16be').decode(buf), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch { /* not UTF-8; try the legacy encodings */ }
  let best = null;
  for (const enc of CANDIDATES) {
    const text = new TextDecoder(enc).decode(buf);
    const s = score(text);
    if (!best || s > best.score) best = { text, encoding: enc, score: s };
  }
  return { text: best.text, encoding: best.encoding };
}

module.exports = { decode, score };
