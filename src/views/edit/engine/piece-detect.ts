/**
 * Paper.js adapter for auto-detecting pattern pieces, their names, cutting notes, and grainlines,
 * and applying the split to create one Paper.js layer per piece.
 */
import { isPaperColor } from "./paper-color";
import { t } from "@/lib/i18n";
import { assignItemsToPieces, detectPiecesByLayer, type DetectedPiece, type PieceItem } from "@/lib/pattern-geometry/pieces";
import type { Loop } from "@/lib/pattern-geometry/loops";
import type { GrainlineChoices, PatternTextItem } from "@/lib/pattern-geometry/annotations";
import { bboxOf, pointInPolygon, polygonArea, polylineLength, samplePolyline } from "@/lib/pattern-geometry/polygon";
import type { Point2D, Polyline, Stroke } from "@/lib/pattern-geometry/types";
import {
  buildPlanFromPieces,
  computePiecePlan,
  EDIT_PIECE_OPTIONS,
  findStitchLine,
  PX_SCALE,
  namePlanPieces,
  type DetectedPiecePlan,
  type PieceDetectionPlan,
  type PieceScene,
  type PiecePlanRequest,
  type PiecePlanResult,
  type StrokeStyleSummary,
  type TextStyleSummary,
} from "./piece-plan";
import { isLayoutCopy, paperScope, settings } from "./state";
import { pushHistory } from "./history";
import { isMadeByHand, paperSafeName, uniquePieceName } from "./io";
import { dropOrphanedOriginals, dropPieceLayers, keepLayer } from "./layers";
import { adoptPrintedSeamAllowance, forgetPrintedSeamAllowance } from "./seam";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { guessSizes } from "@/lib/pattern-geometry/sizes";
import { isSetAside } from "./original-lines";
import { sizeOrderPieceAmong } from "./size-outlines";

export type { PieceDetectionPlan } from "./piece-plan";

/** The pattern's layers Split works on: shown, and not pieces made by hand (which it leaves as they are). */
function getVisiblePatternLayers(): paper.Layer[] {
  if (!paperScope?.project) return [];
  return paperScope.project.layers.filter(
    (l) =>
      l.name !== "Background" &&
      !l.data?.isHelper &&
      !l.data?.isMarkings &&
      l.name !== "Markings" &&
      !isLayoutCopy(l) &&
      l.visible !== false &&
      !settings.hiddenPieceNames?.includes(l.name) &&
      !isMadeByHand(l),
  );
}

/** Cumulative transform matrix from `item.parent` up to its `Layer`. */
function getAncestorMatrixToLayer(item: paper.Item): paper.Matrix {
  const m = new paperScope!.Matrix();
  const chain: paper.Matrix[] = [];
  let curr: paper.Item | null = item.parent;
  while (curr && curr.className !== "Layer" && curr.className !== "Project") {
    if (curr.matrix && !curr.matrix.isIdentity()) {
      chain.push(curr.matrix);
    }
    curr = curr.parent;
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    m.append(chain[i]);
  }
  return m;
}

function isAtomicGroup(item: paper.Item): boolean {
  return !!(item.data?.isGrainline || item.data?.isStamp || item.data?.isGuideline);
}

/**
 * The lines, text and images in `root`, in drawing order. With `keepLayerHidden`, what's hidden only
 * because its pattern layer is (a size that's turned off) is kept too.
 */
export function collectLeafItems(root: paper.Item, out: paper.Item[], keepLayerHidden = false) {
  const hiddenByLayer = keepLayerHidden && typeof root.data?.layer === "string" && !root.data.seamHidden;
  if ((root.visible === false && !hiddenByLayer) || root.data?.isHelper || root.name === "fabricBoundary" || isSetAside(root)) return;
  if (isAtomicGroup(root)) {
    out.push(root);
    return;
  }
  if (root.className === "Group" || root.className === "Layer") {
    for (const child of root.children || []) {
      collectLeafItems(child, out, keepLayerHidden);
    }
    return;
  }
  if (
    root.className === "Path" ||
    root.className === "CompoundPath" ||
    root.className === "Shape" ||
    root.className === "PointText" ||
    root.className === "Raster"
  ) {
    out.push(root);
  }
}

export function getStrokeStyleKeyAndSummary(item: paper.Item): Omit<StrokeStyleSummary, "count"> {
  const strokeColor = item.strokeColor
    ? item.strokeColor.toCSS(true)
    : item.fillColor
      ? item.fillColor.toCSS(true)
      : "#000000";
  const strokeWidth = Math.max(0.5, Math.round((item.strokeWidth || 1) * 10) / 10);
  const rawDash = item.dashArray && item.dashArray.length > 0 ? item.dashArray.map((n) => Math.round(n * 10) / 10) : [];
  const dashed = rawDash.some((n) => n > 0);
  // Every dashed line of a colour and width is one style: the dashes of one printed line come out a
  // little different on each path (scaled to its length), and would split it into dozens of styles.
  const dashKey = dashed ? "dashed" : "solid";
  const key = `stroke:${strokeColor.toLowerCase()}:${strokeWidth}:${dashKey}`;
  // An odd list of dashes is run through twice, so it ends on a gap.
  const dashPeriod = dashed ? rawDash.reduce((sum, n) => sum + n, 0) * (rawDash.length % 2 ? 2 : 1) : 0;
  return {
    key,
    color: strokeColor,
    strokeWidth,
    dashArray: rawDash,
    dashed,
    dashPeriod,
  };
}

