import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Zero-dependency 512x512 retro hi-fi Winamp spectrum icon generator (PNG)
const SIZE = 512;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedMask(x, y, w, h, r) {
  const dx = Math.max(0, r - x, x - (w - 1 - r));
  const dy = Math.max(0, r - y, y - (h - 1 - r));
  const dist = Math.hypot(dx, dy);
  if (dist <= r - 1) return 1;
  if (dist >= r + 1) return 0;
  return (r + 1 - dist) / 2;
}

function buildRetroRadioIcon() {
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  const barHeights = [7, 11, 14, 12, 15, 13, 9, 12, 8, 6];
  const pad = 28;
  const inner = SIZE - pad * 2;
  const radius = 98;

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const idx = (y * SIZE + x) * 4;
      const alpha = roundedMask(x - pad, y - pad, inner, inner, radius);
      if (alpha <= 0) continue;

      // Dark brushed metallic chassis gradient
      const ny = (y - pad) / inner;
      let r = Math.round(44 - ny * 20);
      let g = Math.round(46 - ny * 21);
      let b = Math.round(54 - ny * 22);

      // Metallic bevel border
      const inBevel = roundedMask(x - pad - 10, y - pad - 10, inner - 20, inner - 20, radius - 8);
      if (inBevel < 1) {
        if (y < SIZE * 0.5) {
          r += 28;
          g += 30;
          b += 34;
        } else {
          r = Math.max(8, r - 18);
          g = Math.max(8, g - 18);
          b = Math.max(10, b - 18);
        }
      }

      // Recessed LCD screen (top half)
      const lx0 = 84;
      const lx1 = SIZE - 84;
      const ly0 = 96;
      const ly1 = 284;
      if (x >= lx0 && x <= lx1 && y >= ly0 && y <= ly1) {
        r = 7;
        g = 10;
        b = 14;
        // Subtle scanlines
        if ((y & 3) === 0) {
          r += 4;
          g += 6;
          b += 7;
        }
        // Winamp classic spectrum bars inside LCD
        const bx0 = lx0 + 22;
        const bw = 24;
        const gap = 7;
        const relX = x - bx0;
        const barIdx = Math.floor(relX / (bw + gap));
        const inBarX = relX - barIdx * (bw + gap);
        if (barIdx >= 0 && barIdx < barHeights.length && inBarX >= 0 && inBarX < bw) {
          const segH = 8;
          const segGap = 3;
          const bottomY = ly1 - 18;
          const distFromBottom = bottomY - y;
          if (distFromBottom >= 0) {
            const segIdx = Math.floor(distFromBottom / (segH + segGap));
            const inSegY = distFromBottom - segIdx * (segH + segGap);
            const maxSeg = barHeights[barIdx];
            if (inSegY < segH && segIdx < maxSeg) {
              if (segIdx >= 12) {
                r = 239; g = 68; b = 68;
              } else if (segIdx >= 7) {
                r = 234; g = 179; b = 8;
              } else {
                r = 35; g = 209; b = 139;
              }
            } else if (inSegY < 5 && segIdx === maxSeg + 1) {
              // White peak cap
              r = 244; g = 244; b = 248;
            }
          }
        }
      }

      // Lower rotary tuning knob (right) & green LED play indicator (left)
      const knobCx = 352;
      const knobCy = 368;
      const knobDist = Math.hypot(x - knobCx, y - knobCy);
      if (knobDist <= 56) {
        if (knobDist > 48) {
          r = 16; g = 18; b = 22;
        } else if (knobDist > 42) {
          r = 95; g = 100; b = 112;
        } else {
          const shade = Math.round(52 + (1 - knobDist / 42) * 28);
          r = shade; g = shade + 2; b = shade + 8;
        }
        // Indicator tick on knob
        if (Math.abs(x - (knobCx + 18)) <= 4 && Math.abs(y - (knobCy - 18)) <= 4) {
          r = 35; g = 209; b = 139;
        }
      }

      // Left speaker grille slots + glowing green power LED
      if (x >= 94 && x <= 258 && y >= 328 && y <= 408) {
        const slotY = (y - 328) % 16;
        if (slotY >= 4 && slotY <= 9) {
          r = 10; g = 12; b = 16;
        }
      }

      const ledDist = Math.hypot(x - 110, y - 310);
      if (ledDist <= 9) {
        r = 35; g = 225; b = 148;
      }

      rgba[idx] = Math.min(255, Math.max(0, r));
      rgba[idx + 1] = Math.min(255, Math.max(0, g));
      rgba[idx + 2] = Math.min(255, Math.max(0, b));
      rgba[idx + 3] = Math.round(alpha * 255);
    }
  }
  return encodePng(SIZE, SIZE, rgba);
}

const root = process.cwd();
const png = buildRetroRadioIcon();

for (const rel of ['public/favicon.png', 'build/icon.png']) {
  const target = path.join(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, png);
  console.log(`Generated icon: ${rel} (${png.length} bytes)`);
}
