// Copied from pattern-svg-converter (src/pdfjs-svg). Change it there, test it against the
// corpus with `npm run compare`, then copy it here.
/**
 * A small PNG encoder for the images in the SVG. Uses the platform's CompressionStream
 * ("deflate" is the zlib format PNG needs), available in modern browsers, WKWebView/Android
 * WebView and Node 18+, so nothing extra ships.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/**
 * Encodes 8-bit pixels. `channels` is 1 (gray), 3 (RGB) or 4 (RGBA); `pixels` is row-major
 * with no padding.
 */
export async function encodePng(pixels: Uint8Array, width: number, height: number, channels: 1 | 3 | 4): Promise<Uint8Array> {
  const colorType = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  const stride = width * channels;
  // Filter type 1 (Sub) per row: cheap and compresses pattern scans and flat art well.
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const src = y * stride;
    const dst = y * (stride + 1);
    raw[dst] = 1;
    for (let x = 0; x < stride; x++) {
      raw[dst + 1 + x] = (pixels[src + x] - (x >= channels ? pixels[src + x - channels] : 0)) & 0xff;
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", await deflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * True for photo-like images, where JPEG is far smaller than PNG: many distinct colours in a
 * sample of up to ~4096 pixels. Flat artwork and line scans have few and stay PNG.
 */
export function looksPhotographic(rgb: Uint8Array, width: number, height: number): boolean {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4096)));
  const colours = new Set<number>();
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 3;
      colours.add(((rgb[i] >> 3) << 10) | ((rgb[i + 1] >> 3) << 5) | (rgb[i + 2] >> 3));
      if (colours.size > 256) return true;
    }
  }
  return false;
}

/**
 * JPEG of RGB pixels through the platform's OffscreenCanvas (browsers, workers included).
 * Null where that isn't available (Node), so the caller falls back to PNG.
 */
export async function encodeJpeg(rgb: Uint8Array, width: number, height: number, quality = 0.9): Promise<Uint8Array | null> {
  const OC = (globalThis as any).OffscreenCanvas;
  if (typeof OC !== "function") return null;
  try {
    const canvas = new OC(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const image = ctx.createImageData(width, height);
    const d = image.data;
    for (let i = 0, j = 0, n = width * height; i < n; i++, j += 3) {
      d[i * 4] = rgb[j];
      d[i * 4 + 1] = rgb[j + 1];
      d[i * 4 + 2] = rgb[j + 2];
      d[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const blob: Blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (blob.type !== "image/jpeg") return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}