export function getTextStyleKeyAndSummary(item: paper.PointText): Omit<TextStyleSummary, "count" | "sampleText"> {
  const color = item.fillColor
    ? item.fillColor.toCSS(true)
    : item.strokeColor
      ? item.strokeColor.toCSS(true)
      : "#000000";
  const fontFamily = (item.fontFamily || "sans-serif").split(",")[0].replace(/['"]/g, "").trim();
  const matrix = getAncestorMatrixToLayer(item).appended(item.matrix);
  const scale = Math.hypot(matrix.a, matrix.b) || 1;
  const rawSize = typeof item.fontSize === "number" ? item.fontSize : parseFloat(String(item.fontSize)) || 12;
  const fontSize = Math.max(1, Math.round(rawSize * scale * 2) / 2);
  const key = `text:${color.toLowerCase()}:${fontFamily.toLowerCase()}:${fontSize}`;
  return { key, color, fontFamily, fontSize };
}

/** The pattern layer an item is on (its own, or that of a group it's in), if it's on one. */
function layerOf(item: paper.Item): string | undefined {
  for (let at: paper.Item | null = item; at; at = at.parent) if (typeof at.data?.layer === "string") return at.data.layer;
  return undefined;
}

function pathToPolyline(path: paper.Path, ancestorMatrix: paper.Matrix): Polyline | null {
  if (!path.segments || path.segments.length < 2) return null;
  const hasCurves = path.segments.some((s) => s.hasHandles());
  let sourcePath = path;
  if (hasCurves) {
    const clone = path.clone({ insert: false });
    if (!ancestorMatrix.isIdentity()) clone.transform(ancestorMatrix);
    clone.flatten(1.5);
    sourcePath = clone;
  }
  const points: Point2D[] = [];
  for (const seg of sourcePath.segments) {
    const pt = hasCurves ? seg.point : ancestorMatrix.transform(seg.point);
    const prev = points[points.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-3) {
      points.push({ x: pt.x, y: pt.y });
    }
  }
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const closed = !!path.closed || (points.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) <= 1.5);
  if (closed && Math.hypot(last.x - first.x, last.y - first.y) > 1e-3) {
    points.push({ x: first.x, y: first.y });
  }
  return { points, closed };
}

/** Takes an item out of the groups it's in, where it is, and gives it back in its layer's own units. */
export function itemInLayer(item: paper.Item, layer: paper.Layer): paper.Item {
  detachItemToLayer(item, layer);
  return item;
}

/** The paths a line is drawn as, as copies in the layer's own units with their curves kept. */
export function pathsInLayer(item: paper.Item): paper.Path[] {
  const matrix = getAncestorMatrixToLayer(item);
  const paths = item.className === "CompoundPath" ? (item.children as paper.Path[]) : item.className === "Path" ? [item as paper.Path] : item.className === "Shape" ? [(item as paper.Shape).toPath(false)] : [];
  if (item.className === "CompoundPath" && !item.applyMatrix) matrix.append(item.matrix);
  return paths.map((path) => {
    const copy = path.clone({ insert: false }) as paper.Path;
    if (!matrix.isIdentity()) copy.transform(matrix);
    return copy;
  });
}

/** The runs of points a line is drawn as, in the layer's own units (curves flattened). */
export function itemToPolylines(item: paper.Item): Polyline[] {
  if (!paperScope) return [];
  const ancestorMatrix = getAncestorMatrixToLayer(item);
  const out: Polyline[] = [];

  if (item.className === "Path") {
    const pl = pathToPolyline(item as paper.Path, ancestorMatrix);
    if (pl) out.push(pl);
  } else if (item.className === "CompoundPath") {
    const cp = item as paper.CompoundPath;
    const cpMatrix = ancestorMatrix.appended(cp.matrix);
    for (const child of cp.children || []) {
      if (child.className === "Path") {
        // child.segments are already in cp's local space if cp.applyMatrix is true, or need ancestorMatrix
        const mat = cp.applyMatrix ? ancestorMatrix : cpMatrix;
        const pl = pathToPolyline(child as paper.Path, mat);
        if (pl) out.push(pl);
      }
    }
  } else if (item.className === "Shape") {
    const shape = item as paper.Shape;
    const tempPath = shape.toPath(false);
    const pl = pathToPolyline(tempPath, ancestorMatrix);
    tempPath.remove();
    if (pl) out.push(pl);
  }
  return out;
}

/**
 * True when the pattern has enough vector paths to detect pieces (as opposed to a raster-only scan
 * that needs to be traced with the pen tool).
 */
export function hasVectorLineWork(): boolean {
  const layers = getVisiblePatternLayers();
  let totalLen = 0;
  let pathCount = 0;
  for (const layer of layers) {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves);
    for (const item of leaves) {
      if (item.className === "Path" || item.className === "CompoundPath" || item.className === "Shape") {
        const polylines = itemToPolylines(item);
        for (const pl of polylines) {
          const len = polylineLength(pl.points, pl.closed);
          if (len > 4) {
            totalLen += len;
            pathCount++;
            if (totalLen >= 250 && pathCount >= 1) return true;
          }
        }
      }
    }
  }
  return false;
}


/**
 * A printed page's paper: a large shape filled white (a PDF draws one behind each page), with no
 * outline or only a light one. It isn't part of any piece. Moved into one, it would be painted over
 * the piece's lines, and over the pieces below it; it stays with what's left over, under them all.
 */
function isPageSheet(item: paper.Item, box: { minX: number; minY: number; maxX: number; maxY: number }): boolean {
  if (!isPaperColor(item.fillColor)) return false;
  const stroked = !!item.strokeColor && (item.strokeWidth ?? 1) > 0;
  if (stroked) {
    const c = item.strokeColor!.convert("hsb") as paper.Color;
    if (c.brightness < 0.6 || (item.strokeColor!.alpha ?? 1) === 0) return false;
  }
  return box.maxX - box.minX >= 192 && box.maxY - box.minY >= 192;
}

