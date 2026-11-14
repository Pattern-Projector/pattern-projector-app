/**
 * How each piece is cut on the fabric layout, and the copies Lay out shows for it: a mirrored
 * copy for a pair, the other half of a piece cut on the fold, a second copy for two on the fold.
 *
 * The copies are made from their piece when Lay out opens and taken away when it closes. They're
 * never part of the pattern: not saved, not in the history, not downloaded (see
 * detachLayoutCopies). What is kept, on the piece, is its cut choice, which straight edge is its
 * fold, and where its copies were put, so the layout comes back the same after undo or reopening.
 */
import { t } from "@/lib/i18n";
import type { CutInfo } from "@/lib/pattern-geometry/annotations";
import { paperScope, settings, isLayoutCopy, detachLayoutCopies } from "./state";
import { getFabricArea, getLayerContentBounds, getLayerGrainInfo, getLayoutSummary, getPieceOutlines, getPieceShapes, straightRuns, type StraightRun } from "./layout";

/** How a piece is cut: left out, once, a mirrored pair, on the fold, or two on the fold. */
export type CutChoice = "skip" | "one" | "pair" | "fold" | "pairFold";

interface PieceLayoutData {
  cut?: CutChoice;
  /** Where each copy was put: the matrix from the piece to the copy (paper.js Matrix values). */
  copies?: number[][];
}

const COPY_GAP_PX = 24;

function layoutData(layer: paper.Layer): PieceLayoutData {
  return (layer.data?.layout as PieceLayoutData | undefined) ?? {};
}

function setLayoutData(layer: paper.Layer, next: PieceLayoutData) {
  layer.data = { ...layer.data, layout: next };
}

/** The pieces that can go on the layout: the pattern's layers, not Lay out's own copies. */
export function getLayoutPieces(): paper.Layer[] {
  return paperScope?.project?.layers.filter((l) => l.name !== "Background" && !l.data?.isHelper && !isLayoutCopy(l)) ?? [];
}

/** A piece's cut choice: the one chosen, otherwise worked out from its cutting note. */
export function getCutChoice(layer: paper.Layer): CutChoice {
  const chosen = layoutData(layer).cut;
  if (chosen) return chosen;
  const info = layer.data?.cutInfo as CutInfo | undefined;
  const two = (info?.count ?? 1) >= 2;
  if (info?.onFold) return two ? "pairFold" : "fold";
  return two ? "pair" : "one";
}

export function setCutChoice(layer: paper.Layer, cut: CutChoice) {
  // A new choice starts its copies afresh.
  setLayoutData(layer, { cut });
}

export function isCutOnFold(cut: CutChoice): boolean {
  return cut === "fold" || cut === "pairFold";
}

/**
 * What the layout needs for a cut choice: whether the piece is unfolded (its other half shown),
 * how many copies, and whether they're mirrored. On folded fabric each placement cuts two
 * layers: a pair needs one placement, and a piece on the fold goes against the fabric's fold.
 */
function layoutNeeds(cut: CutChoice, folded: boolean): { half: boolean; copies: number; mirrored: boolean } {
  if (cut === "skip" || cut === "one") return { half: false, copies: 0, mirrored: false };
  if (cut === "pair") return folded ? { half: false, copies: 0, mirrored: false } : { half: false, copies: 1, mirrored: true };
  if (cut === "fold") return { half: !folded, copies: 0, mirrored: false };
  return { half: !folded, copies: 1, mirrored: false };
}

// ---- The fold edge: a straight side of the piece's outline ----

/** The piece's outline: its largest outline (a pattern with several sizes: the biggest). */
function findOutline(root: paper.Item): paper.Path | null {
  let best: paper.Path | null = null;
  for (const { path } of getPieceOutlines(root, (item) => isInHalf(item, root))) {
    if (!best || Math.abs(path.area) > Math.abs(best.area)) best = path;
  }
  return best;
}

/** The outline of a piece, a copy (a layer) or an unfolded half (a group). */
export function getPieceOutline(root: paper.Item): paper.Path | null {
  return findOutline(root);
}

/** Inside an unfolded half (below `root`): not the piece's own outline. */
function isInHalf(item: paper.Item, root: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur !== root && cur.className !== "Layer"; cur = cur.parent) {
    if (cur.data?.isLayoutHalf) return true;
  }
  return false;
}

/** The straight sides of an outline, each as long as it runs. */
function straightSides(outline: paper.Path): StraightRun[] {
  return straightRuns(outline).filter((run) => run.length > 1);
}

/** Whether a side takes in the outline's curve `index`. */
function sideHas(side: StraightRun, index: number): boolean {
  return side.first <= side.last ? index >= side.first && index <= side.last : index >= side.first || index <= side.last;
}

