// Draws the icons from shapes so the repository needs no design tool.
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      raw.set(pixel(x, y), y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A "J" hooking into a port dot, on a unit square. */
function inGlyph(u, v) {
  const stroke = 0.075;
  const stem = Math.abs(u - 0.64) <= stroke && v >= 0.18 && v <= 0.62;
  const cap = Math.hypot(u - 0.64, v - 0.18) <= stroke;
  const d = Math.hypot(u - 0.46, v - 0.62);
  const hook = v >= 0.62 && Math.abs(d - 0.18) <= stroke;
  const end = Math.hypot(u - 0.28, v - 0.62) <= stroke;
  const dot = Math.hypot(u - 0.29, v - 0.27) <= 0.115;
  return stem || cap || hook || end || dot;
}

/** Anti-aliased coverage of `test` over one pixel. */
function coverage(x, y, test) {
  let hits = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) hits += test(x + (i + 0.5) / 4, y + (j + 0.5) / 4) ? 1 : 0;
  }
  return hits / 16;
}

const tray = (size) =>
  png(size, (x, y) => {
    const a = coverage(x, y, (px, py) =>
      inGlyph((px / size - 0.5) * 0.92 + 0.5, (py / size - 0.5) * 0.92 + 0.5),
    );
    return [0, 0, 0, Math.round(a * 255)];
  });

const appIcon = (size) => {
  const inset = size * 0.098; // The margin macOS icons keep around their body.
  const body = size - inset * 2;
  const radius = body * 0.225;
  const inBody = (px, py) => {
    const dx = Math.max(Math.abs(px - size / 2) - (body / 2 - radius), 0);
    const dy = Math.max(Math.abs(py - size / 2) - (body / 2 - radius), 0);
    return Math.hypot(dx, dy) <= radius;
  };
  return png(size, (x, y) => {
    const a = coverage(x, y, inBody);
    const g = coverage(x, y, (px, py) => inGlyph((px - inset) / body, (py - inset) / body));
    const t = y / size;
    const base = [255 - 55 * t, 160 - 80 * t, 60 - 45 * t];
    return [...base.map((c) => Math.round(c + (255 - c) * g)), Math.round(a * 255)];
  });
};

mkdirSync('assets', { recursive: true });
mkdirSync('build', { recursive: true });
writeFileSync('assets/trayTemplate.png', tray(18));
writeFileSync('assets/trayTemplate@2x.png', tray(36));
writeFileSync('build/icon.png', appIcon(1024));