function extractScene(withHiddenSizes = false): PieceScene {
  const strokes: Stroke[] = [];
  const texts: PatternTextItem[] = [];
  const pieceItems: PieceItem[] = [];
  const strokeStyleMap = new Map<string, StrokeStyleSummary>();
  const textStyleMap = new Map<string, TextStyleSummary>();

  const layers = getVisiblePatternLayers();
  const lineItems: paper.Item[] = [];
  const svgB = settings.svgBounds;

  for (const layer of layers) {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves, withHiddenSizes);

    for (const item of leaves) {
      if (item.className === "PointText") {
        const ptItem = item as paper.PointText;
        const content = (ptItem.content || "").trim();
        if (!content) continue;
        const st = getTextStyleKeyAndSummary(ptItem);
        const existing = textStyleMap.get(st.key);
        if (existing) {
          existing.count++;
        } else {
          textStyleMap.set(st.key, { ...st, sampleText: content.slice(0, 32), count: 1 });
        }
        const b = ptItem.bounds;
        const ancestor = getAncestorMatrixToLayer(ptItem);
        const center = ancestor.transform(b.center);
        const corners = [
          ancestor.transform(b.topLeft),
          ancestor.transform(b.topRight),
          ancestor.transform(b.bottomRight),
          ancestor.transform(b.bottomLeft),
          center,
        ].map((p) => ({ x: p.x, y: p.y }));

        texts.push({
          id: String(item.id),
          text: content,
          styleKey: st.key,
          point: { x: center.x, y: center.y },
          fontSize: st.fontSize,
          fontFamily: st.fontFamily,
        });
        pieceItems.push({ id: String(item.id), points: corners });
        continue;
      }

      if (isAtomicGroup(item) || item.className === "Raster") {
        const b = item.bounds;
        const ancestor = getAncestorMatrixToLayer(item);
        // An image goes with a piece only if it's mostly inside it: a printed sheet behind all
        // the pieces stays with what's left over, under them.
        const at = item.className === "Raster" ? [b.center, b.topLeft, b.topRight, b.bottomRight, b.bottomLeft] : [b.center];
        pieceItems.push({
          id: String(item.id),
          points: at.map((pt) => {
            const p = ancestor.transform(pt);
            return { x: p.x, y: p.y };
          }),
        });
        continue;
      }

      if (item.className === "Path" || item.className === "CompoundPath" || item.className === "Shape") {
        const polylines = itemToPolylines(item).filter((pl) => {
          if (!pl.closed || !svgB || svgB.width <= 0 || svgB.height <= 0) return true;
          const box = bboxOf(pl.points);
          const isFullFrame =
            box.maxX - box.minX >= svgB.width * 0.92 && box.maxY - box.minY >= svgB.height * 0.92;
          return !isFullFrame;
        });
        if (polylines.length === 0) continue;

        // Ignore pure background fills with no stroke unless they are small closed shapes (like filled arrowheads)
        const hasStroke = !!item.strokeColor && (item.strokeWidth ?? 1) > 0;
        const st = getStrokeStyleKeyAndSummary(item);
        const firstBox = bboxOf(polylines[0].points);
        const isSmallFilledMark =
          !hasStroke &&
          !!item.fillColor &&
          polylines.length === 1 &&
          polylines[0].closed &&
          Math.hypot(firstBox.maxX - firstBox.minX, firstBox.maxY - firstBox.minY) <= 64;

        if (hasStroke || !item.fillColor) {
          const existing = strokeStyleMap.get(st.key);
          if (existing) {
            existing.count++;
            existing.dashPeriod = Math.max(existing.dashPeriod, st.dashPeriod);
          } else strokeStyleMap.set(st.key, { ...st, count: 1 });

          strokes.push({
            id: String(item.id),
            styleKey: st.key,
            polylines,
            layer: layerOf(item),
            // In the units the pattern was drawn in, which the lines here are scaled up from.
            dashPeriod: st.dashPeriod * PX_SCALE,
          });
        } else if (isSmallFilledMark) {
          strokes.push({
            id: String(item.id),
            styleKey: st.key,
            polylines,
          });
        }

        if (polylines.length === 1 && polylines[0].closed && isPageSheet(item, firstBox)) continue;
        lineItems.push(item);

        const sampled: Point2D[] = [];
        for (const pl of polylines) {
          sampled.push(...samplePolyline(pl.points, 9));
        }
        if (sampled.length > 0) {
          pieceItems.push({ id: String(item.id), points: sampled });
        }
      }
    }
  }

  const sizeLayers = guessSizes(settings.patternLayers ?? []).map((l) => l.id);
  return {
    strokes,
    texts,
    pieceItems,
    strokeStyles: [...strokeStyleMap.values()].sort((a, b) => b.count - a.count),
    textStyles: [...textStyleMap.values()].sort((a, b) => b.fontSize - a.fontSize || b.count - a.count),
    sizeLayers,
    // Told apart by their layers, the sizes don't need their dashes matched, which takes a while.
    sizeOrder: sizeLayers.length >= 2 ? null : { pieces: [sizeOrderPieceAmong(lineItems)], picked: settings.styleSizes ?? [] },
  };
}

/** What a piece with no printed name is called, and the names made safe and different. */
function finishPlan(plan: PieceDetectionPlan): PieceDetectionPlan {
  const used = new Set<string>();
  for (const piece of plan.pieces) {
    const raw = paperSafeName(piece.name);
    let name = raw;
    let suffix = 2;
    while (used.has(name.toLowerCase())) name = `${raw} (${suffix++})`;
    used.add(name.toLowerCase());
    piece.name = name;
  }
  return plan;
}

export { possiblePieceNames } from "./piece-plan";

/**
 * Names the plan's pieces from a text style, or numbers them when it's null. The pieces stay as they
 * are. `fixedName` gives the name of a piece that has its own.
 */
export function namePieces(
  plan: PieceDetectionPlan,
  styleKey: string | null,
  fixedName: (piece: DetectedPiecePlan) => string | undefined = () => undefined,
): void {
  namePlanPieces(plan, styleKey, t("Edit.piece"));
  for (const piece of plan.pieces) piece.name = fixedName(piece) ?? piece.name;
  finishPlan(plan);
}

export interface PieceDetectionOptions {
  cutStyleKeys?: string[];
  nameStyleKey?: string | null;
  ignoreNestedPieces?: boolean;
  seamAllowanceLines?: boolean;
  grainlineChoices?: GrainlineChoices;
}

function planRequest(options?: PieceDetectionOptions, maxPieces?: number): PiecePlanRequest {
  return { scene: extractScene(), ...options, piecePrefix: t("Edit.piece"), maxPieces };
}

/**
 * Runs piece detection on the current Paper.js project. If `cutStyleKeys` is omitted, guesses the
 * cut line style(s) automatically.
 */
export function runPieceDetection(options?: PieceDetectionOptions): PieceDetectionPlan {
  return finishPlan(computePiecePlan(planRequest(options)).plan!);
}

/** The worker finding pieces, while one is. */
let pieceWorker: Worker | null = null;
let pieceWorkerTimer: ReturnType<typeof setTimeout> | null = null;

