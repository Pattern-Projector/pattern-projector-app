/**
 * Grading a size the pattern doesn't have: each piece is drawn again in a new size, carried on from
 * the sizes it's drawn in (see `gradePiece`), on a layer of its own named for the size. A pattern
 * whose sizes are told apart by line style first gets a layer for each of them ("Size 1"…), so the
 * new size can be shown and hidden with the others.
 */
import { directionAt, type SizedOutline } from "@/lib/pattern-geometry/blend-sizes";
import { gradePiece } from "@/lib/pattern-geometry/grade-sizes";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { guessSizes, nextSizeName } from "@/lib/pattern-geometry/sizes";
import type { Point2D } from "@/lib/pattern-geometry/types";
import type { PatternLayer } from "@/lib/pattern-layers";
import { t } from "@/lib/i18n";
import { historyStamp } from "./history";
import { showPatternLayers } from "./layers";
import { getLayoutPieces } from "./layout-copies";
import { isLayoutCopy, paperScope, settings } from "./state";
import { sizedPiecesOf, sizeStyleKeyOf, type BlendablePiece } from "./size-outlines";

/** A size that can be graded: its name, as its layer will be named, and whether it's the size below the smallest (-1) or above the largest (1). */
export interface NewSize {
  name: string;
  dir: 1 | -1;
}

/** The pieces sizes are graded in: not a copy laid out, not one put away, and not one that's been altered (it's made again from its steps). */
function gradablePieces(): paper.Layer[] {
  return getLayoutPieces().filter((l) => !l.data?.isAlteredLayer && !l.data?.alterationRecord);
}

/** The pattern's layers named like sizes, smallest first, with their full names. */
function sizeLayers(): PatternLayer[] {
  const layers = settings.patternLayers ?? [];
  return guessSizes(layers).map((s) => layers.find((l) => l.id === s.id)!);
}

/**
 * How many line styles a piece has to be drawn in to take them for sizes. Two outlines in two
 * styles, one round the other, are as often a cut line and a stitching or other line as two
 * sizes; patterns drawn in a style for each size have more than that.
 */
const STYLE_SIZES_AT_LEAST = 3;

/**
 * The line styles that are the pattern's sizes, when it has no layers for them, smallest first.
 * Each piece puts its sizes in order by how big they are; a style's place is its average place
 * among the pieces that have the most sizes. None when no piece is drawn in enough of them
 * (see `STYLE_SIZES_AT_LEAST`), unless they were picked as sizes.
 */
function styleSizes(): string[] {
  const ranks = new Map<string, number[]>();
  let most = 0;
  const found = gradablePieces().flatMap((layer) => sizedPiecesOf(layer));
  for (const piece of found) most = Math.max(most, piece.sizes.length);
  const picked = (settings.styleSizes ?? []).length >= 2;
  if (most < STYLE_SIZES_AT_LEAST && !picked) return [];
  for (const piece of found) {
    if (piece.sizes.length < most) continue;
    piece.sizes.forEach((s, rank) => s.style && ranks.set(s.style, [...(ranks.get(s.style) ?? []), rank]));
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [...ranks.entries()].sort((a, b) => mean(a[1]) - mean(b[1])).map(([style]) => style);
}

/** What a size told apart by line style is named once it has a layer. */
const styleSizeName = (n: number) => t("Edit.sizeNumbered").replace("{n}", String(n));

let known: { stamp: string; names: string[]; byStyle: boolean } | null = null;

/**
 * The pattern's sizes, smallest first, by name: its layers named like sizes or, without two of
 * those, its sizes told apart by line style, named for their place ("Size 1"…; `byStyle`). Kept
 * until the pattern or its pieces change, as finding sizes by line style takes a while.
 */
function sizesFound(): { names: string[]; byStyle: boolean } {
  // The pieces' lines too: a pattern still loading has none yet, and isn't a step.
  const pieces = gradablePieces().map((l) => `${l.id}.${l.children.length}`).join(",");
  const stamp = `${historyStamp()}:${pieces}:${(settings.patternLayers ?? []).map((l) => l.name).join("|")}`;
  if (known?.stamp !== stamp) {
    const layers = sizeLayers();
    known = layers.length >= 2
      ? { stamp, names: layers.map((l) => l.name), byStyle: false }
      : { stamp, names: styleSizes().map((_, i) => styleSizeName(i + 1)), byStyle: true };
  }
  return known;
}

/** The sizes told apart by line style, by name ("Size 1"…), for a pattern without size layers: none when it has them, or no such sizes. */
export function styleSizeNames(): string[] {
  const found = sizesFound();
  return found.byStyle && found.names.length >= 2 ? found.names : [];
}

/**
 * Gives the sizes told apart by line style a layer each, named as `styleSizeNames` names them, so
 * they can be shown and hidden. Doesn't record the step: the caller does, before.
 */
export function giveStyleSizesLayers(): PatternLayer[] {
  if (sizeLayers().length >= 2) return [];
  const styles = styleSizes();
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
    const own = end.split(" / ").pop()!;
    return { dir, name: nextSizeName(names, dir) ?? t(dir > 0 ? "Edit.sizeAbove" : "Edit.sizeBelow").replace("{size}", own) };
  };
  return [named(-1), named(1)];
}

