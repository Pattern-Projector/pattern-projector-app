/**
 * Clean up outlines: draws the pattern's outlines again as one solid closed line each
 * (clean-outline.ts) and puts them in place of the lines they were drawn with, which are kept,
 * hidden, on a layer of their own (original-lines.ts). What those lines drew besides the outline (a
 * dart, a lengthen line) stays in the piece.
 */
import { bboxOf } from "@/lib/pattern-geometry/polygon";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import type { SizeOutline } from "@/lib/pattern-geometry/size-outlines";
import { besideOutlines, cleanOutline, flatPoints, fromOutlines, type CleanOutline } from "./clean-outline";
import { getLayoutPieces } from "./layout-copies";
import { giveStyleSizesLayers, gradablePieces } from "./grade-size";
import { showPatternLayers } from "./layers";
import { addOriginalLinesLayer, keepOriginalLines } from "./original-lines";
import { itemInLayer } from "./piece-detect";
import { outlinesToClean, type OutlinesToClean } from "./size-outlines";
import { paperScope } from "./state";

/** What to clean up: every piece and size, unless it says. */
interface CleanUpChoice {
  /** Pieces, by name. */
  pieces?: readonly string[];
  /** Sizes, by their layer. */
  sizes?: readonly string[];
}

/** A piece whose outlines were drawn again. */
interface CleanedPiece {
  piece: string;
  /** How many of its sizes were drawn again. */
  sizes: number;
  /** The widest gap that was filled in, in pattern units. */
  widestGap: number;
}

/** What cleaning up did. */
interface CleanedUp {
  cleaned: CleanedPiece[];
  /** Sizes (by name) with lines in a piece, but no outline that closes there. They keep their lines. */
  unclosed: { piece: string; sizes: string[] }[];
  /** Pieces left as they were: already altered, or with something made from their outline (a seam allowance). */
  skipped: { piece: string; why: "altered" | "attached" }[];
}

/** Data on a line that says only where it is or came from. Anything else means something in the app goes with it. */
const PLAIN_DATA = new Set(["layer", "styleGroupId", "splitSource", "closedBySplit", "splitBridge", "drawn", "cleanedUp"]);

/** Whether something was made from a line (a seam allowance, a notch), so it can't be swapped for another. */
const isAttached = (item: paper.Item) => Object.keys(item.data ?? {}).some((key) => !PLAIN_DATA.has(key));

/** The one path an item is, or null when it's several. */
function onePath(item: paper.Item | undefined): paper.Path | null {
  if (item?.className === "Path") return item as paper.Path;
  return item?.className === "CompoundPath" && item.children.length === 1 ? (item.children[0] as paper.Path) : null;
}

/** How far an outline can be from a line that's taken to be the whole of it, in pattern units. */
const SAME_OUTLINE = 3;

/**
 * The one solid closed line an outline is already, or null. Where outlines run along each other it
 * can be found from parts of several, so any line it's found from that goes all the way round will do.
 */
function cleanAlready({ loop }: SizeOutline, items: OutlinesToClean["items"]): paper.Path | null {
  for (const id of new Set(loop.strokeIds)) {
    const path = onePath(items.get(id));
    if (!path?.closed || items.get(id)!.dashArray?.length) continue;
    const drawn = flatPoints(path);
    const { minX, minY, maxX, maxY } = bboxOf(drawn);
    const { bbox } = loop;
    if (Math.max(Math.abs(minX - bbox.minX), Math.abs(minY - bbox.minY), Math.abs(maxX - bbox.maxX), Math.abs(maxY - bbox.maxY)) > SAME_OUTLINE) continue;
    const fromLoop = distanceToLines([[...loop.points, loop.points[0]]], SAME_OUTLINE);
    const fromDrawn = distanceToLines([[...drawn, drawn[0]]], SAME_OUTLINE);
    if (loop.points.every((p) => fromDrawn(p) <= SAME_OUTLINE) && drawn.every((p) => fromLoop(p) <= SAME_OUTLINE)) return path;
  }
  return null;
}