function stopPieceWorker() {
  pieceWorker?.terminate();
  pieceWorker = null;
  if (pieceWorkerTimer) clearTimeout(pieceWorkerTimer);
  pieceWorkerTimer = null;
}

/** Longest a search for pieces may take before it's given up. */
const PIECE_SEARCH_TIMEOUT_MS = 30000;

/**
 * Piece detection in a worker, so a pattern with a great many lines doesn't freeze the page.
 * A newer search replaces one still running. With `maxPieces`, a pattern with more pieces than
 * that gets only its count. `onDone` gets null if the search failed or took too long. Where
 * there are no workers (tests), it runs straight away.
 */
export function findPiecesInBackground(
  options: PieceDetectionOptions | undefined,
  onDone: (result: { plan: PieceDetectionPlan | null; count: number } | null) => void,
  maxPieces?: number,
): void {
  stopPieceWorker();
  const req = planRequest(options, maxPieces);
  const finish = (result: PiecePlanResult | null) =>
    onDone(result ? { plan: result.plan ? finishPlan(result.plan) : null, count: result.count } : null);
  if (typeof Worker === "undefined") {
    finish(computePiecePlan(req));
    return;
  }
  let worker: Worker;
  try {
    worker = new Worker(new URL("../../../worker/piece-worker.ts", import.meta.url), { type: "module" });
  } catch {
    finish(computePiecePlan(req));
    return;
  }
  pieceWorker = worker;
  const done = (result: PiecePlanResult | null) => {
    if (pieceWorker !== worker) return;
    stopPieceWorker();
    finish(result);
  };
  worker.onmessage = (e: MessageEvent<PiecePlanResult>) => done(e.data);
  worker.onerror = (e) => {
    // Carried on without: not an error to show the person, which the page would do otherwise.
    e.preventDefault();
    console.error("Finding pieces failed:", e.message);
    done(null);
  };
  pieceWorkerTimer = setTimeout(() => done(null), PIECE_SEARCH_TIMEOUT_MS);
  worker.postMessage(req);
}

/** Stops a search for pieces that's still running; its result is never given. */
export function cancelPieceSearch(): void {
  stopPieceWorker();
}


/**
 * Splits a multi-outline piece (e.g. multiple sizes or two close pieces that were grouped) into
 * separate pieces and re-assigns contents, names, and grainlines.
 */
export function splitPieceInPlan(plan: PieceDetectionPlan, pieceId: string): PieceDetectionPlan {
  const scene = extractScene();
  const nextDetected: DetectedPiece[] = [];
  let seq = 1;
  for (const p of plan.pieces) {
    if (p.id === pieceId && p.outlines.length > 1) {
      for (const loop of p.outlines) {
        nextDetected.push({
          id: `piece${seq++}`,
          boundary: loop,
          outlines: [loop],
        });
      }
    } else {
      nextDetected.push(samePiece(p, seq++));
    }
  }
  return rebuildPlan(plan, scene, nextDetected);
}

/** A piece of the plan as it was, numbered again. */
function samePiece(p: DetectedPiecePlan, seq: number): DetectedPiece {
  return { id: `piece${seq}`, boundary: p.boundary, outlines: p.outlines, parentId: p.parentId, stitchLine: p.stitchLine };
}

/** The same plan with a new set of pieces, keeping its other choices. */
function rebuildPlan(plan: PieceDetectionPlan, scene: ReturnType<typeof extractScene>, pieces: DetectedPiece[]): PieceDetectionPlan {
  return finishPlan(buildPlanFromPieces(
    scene,
    pieces,
    plan.openChains,
    plan.selectedCutStyleKeys,
    plan.selectedNameStyleKey,
    plan.confidence,
    plan.ignoreNestedPieces,
    plan.grainlineChoices,
    t("Edit.piece"),
    plan.seamAllowanceLines,
  ));
}

/**
 * Merges `sourcePieceId` into `targetPieceId` and re-assigns contents, names, and grainlines.
 */
export function mergePiecesInPlan(
  plan: PieceDetectionPlan,
  sourcePieceId: string,
  targetPieceId: string,
): PieceDetectionPlan {
  return joinPiecesInPlan(plan, [targetPieceId, sourcePieceId]);
}

/**
 * Makes the given pieces one piece, where the first of them is, and works out what's in each
 * piece again. Two outlines one inside the other are a cut line and its stitching line. Pieces
 * left out stay left out.
 */
export function joinPiecesInPlan(plan: PieceDetectionPlan, pieceIds: readonly string[]): PieceDetectionPlan {
  const joining = plan.pieces.filter((p) => pieceIds.includes(p.id));
  if (joining.length < 2) return plan;
  const firstId = pieceIds.find((id) => joining.some((p) => p.id === id));

  const outlines = joining.flatMap((p) => p.outlines).sort((a, b) => b.area - a.area);
  const nextDetected: DetectedPiece[] = [];
  const enabled: boolean[] = [];
  let seq = 1;
  for (const p of plan.pieces) {
    if (p.id === firstId) {
      nextDetected.push({
        id: `piece${seq++}`,
        boundary: outlines[0],
        outlines,
        // A cut line joined to its stitching line: the gap is its seam allowance.
        stitchLine: plan.seamAllowanceLines ? findStitchLine(outlines) : undefined,
      });
      enabled.push(true);
    } else if (!pieceIds.includes(p.id)) {
      nextDetected.push(samePiece(p, seq++));
      enabled.push(p.enabled);
    }
  }
  const next = rebuildPlan(plan, extractScene(), nextDetected);
  next.pieces.forEach((p, i) => (p.enabled = enabled[i]));
  return next;
}

/** The items on hidden pattern layers (each one whole, not what's inside it). */
function hiddenLayerItems(layers: paper.Layer[]): paper.Item[] {
  const out: paper.Item[] = [];
  const visit = (item: paper.Item) => {
    if (item.data?.isHelper || item.name === "fabricBoundary") return;
    // Old outlines kept to compare aren't looked at either, even when they're shown.
    if (item.visible === false || isSetAside(item)) {
      if (typeof item.data?.layer === "string") out.push(item);
      return;
    }
    if (item.className === "Group" || item.className === "Layer") (item.children || []).forEach(visit);
  };
  layers.forEach(visit);
  return out;
}

