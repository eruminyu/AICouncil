import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve('build');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Pure-JS CRC32 for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded rectangle centered at (0,0) with half-size (bx,by) and radius r
function sdRoundBox(x, y, bx, by, r) {
  const qx = Math.abs(x) - bx + r;
  const qy = Math.abs(y) - by + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function blendPixel(buf, idx, r, g, b, a) {
  const alpha = clamp(a);
  if (alpha <= 0) return;
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = Math.round(Math.min(255, alpha * 255 + buf[idx + 3] * inv));
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 2.0 / size;

  // 3 Council nodes forming a clean triangle (Claude purple, AGY cyan-blue, Codex green)
  const nodes = [
    { x: 0.0, y: -0.34, color: [88, 166, 255] }, // Top: AGY Blue
    { x: -0.33, y: 0.25, color: [163, 113, 247] }, // Bottom-Left: Claude Purple
    { x: 0.33, y: 0.25, color: [63, 185, 80] }, // Bottom-Right: Codex Green
  ];

  for (let py = 0; py < size; py++) {
    const ny = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const nx = ((px + 0.5) / size) * 2 - 1;
      const idx = (py * size + px) * 4;

      // Outer rounded squircle background
      const dBox = sdRoundBox(nx, ny, 0.88, 0.88, 0.24);
      const boxAlpha = 1 - smoothstep(-aa, aa, dBox);
      if (boxAlpha <= 0) continue;

      const gradT = clamp((nx + ny + 1.6) / 3.2);
      const bgR = mix(15, 22, gradT);
      const bgG = mix(22, 30, gradT);
      const bgB = mix(36, 48, gradT);
      blendPixel(rgba, idx, bgR, bgG, bgB, boxAlpha);

      // Subtle inner border ring
      const dBorder = Math.abs(sdRoundBox(nx, ny, 0.82, 0.82, 0.20)) - 0.018;
      const borderAlpha = (1 - smoothstep(-aa, aa, dBorder)) * 0.42 * boxAlpha;
      blendPixel(rgba, idx, 88, 166, 255, borderAlpha);

      // Connecting relay triangle edges
      const pairs = [
        [nodes[0], nodes[1]],
        [nodes[1], nodes[2]],
        [nodes[2], nodes[0]],
      ];
      for (const [a, b] of pairs) {
        const dSeg = sdSegment(nx, ny, a.x, a.y, b.x, b.y) - 0.042;
        const segAlpha = (1 - smoothstep(-aa, aa, dSeg)) * 0.88 * boxAlpha;
        if (segAlpha > 0) {
          blendPixel(rgba, idx, 148, 194, 255, segAlpha);
        }
      }

      // Center core hub
      const dHub = Math.hypot(nx, ny - 0.04) - 0.13;
      const hubAlpha = (1 - smoothstep(-aa, aa, dHub)) * boxAlpha;
      if (hubAlpha > 0) {
        blendPixel(rgba, idx, 235, 245, 255, hubAlpha);
      }

      // 3 glowing AI agent nodes
      for (const node of nodes) {
        const dist = Math.hypot(nx - node.x, ny - node.y);
        // Soft glow
        const glow = Math.exp(-dist * dist * 16) * 0.42 * boxAlpha;
        blendPixel(rgba, idx, node.color[0], node.color[1], node.color[2], glow);
        // Crisp circle
        const dCirc = dist - 0.175;
        const cAlpha = (1 - smoothstep(-aa, aa, dCirc)) * boxAlpha;
        blendPixel(rgba, idx, node.color[0], node.color[1], node.color[2], cAlpha);
        // Inner bright dot
        const dDot = dist - 0.068;
        const dotAlpha = (1 - smoothstep(-aa, aa, dDot)) * 0.92 * boxAlpha;
        blendPixel(rgba, idx, 244, 248, 255, dotAlpha);
      }
    }
  }

  return encodePng(size, size, rgba);
}

// Pack multiple PNGs into a standard Windows ICO file (Vista+ PNG-in-ICO format)
function encodeIco(pngEntries) {
  const count = pngEntries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)]);
}

const sizes = [16, 32, 48, 64, 128, 256];
const entries = sizes.map((size) => ({ size, png: renderIcon(size) }));

const png256 = entries.find((e) => e.size === 256).png;
fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png256);
fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), encodeIco(entries));

console.log('Generated build/icon.png and build/icon.ico successfully.');
