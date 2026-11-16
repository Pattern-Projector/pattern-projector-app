import type { EngineDocument } from "./types";

/**
 * PNG, JPEG, GIF and WebP imports as a one-page document: the image in an SVG <image>, which
 * the browser decodes. Sized like MuPDF sizes images: pixels at the resolution stored in the
 * file (PNG pHYs, JPEG JFIF or EXIF), 96 dpi when there is none.
 */

const MIME: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const DEFAULT_DPI = 96;

interface ImageInfo {
  width: number;
  height: number;
  xDpi: number;
  yDpi: number;
}

export function openImage(buffer: ArrayBuffer | Uint8Array, format: string): EngineDocument {
  const bytes = new Uint8Array(buffer);
  // The file's own signature wins: the app labels .gif and .webp files image/jpeg.
  const kind = sniffImage(bytes) ?? (format.toLowerCase().match(/png|jpe?g|gif|webp/)?.[0] ?? "png").replace("jpg", "jpeg");
  const info = readImageInfo(bytes, kind);
  if (!info) throw new Error(`Can't read the size of this ${kind.toUpperCase()} image.`);
  const width = (info.width * 72) / info.xDpi;
  const height = (info.height * 72) / info.yDpi;
  let href: string | null = null;
  return {
    pageCount: 1,
    async pageSize() {
      return { width, height };
    },
    async layers() {
      return [];
    },
    async renderSvg(_pageIndex, { rotation = 0 }) {
      href ??= `data:${MIME[kind]};base64,${base64(bytes)}`;
      const r = ((rotation % 360) + 360) % 360;
      const swap = r === 90 || r === 270;
      const w = swap ? height : width;
      const h = swap ? width : height;
      // Same placement as MuPDF's rotated page matrix in renderWithLayers.
      const t = r === 90 ? `matrix(0 1 -1 0 ${height} 0)` : r === 180 ? `matrix(-1 0 0 -1 ${width} ${height})` : r === 270 ? `matrix(0 -1 1 0 0 ${width})` : "";
      const image = `<image width="${width}" height="${height}" preserveAspectRatio="none" xlink:href="${href}"/>`;
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" ` +
        `width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n` +
        (t ? `<g transform="${t}">${image}</g>` : image) +
        `\n</svg>\n`
      );
    },
    async outline() {
      return { width, height, cuts: [], marks: [], textLength: 0, labels: [] };
    },
    close() {},
  };
}

function sniffImage(b: Uint8Array): "png" | "jpeg" | "gif" | "webp" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  return null;
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const sane = (dpi: number) => (dpi >= 1 && dpi <= 9600 ? dpi : 0);

/** Pixel size and resolution from the file header. Null if it can't be read. */
function readImageInfo(b: Uint8Array, kind: string): ImageInfo | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const finish = (width: number, height: number, x = 0, y = 0): ImageInfo | null => {
    if (!width || !height) return null;
    x = sane(x);
    y = sane(y);
    if (!x && !y) x = y = DEFAULT_DPI;
    return { width, height, xDpi: x || y, yDpi: y || x };
  };
  try {
    if (kind === "png") {
      const width = v.getUint32(16), height = v.getUint32(20);
      for (let o = 8; o + 8 <= b.length;) {
        const len = v.getUint32(o);
        const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
        if (type === "pHYs" && b[o + 16] === 1) {
          // Pixels per metre, rounded to whole dpi as MuPDF does (5906 ppm → 150 dpi).
          return finish(width, height, Math.round(v.getUint32(o + 8) * 0.0254), Math.round(v.getUint32(o + 12) * 0.0254));
        }
        if (type === "IDAT" || type === "IEND") break;
        o += 12 + len;
      }
      return finish(width, height);
    }
    if (kind === "jpeg") return readJpeg(b, v, finish);
    if (kind === "gif") return finish(v.getUint16(6, true), v.getUint16(8, true));
    if (kind === "webp") {
      const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (chunk === "VP8X") return finish(1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16)));
      if (chunk === "VP8L") {
        const bits = v.getUint32(21, true);
        return finish((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
      }
      if (chunk === "VP8 ") return finish(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    }
  } catch {
    return null;
  }
  return null;
}

function readJpeg(b: Uint8Array, v: DataView, finish: (w: number, h: number, x?: number, y?: number) => ImageInfo | null) {
  let xDpi = 0, yDpi = 0, orientation = 1;
  for (let o = 2; o + 4 <= b.length;) {
    if (b[o] !== 0xff) { o++; continue; }
    const marker = b[o + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
    const len = v.getUint16(o + 2);
    const seg = o + 4;
    if (marker === 0xe0 && String.fromCharCode(...b.subarray(seg, seg + 4)) === "JFIF") {
      const unit = b[seg + 7];
      const x = v.getUint16(seg + 8), y = v.getUint16(seg + 10);
      if (unit === 1) { xDpi ||= x; yDpi ||= y; }
      else if (unit === 2) { xDpi ||= x * 2.54; yDpi ||= y * 2.54; }
    } else if (marker === 0xe1 && String.fromCharCode(...b.subarray(seg, seg + 4)) === "Exif") {
      const exif = readExif(b, v, seg + 6);
      if (exif.xDpi) { xDpi = exif.xDpi; yDpi = exif.yDpi || exif.xDpi; }
      orientation = exif.orientation;
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = v.getUint16(seg + 1), width = v.getUint16(seg + 3);
      // EXIF orientations 5–8 turn the image a quarter turn; browsers apply it when drawing.
      return orientation >= 5 ? finish(height, width, yDpi, xDpi) : finish(width, height, xDpi, yDpi);
    }
    o += 2 + len;
  }
  return null;
}

function readExif(b: Uint8Array, v: DataView, tiff: number) {
  const out = { xDpi: 0, yDpi: 0, orientation: 1 };
  const le = b[tiff] === 0x49;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  const ifd = tiff + u32(tiff + 4);
  let unit = 2;
  const rational = (o: number) => { const off = tiff + u32(o + 8); const d = u32(off + 4); return d ? u32(off) / d : 0; };
  const entries: [number, number][] = [];
  for (let i = 0, n = u16(ifd); i < n; i++) entries.push([u16(ifd + 2 + i * 12), ifd + 2 + i * 12]);
  for (const [tag, o] of entries) {
    if (tag === 0x0112) out.orientation = u16(o + 8);
    if (tag === 0x0128) unit = u16(o + 8);
  }
  for (const [tag, o] of entries) {
    const scale = unit === 3 ? 2.54 : unit === 2 ? 1 : 0;
    if (tag === 0x011a) out.xDpi = rational(o) * scale;
    if (tag === 0x011b) out.yDpi = rational(o) * scale;
  }
  return out;
}
