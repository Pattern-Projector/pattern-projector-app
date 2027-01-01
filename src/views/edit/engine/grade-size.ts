/**
 * Grading a size the pattern doesn't have: each piece is drawn again in a new size, carried on from
 * the sizes it's drawn in (see `gradePiece`), on a layer of its own named for the size. A pattern
 * whose sizes are told apart by line style first gets a layer for each of them (see `styleSizeLayers`), so the
 * new size can be shown and hidden with the others.
 */
import { directionAt, type SizedOutline } from "@/lib/pattern-geometry/blend-sizes";
import { gradePiece, type GradeOutline } from "@/lib/pattern-geometry/grade-sizes";
import { guessSizes, nextSizeName, sizeNameOf } from "@/lib/pattern-geometry/sizes";
import type { Point2D } from "@/lib/pattern-geometry/types";
import type { PatternLayer } from "@/lib/pattern-layers";
import { t } from "@/lib/i18n";
import { historyStamp } from "./history";
import { showPatternLayers } from "./layers";
import { getLayoutPieces } from "./layout-copies";
import { isSetAside } from "./original-lines";
import { collectLeafItems, findPatternStrokeAtPoint } from "./piece-detect";
import { isLayoutCopy, paperScope, settings } from "./state";
import { isSizeLine, missedLinesOf, ownStyleKeyOf, sizedPiecesOf, sizeOrderPieceOf, sizeStyleKeysBefore, sizeStyles, type BlendablePiece } from "./size-outlines";
import { CORNER_OPTIONS, handCorners, sizeCornersOf, type SizeCorner } from "./size-corners";
import { styleSizeOrder, type SizeOrderRequest } from "./size-order";

/** A size that can be graded: its name, as its layer will be named, and whether it's the size below the smallest (-1) or above the largest (1). */
export interface NewSize {
  name: string;
  dir: 1 | -1;
}

/** The pieces sizes are graded in: not a copy laid out, not one put away, and not one that's been altered (it's made again from its steps). */
export function gradablePieces(): paper.Layer[] {
  return getLayoutPieces().filter((l) => !l.data?.isAlteredLayer && !l.data?.alterationRecord);
}

/** The pattern's layers named like sizes, smallest first, with their full names. */
export function sizeLayers(): PatternLayer[] {
  const layers = settings.patternLayers ?? [];
  return guessSizes(layers).map((s) => layers.find((l) => l.id === s.id)!);
}