/** An outline being drawn again. */
interface Redrawn {
  outline: SizeOutline;
  /** The new line, or null when it was clean already, or it's left as it is. */
  clean: CleanOutline | null;
  /** The one line it is, new or not. Its old lines can only go when it has one. */
  line: paper.Path | null;
}

/** A new outline's look: as its size's longest line is drawn, but solid. */
function styleOutline(path: paper.Path, outline: SizeOutline, found: OutlinesToClean) {
  const layerId = found.sizes[outline.size]?.layer;
  const drawnWith = [...new Set(outline.loop.strokeIds)].map((id) => found.items.get(id)!);
  const own = layerId ? drawnWith.filter((i) => i.data?.layer === layerId) : drawnWith;
  const length = (i: paper.Item) => (i.className === "Shape" ? i.bounds.width + i.bounds.height : (i as paper.Path).length);
  const like = [...(own.length > 0 ? own : drawnWith)].sort((a, b) => length(b) - length(a))[0];
  path.strokeColor = like.strokeColor;
  path.strokeWidth = like.strokeWidth;
  path.strokeScaling = like.strokeScaling;
  path.strokeJoin = like.strokeJoin;
  path.dashArray = [];
  path.opacity = like.opacity;
  // A shape that was filled stays filled.
  path.fillColor = drawnWith.length === 1 && onePath(like)?.closed ? like.fillColor : null;
  const layer = layerId ?? like.data?.layer;
  const splitSource = like.data?.splitSource;
  path.data = { cleanedUp: true, ...(layer ? { layer } : {}), ...(splitSource ? { splitSource } : {}) };
}

/** A part of a line that's still in the piece, drawn as the line was. */
function keepPart(part: paper.Path, line: paper.Item, layer: paper.Layer) {
  part.style = line.style;
  part.fillColor = null;
  part.opacity = line.opacity;
  part.data = { ...line.data };
  layer.addChild(part);
}

