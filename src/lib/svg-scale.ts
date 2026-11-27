/**
 * How big an SVG pattern is, when the file doesn't say. The SVG spec puts 96 units in an inch,
 * but Affinity and Illustrator save 72 to the inch, so a file with no real unit on its width and
 * height could be either. We ask the person, and write their answer into the file in inches.
 */

/** Units per inch the person can pick from, besides typing their own. */
export const COMMON_PER_INCH = [72, 96] as const;

/** Where the suggested size comes from, shown beside it. */
export type PerInchReason = "testSquare" | "affinity" | "illustrator" | "standard";

export interface PerInchGuess {
  perInch: number;
  reason: PerInchReason;
}

interface SvgRoot {
  /** The `<svg …>` tag as it is in the file. */
  tag: string;
  width: string | null;
  height: string | null;
  viewBox: number[] | null;
}

/** The outer `<svg>` tag's size. Reads only that tag, so a `stroke-width` further in isn't taken for it. */
export function readSvgRoot(svg: string): SvgRoot | null {
  const tag = svg.match(/<svg\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const vb = readAttr(tag, "viewBox")?.split(/[\s,]+/).map(Number);
  const viewBox = vb && vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0 ? vb : null;
  return { tag, width: readAttr(tag, "width"), height: readAttr(tag, "height"), viewBox };
}

function readAttr(tag: string, name: string): string | null {
  return tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2]?.trim() || null;
}

function writeAttr(tag: string, name: string, value: string): string {
  const pattern = new RegExp(`(\\s${name}\\s*=\\s*)(["']).*?\\2`, "i");
  if (pattern.test(tag)) return tag.replace(pattern, `$1"${value}"`);
  return tag.replace(/^<svg\b/i, `<svg ${name}="${value}"`);
}

const REAL_UNIT = /^[\d.]+\s*(in|mm|cm|pt|pc)$/i;

function plainNumber(value: string | null): number | null {
  const match = value?.match(/^([\d.]+)\s*(px)?$/i);
  const n = match ? parseFloat(match[1]) : NaN;
  return n > 0 ? n : null;
}

/** The drawing's size in its own units: its viewBox, or a plain width and height. */
function drawingSize(root: SvgRoot): { w: number; h: number } | null {
  if (root.viewBox) return { w: root.viewBox[2], h: root.viewBox[3] };
  const w = plainNumber(root.width);
  const h = plainNumber(root.height);
  return w && h ? { w, h } : null;
}

/**
 * Whether we can't tell how big the pattern is: its width and height have no real unit
 * (in, mm, cm, pt or pc), so they could be 72 or 96 to the inch.
 */
export function svgSizeIsUncertain(svg: string): boolean {
  const root = readSvgRoot(svg);
  if (!root) return false;
  if (REAL_UNIT.test(root.width ?? "") || REAL_UNIT.test(root.height ?? "")) return false;
  return drawingSize(root) !== null;
}

/** The pattern's size in inches at so many units per inch. */
export function svgSizeInInches(svg: string, perInch: number): { w: number; h: number } | null {
  const root = readSvgRoot(svg);
  const size = root && drawingSize(root);
  return size ? { w: size.w / perInch, h: size.h / perInch } : null;
}

/** Gives the file a width and height in inches at so many units per inch, so it's always that size. */
export function setSvgPerInch(svg: string, perInch: number): string {
  const root = readSvgRoot(svg);
  const size = root && drawingSize(root);
  if (!root || !size || !(perInch > 0)) return svg;
  const inches = (n: number) => `${+(n / perInch).toFixed(6)}in`;
  let tag = writeAttr(root.tag, "width", inches(size.w));
  tag = writeAttr(tag, "height", inches(size.h));
  if (!root.viewBox) tag = writeAttr(tag, "viewBox", `0 0 ${size.w} ${size.h}`);
  return svg.replace(root.tag, tag);
}

/** Our best guess at the units per inch: a test square that measures right, then the app that made it. */
export function guessSvgPerInch(svg: string): PerInchGuess {
  const fromSquares = perInchFromTestSquares(svg);
  if (fromSquares) return { perInch: fromSquares, reason: "testSquare" };
  const head = svg.slice(0, 4000);
  if (/affinity\.studio|serif\.com/i.test(head)) return { perInch: 72, reason: "affinity" };
  if (/Adobe Illustrator/i.test(head)) return { perInch: 72, reason: "illustrator" };
  return { perInch: 96, reason: "standard" };
}

/** Whether a length is a size someone would draw a test square at: whole inches or whole centimetres. */
function isRuledLength(inches: number): boolean {
  if (inches < 0.39 || inches > 40) return false;
  const cm = inches * 2.54;
  return Math.abs(inches - Math.round(inches)) < 0.01 || Math.abs(cm - Math.round(cm)) < 0.02;
}

/**
 * Patterns have a test square, and often other boxes drawn to whole inches or centimetres. A box
 * that only measures whole at one of the common scales tells us the scale. Null when the boxes
 * don't agree or there are none.
 */
function perInchFromTestSquares(svg: string): number | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.querySelector("parsererror")) return null;
  const votes = new Set<number>();
  for (const rect of Array.from(doc.querySelectorAll("rect"))) {
    if (rect.closest("defs, pattern, mask, clipPath, symbol, marker")) continue;
    const w = plainNumber(rect.getAttribute("width"));
    const h = plainNumber(rect.getAttribute("height"));
    if (!w || !h) continue;
    const [sx, sy] = scaleFromRoot(rect);
    const fits = COMMON_PER_INCH.filter((p) => isRuledLength((w * sx) / p) && isRuledLength((h * sy) / p));
    if (fits.length === 1) votes.add(fits[0]);
  }
  return votes.size === 1 ? [...votes][0] : null;
}

/** How much the transforms on an element and the groups around it scale it, across and down. */
function scaleFromRoot(node: Element): [number, number] {
  let sx = 1;
  let sy = 1;
  for (let at: Element | null = node; at && at.tagName.toLowerCase() !== "svg"; at = at.parentElement) {
    const transform = at.getAttribute("transform");
    if (!transform) continue;
    for (const [, kind, args] of transform.matchAll(/(matrix|scale)\s*\(([^)]*)\)/gi)) {
      const n = args.split(/[\s,]+/).filter(Boolean).map(Number);
      if (kind.toLowerCase() === "matrix" && n.length === 6) {
        sx *= Math.hypot(n[0], n[1]);
        sy *= Math.hypot(n[2], n[3]);
      } else if (kind.toLowerCase() === "scale" && n.length >= 1) {
        sx *= Math.abs(n[0]);
        sy *= Math.abs(n[1] ?? n[0]);
      }
    }
  }
  return [sx, sy];
}