/** The layer most of these lines are on, if any. */
export function layerOfMost(lines: readonly paper.Item[]): PatternLayer | undefined {
  const counts = new Map<PatternLayer, number>();
  for (const line of lines) {
    const layer = settings.patternLayers?.find((l) => l.id === line.data?.layer);
    if (layer) counts.set(layer, (counts.get(layer) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * What sizes told apart by line style are named once they have layers, smallest first, and whether
 * they show: as in the layer their lines are on ("Dress / Size 1"), or "Size 1" for lines on none.
 */
function styleSizeLayers(styles: readonly string[]): Pick<PatternLayer, "name" | "visible">[] {
  const lines = linesInStyles(styles);
  return styles.map((style, i) => {
    const name = t("Edit.sizeNumbered").replace("{n}", String(i + 1));
    const from = layerOfMost(lines.get(style) ?? []);
    return from ? { name: `${from.name} / ${name}`, visible: from.visible } : { name, visible: true };
  });
}

/** What the pattern's sizes depend on: changes whenever they might have. */
export function sizesStamp(): string {
  // The pieces' lines too: a pattern still loading has none yet, and isn't a step. Not the app's
  // own marks (a line's handles, the pen's points), which come and go with the tools.
  const pieces = gradablePieces().map((l) => `${l.id}.${l.children.filter((c) => !c.data?.isHelper).length}`).join(",");
  return `${historyStamp()}:${pieces}:${(settings.patternLayers ?? []).map((l) => l.name).join("|")}:${(settings.styleSizes ?? []).join("|")}`;
}

/** The pieces' lines as plain data, for putting the sizes told apart by line style in order. */
export const sizeOrderRequest = (): SizeOrderRequest => ({ pieces: gradablePieces().map(sizeOrderPieceOf), picked: settings.styleSizes ?? [] });

interface Found {
  stamp: string;
  names: string[];
  byStyle: boolean;
  /** The line styles that are the sizes, smallest first, for sizes told apart by line style. */
  styles: string[];
}

/** The sizes as last worked out, and what they were worked out from. */
let known: Found | null = null;

/** The stamp the sizes couldn't be worked out for: the search failed or took too long. */
let failedAt: string | null = null;

/** How the search for the pattern's sizes stands: `failed` when it was given up, `looking` before anything's known. */
export function sizeSearchState(): "looking" | "failed" | "done" {
  sizesFound();
  if (failedAt === sizesStamp()) return "failed";
  return known ? "done" : "looking";
}

const byStyle = (stamp: string, styles: string[]): Found => ({ stamp, names: styleSizeLayers(styles).map((l) => l.name), byStyle: true, styles });

/**
 * The line styles that are the pattern's sizes, when it has no layers for them, smallest first
 * (see `styleSizeOrder`). Worked out now if what's known is from before the last change.
 */
export function styleSizes(): string[] {
  const stamp = sizesStamp();
  if (known?.stamp === stamp && known.byStyle) return known.styles;
  return styleSizeOrder(sizeOrderRequest());
}

/** Told when the sizes worked out in the background differ from those given before. */
let onSizesFound: (() => void) | null = null;
export function setSizesFoundHook(hook: (() => void) | null) {
  onSizesFound = hook;
  if (!hook) waiting = null;
}

/** Told, once, how many sizes the pattern has when that's next known. */
let waiting: ((count: number) => void) | null = null;

/** Says how many sizes there are to whoever's waiting to know. */
function tellWaiting(count: number) {
  const tell = waiting;
  waiting = null;
  tell?.(count);
}

/** Calls `tell` with how many sizes the pattern has now, once they're worked out: none if they couldn't be. */
export function whenSizesFound(tell: (count: number) => void) {
  waiting = tell;
  const found = sizesFound();
  if (known?.stamp === sizesStamp()) tellWaiting(found.names.length);
  else if (failedAt === sizesStamp()) tellWaiting(0);
}

/** The line styles taken for sizes: those picked or, without them, those found (none while they're still being found), less any with no lines left. */
export function knownStyleSizes(): string[] {
  sizesFound();
  const found = known?.byStyle && known.stamp === sizesStamp() ? known.styles : [];
  return [...linesInStyles(settings.styleSizes ?? found).keys()];
}

/** The lines drawn in each of these line styles, in every piece: a style nothing's drawn in is left out. `styleOf` gives a line's. */
export function linesInStyles(styles: readonly string[], styleOf = sizeStyles()): Map<string, paper.Item[]> {
  const lines = new Map<string, paper.Item[]>();
  if (styles.length === 0) return lines;
  const leaves: paper.Item[] = [];
  for (const piece of gradablePieces()) collectLeafItems(piece, leaves);
  for (const item of leaves) {
    if (!isSizeLine(item)) continue;
    const style = styleOf(item);
    if (style === null || !styles.includes(style)) continue;
    const alike = lines.get(style);
    if (alike) alike.push(item);
    else lines.set(style, [item]);
  }
  return new Map(styles.flatMap((s) => (lines.has(s) ? [[s, lines.get(s)!] as const] : [])));
}

/** The line at a point that can be picked as a size's, in the pieces showing that sizes are graded in. */
export function findSizeLineAtPoint(pt: paper.Point, tolerance: number): paper.Item | null {
  const line = findPatternStrokeAtPoint(pt, tolerance, gradablePieces().filter((l) => l.visible));
  return line && isSizeLine(line) ? line : null;
}

let sizeWorker: Worker | null = null;
let sizeTimer: ReturnType<typeof setTimeout> | null = null;
/** The stamp being worked out, while one is. */
let finding: string | null = null;

function stopFindingSizes() {
  sizeWorker?.terminate();
  sizeWorker = null;
  if (sizeTimer) clearTimeout(sizeTimer);
  sizeTimer = null;
  finding = null;
}

/** Edits come in runs: the sizes are worked out once they stop for this long. */
const SIZES_SETTLE_MS = 250;
/** Longest the sizes may take before they're given up, and those known before kept. */
const SIZES_TIMEOUT_MS = 30000;

/** Works out the sizes told apart by line style in a worker, then says so if they've changed. */
function findSizesInBackground(stamp: string) {
  stopFindingSizes();
  finding = stamp;
  sizeTimer = setTimeout(() => {
    sizeTimer = null;
    // Changed again while waiting: the next look at the sizes starts again.
    if (finding !== stamp || sizesStamp() !== stamp) {
      stopFindingSizes();
      // Someone's waiting to know: it isn't left for the next look.
      if (waiting) whenSizesFound(waiting);
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(new URL("../../../worker/size-worker.ts", import.meta.url), { type: "module" });
    } catch {
      return settle(stamp, styleSizeOrder(sizeOrderRequest()));
    }
    sizeWorker = worker;
    const done = (styles: string[] | null) => {
      if (sizeWorker !== worker) return;
      if (styles) settle(stamp, styles);
      else {
        // Failed or took too long: what was known stays, for this pattern as it is.
        if (known) known = { ...known, stamp };
        failedAt = stamp;
        stopFindingSizes();
        onSizesFound?.();
        tellWaiting(0);
      }
    };
    worker.onmessage = (e: MessageEvent<string[]>) => done(e.data);
    worker.onerror = (e) => {
      // Carried on without: not an error to show the person, which the page would do otherwise.
      e.preventDefault();
      console.error("Finding sizes failed:", e.message);
      done(null);
    };
    sizeTimer = setTimeout(() => done(null), SIZES_TIMEOUT_MS);
    worker.postMessage(sizeOrderRequest());
  }, SIZES_SETTLE_MS);
}

/** The sizes found for `stamp`: kept, and said if they differ from what was shown. */
function settle(stamp: string, styles: string[]) {
  const before = known?.names.join("|");
  stopFindingSizes();
  known = byStyle(stamp, styles);
  if (known.names.join("|") !== before) onSizesFound?.();
  tellWaiting(known.names.length);
}

/**
 * The pattern's sizes, smallest first, by name: its layers named like sizes or, without two of
 * those, its sizes told apart by line style, named for their place (`styleSizeLayers`; `byStyle`). Those
 * take a while to find, so they're found in the background after a change: until then, the sizes
 * known before are given (see `setSizesFoundHook`). Without workers (tests), they're found now.
 */
function sizesFound(): { names: string[]; byStyle: boolean } {
  const stamp = sizesStamp();
  if (known?.stamp === stamp) return known;
  const layers = sizeLayers();
  if (layers.length >= 2) known = { stamp, names: layers.map((l) => l.name), byStyle: false, styles: [] };
  else if (typeof Worker === "undefined") known = byStyle(stamp, styleSizeOrder(sizeOrderRequest()));
  if (known?.stamp === stamp) return known;
  // The sizes known were layers that have gone (by Undo): they say nothing of the line styles.
  if (known && !known.byStyle) known = null;
  if (finding !== stamp && failedAt !== stamp) findSizesInBackground(stamp);
  return known ?? { names: [], byStyle: true };
}

/** The sizes told apart by line style, by name (see `styleSizeLayers`), for a pattern without size layers: none when it has them, or no such sizes. */
export function styleSizeNames(): string[] {
  const found = sizesFound();
  return found.byStyle && found.names.length >= 2 ? found.names : [];
}

/**
 * Gives the sizes told apart by line style a layer each, named as `styleSizeNames` names them, so
 * they can be shown and hidden. Doesn't record the step: the caller does, before. `found` is for
 * when the styles are known already, as finding them can be slow.
 */
export function giveStyleSizesLayers(found?: readonly string[]): PatternLayer[] {
  if (sizeLayers().length >= 2) return [];
  const styles = found ?? styleSizes();
  return styles.length >= 2 ? layersForStyleSizes(styles) : [];
}

/**
 * The sizes that can be graded: the one below the pattern's smallest and the one above its largest,
 * named on from them (see `nextSizeName`), or "Smaller than 00" when there's no telling. One at a
 * time, so each is graded from sizes drawn, or graded, just next to it. None when the pattern has
 * fewer than two sizes.
 */
export function newSizeChoices(): NewSize[] {
  const { names } = sizesFound();
  if (names.length < 2) return [];
  const named = (dir: 1 | -1): NewSize => {
    const end = dir > 0 ? names[names.length - 1] : names[0];
    const own = sizeNameOf(end);
    return { dir, name: nextSizeName(names, dir) ?? t(dir > 0 ? "Edit.sizeAbove" : "Edit.sizeBelow").replace("{size}", own) };
  };
  return [named(-1), named(1)];
}

/** The names of the two sizes a new size is graded from, at the least. */
export function gradedFrom({ dir }: NewSize): string[] {
  const names = sizesFound().names.map(sizeNameOf);
  return dir > 0 ? names.slice(-2) : names.slice(0, 2);
}

/** A layer id no layer has yet. */
export function newLayerId(): string {
  const used = new Set((settings.patternLayers ?? []).map((l) => l.id));
  let n = used.size;
  while (used.has(`layer-${n}`)) n++;
  return `layer-${n}`;
}

/** Every string in `value` that's a key of `map`, changed to what it maps to. */
function renamed(value: unknown, map: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return map.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => renamed(v, map));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renamed(v, map)]));
  return value;
}

