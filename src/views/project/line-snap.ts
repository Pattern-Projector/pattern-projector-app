/**
 * Placing a guideline along a straight line in the pattern: the line nearest a tap, from the
 * pattern's shapes when it has them (exact), or else from its pixels (a photo or a scan).
 * Everything here is in pattern units (96 a inch, from the pattern's top left), as guidelines are.
 */
import {
  applyAffine,
  findLineInRaster,
  mergeCollinear,
  nearestSegment,
  runFromPoints,
  straightRunsFromPathData,
  type Pt,
  type Seg,
} from "@/lib/line-snap";
import type { WebGLPatternRenderer } from "./webgl-renderer";

/** How near a tap (screen pixels) a line can be and still be the one meant: a fingertip. */
export const SNAP_RADIUS_PX = 16;
/** Lines shorter than this (pattern units: a quarter inch) aren't worth a guideline. */
const MIN_LENGTH = 24;

interface ShapeSeg extends Seg {
  el: Element;
}

let cache: { svg: SVGSVGElement; key: string; segs: ShapeSeg[] } | null = null;

const SKIP_INSIDE = "defs, clipPath, mask, marker, symbol, pattern";

function numbers(el: Element, ...names: string[]): number[] {
  return names.map((n) => parseFloat(el.getAttribute(n) || "0") || 0);
}

function pointsAttr(el: Element): Pt[] {
  const vals = (el.getAttribute("points") || "").trim().split(/[\s,]+/).map(Number);
  const out: Pt[] = [];
  for (let k = 0; k + 1 < vals.length; k += 2) out.push({ x: vals[k], y: vals[k + 1] });
  return out;
}

