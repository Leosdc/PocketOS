import { inflateSync } from "node:zlib";
import { hexToRgb } from "../tui/buffer.js";

// jpeg-js is CommonJS pure-JS
import jpeg from "jpeg-js";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array; // RGBA, 4 bytes per pixel
}

export interface HalfBlockCell {
  fg: string;
  bg: string;
}

export interface RenderedImage {
  cols: number;
  rows: number;
  cells: HalfBlockCell[][];
}

function rgbToHex(r: number, g: number, b: number): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return (
    "#" +
    cr.toString(16).padStart(2, "0") +
    cg.toString(16).padStart(2, "0") +
    cb.toString(16).padStart(2, "0")
  );
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buf: Buffer): RgbaImage | null {
  if (buf.length < 33) return null;
  // Verify PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    if (type === "IHDR" && length >= 13) {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8] ?? 0;
      colorType = buf[dataStart + 9] ?? 0;
      interlace = buf[dataStart + 12] ?? 0;
    } else if (type === "PLTE") {
      palette = buf.subarray(dataStart, dataEnd);
    } else if (type === "tRNS") {
      trns = buf.subarray(dataStart, dataEnd);
    } else if (type === "IDAT") {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || width > 4096 || height > 4096) return null;
  if (bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) return null;

  const bppMap: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = bppMap[colorType];
  if (!bpp) return null;

  let inflated: Buffer;
  try {
    inflated = inflateSync(Buffer.concat(idatChunks));
  } catch {
    return null;
  }

  const stride = width * bpp;
  if (inflated.length < height * (stride + 1)) return null;

  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)] ?? 0;
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;

    for (let x = 0; x < stride; x++) {
      const val = inflated[rowIn + x] ?? 0;
      const a = x >= bpp ? (raw[rowOut + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (raw[rowOut - stride + x] ?? 0) : 0;
      const c = x >= bpp && y > 0 ? (raw[rowOut - stride + x - bpp] ?? 0) : 0;

      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;

      raw[rowOut + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      const src = y * stride + x * bpp;
      if (colorType === 6) {
        rgba[dst] = raw[src]!;
        rgba[dst + 1] = raw[src + 1]!;
        rgba[dst + 2] = raw[src + 2]!;
        rgba[dst + 3] = raw[src + 3]!;
      } else if (colorType === 2) {
        rgba[dst] = raw[src]!;
        rgba[dst + 1] = raw[src + 1]!;
        rgba[dst + 2] = raw[src + 2]!;
        rgba[dst + 3] = 255;
      } else if (colorType === 0) {
        const g = raw[src]!;
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = 255;
      } else if (colorType === 4) {
        const g = raw[src]!;
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = raw[src + 1]!;
      } else if (colorType === 3 && palette) {
        const idx = raw[src]!;
        const pOff = idx * 3;
        rgba[dst] = palette[pOff] ?? 0;
        rgba[dst + 1] = palette[pOff + 1] ?? 0;
        rgba[dst + 2] = palette[pOff + 2] ?? 0;
        rgba[dst + 3] = trns && idx < trns.length ? (trns[idx] ?? 255) : 255;
      }
    }
  }

  return { width, height, data: rgba };
}

export function decodeImageBuffer(buf: Buffer): RgbaImage | null {
  if (buf.length < 4) return null;
  // PNG magic
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return decodePng(buf);
  }
  // JPEG magic (FF D8)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    try {
      const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 64 });
      if (decoded.width > 0 && decoded.height > 0) {
        return { width: decoded.width, height: decoded.height, data: decoded.data };
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function renderImageToHalfBlocks(
  img: RgbaImage,
  maxCols: number,
  maxRows: number,
  bgHex: string,
): RenderedImage {
  const [bgR, bgG, bgB] = hexToRgb(bgHex);

  // Each terminal cell is 1 pixel wide and 2 pixels tall (upper half-block '▀')
  const maxPxW = Math.max(4, maxCols);
  const maxPxH = Math.max(4, maxRows * 2);

  const scale = Math.min(1, maxPxW / img.width, maxPxH / img.height);
  const outW = Math.max(2, Math.round(img.width * scale));
  let outH = Math.max(2, Math.round(img.height * scale));
  if (outH % 2 !== 0) outH++;

  const samplePixel = (ox: number, oy: number): string => {
    const sx = Math.min(img.width - 1, Math.floor((ox / outW) * img.width));
    const sy = Math.min(img.height - 1, Math.floor((oy / outH) * img.height));
    const idx = (sy * img.width + sx) * 4;
    const r = img.data[idx] ?? 0;
    const g = img.data[idx + 1] ?? 0;
    const b = img.data[idx + 2] ?? 0;
    const a = (img.data[idx + 3] ?? 255) / 255;

    const compR = r * a + bgR * (1 - a);
    const compG = g * a + bgG * (1 - a);
    const compB = b * a + bgB * (1 - a);
    return rgbToHex(compR, compG, compB);
  };

  const rows = outH / 2;
  const cells: HalfBlockCell[][] = [];
  for (let row = 0; row < rows; row++) {
    const line: HalfBlockCell[] = [];
    for (let col = 0; col < outW; col++) {
      line.push({
        fg: samplePixel(col, row * 2),
        bg: samplePixel(col, row * 2 + 1),
      });
    }
    cells.push(line);
  }

  return { cols: outW, rows, cells };
}