/** Changes the sizes that a piece's alterations, and the sizes picked by measurements, were saved with. */
function renameSizes(pieces: readonly paper.Layer[], names: ReadonlyMap<string, string>) {
  for (const piece of pieces) {
    for (const key of ["alterationSteps", "alterationRecord", "sizeCorners"]) {
      if (piece.data?.[key]) piece.data = { ...piece.data, [key]: renamed(piece.data[key], names) };
    }
  }
  if (settings.measurementSizes) settings.measurementSizes = renamed(settings.measurementSizes, names) as typeof settings.measurementSizes;
}

/**
 * Sizes picked by their line style in a pattern saved before are changed to what those styles are
 * called now (`sizeStyleKeyOf`). One that's several styles now is the one that draws the most. In a
 * pattern whose layers weren't read as sizes when they were picked, and are now, they're changed to the layers.
 */
export function updateStyleSizes() {
  const { layers } = paperScope!.project;
  const drawn = new Map<string, Map<string, number>>();
  const styleOf = sizeStyles();
  // The styles lines still have: a corner piece's own can be another size's.
  const current = new Set<string>();
  for (const layer of layers) for (const item of layer.getItems({ match: isSizeLine })) current.add(styleOf(item)!);
  for (const layer of layers) {
    for (const item of layer.getItems({ match: isSizeLine })) {
      const now = styleOf(item)!;
      const own = ownStyleKeyOf(item)!;
      for (const before of new Set([...sizeStyleKeysBefore(item), own])) {
        if (before === now || (before === own && current.has(own))) continue;
        const lengths = drawn.get(before) ?? new Map<string, number>();
        lengths.set(now, (lengths.get(now) ?? 0) + ((item as paper.Path).length ?? 0));
        drawn.set(before, lengths);
      }
    }
  }
  const names = new Map([...drawn].map(([before, lengths]) => [before, [...lengths].sort((a, b) => b[1] - a[1])[0][0]]));
  if (names.size > 0) {
    if (settings.styleSizes) settings.styleSizes = [...new Set(renamed(settings.styleSizes, names) as string[])];
    renameSizes(layers, names);
  }

  const sized = new Set(sizeLayers().map((l) => l.id));
  if (sized.size < 2) return;
  const layerOf = [...linesInStyles([...current], styleOf)].map(([style, lines]) => [style, layerOfMost(lines)?.id ?? ""] as const);
  renameSizes(layers, new Map(layerOf.filter(([, id]) => sized.has(id))));
}

