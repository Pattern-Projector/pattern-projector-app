/**
 * Lines whose dashes are drawn as small filled shapes (lib/pattern-geometry/filled-dashes.ts), as lines
 * Clean up can use. Nothing's changed when a pattern's opened: the lines are only made for a clean-up,
 * and take the shapes' place once that's applied.
 */
import { filledRows, LONGEST_DASH, type FilledShape } from "@/lib/pattern-geometry/filled-dashes";
import { pointToSegment } from "@/lib/pattern-geometry/polygon";
import { isAttached } from "./clean-up";
import { collectLeafItems, findPatternStrokeAtPoint, pathsInLayer } from "./piece-detect";
import { PX_SCALE } from "./piece-plan";
import { refitPath } from "./refit-curves";
import { paperScope } from "./state";

/** A line, not in the pattern, and the shapes it's drawn as there. */
export interface FilledLine {
  line: paper.Path;
  shapes: paper.Item[];
}

/** More corners than a dash along a curve has: a big filled shape, or a picture. */
const MOST_POINTS = 200;

/** Whether an item is filled, with no line round it and nothing made from it. White is paper. */
function isFill(item: paper.Item): boolean {
  if (!["Path", "CompoundPath", "Shape"].includes(item.className) || !item.fillColor || (item.strokeColor && item.strokeWidth > 0)) return false;
  return !item.fillColor.gradient && item.fillColor.alpha > 0 && item.fillColor.toCSS(true) !== "#ffffff" && !isAttached(item);
}

/** The points round a path, close enough together for one as small as a dash. */
function pointsRound(path: paper.Path): paper.Point[] {
  if (path.segments.some((s) => s.hasHandles())) path.flatten(0.05);
  return path.segments.map((s) => s.point);
}

/** The lines in a layer whose dashes are filled shapes, each on the layer its shapes are on. */
export function filledLinesIn(layer: paper.Layer): FilledLine[] {
  const leaves: paper.Item[] = [];
  collectLeafItems(layer, leaves, true);
  return filledLinesAmong(leaves);
}

/** How many shapes in a row are looked at, in each of three places, to tell whether there are filled dashes. */
const SAMPLE_RUN = 2000;

/**
 * Some of the lines in these layers whose dashes are filled shapes: from the first, middle and last shapes, as
 * finding them all can take seconds. Enough to say that a pattern has them.
 */
export function someFilledLines(layers: readonly paper.Layer[]): paper.Path[] {
  return layers.flatMap((layer) => {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves, true);
    const fills = leaves.filter(isFill);
    const middle = Math.floor((fills.length - SAMPLE_RUN) / 2);
    const some = fills.length <= 3 * SAMPLE_RUN ? fills : [0, middle, fills.length - SAMPLE_RUN].flatMap((from) => fills.slice(from, from + SAMPLE_RUN));
    return filledLinesAmong(some).map((l) => l.line);
  });
}

function filledLinesAmong(leaves: readonly paper.Item[]): FilledLine[] {
  const shapes: FilledShape[] = [];
  const items = new Map<string, paper.Item>();
  for (const item of leaves) {
    if (!isFill(item)) continue;
    // Dashes can be drawn one by one, or many in one go.
    if (item.className !== "CompoundPath" && Math.max(item.bounds.width, item.bounds.height) > LONGEST_DASH) continue;
    const paint = `${item.fillColor!.toCSS(true)} ${item.data?.layer ?? ""}`;
    pathsInLayer(item).forEach((path, i) => {
      if (path.segments.length > MOST_POINTS || Math.max(path.bounds.width, path.bounds.height) > LONGEST_DASH) return;
      const id = `${item.id} ${i}`;
      shapes.push({ id, paint, points: pointsRound(path) });
      items.set(id, item);
    });
  }
  return filledRows(shapes).map(({ width, dashes, points, ids }) => {
    const drawnWith = [...new Set(ids.map((id) => items.get(id)!))];
    const [first] = drawnWith;
    const line = new paperScope!.Path({ segments: points.map((p) => [p.x, p.y]), insert: false });
    refitPath(paperScope!, line);
    // Like a pattern's own lines, whose widths and dashes are in the file's units.
    line.set({ strokeColor: first.fillColor!.clone(), strokeWidth: width / PX_SCALE, strokeScaling: false, dashArray: dashes.map((n) => n / PX_SCALE), opacity: first.opacity });
    const { layer: onLayer, splitSource } = first.data ?? {};
    line.data = { ...(onLayer ? { layer: onLayer } : {}), ...(splitSource ? { splitSource } : {}) };
    return { line, shapes: drawnWith };
  });
}

/** Does something with these lines in their layers, as if the pattern was drawn with them, and takes them out again. */
export function withFilledLines<T>(filled: readonly { layer: paper.Layer; lines: readonly FilledLine[] }[], run: () => T): T {
  for (const { layer, lines } of filled) layer.addChildren(lines.map((l) => l.line));
  try {
    return run();
  } finally {
    for (const { lines } of filled) for (const { line } of lines) line.remove();
  }
}

/** Whether there's a filled dash of a line at a point, in these layers. */
export function isFilledDashAt(pt: paper.Point, tolerance: number, layers: readonly paper.Layer[]): boolean {
  const item = findPatternStrokeAtPoint(pt, tolerance, [...layers]);
  return !!item && isFill(item) && filledLinesIn(item.layer!).some((l) => l.shapes.includes(item));
}

/**
 * What's left of a shape once the lines made from it are drawn: null when it's all dashes of theirs. One item
 * can have other things in it than dashes.
 */
export function besideFilledLines(shape: paper.Item, lines: readonly paper.Path[]): paper.Item | null {
  if (shape.className !== "CompoundPath") return null;
  const runs = lines.map((l) => {
    const flat = l.clone({ insert: false }) as paper.Path;
    flat.flatten(0.25);
    return { points: flat.segments.map((s) => s.point), reach: l.strokeWidth * PX_SCALE };
  });
  const isDash = ({ segments }: paper.Path) =>
    runs.some(({ points, reach }) => segments.every(({ point }) => points.some((p, i) => i > 0 && pointToSegment(point, points[i - 1], p).distSq <= reach * reach)));
  const others = pathsInLayer(shape).flatMap((path, i) => (Math.max(path.bounds.width, path.bounds.height) <= LONGEST_DASH && isDash(path) ? [] : [i]));
  if (others.length === 0) return null;
  const left = shape.clone({ insert: false }) as paper.CompoundPath;
  [...left.children].forEach((child, i) => !others.includes(i) && child.remove());
  return left;
}
