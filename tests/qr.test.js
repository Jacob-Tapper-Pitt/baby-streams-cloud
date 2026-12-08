// The QR encoder, verified by decoding its output with OpenCV.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const QR = require('../public/js/qr');

const hasCv = spawnSync('python3', ['-c', 'import cv2']).status === 0;

// Renders to a PGM image (8 px per module, 4-module quiet zone) and decodes.
function decode(q, scale = 8) {
  const m = 4;
  const dim = (q.size + m * 2) * scale;
  const px = Buffer.alloc(dim * dim, 255);
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) {
    if (!q.get(x, y)) continue;
    for (let dy = 0; dy < scale; dy++) px.fill(0, ((y + m) * scale + dy) * dim + (x + m) * scale, ((y + m) * scale + dy) * dim + (x + m + 1) * scale);
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qr-')), 'q.pgm');
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`P5 ${dim} ${dim} 255\n`), px]));
  // WeChat's own QR engine (what the guest scans with) must read it; and
  // at least one of OpenCV's two other detectors as a second opinion.
  const py = [
    'import cv2,sys',
    'img=cv2.imread(sys.argv[1], cv2.IMREAD_GRAYSCALE)',
    'w,_=cv2.wechat_qrcode_WeChatQRCode().detectAndDecode(img)',
    'a=cv2.QRCodeDetector().detectAndDecode(img)[0]',
    'b=cv2.QRCodeDetectorAruco().detectAndDecode(img)[0]',
    'wechat=w[0] if len(w) else ""',
    'other=a or b',
    'sys.stdout.buffer.write((wechat if wechat==other or not other else "MISMATCH").encode("utf-8") if other else b"")',
  ].join('\n');
  const r = spawnSync('python3', ['-c', py, file]);
  return r.stdout.toString('utf8');
}

const guestLink = 'https://promised-accessible-tourist-heights.trycloudflare.com/player.html?room=7K4QXP&role=guest&token=Zx81kQp3V9mT2bLwYc0sJr5uHn6aGdEe';

test('round trips through a real decoder: short, a guest link, a long link, every level', { skip: !hasCv && 'no OpenCV' }, () => {
  for (const [text, ecl] of [['hi', 'M'], [guestLink, 'M'], [guestLink, 'L'], [guestLink, 'Q'], [guestLink, 'H'], [`${guestLink}&x=${'a'.repeat(300)}`, 'M']]) {
    const q = QR.encode(text, { ecl });
    assert.equal(decode(q), text, `version ${q.version} level ${q.ecl} mask ${q.mask}`);
  }
});

test('Chinese text survives (UTF-8)', { skip: !hasCv && 'no OpenCV' }, () => {
  const text = '点这个链接一起看电影 https://example.com/r';
  assert.equal(decode(QR.encode(text, { ecl: 'M' })), text);
});

test('the guest link fits a phone-friendly symbol; the SVG is self-contained', () => {
  const q = QR.encode(guestLink, { ecl: 'M' });
  assert.ok(q.version <= 8, `version ${q.version}`);
  const svg = QR.toSvg(guestLink);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(svg.replace(guestLink, '')), 'no external references');
  assert.throws(() => QR.encode('x'.repeat(3000)), /too long/);
});

test('a sweep of lengths and levels all decode with WeChat’s engine and OpenCV (at 8 px per module, as shown)', { skip: !hasCv && 'no OpenCV' }, () => {
  const bad = [];
  for (const ecl of ['L', 'M', 'Q', 'H']) for (let n = 10; n <= 300; n += 13) {
    const t = `https://x.trycloudflare.com/p?${'k7'.repeat(n).slice(0, n)}`;
    const q = QR.encode(t, { ecl });
    if (decode(q, 8) !== t) bad.push(`${ecl}${n}(v${q.version},m${q.mask})`);
  }
  assert.deepEqual(bad, []);
});