/**
 * Gives each size told apart by line style a layer of its own, with its lines on it. The sizes
 * picked for a blend are picked by style, so they're changed to the layers. A layer left with
 * nothing on it goes, as the new ones are named after it.
 */
function layersForStyleSizes(styles: readonly string[]) {
  const project = paperScope!.project;
  // Before the layers are added: with them, corner pieces go by their own dashes.
  const styleOf = sizeStyles();
  const layerOf = new Map<string, string>();
  const added: PatternLayer[] = [];
  const named = styleSizeLayers(styles);
  for (const [i, style] of styles.entries()) {
    const layer: PatternLayer = { id: newLayerId(), ...named[i] };
    settings.patternLayers = [...(settings.patternLayers ?? []), layer];
    added.push(layer);
    layerOf.set(style, layer.id);
  }
  const pieces = project.layers.filter((l) => l.name !== "Background" && !isLayoutCopy(l));
  putOnLayers(layerOf, styleOf);
  renameSizes(pieces, layerOf);
  // An unfinished clean-up has the sizes too.
  if (settings.cleanUp) settings.cleanUp = { ...settings.cleanUp, sizes: settings.cleanUp.sizes.map(({ name, layer, style }) => ({ name, layer: layer ?? layerOf.get(style!) })) };
  return added;
}

