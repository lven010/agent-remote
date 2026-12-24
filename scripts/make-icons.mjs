// 生成 PNG 图标（4x 超采样）：深色圆角底 + 绿色字符组合 >_A（纯线条）。
// 用法：npm run icons
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 512;
const K = 4; // 超采样倍率
const S = BASE * K;

const BG_TOP = [0x18, 0x22, 0x2c];
const BG_BOT = [0x0b, 0x11, 0x16];
const FG_FROM = [0x5c, 0xf0, 0xa0];
const FG_TO = [0x05, 0xa8, 0x51];

function sdRoundBox(px, py, cx, cy, halfX, halfY, radius) {
  const qx = Math.abs(px - cx) - (halfX - radius);
  const qy = Math.abs(py - cy) - (halfY - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.min(1, Math.max(0, ((px - x1) * dx + (py - y1) * dy) / lengthSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// 字符组合 >_A：> 小斜、下划线贴基线下方、A 宽约 0.82 字高（轮廓参考系统字体）
function inForeground(px, py) {
  const w = 12; // 笔画宽 24 的一半
  if (distToSegment(px, py, 81, 184, 154, 220) <= w) return true; // > 上半
  if (distToSegment(px, py, 154, 220, 81, 257) <= w) return true; // > 下半
  if (sdRoundBox(px, py, 241.5, 365, 43.5, 12, 8) <= 0) return true; // 下划线 87x24（与笔画同宽）
  if (distToSegment(px, py, 300, 300, 365.5, 140) <= w) return true; // A 左斜笔
  if (distToSegment(px, py, 365.5, 140, 431, 300) <= w) return true; // A 右斜笔
  if (distToSegment(px, py, 320, 252, 411, 252) <= w) return true; // A 横梁
  return false;
}

function fgGradient(px, py) {
  const t = Math.min(1, Math.max(0, ((px - 150) / 230 + (py - 140) / 250) / 2));
  return [
    Math.round(FG_FROM[0] * (1 - t) + FG_TO[0] * t),
    Math.round(FG_FROM[1] * (1 - t) + FG_TO[1] * t),
    Math.round(FG_FROM[2] * (1 - t) + FG_TO[2] * t)
  ];
}

function render() {
  const pixels = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y += 1) {
    const py = y / K;
    const rowT = y / (S - 1);
    for (let x = 0; x < S; x += 1) {
      const px = x / K;
      const offset = (y * S + x) * 4;
      if (sdRoundBox(px, py, 256, 256, 256, 256, 112) > 0) continue;

      let rgb = [
        Math.round(BG_TOP[0] * (1 - rowT) + BG_BOT[0] * rowT),
        Math.round(BG_TOP[1] * (1 - rowT) + BG_BOT[1] * rowT),
        Math.round(BG_TOP[2] * (1 - rowT) + BG_BOT[2] * rowT)
      ];
      if (inForeground(px, py)) rgb = fgGradient(px, py);

      // 边缘高光描边
      if (Math.abs(sdRoundBox(px, py, 256, 256, 255, 255, 111)) <= 1) {
        const a = 18 / 255;
        for (let i = 0; i < 3; i += 1) rgb[i] = Math.round(rgb[i] * (1 - a) + 255 * a);
      }

      pixels[offset] = rgb[0];
      pixels[offset + 1] = rgb[1];
      pixels[offset + 2] = rgb[2];
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}

function resample(pixels, size) {
  const out = Buffer.alloc(size * size * 4);
  const scale = S / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = Math.floor(y * scale); sy < Math.max(Math.floor(y * scale) + 1, Math.floor((y + 1) * scale)); sy += 1) {
        for (let sx = Math.floor(x * scale); sx < Math.max(Math.floor(x * scale) + 1, Math.floor((x + 1) * scale)); sx += 1) {
          const offset = (sy * S + sx) * 4;
          const alpha = pixels[offset + 3];
          r += pixels[offset] * alpha;
          g += pixels[offset + 1] * alpha;
          b += pixels[offset + 2] * alpha;
          a += alpha;
          count += 1;
        }
      }
      const target = (y * size + x) * 4;
      if (a === 0) {
        out[target + 3] = 0;
        continue;
      }
      out[target] = Math.round(r / a);
      out[target + 1] = Math.round(g / a);
      out[target + 2] = Math.round(b / a);
      out[target + 3] = Math.round(a / count);
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function encodePng(size, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const TARGETS = [
  [192, path.join(ROOT, 'web', 'icon-192.png')],
  [512, path.join(ROOT, 'web', 'icon-512.png')],
  // Android launcher：各密度一套，低密度机不再拉伸模糊
  [48, path.join(ROOT, 'android-app', 'res', 'mipmap-mdpi', 'ic_launcher.png')],
  [72, path.join(ROOT, 'android-app', 'res', 'mipmap-hdpi', 'ic_launcher.png')],
  [96, path.join(ROOT, 'android-app', 'res', 'mipmap-xhdpi', 'ic_launcher.png')],
  [144, path.join(ROOT, 'android-app', 'res', 'mipmap-xxhdpi', 'ic_launcher.png')],
  [192, path.join(ROOT, 'android-app', 'res', 'mipmap-xxxhdpi', 'ic_launcher.png')]
];

const pixels = render();
for (const [size, target] of TARGETS) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, encodePng(size, resample(pixels, size)));
  console.log(`wrote ${path.relative(ROOT, target)} (${size}px)`);
}