/** An element's straight lines, in its own units. */
function runsOf(el: Element): Seg[][] {
  switch (el.tagName.toLowerCase()) {
    case "path":
      return straightRunsFromPathData(el.getAttribute("d") || "");
    case "line": {
      const [x1, y1, x2, y2] = numbers(el, "x1", "y1", "x2", "y2");
      return [[{ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }]];
    }
    case "polyline":
      return [runFromPoints(pointsAttr(el), false)];
    case "polygon":
      return [runFromPoints(pointsAttr(el), true)];
    case "rect": {
      const [x, y, w, h] = numbers(el, "x", "y", "width", "height");
      return [runFromPoints([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true)];
    }
    default:
      return [];
  }
}

/**
 * Every straight line in the pattern's shapes, in pattern units. Worked out once per pattern
 * (and again when its size changes): the pattern layer's transform is taken off for a moment so
 * each shape's position is read untransformed (nothing is drawn in between).
 */
export function patternLines(patternLayer: HTMLElement): ShapeSeg[] {
  const svg = patternLayer.querySelector("svg") as SVGSVGElement | null;
  if (!svg) return [];
  const key = [svg.getAttribute("viewBox"), svg.getAttribute("width"), svg.getAttribute("height"), svg.childElementCount].join("|");
  if (cache && cache.svg === svg && cache.key === key) return cache.segs;

  const segs: ShapeSeg[] = [];
  const prevTransform = patternLayer.style.transform;
  const prevDisplay = patternLayer.style.display;
  patternLayer.style.transform = "none";
  if (prevDisplay === "none") patternLayer.style.display = "block";
  try {
    const origin = svg.getBoundingClientRect();
    svg.querySelectorAll("path, line, polyline, polygon, rect").forEach((el) => {
      if (el.closest(SKIP_INSIDE)) return;
      const m = (el as SVGGraphicsElement).getScreenCTM?.();
      if (!m) return;
      const style = getComputedStyle(el);
      if (style.stroke === "none" && style.fill === "none") return;
      for (const run of runsOf(el)) {
        const placed = run.map((s) => ({
          a: offset(applyAffine(m, s.a), origin),
          b: offset(applyAffine(m, s.b), origin),
        }));
        for (const s of mergeCollinear(placed)) segs.push({ ...s, el });
      }
    });
  } finally {
    patternLayer.style.transform = prevTransform;
    patternLayer.style.display = prevDisplay;
  }
  cache = { svg, key, segs };
  return segs;
}

const offset = (p: Pt, origin: DOMRect): Pt => ({ x: p.x - origin.left, y: p.y - origin.top });

/** Whether a shape is showing (not on a hidden layer, or hidden in the styles). */
function isShown(el: Element): boolean {
  const check = (el as any).checkVisibility;
  if (typeof check === "function") return check.call(el, { visibilityProperty: true, opacityProperty: true });
  return getComputedStyle(el).display !== "none";
}

export interface SnapContext {
  patternLayer: HTMLElement;
  renderer?: WebGLPatternRenderer | null;
  /** A point on the screen (relative to the workspace) in pattern units. */
  toPattern: (x: number, y: number) => Pt;
  patternW: number;
  patternH: number;
  lineWeight: number;
}

/**
 * The straight line in the pattern at a tap (workspace pixels), in pattern units: the nearest
 * one in the pattern's shapes, or failing that, one found in its pixels. Null if there's none.
 */
export async function findPatternLineAt(ctx: SnapContext, tap: Pt): Promise<Seg | null> {
  const p = ctx.toPattern(tap.x, tap.y);
  const q = ctx.toPattern(tap.x + 10, tap.y);
  const perScreenPx = Math.hypot(q.x - p.x, q.y - p.y) / 10 || 1;
  const tolerance = SNAP_RADIUS_PX * perScreenPx;

  const shown = patternLines(ctx.patternLayer);
  const visible = new Map<Element, boolean>();
  const candidates = shown.filter((s) => {
    if (!visible.has(s.el)) visible.set(s.el, isShown(s.el));
    return visible.get(s.el);
  });
  const hit = nearestSegment(candidates, p, tolerance, MIN_LENGTH);
  if (hit) return { a: hit.a, b: hit.b };

  return findInPixels(ctx, p, tolerance);
}

/** A line found in the pattern drawn as pixels: around the tap first, then the whole pattern if it carries on. */
async function findInPixels(ctx: SnapContext, p: Pt, tolerance: number): Promise<Seg | null> {
  if (!ctx.renderer) return null;
  const { patternW: W, patternH: H } = ctx;
  const look = async (region: { x: number; y: number; w: number; h: number }, pxPerUnit: number) => {
    const img = await ctx.renderer!.rasterizeRegion(region, pxPerUnit, W, H, ctx.lineWeight);
    if (!img) return null;
    const found = findLineInRaster(img, { x: (p.x - region.x) * pxPerUnit, y: (p.y - region.y) * pxPerUnit }, {
      searchRadius: Math.max(2, tolerance * pxPerUnit),
      // In a picture, a line under half an inch is more likely a bit of a curve or a letter.
      minLength: MIN_LENGTH * 2 * pxPerUnit,
      // Gaps in a dashed line, up to about 3/16 in.
      maxGap: Math.max(4, Math.round(18 * pxPerUnit)),
    });
    if (!found) return null;
    const back = (v: Pt): Pt => ({ x: region.x + v.x / pxPerUnit, y: region.y + v.y / pxPerUnit });
    return { a: back(found.a), b: back(found.b), reachesEdge: found.reachesEdge };
  };

  // Around the tap: about 16 inches across, sharp.
  const side = Math.min(1536, Math.max(W, H));
  const x = Math.max(0, Math.min(W - side, p.x - side / 2));
  const y = Math.max(0, Math.min(H - side, p.y - side / 2));
  const region = { x, y, w: Math.min(side, W), h: Math.min(side, H) };
  const near = await look(region, Math.min(3, 2048 / side));
  if (!near) return null;
  const wholePattern = region.w >= W && region.h >= H;
  if (!near.reachesEdge || wholePattern) return { a: near.a, b: near.b };

  // It runs on past that: the whole pattern, less sharp, for where it ends.
  const whole = await look({ x: 0, y: 0, w: W, h: H }, Math.min(2, 4096 / Math.max(W, H)));
  const len = (s: Seg) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  return whole && len(whole) > len(near) ? { a: whole.a, b: whole.b } : { a: near.a, b: near.b };
}

const SNAP_KEY = "guideline-snap-to-lines";

/** Whether a tap with the guideline tool snaps to a line in the pattern (on unless turned off). */
export function getSnapToLines(): boolean {
  try {
    return localStorage.getItem(SNAP_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setSnapToLines(on: boolean) {
  try {
    localStorage.setItem(SNAP_KEY, String(on));
  } catch {}
}