/** A layer id no layer has yet. */
function newLayerId(): string {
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

/**
 * Gives each size told apart by line style a layer of its own, with its lines on it. The sizes
 * picked for a blend are picked by style, so they're changed to the layers.
 */
function layersForStyleSizes(styles: readonly string[]) {
  const project = paperScope!.project;
  const layerOf = new Map<string, string>();
  const added: PatternLayer[] = [];
  for (const [i, style] of styles.entries()) {
    const layer: PatternLayer = { id: newLayerId(), name: styleSizeName(i + 1), visible: true };
    settings.patternLayers = [...(settings.patternLayers ?? []), layer];
    added.push(layer);
    layerOf.set(style, layer.id);
  }
  // Every piece's lines, those put away and hidden too, but not the copies laid out (they're made from the pieces).
  for (const piece of project.layers) {
    if (isLayoutCopy(piece)) continue;
    for (const item of piece.getItems({ match: (i: paper.Item) => i.className === "Path" || i.className === "CompoundPath" || i.className === "Shape" })) {
      if (item.parent?.className === "CompoundPath") continue;
      const style = sizeStyleKeyOf(item);
      const layer = style ? layerOf.get(style) : undefined;
      if (layer) item.data = { ...item.data, layer };
    }
    for (const key of ["alterationSteps", "alterationRecord"]) {
      if (piece.data?.[key]) piece.data = { ...piece.data, [key]: renamed(piece.data[key], layerOf) };
    }
  }
  if (settings.measurementSizes) settings.measurementSizes = renamed(settings.measurementSizes, layerOf) as typeof settings.measurementSizes;
  return added;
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

/** Moves each point of a line (not its curves' handles) to where `move` takes it. */
function movePoints(item: paper.Item, move: (p: Point2D) => Point2D) {
  const scope = paperScope!;
  if (item.className === "Path") {
    for (const seg of (item as paper.Path).segments) {
      const to = move(seg.point);
      seg.point = new scope.Point(to.x, to.y);
    }
    return;
  }
  if (item.className === "CompoundPath") {
    for (const child of item.children) movePoints(child, move);
    return;
  }
  const at = move(item.bounds.center);
  item.translate(new scope.Point(at.x - item.bounds.center.x, at.y - item.bounds.center.y));
}

/**
 * Draws one piece in the new size on its layer: its outline, drawn like the nearest size's, and the
 * nearest size's notches and markings, moved with the outline. `value` is the new size's place
 * among the pattern's sizes, and `placeOf` each size's, by its id. Returns why not when its sizes
 * can't be matched, and skips a piece that isn't drawn in the size next to the new one.
 */
function gradeOne(piece: BlendablePiece, into: paper.Layer, value: number, layer: string, placeOf: ReadonlyMap<string, number>): "graded" | "failed" | "skipped" {
  const scope = paperScope!;
  const values = piece.sizes.map((s) => placeOf.get(s.id));
  if (values.some((v) => v === undefined)) return "skipped";
  const outlines: (SizedOutline & { entry: BlendablePiece["outlines"][number] })[] = piece.outlines.map((o) => ({ ...o, size: values[o.size]!, entry: o }));
  const result = gradePiece(outlines, value, scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72));
  if (!result) return "skipped";
  if (!("outline" in result)) return "failed";
  const entryOf = (o: SizedOutline) => outlines.find((x) => x.loop === o.loop)!.entry;
  const nearest = entryOf(result.nearest);

  const like = piece.sourceItems.find((i) => nearest.loop.strokeIds.includes(String(i.id))) ?? piece.sourceItems[0];
  const outline = new scope.Path({ segments: result.outline.map((p) => new scope.Point(p.x, p.y)), closed: true, insert: false });
  outline.strokeColor = like?.strokeColor ?? new scope.Color("black");
  outline.strokeWidth = like?.strokeWidth ?? 1;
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

  for (const m of piece.markings) {
    if (m.size !== nearest.size) continue;
    movePoints(copyTo(m.item, into, layer), result.move);
  }
  return "graded";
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
    for (const found of sizedPiecesOf(piece)) {
      const outcome = gradeOne(found, piece, value, layer.id, placeOf);
      if (outcome === "graded") done.graded++;
      else if (outcome === "failed" && !done.failed.includes(piece.name)) done.failed.push(piece.name);
    }
  }
  if (done.graded === 0) settings.patternLayers = settings.patternLayers.filter((l) => l.id !== layer.id);
  showPatternLayers();
  return done;
}