/**
 * Which piece (by its place in the list) each thing on a hidden size goes with, by item id. A hidden size can be bigger than the ones
 * shown, so its lines aren't in the pieces found: they're found again with every size, and matched by the lines they share.
 */
function hiddenSizePieces(pieces: DetectedPiecePlan[]): Map<number, number> {
  const homes = new Map<number, number>();
  const scene = extractScene(true);
  const found = detectPiecesByLayer(scene.strokes, scene.sizeLayers, { pieces: [], openChains: [] }, EDIT_PIECE_OPTIONS);
  if (!found) return homes;
  const pieceOf = new Map(pieces.flatMap((p, i) => p.itemIds.map((id) => [id, i] as const)));
  const whole = new Map<string, number>();
  for (const { id, outlines } of found.pieces) {
    const shared = new Map<number, number>();
    for (const strokeId of outlines.flatMap((o) => o.strokeIds)) {
      const piece = pieceOf.get(Number(strokeId));
      if (piece !== undefined) shared.set(piece, (shared.get(piece) ?? 0) + 1);
    }
    const [most] = [...shared].sort((a, b) => b[1] - a[1]);
    if (most) whole.set(id, most[0]);
  }
  const matched = found.pieces.filter((p) => whole.has(p.id));
  for (const [id, piece] of assignItemsToPieces(scene.pieceItems, matched)) if (piece) homes.set(Number(id), whole.get(piece)!);
  // Its outline is the piece's, even where it's drawn along the edge.
  for (const { id, outlines } of matched) for (const strokeId of outlines.flatMap((o) => o.strokeIds)) homes.set(Number(strokeId), whole.get(id)!);
  return homes;
}

/** The piece something hidden goes with: that of the first of its lines that has one. */
function homeIn(item: paper.Item, homes: ReadonlyMap<number, number>): number | undefined {
  const leaves: paper.Item[] = [];
  collectLeafItems(item, leaves, true);
  return leaves.map((l) => homes.get(l.id)).find((home) => home !== undefined);
}

/** A hidden size can be one group with lines of several pieces in it: those lines on their own, still hidden. Anything else is as it is. */
function partsByPiece(item: paper.Item, homes: ReadonlyMap<number, number>): paper.Item[] {
  if (item.className !== "Group" || isAtomicGroup(item)) return [item];
  const leaves: paper.Item[] = [];
  collectLeafItems(item, leaves, true);
  if (new Set(leaves.map((l) => homes.get(l.id))).size < 2) return [item];
  for (const leaf of leaves) {
    leaf.data = { ...leaf.data, layer: layerOf(leaf) };
    leaf.visible = false;
  }
  return leaves;
}

/** The innermost piece a point is in (pieces can be inside pieces), or -1. */
function smallestPieceAt(p: Point2D, pieces: DetectedPiecePlan[]): number {
  let best = -1;
  let bestArea = Infinity;
  pieces.forEach((piece, i) => {
    if (!pointInPolygon(p, piece.boundary.points)) return;
    const area = Math.abs(polygonArea(piece.boundary.points));
    if (area < bestArea) {
      best = i;
      bestArea = area;
    }
  });
  return best;
}

/** The piece whose outline a line runs along the most (an old outline goes with the new one), or -1 when it's along none. */
function pieceAlong(item: paper.Item, pieces: DetectedPiecePlan[]): number {
  const places = pathsInLayer(item).flatMap((path) => Array.from({ length: 21 }, (_, k) => path.getPointAt((path.length * k) / 20) ?? path.firstSegment.point));
  let best = -1;
  let most = 0;
  pieces.forEach((piece, i) => {
    const near = distanceToLines(piece.outlines.map(({ points }) => [...points, points[0]]), 8);
    const count = places.filter((p) => near(p) <= 8).length;
    if (count > most) [best, most] = [i, count];
  });
  return best;
}

function detachItemToLayer(item: paper.Item, targetLayer: paper.Layer) {
  const ancestorMatrix = getAncestorMatrixToLayer(item);
  if (!ancestorMatrix.isIdentity()) {
    item.transform(ancestorMatrix);
  }
  targetLayer.addChild(item);
}

function removeEmptyGroups(layer: paper.Layer) {
  let changed = true;
  while (changed) {
    changed = false;
    const groups = layer.getItems({
      match: (i: paper.Item) => i.className === "Group" && !isAtomicGroup(i) && i.children.length === 0,
    });
    for (const g of groups) {
      g.remove();
      changed = true;
    }
  }
}

/**
 * Applies a `PieceDetectionPlan` as a single undoable action: creates a layer for each enabled
 * piece, moves its items into it, closes any small gaps in its outline, tags its detected
 * grainline, and puts remaining items in a Leftovers piece.
 */
export function applyPieceDetectionPlan(plan: PieceDetectionPlan): paper.Layer[] {
  // An altered piece split into pieces isn't altered any more: the piece it was altered from goes.
  return dropOrphanedOriginals(() => applyPlan(plan));
}