/** Puts the lines in each of these styles on its layer. A layer left with nothing on it goes. */
export function putOnLayers(layerOf: ReadonlyMap<string, string>, styleOf: (item: paper.Item) => string | null) {
  // Every piece's lines, those put away and hidden too, but not the copies laid out (they're made from the pieces).
  const pieces = paperScope!.project.layers.filter((l) => l.name !== "Background" && !isLayoutCopy(l));
  const left = new Set<string>();
  for (const piece of pieces) {
    for (const item of piece.getItems({ match: (i: paper.Item) => i.className === "Path" || i.className === "CompoundPath" || i.className === "Shape" })) {
      if (item.parent?.className === "CompoundPath" || isSetAside(item)) continue;
      const style = styleOf(item);
      const layer = style ? layerOf.get(style) : undefined;
      if (!layer) continue;
      if (item.data?.layer) left.add(item.data.layer);
      item.data = { ...item.data, layer };
    }
  }
  for (const piece of pieces) for (const item of piece.getItems({ match: (i: paper.Item) => left.has(i.data?.layer) })) left.delete(item.data.layer);
  settings.patternLayers = settings.patternLayers!.filter((l) => !left.has(l.id));
}

/** A piece with its own sizes goes on showing just those, without a new one. `sizes` are the ones there were. */
export function hideWhereSizesArePicked(id: string, sizes: readonly PatternLayer[]) {
  settings.pieceLayers = Object.fromEntries(
    Object.entries(settings.pieceLayers).map(([piece, own]) => [piece, sizes.some((s) => s.id in own) ? { ...own, [id]: false } : own]),
  );
}

/** A copy of a line on the new size's layer, put in its piece. */
function copyTo(item: paper.Item, piece: paper.Layer, layer: string): paper.Item {
  const copy = item.clone({ insert: false });
  copy.opacity = 1;
  copy.visible = true;
  copy.data = { ...(copy.data ?? {}), layer };
  piece.addChild(copy);
  return copy;
}

/**
 * A line's points, as `placeLine` takes them back: each segment's point and the ends of its
 * handles, or the middle of a shape.
 */
function linePoints(item: paper.Item): Point2D[] {
  if (item.className === "Path") {
    return (item as paper.Path).segments.flatMap((s) => [s.point, s.point.add(s.handleIn), s.point.add(s.handleOut)].map((p) => ({ x: p.x, y: p.y })));
  }
  if (item.className === "CompoundPath") return item.children.flatMap(linePoints);
  return [{ x: item.bounds.center.x, y: item.bounds.center.y }];
}

/** Moves a line's points to `to`, in the order `linePoints` gives them. */
function placeLine(item: paper.Item, to: readonly Point2D[]) {
  const scope = paperScope!;
  let next = 0;
  const take = () => new scope.Point(to[next].x, to[next++].y);
  const place = (line: paper.Item) => {
    if (line.className === "Path") {
      for (const seg of (line as paper.Path).segments) {
        seg.point = take();
        seg.handleIn = take().subtract(seg.point);
        seg.handleOut = take().subtract(seg.point);
      }
    } else if (line.className === "CompoundPath") line.children.forEach(place);
    else line.translate(take().subtract(line.bounds.center));
  };
  place(item);
}

/**
 * Draws one piece in the new size on its layer: its outline, drawn like the nearest size's, and the
 * nearest size's notches and markings, moved with the outline. `value` is the new size's place
 * among the pattern's sizes, and `placeOf` each size's, by its id. Returns why not when its sizes
 * can't be matched, and skips a piece that isn't drawn in the size next to the new one. `corners` are the ones matched by hand.
 */