/** Cleans up what's found in one piece (or a pattern not split into pieces yet, with several in it). */
function cleanPiece(layer: paper.Layer, sizes: ReadonlySet<string> | null, result: CleanedUp) {
  const found = outlinesToClean(layer);
  const { pieces, items } = found;
  const sizeLayerOf = (size: number) => found.sizes[size]?.layer;
  const wanted = (o: SizeOutline) => !sizes || (sizeLayerOf(o.size) !== undefined && sizes.has(sizeLayerOf(o.size)!));

  let attached = false;
  const redrawn: Redrawn[][] = pieces.map((piece) =>
    piece.outlines.map((outline) => {
      const already = cleanAlready(outline, items);
      // Next to a piece that isn't closed, a line drawn here before can be found joined to the other's: it stays as it is.
      const drawnBefore = outline.loop.strokeIds.some((id) => items.get(id)!.data?.cleanedUp);
      if (already || drawnBefore || !wanted(outline)) return { outline, clean: null, line: already };
      if (outline.loop.strokeIds.some((id) => isAttached(items.get(id)!))) {
        attached = true;
        return { outline, clean: null, line: null };
      }
      const clean = cleanOutline(outline.loop, items);
      return { outline, clean, line: clean?.path ?? null };
    }),
  );
  if (attached) result.skipped.push({ piece: layer.name, why: "attached" });

  // The outlines each line is part of, and the pieces they're of.
  const usedIn = new Map<string, { piece: number; of: Redrawn }[]>();
  redrawn.forEach((all, piece) =>
    all.forEach((of) => {
      for (const id of new Set(of.outline.loop.strokeIds)) usedIn.set(id, [...(usedIn.get(id) ?? []), { piece, of }]);
    }),
  );
  const lineOf = new Set(redrawn.flat().map((r) => r.line));
  /** Whether a line can go: it isn't an outline's one line itself, every outline it's in is drawn again and, for a line all the sizes share, every size of the piece. */
  const canGo = (id: string) => {
    const uses = usedIn.get(id)!;
    if (lineOf.has(onePath(items.get(id))) && onePath(items.get(id))) return false;
    if (!uses.every((u) => u.of.line) || !uses.some((u) => u.of.clean)) return false;
    const shared = found.sizes.length > 0 && !found.sizes.some((s) => s.layer === items.get(id)!.data?.layer);
    return !shared || uses.every((u) => pieces[u.piece].missing.length === 0 && redrawn[u.piece].every((r) => r.line));
  };

  // Before the old lines go: the new ones are drawn like them, on their layers.
  for (const { outline, clean } of redrawn.flat()) if (clean) styleOutline(clean.path, outline, found);

  const old = pieces.map((): paper.Item[] => []);
  const takeOut = (item: paper.Item, piece: number) => old[piece].push(itemInLayer(item, layer));
  for (const [id, uses] of usedIn) {
    if (!canGo(id)) continue;
    const item = items.get(id)!;
    const lines = uses.map((u) => u.of.line!);
    const left = besideOutlines(item, fromOutlines(lines));
    // None of it runs along the outline after all: it stays.
    if (!left) continue;
    left.forEach((part) => keepPart(part, item, layer));
    takeOut(item, uses[0].piece);
  }
  // A size's lines drawn again over its own outline go too: they'd be drawn over the new one.
  redrawn.forEach((all, piece) =>
    all.forEach(({ outline, clean }) => {
      const own = sizeLayerOf(outline.size);
      if (!clean || !own) return;
      const from = fromOutlines([clean.path]);
      for (const [id, item] of items) {
        if (usedIn.has(id) || item.data?.layer !== own || isAttached(item) || !item.bounds.intersects(clean.path.bounds, 1)) continue;
        if (onlyOverOutline(item, from)) {
          takeOut(item, piece);
          usedIn.set(id, []);
        }
      }
    }),
  );

  redrawn.forEach((all, i) => {
    keepOriginalLines(layer, old[i]);
    const drawn = all.filter((r) => r.clean);
    for (const { clean } of drawn) layer.addChild(clean!.path);
    if (drawn.length > 0) result.cleaned.push({ piece: layer.name, sizes: drawn.length, widestGap: Math.max(0, ...drawn.flatMap((r) => r.clean!.gaps.map((g) => g.length))) });
    const box = pieces[i].outlines[0].loop.bbox;
    const inside = (item: paper.Item) => {
      const c = item.bounds.center;
      return c.x > box.minX && c.x < box.maxX && c.y > box.minY && c.y < box.maxY;
    };
    const unclosed = pieces[i].missing
      .map((size) => found.sizes[size])
      .filter((s) => s && (!sizes || sizes.has(s.layer)) && [...items.values()].some((item) => item.data?.layer === s.layer && item.parent && inside(item)));
    if (unclosed.length > 0) result.unclosed.push({ piece: layer.name, sizes: unclosed.map((s) => s.name) });
  });
}

/** Whether all of a line is on an outline, as when it's drawn twice. */
const onlyOverOutline = (item: paper.Item, from: ReturnType<typeof fromOutlines>) => besideOutlines(item, from, true)?.length === 0;

/**
 * Draws the outlines of the pattern's pieces again as one solid closed line each. Sizes told apart
 * by their dashes get a layer each first, which they need once their lines are solid. Doesn't record
 * the step: the caller does, before.
 */
export function cleanUpOutlines(choice: CleanUpChoice = {}): CleanedUp {
  const result: CleanedUp = { cleaned: [], unclosed: [], skipped: [] };
  if (!paperScope) return result;
  giveStyleSizesLayers();
  const canClean = new Set(gradablePieces());
  const sizes = choice.sizes ? new Set(choice.sizes) : null;
  for (const layer of getLayoutPieces()) {
    if (choice.pieces && !choice.pieces.includes(layer.name)) continue;
    if (canClean.has(layer)) cleanPiece(layer, sizes, result);
    else result.skipped.push({ piece: layer.name, why: "altered" });
  }
  if (result.cleaned.length > 0) addOriginalLinesLayer();
  showPatternLayers();
  return result;
}