function applyPlan(plan: PieceDetectionPlan): paper.Layer[] {
  if (!paperScope?.project) return [];
  const enabledPieces = plan.pieces.filter((p) => p.enabled);
  if (enabledPieces.length === 0) return [];

  pushHistory();

  const project = paperScope.project;
  const sourceLayers = getVisiblePatternLayers();
  const itemById = new Map<number, paper.Item>();
  for (const layer of sourceLayers) {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves);
    for (const item of leaves) {
      itemById.set(item.id, item);
    }
  }

  // Looked at before anything moves.
  const hiddenItems = hiddenLayerItems(sourceLayers);
  const hiddenHomes = hiddenItems.some((i) => !isSetAside(i)) ? hiddenSizePieces(enabledPieces) : new Map<number, number>();
  const hiddenParts = hiddenItems.flatMap((item) => (isSetAside(item) ? [item] : partsByPiece(item, hiddenHomes)));

  const drawOrder = new Map([...itemById.keys()].map((id, i) => [id, i]));
  const movedIds = new Set<number>();
  const createdLayers: paper.Layer[] = [];
  // The layer the pieces came from, so the split can be undone (see unsplitPieces). Splitting
  // pieces that were split before keeps the first layer's name.
  const splitFrom: string =
    sourceLayers.find((l) => l.data?.splitFrom)?.data.splitFrom ?? sourceLayers[0]?.name ?? t("Edit.pattern");
  // Each piece it takes lines from, so undoing the split puts every line back in its own piece
  // (a piece made by hand stays that piece), with what the piece kept (its cutting, say).
  const splitSources = splitSourcesOf(sourceLayers);
  markSplitSources(sourceLayers);
  // The first printed seam allowance sets the pattern's, unless it has some already.
  let setSeamDefault = project.getItems({ match: (i: paper.Item) => !!i.data?.isSeamAllowance }).length === 0;

  for (const piece of enabledPieces) {
    // Two pieces printed with one name ("Front" in two views) stay two: the second is numbered.
    const layer = new paperScope.Layer({ name: uniquePieceName(paperSafeName(piece.name), sourceLayers) });
    layer.data = { ...layer.data, splitFrom, splitSources, ...(piece.cutInfo ? { cutInfo: piece.cutInfo } : {}) };

    const glShaftId = piece.grainline ? Number(piece.grainline.strokeId) : NaN;
    const glArrowIds = new Set<number>(
      piece.grainline ? piece.grainline.arrowStrokeIds.map((id) => Number(id)) : [],
    );

    // In the order they were drawn, so nothing ends up painted over what it was under.
    for (const id of [...piece.itemIds].sort((a, b) => (drawOrder.get(a) ?? 0) - (drawOrder.get(b) ?? 0))) {
      if (movedIds.has(id) || id === glShaftId || glArrowIds.has(id)) continue;
      const item = itemById.get(id);
      if (!item) continue;
      detachItemToLayer(item, layer);
      movedIds.add(id);
    }

    // Wrap the detected grainline (shaft + arrowheads) into an isGrainline Group so the Grainline
    // and Fabric Layout tools recognize it immediately.
    if (piece.grainline && !isNaN(glShaftId)) {
      const shaftItem = itemById.get(glShaftId);
      if (shaftItem && !movedIds.has(glShaftId)) {
        const gl = piece.grainline;
        const startPt = new paperScope.Point(gl.start.x, gl.start.y);
        const endPt = new paperScope.Point(gl.end.x, gl.end.y);
        const glGroup = new paperScope.Group();
        glGroup.data = {
          isGrainline: true,
          madeBySplit: true,
          grainlineArrows: gl.arrows,
          grainlineLabel: t("Core.grainline"),
          startPt,
          endPt,
        };

        // Ensure first child is a 2-point Path from startPt to endPt so syncGrainlineDataInItem
        // and getLayerGrainInfo read exact endpoints on rotation/translation.
        detachItemToLayer(shaftItem, layer);
        const matchesSpan =
          shaftItem.className === "Path" &&
          (shaftItem as paper.Path).segments.length === 2 &&
          Math.abs((shaftItem as paper.Path).length - startPt.getDistance(endPt)) <= 2;
        if (!matchesSpan) {
          const guidePath = new paperScope.Path.Line(startPt, endPt);
          guidePath.strokeColor = null;
          guidePath.fillColor = null;
          guidePath.data = { splitGuide: true };
          glGroup.addChild(guidePath);
        }
        glGroup.addChild(shaftItem);
        movedIds.add(glShaftId);

        for (const arrowId of glArrowIds) {
          const arrowItem = itemById.get(arrowId);
          if (arrowItem && !movedIds.has(arrowId)) {
            detachItemToLayer(arrowItem, layer);
            glGroup.addChild(arrowItem);
            movedIds.add(arrowId);
          }
        }
        layer.addChild(glGroup);
      }
    }

    // Close any bridged gaps on the piece's outlines
    for (const loop of piece.outlines) {
      if (loop.bridgedGaps.length === 0) continue;
      const firstStrokeItem = loop.strokeIds.map((sid) => itemById.get(Number(sid))).find(Boolean);
      if (
        loop.strokeIds.length === 1 &&
        loop.bridgedGaps.length === 1 &&
        firstStrokeItem?.className === "Path" &&
        !(firstStrokeItem as paper.Path).closed
      ) {
        (firstStrokeItem as paper.Path).closed = true;
        firstStrokeItem.data = { ...firstStrokeItem.data, closedBySplit: true };
        continue;
      }
      for (const gap of loop.bridgedGaps) {
        const bridge = new paperScope.Path.Line(
          new paperScope.Point(gap.a.x, gap.a.y),
          new paperScope.Point(gap.b.x, gap.b.y),
        );
        bridge.strokeColor = firstStrokeItem?.strokeColor
          ? firstStrokeItem.strokeColor.clone()
          : new paperScope.Color("#000000");
        bridge.strokeWidth = firstStrokeItem?.strokeWidth || 1;
        if (firstStrokeItem?.dashArray?.length) {
          bridge.dashArray = [...firstStrokeItem.dashArray];
        }
        bridge.strokeScaling = false;
        bridge.data = { splitBridge: true };
        if (firstStrokeItem) keepLayer(firstStrokeItem, bridge);
        layer.addChild(bridge);
      }
    }

    // A stitching line drawn inside the cut line: the cut line becomes its seam allowance.
    if (piece.stitchLine) {
      const stitch = onlyPath(piece.stitchLine, itemById);
      const cut = onlyPath(piece.boundary, itemById);
      if (stitch && cut && stitch !== cut) {
        adoptPrintedSeamAllowance(stitch, cut, setSeamDefault);
        setSeamDefault = false;
      }
    }

    layer.visible = true;
    createdLayers.push(layer);
  }

  // Remaining unmoved items go into a Leftovers layer
  const remainingItems: paper.Item[] = [];
  for (const [id, item] of itemById) {
    if (!movedIds.has(id) && item.parent) {
      remainingItems.push(item);
    }
  }

  // What's on a hidden layer wasn't looked at: it goes to the piece it's in, so showing the
  // layer again shows it with its piece.
  const pieceLayers = createdLayers.slice(0, enabledPieces.length);
  for (const item of hiddenParts) {
    const c = getAncestorMatrixToLayer(item).transform(item.bounds.center);
    const piece = isSetAside(item) ? pieceAlong(item, enabledPieces) : (homeIn(item, hiddenHomes) ?? smallestPieceAt({ x: c.x, y: c.y }, enabledPieces));
    if (piece >= 0) detachItemToLayer(item, pieceLayers[piece]);
    else remainingItems.push(item);
  }

  if (remainingItems.length > 0) {
    const leftoversName = paperSafeName(t("Edit.leftovers"));
    // Below the pieces: what's left is mostly the printed sheet (images, page marks), which
    // mustn't cover them.
    const leftoversLayer = new paperScope.Layer({ name: leftoversName, data: { splitFrom, splitSources, isLeftovers: true }, insert: false });
    paperScope.project.insertLayer(createdLayers[0]?.index ?? paperScope.project.layers.length, leftoversLayer);
    for (const item of remainingItems) {
      detachItemToLayer(item, leftoversLayer);
    }
    leftoversLayer.visible = true;
    createdLayers.push(leftoversLayer);
  }

  // Clean up empty groups and remove drained source layers
  for (const srcLayer of sourceLayers) {
    if (createdLayers.includes(srcLayer)) continue;
    removeEmptyGroups(srcLayer);
    const realChildren = srcLayer.children.filter(
      (c) => c.name !== "fabricBoundary" && !c.data?.isHelper,
    );
    if (realChildren.length === 0) {
      // Preserve fabricBoundary if it lived on srcLayer
      const fab = srcLayer.children.find((c) => c.name === "fabricBoundary");
      if (fab && createdLayers[0]) {
        createdLayers[0].addChild(fab);
      }
      srcLayer.remove();
    }
  }

  // Put first piece at the top of the Pieces list (which reverses project.layers)
  // In drawer.ts, `[...pieceLayers()].reverse()` puts the last layer in `project.layers` first!
  // So reversing `createdLayers` order in `project.layers` puts Piece 1 at the top and Leftovers at the bottom.
  for (let i = createdLayers.length - 1; i >= 0; i--) {
    project.addLayer(createdLayers[i]);
  }

  if (createdLayers.length > 0) {
    createdLayers[0].activate();
    settings.activeLayerName = createdLayers[0].name;
  }

  return createdLayers;
}

