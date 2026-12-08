import fs from 'node:fs';
import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const SOURCE_ICON = 'icons/icon128.png';
const TARGET_SIZES = [16, 32, 48];

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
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

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) {
    throw new Error(
      `Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`
    );
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const unfiltered = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const srcRow = y * (stride + 1);
    const dstRow = y * stride;
    const filter = inflated[srcRow];

    for (let x = 0; x < stride; x++) {
      const raw = inflated[srcRow + 1 + x];
      const left = x >= bpp ? unfiltered[dstRow + x - bpp] : 0;
      const up = y > 0 ? unfiltered[dstRow - stride + x] : 0;
      const upLeft = x >= bpp && y > 0 ? unfiltered[dstRow - stride + x - bpp] : 0;

      let recon;
      if (filter === 0) {
        recon = raw;
      } else if (filter === 1) {
        recon = (raw + left) & 0xff;
      } else if (filter === 2) {
        recon = (raw + up) & 0xff;
      } else if (filter === 3) {
        recon = (raw + ((left + up) >> 1)) & 0xff;
      } else if (filter === 4) {
        recon = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      } else {
        throw new Error(`Unsupported PNG filter type: ${filter}`);
      }
      unfiltered[dstRow + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (bpp === 4) {
    rgba.set(unfiltered);
  } else {
    for (let i = 0, j = 0; i < unfiltered.length; i += 3, j += 4) {
      rgba[j] = unfiltered[i];
      rgba[j + 1] = unfiltered[i + 1];
      rgba[j + 2] = unfiltered[i + 2];
      rgba[j + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    const srcStart = y * width * 4;
    raw.set(rgba.subarray(srcStart, srcStart + width * 4), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v) {
  const clamped = Math.max(0, Math.min(1, v));
  const s = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/**
 * Exact premultiplied-alpha area-averaging downscaler in linear light.
 * Avoids dark fringes on transparent edges and preserves crisp strokes at small sizes.
 */
function resizeRgbaArea(src, dstWidth, dstHeight) {
  const { width: srcWidth, height: srcHeight, rgba } = src;
  const out = new Uint8Array(dstWidth * dstHeight * 4);
  const scaleX = srcWidth / dstWidth;
  const scaleY = srcHeight / dstHeight;

  for (let dy = 0; dy < dstHeight; dy++) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(srcHeight - 1, Math.ceil(sy1) - 1);

    for (let dx = 0; dx < dstWidth; dx++) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcWidth - 1, Math.ceil(sx1) - 1);

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let totalWeight = 0;

      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;

        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;

          const w = wx * wy;
          const idx = (sy * srcWidth + sx) * 4;
          const a = rgba[idx + 3] / 255;

          sumR += srgbToLinear(rgba[idx]) * a * w;
          sumG += srgbToLinear(rgba[idx + 1]) * a * w;
          sumB += srgbToLinear(rgba[idx + 2]) * a * w;
          sumA += a * w;
          totalWeight += w;
        }
      }

      const outIdx = (dy * dstWidth + dx) * 4;
      if (totalWeight > 0 && sumA > 0) {
        const avgA = sumA / totalWeight;
        out[outIdx] = linearToSrgb(sumR / sumA);
        out[outIdx + 1] = linearToSrgb(sumG / sumA);
        out[outIdx + 2] = linearToSrgb(sumB / sumA);
        out[outIdx + 3] = Math.round(Math.max(0, Math.min(1, avgA)) * 255);
      }
    }
  }

  return out;
}

if (!fs.existsSync(SOURCE_ICON)) {
  throw new Error(`Master icon not found at ${SOURCE_ICON}`);
}

const master = decodePng(fs.readFileSync(SOURCE_ICON));
fs.mkdirSync('icons', { recursive: true });

for (const size of TARGET_SIZES) {
  const resized = resizeRgbaArea(master, size, size);
  const outPath = `icons/icon${size}.png`;
  fs.writeFileSync(outPath, encodePng(size, size, resized));
}

console.log(
  `Icons generated from ${SOURCE_ICON}: ${TARGET_SIZES.map((s) => `icons/icon${s}.png`).join(', ')}`
);
