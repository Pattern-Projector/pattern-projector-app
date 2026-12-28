/** Putting the new outlines of a clean-up (clean-up-draft.ts) in place of the lines they were drawn with. */
import { besideOutlines, fromOutlines } from "./clean-outline";
import { isAttached, onePath } from "./clean-up";
import { keepOriginalLines } from "./original-lines";
import { itemInLayer } from "./piece-detect";
import type { SizeToClean } from "./size-outlines";

/** What cleaning up did. */
export interface CleanedUp {
  /** Pieces whose outlines were drawn again: how many of their sizes, and the widest gap filled in, in pattern units. */
  cleaned: { piece: string; sizes: number; widestGap: number }[];
  /** Sizes (by name) with lines in a piece, but no outline that closes there. They keep their lines. */
  unclosed: { piece: string; sizes: string[] }[];
  /** Pieces left as they were: already altered, or with something made from their outline (a seam allowance). */
  skipped: { piece: string; why: "altered" | "attached" }[];
}

/** An outline to put in its old lines' place. */
interface OutlineToSwap {
  size: number;
  /** The ids of the lines it was found from. */
  strokeIds: readonly string[];
  /** The new line, not in the pattern yet, its shape as it was found, and how wide the gaps filled in are. Null when there isn't one. */
  clean: { path: paper.Path; found: paper.Path; gaps: number[] } | null;
  /** The one clean line it is already, if it is. */
  already: paper.Path | null;
  /** Something's made from it, so it can't be swapped. */
  attached: boolean;
  /** Its darts' new lines, and the ids of the lines they were drawn with. */
  darts: { path: paper.Path; strokeIds: readonly string[] }[];
}

/** A piece's layer (or a whole pattern not split yet), and the pieces in it to clean up. */
interface LayerToClean {
  layer: paper.Layer;
  /** Its lines, by their ids. */
  items: ReadonlyMap<string, paper.Item>;
  pieces: { name: string; outlines: OutlineToSwap[]; unclosed: number[] }[];
}

/** A new outline's look, or a dart's: as its size's longest line is drawn, but solid. */
function styleOutline(path: paper.Path, strokeIds: readonly string[], items: LayerToClean["items"], layerId: string | undefined) {
  const drawnWith = [...new Set(strokeIds)].map((id) => items.get(id)!);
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
  // Waypoints put on it by hand can still be moved after. The rest of the draft's data goes.
  const { waypoints, waypointRuns } = path.data;
  path.data = { cleanedUp: true, ...(layer ? { layer } : {}), ...(splitSource ? { splitSource } : {}), ...(waypoints ? { waypoints } : {}), ...(waypointRuns ? { waypointRuns } : {}) };
}

/** A part of a line that's still in the piece, drawn as the line was. */
export function keepPart(part: paper.Path, line: paper.Item, layer: paper.Layer) {
  part.style = line.style;
  part.fillColor = null;
  part.opacity = line.opacity;
  part.visible = line.visible;
  part.data = { ...line.data };
  layer.addChild(part);
}

/**
 * Puts a layer's new outlines in place of the lines they were drawn with, which are kept as its
 * original lines. What those lines drew besides the outline (a dart, a lengthen line) stays.
 * `allSizes` have the layers they're on.
 */
export function cleanLayer({ layer, items, pieces }: LayerToClean, allSizes: readonly SizeToClean[], result: CleanedUp) {
  const sizeLayerOf = (size: number) => allSizes[size]?.layer;
  const redrawn = pieces.map((piece) => piece.outlines.map((o) => ({ ...o, line: o.clean?.path ?? o.already, shape: o.clean?.found ?? o.already })));
  const missing = pieces.map((p) => allSizes.some((_, size) => !p.outlines.some((o) => o.size === size)));

  // The outlines each line is part of, and the pieces they're of.
  const usedIn = new Map<string, { piece: number; of: (typeof redrawn)[number][number] }[]>();
  redrawn.forEach((all, piece) =>
    all.forEach((of) => {
      for (const id of new Set(of.strokeIds)) usedIn.set(id, [...(usedIn.get(id) ?? []), { piece, of }]);
    }),
  );
  const lineOf = new Set(redrawn.flat().map((r) => r.line));
  /** Whether a line can go: it isn't an outline's one line itself, every outline it's in is drawn again and, for a line all the sizes share, every size of the piece. */
  const canGo = (id: string) => {
    const uses = usedIn.get(id)!;
    if (lineOf.has(onePath(items.get(id))) && onePath(items.get(id))) return false;
    if (!uses.every((u) => u.of.line) || !uses.some((u) => u.of.clean)) return false;
    const shared = allSizes.length > 0 && !allSizes.some((s) => s.layer === items.get(id)!.data?.layer);
    return !shared || uses.every((u) => !missing[u.piece] && redrawn[u.piece].every((r) => r.line));
  };

  // Before the old lines go: the new ones are drawn like them, on their layers.
  for (const { strokeIds, size, clean } of redrawn.flat()) if (clean) styleOutline(clean.path, strokeIds, items, sizeLayerOf(size));

  const old = pieces.map((): paper.Item[] => []);
  const takeOut = (item: paper.Item, piece: number) => old[piece].push(itemInLayer(item, layer));
  for (const [id, uses] of usedIn) {
    if (!canGo(id)) continue;
    const item = items.get(id)!;
    const left = besideOutlines(item, fromOutlines(uses.map((u) => u.of.shape!)));
    // None of it runs along the outline after all: it stays.
    if (!left) continue;
    left.forEach((part) => keepPart(part, item, layer));
    takeOut(item, uses[0].piece);
  }
  // The darts drawn again: none of what drew them stays.
  redrawn.forEach((all, piece) =>
    all.forEach(({ size, darts }) => {
      for (const { path, strokeIds } of darts) {
        styleOutline(path, strokeIds, items, sizeLayerOf(size));
        for (const id of strokeIds) {
          takeOut(items.get(id)!, piece);
          usedIn.set(id, []);
        }
      }
    }),
  );
  // A size's lines drawn again over its own outline go too: they'd be drawn over the new one.
  redrawn.forEach((all, piece) =>
    all.forEach(({ size, clean }) => {
      const own = sizeLayerOf(size);
      if (!clean || !own) return;
      const from = fromOutlines([clean.found]);
      for (const [id, item] of items) {
        if (usedIn.has(id) || item.data?.layer !== own || isAttached(item) || !item.bounds.intersects(clean.found.bounds, 1)) continue;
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
    for (const { clean, darts } of drawn) layer.addChildren([clean!.path, ...darts.map((d) => d.path)]);
    const { name, outlines, unclosed } = pieces[i];
    if (drawn.length > 0) result.cleaned.push({ piece: name, sizes: drawn.length, widestGap: Math.max(0, ...drawn.flatMap((r) => r.clean!.gaps)) });
    if (outlines.some((o) => o.attached)) result.skipped.push({ piece: name, why: "attached" });
    if (unclosed.length > 0) result.unclosed.push({ piece: name, sizes: unclosed.map((size) => allSizes[size].name) });
  });
}

/** Whether all of a line is on an outline, as when it's drawn twice. */
const onlyOverOutline = (item: paper.Item, from: ReturnType<typeof fromOutlines>) => besideOutlines(item, from, true)?.length === 0;
