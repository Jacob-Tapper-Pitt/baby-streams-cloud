// public/js/qr.js — a small, self-contained QR code encoder (ISO/IEC 18004):
// byte mode, error-correction levels L/M/Q/H, versions 1–40, mask chosen by
// the standard penalty rules. No CDN (it must work in China) and no
// dependency. Verified by decoding with OpenCV in tests/qr.test.js.
//
//   QR.encode(text, { ecl: 'M' }) → { size, get(x, y) → boolean }
//   QR.toSvg(text, { ecl, margin, dark, light }) → '<svg …>'

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QR = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ECL = { L: 0, M: 1, Q: 2, H: 3 };
  var FORMAT_BITS = [1, 0, 3, 2]; // L, M, Q, H as written in the format field
  var ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  ];
  var NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  ];

  function rawDataModules(ver) {
    var r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) { var n = Math.floor(ver / 7) + 2; r -= (25 * n - 10) * n - 55; if (ver >= 7) r -= 36; }
    return r;
  }
  function dataCodewords(ver, ecl) { return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * NUM_BLOCKS[ecl][ver]; }

  // GF(2^8) with the QR polynomial 0x11D.
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function rsDivisor(degree) {
    var r = [];
    for (var i = 0; i < degree - 1; i++) r.push(0);
    r.push(1);
    var root = 1;
    for (i = 0; i < degree; i++) {
      for (var j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, divisor) {
    var r = divisor.map(function () { return 0; });
    for (var k = 0; k < data.length; k++) {
      var factor = data[k] ^ r.shift();
      r.push(0);
      for (var i = 0; i < divisor.length; i++) r[i] ^= gfMul(divisor[i], factor);
    }
    return r;
  }

  function utf8(text) {
    var out = [];
    var s = unescape(encodeURIComponent(String(text)));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function encode(text, opts) {
    opts = opts || {};
    var ecl = ECL[opts.ecl || 'M'];
    var bytes = utf8(text);
    var ver;
    var bits;
    for (ver = 1; ver <= 40; ver++) {
      var countBits = ver <= 9 ? 8 : 16;
      if (4 + countBits + bytes.length * 8 <= dataCodewords(ver, ecl) * 8) break;
    }
    if (ver > 40) throw new Error('Text too long for a QR code');
    // Raise the error correction if it fits in the same version (more robust for free).
    for (var e = 3; e > ecl; e--) {
      if (4 + (ver <= 9 ? 8 : 16) + bytes.length * 8 <= dataCodewords(ver, e) * 8) { ecl = e; break; }
    }
    // Data bits: mode (byte = 0100), count, bytes, terminator, padding.
    bits = [];
    var push = function (val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(4, 4);
    push(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(function (b) { push(b, 8); });
    var capacity = dataCodewords(ver, ecl) * 8;
    push(0, Math.min(4, capacity - bits.length));
    push(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }

    // Split into blocks, add Reed–Solomon codes, interleave.
    var numBlocks = NUM_BLOCKS[ecl][ver];
    var eccLen = ECC_PER_BLOCK[ecl][ver];
    var raw = Math.floor(rawDataModules(ver) / 8);
    var numShort = numBlocks - raw % numBlocks;
    var shortLen = Math.floor(raw / numBlocks);
    var div = rsDivisor(eccLen);
    var blocks = [];
    for (var bi = 0, k = 0; bi < numBlocks; bi++) {
      var dat = data.slice(k, k + shortLen - eccLen + (bi < numShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (bi < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var codewords = [];
    for (i = 0; i < blocks[0].length; i++) {
      for (j = 0; j < blocks.length; j++) if (i !== shortLen - eccLen || j >= numShort) codewords.push(blocks[j][i]);
    }

    // The symbol.
    var size = ver * 4 + 17;
    var mod = [];
    var fn = [];
    for (var y = 0; y < size; y++) { mod.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    var setF = function (x, yy, dark) { mod[yy][x] = dark; fn[yy][x] = true; };
    for (i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
    var finder = function (cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)); var xx = cx + dx; var yy = cy + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    var align = [];
    if (ver > 1) {
      var n = Math.floor(ver / 7) + 2;
      var step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
      align = [6];
      for (var pos = size - 7; align.length < n; pos -= step) align.splice(1, 0, pos);
    }
    for (i = 0; i < align.length; i++) for (j = 0; j < align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++) setF(align[i] + ax, align[j] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
    }
    var drawFormat = function (mask) {
      var d = (FORMAT_BITS[ecl] << 3) | mask;
      var rem = d;
      for (var q = 0; q < 10; q++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var fb = ((d << 10) | rem) ^ 0x5412;
      var bit = function (p) { return ((fb >>> p) & 1) !== 0; };
      for (var p = 0; p <= 5; p++) setF(8, p, bit(p));
      setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
      for (p = 9; p < 15; p++) setF(14 - p, 8, bit(p));
      for (p = 0; p < 8; p++) setF(size - 1 - p, 8, bit(p));
      for (p = 8; p < 15; p++) setF(8, size - 15 + p, bit(p));
      setF(8, size - 8, true);
    };
    drawFormat(0); // reserves the area; rewritten with the chosen mask
    if (ver >= 7) {
      var rv = ver;
      for (i = 0; i < 12; i++) rv = (rv << 1) ^ ((rv >>> 11) * 0x1f25);
      var vb = (ver << 12) | rv;
      for (i = 0; i < 18; i++) {
        var on = ((vb >>> i) & 1) !== 0; var a = size - 11 + (i % 3); var c = Math.floor(i / 3);
        setF(a, c, on); setF(c, a, on);
      }
    }
    // Codewords, in the standard zigzag.
    var bitIdx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var yy2 = upward ? size - 1 - vert : vert;
          if (!fn[yy2][x] && bitIdx < codewords.length * 8) {
            mod[yy2][x] = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
        }
      }
    }
    var maskFn = [
      function (x, y) { return (x + y) % 2 === 0; },
      function (x, y) { return y % 2 === 0; },
      function (x) { return x % 3 === 0; },
      function (x, y) { return (x + y) % 3 === 0; },
      function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
      function (x, y) { return (x * y) % 2 + (x * y) % 3 === 0; },
      function (x, y) { return ((x * y) % 2 + (x * y) % 3) % 2 === 0; },
      function (x, y) { return ((x + y) % 2 + (x * y) % 3) % 2 === 0; },
    ];
    var applyMask = function (m) {
      for (var yy = 0; yy < size; yy++) for (var xx = 0; xx < size; xx++) if (!fn[yy][xx] && maskFn[m](xx, yy)) mod[yy][xx] = !mod[yy][xx];
    };
    // Penalty (rules 1, 2 and 4 of the standard), to pick the cleanest mask.
    var penalty = function () {
      var p = 0;
      var dark = 0;
      for (var yy = 0; yy < size; yy++) {
        for (var dir = 0; dir < 2; dir++) {
          var run = 1;
          for (var xx = 1; xx < size; xx++) {
            var cur = dir ? mod[xx][yy] : mod[yy][xx];
            var prev = dir ? mod[xx - 1][yy] : mod[yy][xx - 1];
            if (cur === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
          }
        }
        for (xx = 0; xx < size; xx++) {
          if (mod[yy][xx]) dark++;
          if (yy + 1 < size && xx + 1 < size) {
            var v = mod[yy][xx];
            if (v === mod[yy][xx + 1] && v === mod[yy + 1][xx] && v === mod[yy + 1][xx + 1]) p += 3;
          }
        }
      }
      // Rule 3: anything that looks like a finder (1:1:3:1:1 with 4 light
      // modules beside it) confuses scanners. Outside the symbol is light.
      var at = function (xx2, yy2, dir2) { var a = dir2 ? xx2 : yy2; var b = dir2 ? yy2 : xx2; return a >= 0 && b >= 0 && a < size && b < size && mod[a][b]; };
      var A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
      var B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
      for (var line = 0; line < size; line++) for (var d2 = 0; d2 < 2; d2++) for (var st = -4; st < size; st++) {
        var mA = true; var mB = true;
        for (var t = 0; t < 11 && (mA || mB); t++) {
          var v2 = at(line, st + t, d2) ? 1 : 0;
          if (v2 !== A[t]) mA = false;
          if (v2 !== B[t]) mB = false;
        }
        if (mA) p += 40;
        if (mB) p += 40;
      }
      var total = size * size;
      p += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
      return p;
    };
    var best = opts.mask != null ? opts.mask : -1;
    var bestP = Infinity;
    // Masks 0-2 make checkered or striped symbols that some scanners
    // misread (found by decoding: the same data read fine with masks 3-7).
    // Any mask is valid, so only 3-7 are considered.
    for (var m = 3; m < 8; m++) {
      if (opts.mask != null && m !== opts.mask) continue;
      applyMask(m); drawFormat(m);
      var pen = penalty();
      if (pen < bestP) { bestP = pen; best = m; }
      applyMask(m); // undo (masking is its own inverse)
    }
    applyMask(best);
    drawFormat(best);
    return { size: size, version: ver, ecl: 'LMQH'[ecl], mask: best, get: function (x, y) { return x >= 0 && y >= 0 && x < size && y < size && mod[y][x]; } };
  }

  function toSvg(text, opts) {
    opts = opts || {};
    var q = encode(text, opts);
    var margin = opts.margin == null ? 4 : opts.margin;
    var dim = q.size + margin * 2;
    var path = '';
    for (var y = 0; y < q.size; y++) for (var x = 0; x < q.size; x++) if (q.get(x, y)) path += 'M' + (x + margin) + ',' + (y + margin) + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" shape-rendering="crispEdges" role="img">'
      + '<rect width="100%" height="100%" fill="' + (opts.light || '#ffffff') + '"/>'
      + '<path d="' + path + '" fill="' + (opts.dark || '#000000') + '"/></svg>';
  }

  return { encode: encode, toSvg: toSvg };
}));