/** How far a point is from a side. */
function distanceToSide(side: StraightRun, pt: paper.Point): number {
  const along = side.to.subtract(side.from);
  const t = Math.max(0, Math.min(1, pt.subtract(side.from).dot(along) / Math.max(1e-9, along.dot(along))));
  return side.from.add(along.multiply(t)).getDistance(pt);
}

/**
 * Guesses the fold: the straight side nearest a "fold" label beside it ("place on fold", not the
 * cutting note in the middle of the piece); otherwise the longest straight side running the same
 * way as the grainline; otherwise the longest straight side.
 */
function guessFoldSide(layer: paper.Layer, outline: paper.Path): StraightRun | null {
  const sides = straightSides(outline);
  if (sides.length === 0) return null;
  const foldTexts = (layer.getItems({ match: (i: paper.Item) => i.className === "PointText" }) as paper.PointText[])
    .filter((txt) => /\bfold\b|pli|bruch|doblez/i.test(txt.content) && !/\bcut\s*(\d|x\s*\d|one|two|three|four)/i.test(txt.content))
    .map((txt) => txt.bounds.center);
  const grainAngle = getLayerGrainInfo(layer).axisAngle;
  const longest = Math.max(...sides.map((s) => s.length));
  const score = (side: StraightRun) => {
    // Nearer a label scores higher, so a label between two sides goes with the nearer one.
    const reach = Math.max(96, side.length * 0.15);
    const nearest = Math.min(Infinity, ...foldTexts.map((pt) => distanceToSide(side, pt)));
    const near = nearest <= reach ? 2 + (1 - nearest / reach) : 0;
    let along = false;
    if (grainAngle !== null) {
      let diff = Math.abs(((side.to.subtract(side.from).angle - grainAngle) % 180 + 180) % 180);
      if (diff > 90) diff = 180 - diff;
      along = diff <= 5;
    }
    return near + (along ? 1 : 0) + (side.length / longest) * 0.5;
  };
  return sides.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/**
 * The straight lines of a piece, each with the item it's on: its outline's sides and any other
 * straight line drawn on it (not its grainline). Any of them can be its fold.
 */
function pieceLines(layer: paper.Layer): { item: paper.Item; side: StraightRun }[] {
  const lines: { item: paper.Item; side: StraightRun }[] = [];
  for (const { item, path } of getPieceShapes(layer)) {
    if (item.data?.isNotch || isInHalf(item, layer)) continue;
    const parts = path.className === "CompoundPath" ? (path.children as paper.Path[]) : [path as paper.Path];
    for (const part of parts) {
      for (const side of straightSides(part)) lines.push({ item: path.className === "CompoundPath" ? part : item, side });
    }
  }
  return lines;
}

/** The fold picked for a piece (a line tapped on it), or null. */
function pickedFold(layer: paper.Layer): StraightRun | null {
  for (const { item, side } of pieceLines(layer)) {
    const picked = item.data?.foldSide;
    if (typeof picked === "number" && sideHas(side, picked)) return side;
  }
  return null;
}

/** The piece's fold line (the line picked, or a guess), or null when it has no straight side. */
export function getFoldEdge(layer: paper.Layer): { a: paper.Point; b: paper.Point } | null {
  let side = pickedFold(layer);
  if (!side) {
    const outline = findOutline(layer);
    side = outline ? guessFoldSide(layer, outline) : null;
  }
  return side ? { a: side.from.clone(), b: side.to.clone() } : null;
}

/** The lines that can be picked as a piece's fold: its straight lines, an inch long or more. */
export function getFoldChoices(layer: paper.Layer): { a: paper.Point; b: paper.Point }[] {
  return pieceLines(layer)
    .filter(({ side }) => side.length >= 96)
    .map(({ side }) => ({ a: side.from, b: side.to }));
}

/**
 * Makes the straight line of the piece nearest `pt` (within `tolerance`) its fold: a side of its
 * outline, or a fold line drawn on it. Returns false when there's no straight line there.
 */
export function setFoldEdgeAt(layer: paper.Layer, pt: paper.Point, tolerance: number): boolean {
  const lines = pieceLines(layer);
  let best: { item: paper.Item; side: StraightRun } | null = null;
  let bestDist = tolerance;
  for (const line of lines) {
    const d = distanceToSide(line.side, pt);
    if (d <= bestDist) {
      best = line;
      bestDist = d;
    }
  }
  if (!best) return false;
  for (const { item } of lines) {
    if (item.data?.foldSide !== undefined) {
      const data = { ...item.data };
      delete data.foldSide;
      item.data = data;
    }
  }
  best.item.data = { ...best.item.data, foldSide: best.side.first };
  return true;
}

// ---- The copies ----

/** What a copy is made of: the piece's own items, and its other half if it's unfolded. */
function copySource(layer: paper.Layer): paper.Item[] {
  return layer.children.filter((c) => c.name !== "fabricBoundary" && !c.data?.isHelper);
}

/** Reflection across the line through a and b. */
function reflectionAcross(a: paper.Point, b: paper.Point): paper.Matrix {
  const angle = (b.subtract(a).angle * Math.PI) / 180;
  const cos2 = Math.cos(2 * angle);
  const sin2 = Math.sin(2 * angle);
  return new paperScope!.Matrix(cos2, sin2, sin2, -cos2, a.x - (cos2 * a.x + sin2 * a.y), a.y - (sin2 * a.x - cos2 * a.y));
}

function addHalf(layer: paper.Layer): boolean {
  const fold = getFoldEdge(layer);
  if (!fold) return false;
  const half = new paperScope!.Group({ insert: false });
  for (const item of copySource(layer)) half.addChild(item.clone({ insert: false }));
  half.transform(reflectionAcross(fold.a, fold.b));
  half.data = { isLayoutCopy: true, isLayoutHalf: true };
  layer.addChild(half);
  return true;
}

function addCopy(layer: paper.Layer, index: number, mirrored: boolean) {
  const bounds = getLayerContentBounds(layer);
  if (!bounds) return;
  const stored = layoutData(layer).copies?.[index];
  const matrix = stored
    ? new paperScope!.Matrix(stored)
    : new paperScope!.Matrix()
        .translate(bounds.width + COPY_GAP_PX, 0)
        .append(mirrored ? new paperScope!.Matrix().scale(-1, 1, bounds.center) : new paperScope!.Matrix());
  const copy = new paperScope!.Layer({ insert: false });
  copy.name = t("Edit.layoutCopyName").replace("{name}", layer.name).replace("{n}", String(index + 2));
  copy.data = { isLayoutCopy: true, layoutCopyOf: layer.name, layoutCopyIndex: index };
  for (const item of copySource(layer)) {
    const clone = item.clone({ insert: false });
    clone.transform(matrix);
    copy.addChild(clone);
  }
  paperScope!.project.insertLayer(layer.index + 1, copy);
}

/** Takes Lay out's copies away, keeping where they were (on their pieces). */
function removeLayoutCopies() {
  if (!paperScope?.project) return;
  recordLayoutCopyPlacements();
  paperScope.project.layers.filter(isLayoutCopy).forEach((l) => l.remove());
  paperScope.project.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf }).forEach((i) => i.remove());
}