/** The one path an outline was drawn as, or null when it's made of several lines. */
function onlyPath(loop: Loop, itemById: Map<number, paper.Item>): paper.Path | null {
  if (loop.strokeIds.length !== 1) return null;
  const item = itemById.get(Number(loop.strokeIds[0]));
  if (item?.className === "Path") return item as paper.Path;
  if (item?.className === "CompoundPath" && item.children.length === 1) return item.children[0] as paper.Path;
  return null;
}

function isHelperHierarchy(item: paper.Item | null | undefined): boolean {
  let curr: paper.Item | null | undefined = item;
  while (curr) {
    if (curr.data?.isHelper || curr.data?.isFindPiecesHelper || curr.name === "fabricBoundary") {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

/**
 * Finds the closest non-helper `PointText` in the visible pattern layers at `pt`, accounting for
 * parent `<g transform>` matrices and completely ignoring any preview overlays on top.
 */
export function findPatternTextAtPoint(pt: paper.Point, tolerancePx: number): paper.PointText | null {
  const layers = getVisiblePatternLayers();
  let bestText: paper.PointText | null = null;
  let bestDist = Infinity;
  let bestCenterDist = Infinity;

  for (const layer of layers) {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves);
    for (const item of leaves) {
      if (item.className !== "PointText" || isHelperHierarchy(item)) continue;
      const ptItem = item as paper.PointText;
      const content = (ptItem.content || "").trim();
      if (!content) continue;

      const b = ptItem.bounds;
      const ancestor = getAncestorMatrixToLayer(ptItem);
      const corners = [
        ancestor.transform(b.topLeft),
        ancestor.transform(b.topRight),
        ancestor.transform(b.bottomRight),
        ancestor.transform(b.bottomLeft),
      ];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const c of corners) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.x > maxX) maxX = c.x;
        if (c.y > maxY) maxY = c.y;
      }
      const st = getTextStyleKeyAndSummary(ptItem);
      const anchor = ancestor.transform(ptItem.point);
      if (maxX - minX < 2) {
        const approxW = Math.max(16, content.length * st.fontSize * 0.6);
        minX = anchor.x - approxW * 0.5;
        maxX = anchor.x + approxW;
      }
      if (maxY - minY < 2) {
        minY = anchor.y - st.fontSize;
        maxY = anchor.y + st.fontSize * 0.35;
      }

      const dx = pt.x < minX ? minX - pt.x : pt.x > maxX ? pt.x - maxX : 0;
      const dy = pt.y < minY ? minY - pt.y : pt.y > maxY ? pt.y - maxY : 0;
      const dist = Math.hypot(dx, dy);
      if (dist <= tolerancePx) {
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const centerDist = Math.hypot(pt.x - cx, pt.y - cy);
        if (dist < bestDist - 1e-3 || (Math.abs(dist - bestDist) <= 1e-3 && centerDist < bestCenterDist)) {
          bestDist = dist;
          bestCenterDist = centerDist;
          bestText = ptItem;
        }
      }
    }
  }

  return bestText;
}

/**
 * Finds the closest non-helper stroke item (`Path`, `CompoundPath`, or `Shape`) in the visible
 * pattern layers at `pt` (or in `layers`), completely ignoring any preview overlays on top.
 */
export function findPatternStrokeAtPoint(pt: paper.Point, tolerancePx: number, layers = getVisiblePatternLayers()): paper.Item | null {
  if (!paperScope?.project) return null;

  let bestItem: paper.Item | null = null;
  let bestDist = tolerancePx;

  for (const layer of layers) {
    const leaves: paper.Item[] = [];
    collectLeafItems(layer, leaves);
    for (const item of leaves) {
      if (
        isHelperHierarchy(item) ||
        (item.className !== "Path" && item.className !== "CompoundPath" && item.className !== "Shape")
      ) {
        continue;
      }
      const polylines = itemToPolylines(item);
      for (const pl of polylines) {
        for (let i = 0; i < pl.points.length - 1; i++) {
          const a = pl.points[i];
          const b = pl.points[i + 1];
          const vx = b.x - a.x;
          const vy = b.y - a.y;
          const lenSq = vx * vx + vy * vy;
          const tParam =
            lenSq > 0
              ? Math.max(0, Math.min(1, ((pt.x - a.x) * vx + (pt.y - a.y) * vy) / lenSq))
              : 0;
          const d = Math.hypot(pt.x - (a.x + tParam * vx), pt.y - (a.y + tParam * vy));
          if (d <= bestDist) {
            bestDist = d;
            bestItem = item;
          }
        }
      }
    }
  }

  return bestItem;
}

