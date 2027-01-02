/**
 * The lines on a piece that decide how it's laid out: its grainline, and the side that goes on the
 * fold. They're shown for the piece whose cutting is open in the drawer, and a tap chooses them.
 */
import { renderGrainlineContent } from "./tools/grainline";
import { confirmCutting, getCutting, getStraightLines, isFoldPicked, keepGuessedFold } from "./layout-copies";
import { getLayerGrainInfo, isShownIn } from "./layout";
import { paperScope } from "./state";
import { isSetAside } from "./original-lines";
import { keepLayer } from "./layers";

// ---- Grainline ----

/** A piece's grainline, and whether it's still a guess (found in the pattern, not yet looked at). */
export function getGrainline(layer: paper.Layer): { a: paper.Point; b: paper.Point; guessed: boolean } | null {
  const info = getLayerGrainInfo(layer);
  const group = info.glGroup;
  const a = group?.data?.startPt as paper.Point | undefined;
  const b = group?.data?.endPt as paper.Point | undefined;
  if (!group || !a || !b) return null;
  return { a: a.clone(), b: b.clone(), guessed: !!group.data?.madeBySplit && !group.data?.grainlineConfirmed };
}

/** Whether a piece's grainline is showing: not with its layer or the piece hidden. */
export function isGrainlineShown(layer: paper.Layer): boolean {
  const group = getLayerGrainInfo(layer).glGroup;
  return !!group && layer.visible && isShownIn(group, layer) && group.children.some((c) => c.visible);
}

/** Makes the line from a to b the piece's grainline, in place of the one it had (which is taken away). */
export function setGrainlineAt(layer: paper.Layer, a: paper.Point, b: paper.Point): boolean {
  if (!paperScope) return false;
  const old = layer.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline }) as paper.Group[];
  const arrows = old[0]?.data?.grainlineArrows ?? "both";
  // A line drawn on its own (two points, nothing else) is the grainline now, not another line under it.
  const own = layer.getItems({
    match: (i: paper.Item) =>
      i.className === "Path" &&
      !isSetAside(i) &&
      isShownIn(i, layer) &&
      !i.data?.isGrainline &&
      !i.parent?.data?.isGrainline &&
      (i as paper.Path).segments.length === 2 &&
      !(i as paper.Path).closed &&
      ((i as paper.Path).firstSegment.point.getDistance(a) < 1 && (i as paper.Path).lastSegment.point.getDistance(b) < 1),
  });
  // It's hidden with the layer of the line it's made from, or lies along.
  const along = own[0] ?? layer.getItem({
    match: (i: paper.Item) =>
      (i.className === "Path" || i.className === "CompoundPath") &&
      typeof i.data?.layer === "string" &&
      isShownIn(i, layer) &&
      [a, b].every((pt) => (i as paper.PathItem).getNearestPoint(pt).getDistance(pt) < 1),
  });
  own.forEach((i) => i.remove());
  for (const g of old) {
    if (g.data?.madeBySplit) {
      const lines = g.children.filter((c) => !c.data?.splitGuide);
      if (!g.matrix.isIdentity()) lines.forEach((c) => c.transform(g.matrix));
      g.parent.insertChildren(g.index, lines);
    }
    g.remove();
  }
  const group = new paperScope.Group();
  renderGrainlineContent(group, a.clone(), b.clone(), arrows, "");
  group.data = { ...group.data, grainlineConfirmed: true };
  if (along) keepLayer(along, group);
  layer.addChild(group);
  return true;
}

/**
 * The line a tap is on, nearest first: a line inside the piece (it can be the grainline) or a side
 * of its outline (it can be the fold, but only while something is cut on the fold). While choosing the
 * fold, any straight line will do if there's no side there, as the outline isn't always found.
 * `lines` are the piece's straight lines, when they're already worked out (it takes a while on a big pattern).
 */
export function findLineAt(
  layer: paper.Layer,
  pt: paper.Point,
  tolerance: number,
  only?: "grain" | "fold",
  lines = getStraightLines(layer),
): { kind: "grain" | "fold"; a: paper.Point; b: paper.Point } | null {
  const near = (a: paper.Point, b: paper.Point) => {
    const along = b.subtract(a);
    const t = Math.max(0, Math.min(1, pt.subtract(a).dot(along) / Math.max(1e-9, along.dot(along))));
    return a.add(along.multiply(t)).getDistance(pt);
  };
  const foldable = getCutting(layer).rows.some((row) => row.onFold);
  type Hit = { kind: "grain" | "fold"; a: paper.Point; b: paper.Point; dist: number };
  let best: Hit | null = null;
  let inside: Hit | null = null;
  for (const line of lines) {
    const dist = near(line.a, line.b);
    if (dist > tolerance) continue;
    if (only === "fold" && !line.outline) {
      if (!inside || dist < inside.dist) inside = { kind: "fold", a: line.a, b: line.b, dist };
      continue;
    }
    const kind = line.outline
      ? only === "fold" || (only !== "grain" && foldable) ? "fold" : null
      : "grain";
    if (kind && (!best || dist < best.dist)) best = { kind, a: line.a, b: line.b, dist };
  }
  return best ?? inside;
}

/**
 * Opening a piece's cutting checks it: the piece's cutting, its fold (if anything is cut on the fold) and its grainline
 * are the person's now, not guesses, as they are.
 */
export function confirmPiece(layer: paper.Layer) {
  confirmCutting(layer);
  if (getCutting(layer).rows.some((row) => row.onFold) && !isFoldPicked(layer)) keepGuessedFold(layer);
  const grain = layer.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline }) as paper.Group[];
  for (const group of grain) group.data = { ...group.data, grainlineConfirmed: true };
}