/**
 * Shows the copies each piece needs on the layout, made afresh from the piece (so changes to it
 * carry over), while Lay out is open; takes them away otherwise.
 */
export function syncLayoutCopies() {
  if (!paperScope?.project) return;
  removeLayoutCopies();
  if (settings.activeTool === "layout") addLayoutCopies();
}

function addLayoutCopies() {
  const active = paperScope!.project.activeLayer;
  const folded = !!settings.fabricDimensions.folded;
  for (const layer of getLayoutPieces()) {
    if (layer.visible === false) continue;
    const needs = layoutNeeds(getCutChoice(layer), folded);
    if (needs.half) addHalf(layer);
    for (let i = 0; i < needs.copies; i++) addCopy(layer, i, needs.mirrored);
  }
  if (active && active.isInserted()) active.activate();
}

// ---- The layout in the saved pattern ----

const METADATA_ID = "pattern-projector-layout";

/**
 * Gets the pattern ready to save with its layout, once it has one (pieces on a fabric with a
 * size): its copies and unfolded halves, and the fabric's outline (with the fold), so the
 * projector shows the layout and the fabric can be lined up with it. Returns what undoes it.
 * With no layout, the copies are left out.
 */
export function addLayoutForSaving(): () => void {
  const area = getFabricArea();
  if (!paperScope?.project || !area || !getLayoutSummary()) return detachLayoutCopies();
  const madeCopies = settings.activeTool !== "layout";
  if (madeCopies) addLayoutCopies();

  const fabric = new paperScope.Layer({ name: t("Edit.fabric"), insert: false });
  fabric.data = { isLayoutFabric: true };
  const edge = new paperScope.Path.Rectangle({ point: [0, 0], size: [area.width, area.length], insert: false });
  edge.strokeColor = new paperScope.Color("#2563eb");
  edge.strokeWidth = 2;
  edge.data = { isLayoutFabricEdge: true };
  fabric.addChild(edge);
  if (area.folded) {
    const fold = new paperScope.Path.Line({ from: [0, 0], to: [0, area.length], insert: false });
    fold.strokeColor = new paperScope.Color("#2563eb");
    fold.strokeWidth = 4;
    fold.dashArray = [12, 8];
    fabric.addChild(fold);
  }
  paperScope.project.insertLayer(0, fabric);
  return () => {
    fabric.remove();
    if (madeCopies) removeLayoutCopies();
  };
}

