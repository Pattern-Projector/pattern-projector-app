/**
 * Show original: an altered piece as it was before any of its alterations, dashed over it. On top
 * of the piece, in its own layer: under it, a page's white paper or a fill in the piece would hide
 * it. It's only on screen: not saved, not a step in the history, and not something to select.
 */
import * as Engine from "@/views/edit/engine";
import { PATH_COLOR } from "@/views/edit/engine/ink";
import { alterState } from "./state";
import { outlinesOf } from "./utils";

/** The name of the original being shown, or null. */
let shown: string | null = null;
let drawn: { group: paper.Group; key: string } | null = null;

export function isOriginalShown(original: string): boolean {
  return shown === original;
}

export function setOriginalShown(original: string | null) {
  shown = original;
}

/** The piece standing in for an original: the copy being altered, or the altered piece. */
function standInFor(original: string): paper.Layer | null {
  const layers = Engine.paperScope?.project.layers ?? [];
  if (alterState.mode !== "none") {
    if ((alterState.stepOriginalName ?? alterState.originalLayerName) !== original) return null;
    return layers.find((l) => l.name === alterState.alteredLayerName) ?? null;
  }
  return layers.find((l) => Engine.alterationOriginalName(l) === original && Engine.isLayerVisible(l)) ?? null;
}

function pathsOf(outlines: paper.PathItem[]): paper.Path[] {
  return outlines.flatMap((o) => (o.className === "CompoundPath" ? (o.children as paper.Path[]) : [o as paper.Path]));
}

/** How close counts as on the piece's outline, in pattern units. */
const SAME = 0.75;

/** Points evenly along paths, `step` apart. */
function pointsAlong(paths: paper.Path[], step: number): paper.Point[] {
  return paths.flatMap((p) => Array.from({ length: Math.ceil(p.length / step) }, (_, i) => p.getPointAt(i * step)));
}

/**
 * Where the original goes to lie under the piece, which may have been moved, turned or flipped
 * since it was altered: the move that lays the most of its outline along the piece's, since an
 * alteration leaves part of a piece as it was. Where it is, if nothing does better; and only moved,
 * not turned or flipped, if that fits a good part of it, since the part that pivoted fits turned (and can be the bigger part).
 */
export function alignTo(from: paper.Path[], to: paper.Path[]): paper.Matrix {
  const scope = Engine.paperScope!;
  const cell = (x: number, y: number) => `${Math.round(x / SAME)},${Math.round(y / SAME)}`;
  const taken = new Set(pointsAlong(to, SAME / 2).map((p) => cell(p.x, p.y)));
  const onPiece = (p: paper.Point) => {
    for (const dx of [-SAME, 0, SAME]) for (const dy of [-SAME, 0, SAME]) if (taken.has(cell(p.x + dx, p.y + dy))) return true;
    return false;
  };
  const length = from.reduce((n, p) => n + p.length, 0);
  const points = pointsAlong(from, Math.max(length / 160, SAME));
  const fit = (m: paper.Matrix) => points.reduce((n, p) => n + (onPiece(m.transform(p)) ? 1 : 0), 0);
  const sides = (paths: paper.Path[]) =>
    paths
      .flatMap((p) => p.curves.map((c) => ({ a: c.point1, b: c.point2, length: c.point1.getDistance(c.point2) })))
      .filter((s) => s.length > 4 * SAME)
      .sort((x, y) => y.length - x.length);

  let best = new scope.Matrix();
  let bestFit = fit(best);
  let moved = best;
  let movedFit = bestFit;
  const toSides = sides(to);
  const origin = new scope.Point(0, 0);
  // The longest first: a short side's angle is a poor guide to how far the piece has turned.
  for (const { a, b, length: side } of sides(from).slice(0, 24)) {
    for (const target of toSides) {
      if (Math.abs(target.length - side) > SAME) continue;
      // Either way round, as it is and flipped over.
      for (const [start, end] of [[target.a, target.b], [target.b, target.a]]) {
        for (const flip of [1, -1]) {
          const m = new scope.Matrix()
            .translate(start)
            .rotate(end.subtract(start).angle, origin)
            .scale(1, flip)
            .rotate(-b.subtract(a).angle, origin)
            .translate(a.multiply(-1));
          const f = fit(m);
          if (f > bestFit) [best, bestFit] = [m, f];
          if (f > movedFit && flip === 1 && Math.abs(m.b) < 0.01 && m.a > 0) [moved, movedFit] = [m, f];
        }
      }
    }
  }
  return movedFit >= bestFit * 0.5 ? moved : best;
}

/** Draws the original being shown, or takes it off. Called with the rest of the canvas's drawing, and does nothing while it's as drawn. */
export function syncShownOriginal() {
  const project = Engine.paperScope?.project;
  if (!project) return;
  const original = shown ? project.layers.find((l) => l.name === shown) : null;
  const piece = shown && original ? standInFor(shown) : null;
  if (!original || !piece) {
    drawn?.group.remove();
    drawn = null;
    return;
  }
  // Its lines, not the drawn original's (a helper in it).
  const b = Engine.getLayerContentBounds(piece, true) ?? piece.bounds;
  const key = [shown, piece.id, Engine.historyStamp(), b.x, b.y, b.width, b.height, ...(Engine.settings.patternLayers ?? []).map((l) => l.visible)].join("|");
  if (drawn?.key === key && drawn.group.parent === piece) {
    // Above the piece's lines; other helpers on top can stay there.
    if (piece.children.slice(drawn.group.index + 1).some((c) => !c.data?.isHelper)) piece.addChild(drawn.group);
    return;
  }
  drawn?.group.remove();
  const scope = Engine.paperScope!;
  const outlines = outlinesOf(original, true);
  // While it's being altered, the piece is where the original is.
  const move = alterState.mode !== "none" ? new scope.Matrix() : alignTo(pathsOf(outlines), pathsOf(outlinesOf(piece, true)));
  const group = new scope.Group({ insert: false });
  group.data = { isHelper: true, isShownOriginal: true };
  for (const outline of outlines) {
    const ghost = outline.clone({ insert: false });
    ghost.data = { isHelper: true };
    ghost.selected = false;
    ghost.visible = true;
    ghost.transform(move);
    ghost.strokeColor = new scope.Color(PATH_COLOR);
    ghost.dashArray = [5, 4];
    ghost.strokeWidth = 1.5;
    ghost.strokeScaling = false;
    ghost.opacity = 0.6;
    ghost.fillColor = null;
    group.addChild(ghost);
  }
  piece.addChild(group);
  drawn = { group, key };
}