function gradeOne(piece: BlendablePiece, into: paper.Layer, value: number, layer: string, placeOf: ReadonlyMap<string, number>, corners: readonly SizeCorner[] | null): "graded" | "failed" | "skipped" {
  const scope = paperScope!;
  const values = piece.sizes.map((s) => placeOf.get(s.id));
  if (values.some((v) => v === undefined)) return "skipped";
  const markingsOf = (size: number) => piece.markings.filter((m) => m.size === size);
  const outlines: (GradeOutline & { entry: BlendablePiece["outlines"][number] })[] = piece.outlines.map((o) => ({
    ...o,
    size: values[o.size]!,
    marks: markingsOf(o.size).map((m) => linePoints(m.item)),
    entry: o,
  }));
  const byHand = corners ? gradePiece(outlines, value, CORNER_OPTIONS, handCorners(corners, (id) => placeOf.get(id), outlines)) : null;
  // Corners matched on other sizes than the ones it's graded from are no help.
  const result = byHand && "outline" in byHand ? byHand : gradePiece(outlines, value, CORNER_OPTIONS);
  if (!result) return "skipped";
  if (!("outline" in result)) return "failed";
  const entryOf = (o: SizedOutline) => outlines.find((x) => x.loop === o.loop)!.entry;
  const nearest = entryOf(result.nearest);

  const like = piece.sourceItems.find((i) => nearest.loop.strokeIds.includes(String(i.id))) ?? piece.sourceItems[0];
  const outline = new scope.Path({ segments: result.outline.map((p) => new scope.Point(p.x, p.y)), closed: true, insert: false });
  outline.strokeColor = like?.strokeColor ?? new scope.Color("black");
  outline.strokeWidth = like?.strokeWidth ?? 1;
  outline.strokeScaling = like?.strokeScaling ?? false;
  if (like?.dashArray?.length) outline.dashArray = like.dashArray;
  outline.fillColor = null;
  outline.data = { layer };
  into.addChild(outline);

  // When the sizes don't have the same notches to match, each goes to the nearest point of the new outline.
  nearest.notchItems.forEach((item, i) => {
    const from = nearest.notches?.[i];
    if (!from) return;
    const to = result.notchesMatched ? result.notches[i] : (() => {
      const near = outline.getNearestPoint(new scope.Point(result.move(from).x, result.move(from).y));
      return { x: near.x, y: near.y };
    })();
    if (!to) return;
    const mark = copyTo(item, into, layer);
    mark.rotate(directionAt(result.outline, to) - directionAt(nearest.loop.points, from), new scope.Point(from.x, from.y));
    mark.translate(new scope.Point(to.x - from.x, to.y - from.y));
  });

  markingsOf(nearest.size).forEach((m, i) => {
    const mark = copyTo(m.item, into, layer);
    placeLine(mark, result.marks[i] ?? linePoints(m.item).map(result.move));
  });
  return "graded";
}

/**
 * The lines of sizes that weren't found between the ones a new size would be graded from. With any,
 * its step would be several sizes' worth, so it shouldn't be graded.
 */
export function missedForSize({ dir }: NewSize): paper.Item[] {
  const layers = sizeLayers();
  const order = layers.length >= 2 ? layers.map((l) => l.id) : [...styleSizes()];
  if (dir > 0) order.reverse();
  return gradablePieces().flatMap((piece) => missedLinesOf(piece, order));
}

/** What grading a size did: how many pieces have it now, and the pieces whose sizes couldn't be matched. */
interface Graded {
  graded: number;
  failed: string[];
}

/**
 * Grades a new size in every piece that has two or more sizes, on a new layer named for it, put
 * next to the size it's past, on the far side. Doesn't record the step: the caller does, before.
 */
export function addGradedSize(size: NewSize): Graded {
  if (!paperScope) return { graded: 0, failed: [] };
  giveStyleSizesLayers();
  const sizes = sizeLayers();
  // Each size's place among the others, by its layer, and the new one's: one past the end.
  const placeOf = new Map(sizes.map((l, i) => [l.id, i]));
  const value = size.dir > 0 ? sizes.length : -1;
  const layer: PatternLayer = { id: newLayerId(), name: size.name, visible: true };
  const all = settings.patternLayers ?? [];
  const end = size.dir > 0 ? sizes[sizes.length - 1] : sizes[0];
  const inward = size.dir > 0 ? sizes[sizes.length - 2] : sizes[1];
  // Layers are listed smallest first or largest first: it goes on the side away from the next size in.
  const at = !end ? all.length : inward && all.indexOf(inward) < all.indexOf(end) ? all.indexOf(end) + 1 : all.indexOf(end);
  settings.patternLayers = [...all.slice(0, at), layer, ...all.slice(at)];

  const done: Graded = { graded: 0, failed: [] };
  for (const piece of gradablePieces()) {
    for (const [i, found] of sizedPiecesOf(piece).entries()) {
      // Corners are matched on the biggest piece of a layer, which is the one that's graded between sizes.
      const outcome = gradeOne(found, piece, value, layer.id, placeOf, i === 0 ? sizeCornersOf(piece, found) : null);
      if (outcome === "graded") done.graded++;
      else if (outcome === "failed" && !done.failed.includes(piece.name)) done.failed.push(piece.name);
    }
  }
  if (done.graded === 0) settings.patternLayers = settings.patternLayers.filter((l) => l.id !== layer.id);
  else hideWhereSizesArePicked(layer.id, sizes);
  showPatternLayers();
  return done;
}