/** The fabric's settings, in a metadata block of the saved SVG. */
export function withLayoutMetadata(svg: string): string {
  const fab = settings.fabricDimensions;
  if (!(fab.width > 0 && fab.length > 0)) return svg;
  const block = `<metadata id="${METADATA_ID}">${JSON.stringify({ fabric: fab }).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</metadata>`;
  return svg.replace(/(<svg\b[^>]*>)/, `$1${block}`);
}

/** The fabric's settings saved in an SVG (see withLayoutMetadata), or null. */
export function readLayoutMetadata(svg: string): { fabric: Partial<typeof settings.fabricDimensions> } | null {
  try {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const text = doc.getElementById(METADATA_ID)?.textContent;
    const parsed = text ? JSON.parse(text) : null;
    return parsed && typeof parsed.fabric === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * After opening a saved pattern: the corner of the fabric it was laid out on, so the pieces can
 * go back where they were on it. Then takes the saved copies and fabric outline away (Lay out
 * makes them afresh from the pieces).
 */
export function takeLayoutFromImport(root: paper.Item): paper.Point | null {
  const edge = root.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutFabricEdge })[0];
  const corner = edge ? edge.bounds.topLeft.clone() : null;
  root
    .getItems({ match: (i: paper.Item) => !!i.data?.isLayoutFabric || !!i.data?.isLayoutCopy })
    .forEach((i) => i.remove());
  return corner;
}

/** The first path with three points or more, in the order a clone keeps. */
function firstPath(items: paper.Item[]): paper.Path | null {
  for (const root of items) {
    const paths = (root.className === "Path" ? [root] : root.getItems({ match: (i: paper.Item) => i.className === "Path" })) as paper.Path[];
    const path = paths.find((p) => p.segments.length >= 3);
    if (path) return path;
  }
  return null;
}

/**
 * Three points of a path that aren't in a line, by segment: the first, the one farthest from it,
 * and the one farthest from the line between them. A copy is a clone of its piece, and laying out
 * only moves and turns them, so the copy's same segments are the same points moved.
 */
function referenceSegments(path: paper.Path): number[] | null {
  const pts = path.segments.map((seg) => seg.point);
  const p0 = pts[0];
  const i1 = pts.reduce((best, p, i) => (p.getDistance(p0) > pts[best].getDistance(p0) ? i : best), 0);
  const dir = pts[i1].subtract(p0);
  const off = (p: paper.Point) => Math.abs(dir.cross(p.subtract(p0)));
  const i2 = pts.reduce((best, p, i) => (off(p) > off(pts[best]) ? i : best), 0);
  return off(pts[i2]) > 1e-3 * Math.max(1, dir.length) ** 2 ? [0, i1, i2] : null;
}

/** The matrix taking three points to three others. */
function matrixFrom(src: paper.Point[], dst: paper.Point[]): paper.Matrix | null {
  const [p0, p1, p2] = src;
  const det = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
  if (Math.abs(det) < 1e-9) return null;
  const solve = (v0: number, v1: number, v2: number) => {
    const a = ((v1 - v0) * (p2.y - p0.y) - (v2 - v0) * (p1.y - p0.y)) / det;
    const c = ((p1.x - p0.x) * (v2 - v0) - (p2.x - p0.x) * (v1 - v0)) / det;
    return { a, c, t: v0 - a * p0.x - c * p0.y };
  };
  const x = solve(dst[0].x, dst[1].x, dst[2].x);
  const y = solve(dst[0].y, dst[1].y, dst[2].y);
  return new paperScope!.Matrix(x.a, y.a, x.c, y.c, x.t, y.t);
}

/** Keeps where each copy is, on its piece, as the matrix from the piece to the copy. */
export function recordLayoutCopyPlacements() {
  if (!paperScope?.project) return;
  for (const copy of paperScope.project.layers.filter(isLayoutCopy)) {
    const piece = paperScope.project.layers.find((l) => l.name === copy.data.layoutCopyOf && !isLayoutCopy(l));
    if (!piece) continue;
    const piecePath = firstPath(copySource(piece));
    const copyPath = firstPath(copy.children);
    const indices = piecePath && referenceSegments(piecePath);
    if (!piecePath || !copyPath || !indices || copyPath.segments.length !== piecePath.segments.length) continue;
    const matrix = matrixFrom(
      indices.map((i) => piecePath.segments[i].point),
      indices.map((i) => copyPath.segments[i].point),
    );
    if (!matrix) continue;
    const data = layoutData(piece);
    const copies = [...(data.copies ?? [])];
    copies[copy.data.layoutCopyIndex] = matrix.values.map((v) => Math.round(v * 1e6) / 1e6);
    if (JSON.stringify(copies) !== JSON.stringify(data.copies)) setLayoutData(piece, { ...data, copies });
  }
}
