/** Draws dashed lines as filled shapes, one for each dash, as some patterns do: for tests. */
import type { Point2D } from "@/lib/pattern-geometry/types";
import { flatPoints } from "./clean-outline";
import { pathsInLayer } from "./piece-detect";
import { PX_SCALE } from "./piece-plan";

/** The part of a run of points between two lengths along it. */
function partOf(points: readonly Point2D[], from: number, to: number): Point2D[] {
  const part: Point2D[] = [];
  let at = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const on = (d: number) => ({ x: a.x + ((b.x - a.x) * d) / length, y: a.y + ((b.y - a.y) * d) / length });
    if (length > 0 && at + length > from && at < to) {
      if (part.length === 0) part.push(on(Math.max(0, from - at)));
      part.push(on(Math.min(length, to - at)));
    }
    at += length;
  }
  return part;
}

/** The outline of a line this wide, square at its ends and with its corners in points. */
function widened(points: readonly Point2D[], width: number): Point2D[] {
  const ways = points.slice(1).map((b, i) => {
    const a = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  });
  const side = (s: number) =>
    points.map((p, i) => {
      const [a, b] = [ways[Math.max(0, i - 1)], ways[Math.min(ways.length - 1, i)]];
      const out = { x: -a.y - b.y, y: a.x + b.x };
      const k = (s * width) / Math.max(0.5, 1 + a.x * b.x + a.y * b.y) / 2;
      return { x: p.x + out.x * k, y: p.y + out.y * k };
    });
  return [...side(1), ...side(-1).reverse()];
}

/** A dashed line's dashes, each as the points round it. */
export function drawAsFilled(points: readonly Point2D[], dashes: readonly number[], width: number, hasCaps: boolean): Point2D[][] {
  // Some files end their patterns in empty dashes and gaps.
  const all = (dashes.length % 2 ? [...dashes, ...dashes] : dashes).filter((n, i, every) => n > 0 || every[i % 2 ? i - 1 : i + 1] > 0);
  const total = points.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - points[i].x, b.y - points[i].y), 0);
  const shapes: Point2D[][] = [];
  // Round and square ends go past the dash.
  const cap = hasCaps ? width / 2 : 0;
  for (let at = 0, i = 0; at < total && all.some((n) => n > 0); at += all[i % all.length], i++) {
    const part = i % 2 ? [] : partOf(points, Math.max(0, at - cap), Math.min(total, at + all[i % all.length] + cap));
    if (part.length > 1) shapes.push(widened(part, width));
  }
  return shapes;
}

/** Puts filled shapes in place of every dashed line in a pattern. Gives how many. */
export function drawDashesAsFilled(scope: paper.PaperScope): number {
  let count = 0;
  const dashed = scope.project.getItems({ match: (i: paper.Item) => ["Path", "CompoundPath"].includes(i.className) && i.parent?.className !== "CompoundPath" && !!i.strokeColor && i.strokeWidth > 0 && i.dashArray?.some((n) => n > 0) });
  for (const item of dashed) {
    for (const path of pathsInLayer(item)) {
      for (const shape of drawAsFilled(flatPoints(path), item.dashArray.map((n) => n * PX_SCALE), item.strokeWidth * PX_SCALE, item.strokeCap !== "butt")) {
        item.layer!.addChild(new scope.Path({ segments: shape.map((p) => [p.x, p.y]), closed: true, fillColor: item.strokeColor, data: { ...item.data } }));
        count++;
      }
    }
    item.remove();
  }
  return count;
}