/** Pieces made by Find pieces (they know the layer they came from). */
/** A piece a split took lines from: what it kept, and where it was among the pieces. */
interface SplitSource {
  data: Record<string, unknown>;
  index: number;
}

/** What each layer a split takes lines from kept, by name, with what earlier splits noted (a piece split again). */
function splitSourcesOf(layers: paper.Layer[]): Record<string, SplitSource> {
  const sources: Record<string, SplitSource> = {};
  for (const layer of layers) {
    for (const [name, source] of Object.entries((layer.data?.splitSources ?? {}) as Record<string, SplitSource>)) sources[name] ??= source;
  }
  for (const layer of layers) {
    if (typeof layer.data?.splitFrom === "string") continue;
    const data = { ...layer.data };
    delete data.splitSources;
    sources[layer.name] = { data, index: layer.index };
  }
  return sources;
}

/**
 * Notes on each line the piece it came from (`data.splitSource`). A line in a piece split before
 * keeps the piece it first came from.
 */
function markSplitSources(layers: paper.Layer[]) {
  for (const layer of layers) {
    const wasSplit = typeof layer.data?.splitFrom === "string";
    for (const item of layer.getItems({ match: (i: paper.Item) => i.className !== "Group" || !!i.data?.isGrainline })) {
      if (item.data?.isHelper) continue;
      if (wasSplit && typeof item.data?.splitSource === "string") continue;
      item.data = { ...item.data, splitSource: wasSplit ? layer.data.splitFrom : layer.name };
    }
  }
}

/** The piece a line came from before a split (a group: the first line in it that says). */
function splitSourceOf(item: paper.Item): string | null {
  if (typeof item.data?.splitSource === "string") return item.data.splitSource;
  const inside = item.getItem?.({ match: (i: paper.Item) => typeof i.data?.splitSource === "string" });
  return inside ? inside.data.splitSource : null;
}

export function getSplitPieceLayers(): paper.Layer[] {
  if (!paperScope?.project) return [];
  return paperScope.project.layers.filter((l) => typeof l.data?.splitFrom === "string");
}

/**
 * Undoes Find pieces as a new change, so later edits are kept: puts everything in the pieces it
 * made back in the piece it came from (each piece made by hand back as it was, with what it kept),
 * takes out the lines it added to close gaps, reopens the outlines it closed, and turns the
 * grainlines it made back into plain lines. Pieces added since are left as they are. Returns the
 * first piece put back, or null when there's nothing to undo.
 */
export function unsplitPieces(): paper.Layer | null {
  const project = paperScope?.project;
  const splitLayers = getSplitPieceLayers();
  if (!project || splitLayers.length === 0) return null;

  pushHistory();
  const fallback = paperSafeName(splitLayers[0].data.splitFrom);
  const sources: Record<string, SplitSource> = {};
  for (const layer of splitLayers) Object.assign(sources, layer.data?.splitSources ?? {});
  // Put back in the order they were, where the split pieces are.
  const names = Object.keys(sources).sort((a, b) => sources[a].index - sources[b].index);
  if (!names.includes(fallback)) names.unshift(fallback);
  const at = Math.min(...splitLayers.map((l) => l.index));
  const targets = new Map<string, paper.Layer>();
  const targetFor = (raw: string | null): paper.Layer => {
    const name = raw && (names.includes(raw) || sources[raw]) ? raw : fallback;
    let target = targets.get(name) ?? project.layers.find((l) => l.name === name && !splitLayers.includes(l));
    if (!target) {
      target = new paperScope!.Layer({ name, insert: false });
      target.data = { ...(sources[name]?.data ?? {}) };
    }
    targets.set(name, target);
    return target;
  };

  for (const layer of splitLayers) {
    const matrix = layer.matrix;
    for (const child of [...layer.children]) {
      if (!matrix.isIdentity()) child.transform(matrix);
      targetFor(splitSourceOf(child)).addChild(child);
    }
  }
  // In their old order, where the split pieces were (those that were still there stay put).
  let next = at;
  for (const name of names) {
    const target = targets.get(name);
    if (!target || target.isInserted()) continue;
    project.insertLayer(Math.min(next, project.layers.length), target);
    next = target.index + 1;
  }
  for (const layer of splitLayers) layer.remove();

  for (const target of targets.values()) {
    for (const bridge of target.getItems({ match: (i: paper.Item) => !!i.data?.splitBridge })) {
      bridge.remove();
    }
    for (const path of target.getItems({ match: (i: paper.Item) => !!i.data?.closedBySplit })) {
      (path as paper.Path).closed = false;
      delete path.data.closedBySplit;
    }
    for (const path of target.getItems({ match: (i: paper.Item) => !!i.data?.seamFromSplit })) {
      forgetPrintedSeamAllowance(path);
    }
    for (const group of target.getItems({ match: (i: paper.Item) => !!i.data?.madeBySplit })) {
      const lines = group.children.filter((c) => !c.data?.splitGuide);
      if (!group.matrix.isIdentity()) lines.forEach((c) => c.transform(group.matrix));
      group.parent.insertChildren(group.index, lines);
      group.remove();
    }
    for (const item of target.getItems({ match: (i: paper.Item) => typeof i.data?.splitSource === "string" })) {
      delete item.data.splitSource;
    }
    target.visible = true;
  }
  const target = targets.get(names.find((n) => targets.has(n)) ?? fallback) ?? targetFor(null);

  const removedNames = new Set(splitLayers.map((l) => l.name));
  settings.hiddenPieceNames = (settings.hiddenPieceNames || []).filter((n) => !removedNames.has(n));
  dropPieceLayers(removedNames);
  target.activate();
  settings.activeLayerName = target.name;
  return target;
}
