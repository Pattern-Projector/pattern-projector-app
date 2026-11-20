/**
 * Check pieces: looking at one piece at a time to see how it will be cut. This is the state of
 * that (which pieces, which one) and what it changes in the pattern: the other pieces hidden,
 * the grainline and the fold chosen, and a piece's cutting confirmed. The card and the drawing
 * are in views/edit/check-pieces.ts.
 */
import type { CutRow } from "@/lib/cutting";
import { renderGrainlineContent } from "./tools/grainline";
import { confirmCutting, getCutting, getLayoutPieces, getStraightLines, isFoldPicked, keepGuessedFold, makePreviewItems } from "./layout-copies";
import { ensureFabricsFor } from "./fabrics";
import { getLayerContentBounds, getLayerGrainInfo } from "./layout";
import { paperScope, settings, setFocusHidden, type EditSettings } from "./state";

interface CheckState {
  /** The pieces to look at, by name, in order. */
  names: string[];
  index: number;
  /** The tool to go back to when it's done. */
  returnTool: EditSettings["activeTool"];
}

let checking: CheckState | null = null;

export function isCheckingPieces(): boolean {
  return checking !== null && settings.activeTool === "check";
}

/**
 * Puts things right when Check pieces and the pattern have come apart (undo went back to before
 * it started, or the piece looked at is gone): the other pieces shown, the tool it came from
 * back. True when it had to.
 */
export function repairCheckPieces(): boolean {
  if (!checking || (settings.activeTool === "check" && getCheckedPiece())) return false;
  const back = stopCheckPieces();
  if (settings.activeTool === "check") settings.activeTool = back;
  return true;
}

/** Every piece that is cut, in order: Markings isn't one. */
export function getCheckablePieceNames(): string[] {
  return getLayoutPieces()
    .filter((l) => !l.data?.isMarkings && l.name !== "Markings")
    .map((l) => l.name);
}

/** The piece being looked at. */
export function getCheckedPiece(): paper.Layer | null {
  if (!checking) return null;
  return getLayoutPieces().find((l) => l.name === checking!.names[checking!.index]) ?? null;
}

/** Which piece this is of how many. */
export function getCheckProgress(): { index: number; total: number } | null {
  return checking ? { index: checking.index, total: checking.names.length } : null;
}

/**
 * Starts looking at `names` from `start`. Returns false with no piece to look at. The tool it
 * was opened from is kept (Lay out comes back to Lay out).
 */
export function startCheckPieces(names: string[], start = 0): boolean {
  const known = new Set(getLayoutPieces().map((l) => l.name));
  const list = names.filter((n) => known.has(n));
  if (list.length === 0) return false;
  const from = settings.activeTool === "check" ? (checking?.returnTool ?? "select") : settings.activeTool;
  checking = { names: list, index: Math.max(0, Math.min(start, list.length - 1)), returnTool: from };
  return true;
}

/** Goes to the next piece (or the previous, with a negative step). False at either end. */
export function stepCheckPiece(step: number): boolean {
  if (!checking) return false;
  const next = checking.index + step;
  if (next < 0 || next >= checking.names.length) return false;
  checking.index = next;
  return true;
}

/** A piece looked at was renamed. */
export function renameCheckedPiece(from: string, to: string) {
  if (checking) checking.names = checking.names.map((n) => (n === from ? to : n));
}

/**
 * Shows only the piece being looked at (it's the pieces' own visibility that changes, and only on
 * screen: see withFocusShown). Safe to run again after anything redraws or restores the pattern.
 */
export function syncCheckFocus() {
  if (!paperScope?.project) return;
  const current = getCheckedPiece();
  const hidden: paper.Layer[] = [];
  for (const layer of paperScope.project.layers) {
    if (layer.name === "Background") continue;
    if (checking && current) {
      if (layer === current) layer.visible = true;
      else {
        if (layer.visible !== false) layer.visible = false;
        hidden.push(layer);
      }
    }
  }
  setFocusHidden(checking ? hidden : []);
}

