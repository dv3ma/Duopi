'use strict';

/**
 * Убирает белый фон вокруг скруглённой иконки: flood-fill от краёв
 * PNG съедает все светлые пиксели, дотянувшиеся от границы, пока не
 * упрётся в тёмный арт. Внутренние блики (белые, но изолированные
 * тёмным) не затрагиваются.
 *
 * Использование: node scripts/strip-white.js <png...>
 * или из кода:   require('./strip-white').stripWhite(path)
 */
const fs = require('fs');
const zlib = require('zlib');

function readPNG(p) {
  const b = fs.readFileSync(p);
  let off = 8, w, h, idat = [], bd, ct;
  while (off < b.length) {
    const len = b.readUInt32BE(off);
    const t = b.toString('ascii', off + 4, off + 8);
    const d = b.slice(off + 8, off + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bd = d[8]; ct = d[9]; }
    if (t === 'IDAT') idat.push(d);
    off += 12 + len;
  }
  if (bd !== 8 || (ct !== 6 && ct !== 2)) throw new Error(`неподдерживаемый PNG: bd=${bd} ct=${ct}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const ch = ct === 6 ? 4 : 3;
  const stride = w * ch + 1;
  const out = Buffer.alloc(h * w * ch);
  const paeth = (a, b, c) => {
    const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const f = raw[y * stride];
    for (let x = 0; x < w * ch; x++) {
      const v = raw[y * stride + 1 + x];
      const a = x >= ch ? out[y * w * ch + x - ch] : 0;
      const b2 = y > 0 ? out[(y - 1) * w * ch + x] : 0;
      const c = x >= ch && y > 0 ? out[(y - 1) * w * ch + x - ch] : 0;
      let r;
      if (f === 0) r = v;
      else if (f === 1) r = v + a;
      else if (f === 2) r = v + b2;
      else if (f === 3) r = v + ((a + b2) >> 1);
      else r = v + paeth(a, b2, c);
      out[y * w * ch + x] = r & 255;
    }
  }
  if (ch === 3) {
    const ex = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      ex[i * 4] = out[i * 3];
      ex[i * 4 + 1] = out[i * 3 + 1];
      ex[i * 4 + 2] = out[i * 3 + 2];
      ex[i * 4 + 3] = 255;
    }
    return { w, h, data: ex };
  }
  return { w, h, data: out };
}

function writePNG(p, im) {
  const { w, h, data } = im;
  const ch = 4;
  const stride = w * ch + 1;
  const raw = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    data.copy(raw, y * stride + 1, y * w * ch, (y + 1) * w * ch);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  fs.writeFileSync(
    p,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0)),
    ])
  );
}

const isLight = (r, g, b) => Math.min(r, g, b) >= 60;

/** Возвращает число пикселей, ставших прозрачными. */
function stripWhite(p) {
  const im = readPNG(p);
  const { w, h, data } = im;
  const fillable = (i) => {
    const a = data[i * 4 + 3];
    if (a < 8) return true;
    return isLight(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  };
  const seen = new Uint8Array(w * h);
  const queue = [];
  for (let x = 0; x < w; x++) queue.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) queue.push(y * w, y * w + w - 1);
  let eaten = 0;
  while (queue.length) {
    const i = queue.pop();
    if (seen[i]) continue;
    seen[i] = 1;
    if (!fillable(i)) continue;
    if (data[i * 4 + 3] !== 0) {
      data[i * 4 + 3] = 0;
      eaten++;
    }
    const x = i % w;
    const y = (i / w) | 0;
    if (x > 0) queue.push(i - 1);
    if (x < w - 1) queue.push(i + 1);
    if (y > 0) queue.push(i - w);
    if (y < h - 1) queue.push(i + w);
  }
  if (eaten) writePNG(p, im);
  return eaten;
}

module.exports = { stripWhite };

if (require.main === module) {
  for (const f of process.argv.slice(2)) {
    console.log(`${f}: убрано белого — ${stripWhite(f)}`);
  }
}
