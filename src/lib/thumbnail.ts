import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { symbolFontStyleFor } from "@/lib/symbol-font";

/** The longest side of a pattern's preview, in pixels: enough for a card on a sharp screen. */
const THUMBNAIL_PX = 480;
const DRAW_TIMEOUT_MS = 15000;

/** Bolder, black lines, so a whole pattern still reads at the size of a card. */
const BOLD_LINES =
  "<style>path, line, polyline, polygon, rect, circle, ellipse { stroke-width: 2px !important; stroke: black !important; vector-effect: non-scaling-stroke !important; }</style>";

/**
 * The SVG sized to the preview, so its lines are drawn at that size (not drawn full size, then
 * shrunk to nothing). Null when the pattern's size can't be read from it.
 */
export function sizedForPreview(svg: string): { svg: string; width: number; height: number } | null {
  const root = svg.match(/<svg\b[^>]*>/i);
  if (!root) return null;
  const tag = root[0];
  const attr = (name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1];
  const box = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
  let width = box && box.length === 4 ? box[2] : parseSvgLengthToPixels(attr("width"), 0);
  let height = box && box.length === 4 ? box[3] : parseSvgLengthToPixels(attr("height"), 0);
  if (!(width > 0 && height > 0)) return null;
  const viewBox = box && box.length === 4 ? "" : ` viewBox="0 0 ${width} ${height}"`;
  const scale = THUMBNAIL_PX / Math.max(width, height);
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));
  const sizedTag =
    tag
      .replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "")
      .replace(/\/?>$/, "") + ` width="${width}" height="${height}"${viewBox}>`;
  return { svg: svg.replace(tag, sizedTag + BOLD_LINES), width, height };
}

/**
 * A pattern's preview for its card: a small picture (a data URL), or "" when it can't be drawn.
 * A big pattern takes a moment, so it's drawn when the cards are shown, not on every save.
 */
export async function renderSvgThumbnail(svg: string): Promise<string> {
  if (typeof Image === "undefined" || typeof URL.createObjectURL !== "function") return "";
  const sized = sizedForPreview(svg);
  if (!sized) return "";
  const fontStyle = await symbolFontStyleFor(svg);
  const url = URL.createObjectURL(new Blob([sized.svg.replace(BOLD_LINES, BOLD_LINES + fontStyle)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The preview took too long")), DRAW_TIMEOUT_MS);
      img.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error("The preview couldn't be drawn"));
      };
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = sized.width;
    canvas.height = sized.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(img, 0, 0, sized.width, sized.height);
    return canvas.toDataURL("image/webp", 0.8);
  } catch {
    return "";
  } finally {
    URL.revokeObjectURL(url);
  }
}