/**
 * Stops looking at pieces: the others are shown again (but the ones hidden in the pattern stay
 * hidden), and the tool it came from is returned.
 */
export function stopCheckPieces(): EditSettings["activeTool"] {
  const back = checking?.returnTool ?? "select";
  setFocusHidden([]);
  if (paperScope?.project) {
    const hiddenInPattern = new Set(settings.hiddenPieceNames ?? []);
    for (const layer of paperScope.project.layers) {
      if (layer.name === "Background") continue;
      layer.visible = !hiddenInPattern.has(layer.name);
    }
  }
  checking = null;
  return back;
}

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

/** Makes the line from a to b the piece's grainline, in place of the one it had (which is taken away). */
export function setGrainlineAt(layer: paper.Layer, a: paper.Point, b: paper.Point): boolean {
  if (!paperScope) return false;
  const old = layer.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline }) as paper.Group[];
  const arrows = old[0]?.data?.grainlineArrows ?? "both";
  // A line drawn on its own (two points, nothing else) is the grainline now, not another line under it.
  const own = layer.getItems({
    match: (i: paper.Item) =>
      i.className === "Path" &&
      !i.data?.isGrainline &&
      !i.parent?.data?.isGrainline &&
      (i as paper.Path).segments.length === 2 &&
      !(i as paper.Path).closed &&
      ((i as paper.Path).firstSegment.point.getDistance(a) < 1 && (i as paper.Path).lastSegment.point.getDistance(b) < 1),
  });
  own.forEach((i) => i.remove());
  old.forEach((g) => g.remove());
  const group = new paperScope.Group();
  renderGrainlineContent(group, a.clone(), b.clone(), arrows);
  group.data = { ...group.data, grainlineConfirmed: true };
  layer.addChild(group);
  return true;
}

/**
 * The line a tap is on, nearest first: a line inside the piece (it can be the grainline) or a side
 * of its outline (it can be the fold, but only while something is cut on the fold).
 */
export function findLineAt(layer: paper.Layer, pt: paper.Point, tolerance: number): { kind: "grain" | "fold"; a: paper.Point; b: paper.Point } | null {
  const near = (a: paper.Point, b: paper.Point) => {
    const along = b.subtract(a);
    const t = Math.max(0, Math.min(1, pt.subtract(a).dot(along) / Math.max(1e-9, along.dot(along))));
    return a.add(along.multiply(t)).getDistance(pt);
  };
  const foldable = getCutting(layer).rows.some((row) => row.onFold);
  let best: { kind: "grain" | "fold"; a: paper.Point; b: paper.Point; dist: number } | null = null;
  for (const line of getStraightLines(layer)) {
    const kind = line.outline ? (foldable ? "fold" : null) : "grain";
    if (!kind) continue;
    const dist = near(line.a, line.b);
    if (dist <= tolerance && (!best || dist < best.dist)) best = { kind, a: line.a, b: line.b, dist };
  }
  return best;
}

// ---- Confirming ----

/**
 * "Looks right": the grainline, the fold (if anything is cut on it) and the rows are the person's now,
 * not guesses. The fabrics the rows are on are added to the pattern.
 */
export function confirmPiece(layer: paper.Layer) {
  ensureFabricsFor(getCutting(layer).rows);
  confirmCutting(layer);
  if (getCutting(layer).rows.some((row) => row.onFold) && !isFoldPicked(layer)) keepGuessedFold(layer);
  const grain = layer.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline }) as paper.Group[];
  for (const group of grain) group.data = { ...group.data, grainlineConfirmed: true };
}

/** Where the piece and what it's cut as (its row) lie, for fitting them in view. */
export function getCheckBounds(layer: paper.Layer, row: CutRow | null): paper.Rectangle | null {
  let bounds = getLayerContentBounds(layer);
  for (const item of makePreviewItems(layer, row)) {
    bounds = bounds ? bounds.unite(item.bounds) : item.bounds.clone();
    item.remove();
  }
  return bounds;
}
