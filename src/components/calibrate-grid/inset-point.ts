import { transformPointSafe, type Point } from "@/lib/canvas-utils";
import { matToScreenMatrix, screenToMatMatrix } from "@/lib/calibration-map";
import type { CalibrateSettings } from "@/views/project/engine";

/**
 * The fifth calibration handle: a point 5in (or 10cm) in from the grid's bottom left corner,
 * both ways. Put it on that mark on the mat and the grid's width and height follow, so a mat
 * with no size printed on it can still be measured. It isn't stored: it's worked out from the
 * corners and the size, and moving it changes the size.
 */
export const INSET_INDEX = 4;

/** How far in from the corner the point sits, in the grid's unit. */
export function insetDistance(unit: "in" | "cm"): number {
  return unit === "cm" ? 10 : 5;
}

/** Where the point is on the grid, in grid units (y down from the top). */
export function insetGridPoint(s: Pick<CalibrateSettings, "width" | "height" | "unit">): Point {
  const d = insetDistance(s.unit);
  return { x: d, y: s.height - d };
}

/** Where the point is on screen, or null when the grid is too small to have it. */
export function getInsetPoint(s: CalibrateSettings): Point | null {
  const d = insetDistance(s.unit);
  if (s.points.length < 4 || s.width <= d || s.height <= d) return null;
  const p = transformPointSafe(insetGridPoint(s), matToScreenMatrix(s));
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
}

/** A calibration handle on screen: one of the four corners, or the inset point. */
export function getHandlePoint(s: CalibrateSettings, index: number): Point | null {
  return index === INSET_INDEX ? getInsetPoint(s) : s.points[index] ?? null;
}

/** The biggest size the steppers take. */
const MAX_SIZE = 1000;

/**
 * The width and height that put the inset point at `p` on screen, with the corners where they
 * are. Null when `p` isn't inside the grid. Rounded to hundredths, so the steppers stay tidy.
 */
export function sizeFromInsetPoint(s: CalibrateSettings, p: Point): { width: number; height: number } | null {
  if (s.points.length < 4) return null;
  const q = transformPointSafe(p, screenToMatMatrix({ points: s.points, width: 1, height: 1 }));
  if (!q) return null;
  const across = q.x;
  const up = 1 - q.y;
  if (!(across > 0 && across < 1 && up > 0 && up < 1)) return null;
  const d = insetDistance(s.unit);
  const round = (v: number) => Math.min(MAX_SIZE, Math.round(v * 100) / 100);
  return { width: round(d / across), height: round(d / up) };
}

/** Moves the inset point to `p`, changing the size. Returns false if it can't go there. */
export function moveInsetPoint(s: CalibrateSettings, p: Point): boolean {
  const size = sizeFromInsetPoint(s, p);
  if (!size) return false;
  s.width = size.width;
  s.height = size.height;
  return true;
}
