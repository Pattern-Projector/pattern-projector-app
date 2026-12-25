/**
 * Clean up outlines: draws the pattern's outlines again as one solid closed line each
 * (clean-outline.ts) and puts them in place of the lines they were drawn with, which are kept,
 * hidden, on a layer of their own (original-lines.ts). What those lines drew besides the outline (a
 * dart, a lengthen line) stays in the piece.
 */
import { t } from "@/lib/i18n";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { bboxContainsPoint, bboxOf, bboxOfRuns, polylineLength, type BBox } from "@/lib/pattern-geometry/polygon";
import type { LooseEnd } from "@/lib/pattern-geometry/loose-ends";
import type { SizedPiece, SizeOutline } from "@/lib/pattern-geometry/size-outlines";
import { besideOutlines, cleanOutline, flatPoints, fromOutlines, type CleanOutline } from "./clean-outline";
import { getLayoutPieces } from "./layout-copies";
import { giveStyleSizesLayers, gradablePieces, styleSizes, whenSizesFound } from "./grade-size";
import { showPatternLayers } from "./layers";
import { addOriginalLinesLayer, isOriginalLine, keepOriginalLines } from "./original-lines";
import { itemInLayer } from "./piece-detect";
import { NO_FIXES, sizesToRedo, type CleanUpFixes } from "./clean-up-fixes";
import { piecesFound, searchForOutlines, type OutlineRequest, type OutlinesFound } from "./size-order";
import { isSizeLine, outlinesToClean, sizesToClean, type OutlinesToClean, type SizeToClean } from "./size-outlines";

/** What to clean up: every piece and size, unless it says. */
interface CleanUpChoice {
  /** Pieces to leave as they are, by their id in the plan. */
  leaveOut?: ReadonlySet<string>;
  /** Sizes, by their place in the plan's. */
  sizes?: ReadonlySet<number>;
}

/** What cleaning up did. */
interface CleanedUp {
  /** Pieces whose outlines were drawn again: how many of their sizes, and the widest gap filled in, in pattern units. */
  cleaned: { piece: string; sizes: number; widestGap: number }[];
  /** Sizes (by name) with lines in a piece, but no outline that closes there. They keep their lines. */
  unclosed: { piece: string; sizes: string[] }[];
  /** Pieces left as they were: already altered, or with something made from their outline (a seam allowance). */
  skipped: { piece: string; why: "altered" | "attached" }[];
}

/** An outline of a piece, and the line it would be drawn again as. */
interface PlannedOutline {
  outline: SizeOutline;
  /** The new line, or null when it's clean already, or can't be drawn again. */
  clean: CleanOutline | null;
  /** The one clean line it is already, if it is. */
  already: paper.Path | null;
  /** Something's made from it, so it can't be swapped. */
  attached: boolean;
}

/** A piece found, as it would be cleaned up. */
export interface PlannedPiece {
  id: string;
  /** Its name or, in a pattern not split into pieces yet, its number. */
  name: string;
  /** Where it is. */
  box: BBox;
  outlines: PlannedOutline[];
  /** Sizes, by their place in the plan's, with lines in the piece but no outline that closes. */
  unclosed: number[];
  /** Already altered: it's left as it is. */
  altered: boolean;
}

/** A piece's layer (or a whole pattern not split yet), and the pieces found in it. */
export interface PlannedLayer {
  layer: paper.Layer;
  found: OutlinesToClean;
  /** The outlines found, before they're grouped into pieces, and those found before anything was fixed by hand. */
  outlines: SizeOutline[];
  atFirst: SizeOutline[];
  loose: LooseEnd[];
  pieces: PlannedPiece[];
  /** Its pieces as they're listed, with those there's nothing to say about. */
  listed: PlannedPiece[];
}

/** What cleaning up would do, worked out without changing the pattern. */
export interface CleanUpPlan {
  sizes: SizeToClean[];
  layers: PlannedLayer[];
  /** What was fixed by hand to get it. */
  fixes: CleanUpFixes;
  /** The pieces to list: every one there's something to say about, altered ones too. One whose outlines are all clean already is left out. */
  pieces: PlannedPiece[];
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
function styleOutline(path: paper.Path, outline: SizeOutline, found: OutlinesToClean, layerId: string | undefined) {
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

/** A size with this share of a piece's outline drawn there, in lines no outline of its own has, is one that should have closed. */
const UNCLOSED_SHARE = 0.5;

/** Outlines whose boxes share this much of the space they take up together are of one piece, in different sizes. */
const SAME_PIECE_SHARE = 0.6;

/** How much of the space two boxes take up together they share. */
function sharedPart(a: BBox, b: BBox): number {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  if (w <= 0 || h <= 0) return 0;
  const area = (r: BBox) => (r.maxX - r.minX) * (r.maxY - r.minY);
  return (w * h) / (area(a) + area(b) - w * h);
}

/**
 * The pieces to list. Where several sizes are drawn in one line style, each of their outlines is
 * found as a piece of its own: they're listed (and ticked) as the one piece they are.
 */
function groupSizes(pieces: PlannedPiece[], naming: (groups: PlannedPiece[]) => { id: string; name: string }[]): PlannedPiece[] {
  const groups: PlannedPiece[][] = [];
  for (const piece of pieces) {
    const group = groups.find((g) => g.some((p) => sharedPart(p.box, piece.box) >= SAME_PIECE_SHARE));
    if (group) group.push(piece);
    else groups.push([piece]);
  }
  const names = naming(groups.map((g) => g[0]));
  return groups.map((group, i) => {
    for (const piece of group) Object.assign(piece, names[i]);
    if (group.length === 1) return group[0];
    // One style draws several sizes here, so which of them has no outline can't be told.
    return { ...group[0], outlines: group.flatMap((p) => p.outlines), unclosed: [] };
  });
}

/** A piece fixed by hand is the one before that it shares this much of its space with. */
const STILL_THAT_PIECE = 0.3;

let lastId = 0;

/**
 * An id and a name for each piece found in a layer: its layer's name or, with several, numbers. When
 * they were found before (`before`), each keeps what it had, so nothing in the list changes places.
 */
function nameThem(pieces: readonly PlannedPiece[], layerName: string, before: readonly PlannedPiece[] | null): { id: string; name: string }[] {
  const numbered = (n: number) => t("Edit.pieceName").replace("{n}", String(n));
  if (!before) return pieces.map((_, i) => ({ id: String(++lastId), name: pieces.length > 1 ? numbered(i + 1) : layerName }));
  const names: ({ id: string; name: string } | undefined)[] = pieces.map(() => undefined);
  const pairs = pieces
    .flatMap((piece, i) => before.map((old) => ({ i, old, share: sharedPart(piece.box, old.box) })))
    .filter((p) => p.share >= STILL_THAT_PIECE)
    .sort((a, b) => b.share - a.share);
  const taken = new Set<PlannedPiece>();
  for (const { i, old } of pairs) {
    if (names[i] || taken.has(old)) continue;
    taken.add(old);
    names[i] = { id: old.id, name: old.name };
  }
  let n = before.length;
  return names.map((name) => name ?? { id: String(++lastId), name: numbered(++n) });
}

/** The sizes with lines in a piece that no outline has, enough to be most of the way round it. */
function unclosedIn({ outlines, missing }: SizedPiece, { search }: OutlinesToClean, used: ReadonlySet<string>): number[] {
  const { bbox, points } = outlines[0].loop;
  const least = UNCLOSED_SHARE * polylineLength(points, true);
  return missing.filter((size) => {
    let length = 0;
    for (const s of search.strokes) {
      if (s.styleKey !== search.keys[size] || used.has(s.id)) continue;
      const box = bboxOfRuns(s.polylines);
      if (bboxContainsPoint(bbox, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })) length += s.polylines.reduce((sum, r) => sum + polylineLength(r.points, r.closed), 0);
    }
    return length >= least;
  });
}

/** What's found in a layer, before it's drawn. */
type FoundLayer = Pick<PlannedLayer, "layer" | "found" | "outlines" | "atFirst" | "loose">;

/** A plan to start from, and what to fix by hand in it. */
interface Fixing {
  from: CleanUpPlan;
  fixes: CleanUpFixes;
}

/** Draws the outlines found again, without putting them in the pattern: a step for each, as a big pattern has hundreds. */
function* draw(sizes: SizeToClean[], layers: readonly FoundLayer[], fixing?: Fixing): Generator<void, CleanUpPlan> {
  const fixes = fixing?.fixes ?? NO_FIXES;
  // Those a fix didn't touch are drawn already.
  const drawn = new Map(fixing?.from.layers.flatMap((l) => l.pieces.flatMap((p) => p.outlines.map((o) => [o.outline, o] as const))));
  const planned: PlannedLayer[] = [];
  for (const [i, foundLayer] of layers.entries()) {
    const { layer, found, outlines: all } = foundLayer;
    const used = new Set([...fixes.leftOut, ...all.flatMap((o) => o.loop.strokeIds)]);
    const pieces: PlannedPiece[] = [];
    for (const piece of piecesFound(found.search, all)) {
      const outlines: PlannedOutline[] = [];
      for (const outline of piece.outlines) {
        const before = drawn.get(outline);
        if (before) {
          outlines.push(before);
          continue;
        }
        const ids = outline.loop.strokeIds;
        const already = cleanAlready(outline, found.items);
        // Next to a piece that isn't closed, a line drawn here before can be found joined to the other's: it stays as it is.
        const drawnBefore = ids.some((s) => found.items.get(s)!.data?.cleanedUp);
        const attached = !already && !drawnBefore && ids.some((s) => isAttached(found.items.get(s)!));
        outlines.push({ outline, already, attached, clean: already || drawnBefore || attached ? null : cleanOutline(outline.loop, found.items) });
        yield;
      }
      pieces.push({ id: "", name: "", box: piece.outlines[0].loop.bbox, outlines, unclosed: unclosedIn(piece, found, used), altered: false });
    }
    const listed = groupSizes(pieces, (groups) => nameThem(groups, layer.name, fixing ? fixing.from.layers[i].listed : null));
    planned.push({ ...foundLayer, pieces, listed });
  }
  const altered = fixing
    ? fixing.from.pieces.filter((p) => p.altered)
    : alteredPieces().map((l): PlannedPiece => {
        const { left, top, right, bottom } = l.bounds;
        return { id: String(++lastId), name: l.name, box: { minX: left, minY: top, maxX: right, maxY: bottom }, outlines: [], unclosed: [], altered: true };
      });
  const worthSaying = (p: PlannedPiece) => p.unclosed.length > 0 || p.outlines.some((o) => o.clean || o.attached);
  return { sizes, layers: planned, fixes, pieces: [...planned.flatMap((l) => l.listed).filter(worthSaying), ...altered] };
}

/** The pieces that are already altered: they're made again from their steps, so they're left alone. */
function alteredPieces(): paper.Layer[] {
  const canClean = new Set(gradablePieces());
  return getLayoutPieces().filter((l) => !canClean.has(l));
}

/** Whether any piece could still be cleaned up, to offer it when the sizes don't match up. */
export function worthCleaningUp(): boolean {
  return gradablePieces().some((l) => l.getItems({ match: isSizeLine }).length > 0 && !l.getItem({ match: (i: paper.Item) => !!i.data?.cleanedUp && !isOriginalLine(i) }));
}

/**
 * What to look for, and how to make a plan of what's found. After a fix by hand, only the sizes it
 * changes are looked for again, and the rest are kept.
 */
function search(fixing?: Fixing): { requests: OutlineRequest[]; drawFound: (found: readonly OutlinesFound[]) => Generator<void, CleanUpPlan> } {
  if (!fixing) {
    const sizes = sizesToClean(styleSizes);
    const layers = gradablePieces().map((layer) => ({ layer, found: outlinesToClean(layer, sizes) }));
    return {
      requests: layers.map((l) => l.found.search),
      drawFound: (found) => draw(sizes, layers.map((l, i) => ({ ...l, ...found[i], atFirst: found[i].outlines }))),
    };
  }
  const { from, fixes } = fixing;
  const redo = from.layers.map((l, i) => sizesToRedo(l, i, from.fixes, fixes));
  const again = from.layers.flatMap((l, i) => (redo[i].length > 0 ? [i] : []));
  return {
    requests: again.map((i) => ({ ...from.layers[i].found.search, only: redo[i], leftOut: [...fixes.leftOut], joined: fixes.joined.filter((j) => j.layer === i) })),
    drawFound: (found) =>
      draw(
        from.sizes,
        from.layers.map((l, i) => {
          const now = found[again.indexOf(i)];
          if (!now) return l;
          const kept = <T extends { size: number }>(all: T[]) => all.filter((o) => !redo[i].includes(o.size));
          return { ...l, outlines: [...kept(l.outlines), ...now.outlines], loose: [...kept(l.loose), ...now.loose] };
        }),
        fixing,
      ),
  };
}

/** What cleaning up the pattern would do, from the start or with something fixed by hand. */
export function planCleanUp(fixing?: Fixing): CleanUpPlan {
  const { requests, drawFound } = search(fixing);
  const steps = drawFound(searchForOutlines(requests));
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Loose ends of lines shorter than this (3 in) aren't pointed out where there's no piece: they're marks, not an outline. */
const LEAST_RUN = 288;
/** ...nor are those of lines this straight (1 in across): grainlines and rulers. */
const LEAST_ACROSS = 96;

/** Runs shorter than this (1/2 in) are notches and ticks, which always have loose ends. */
const LEAST_JOINED = 48;

/** The loose ends worth joining: of sizes that couldn't be closed in a piece, and of lines where no piece was found. */
export function endsToPointOut(plan: CleanUpPlan): { end: LooseEnd; layer: number }[] {
  return plan.layers.flatMap(({ loose, pieces, listed }, layer) =>
    loose
      .filter(({ size, run, length }) => {
        if (length < LEAST_JOINED) return false;
        const middle = { x: (run.minX + run.maxX) / 2, y: (run.minY + run.maxY) / 2 };
        const inside = listed.filter((p) => bboxContainsPoint(p.box, middle));
        if (inside.length > 0) return pieces.some((p) => p.unclosed.includes(size) && inside.some((l) => l.id === p.id && l.unclosed.includes(size)));
        return length >= LEAST_RUN && Math.min(run.maxX - run.minX, run.maxY - run.minY) >= LEAST_ACROSS;
      })
      .map((end) => ({ end, layer })),
  );
}

/** Longest the outlines may take to be found before it's given up. */
const SEARCH_TIMEOUT_MS = 60000;
/** How long the new lines are drawn for at a time, before the page gets a turn. */
const DRAW_FOR_MS = 12;

/**
 * The same, a bit at a time and the slow part in a worker, so a big pattern doesn't freeze the page.
 * `onDone` gets null if it couldn't be worked out. Returns a way to stop it. Without workers
 * (tests), it's done straight away.
 */
export function planCleanUpInBackground(onDone: (plan: CleanUpPlan | null) => void, fixing?: Fixing): () => void {
  if (typeof Worker === "undefined") {
    onDone(planCleanUp(fixing));
    return () => {};
  }
  let worker: Worker | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    worker?.terminate();
    clearTimeout(timer);
  };
  const finish = (plan: CleanUpPlan | null) => {
    if (stopped) return;
    stop();
    onDone(plan);
  };
  const begin = () => {
    if (stopped) return;
    const { requests, drawFound } = search(fixing);
    worker = new Worker(new URL("../../../worker/outline-worker.ts", import.meta.url), { type: "module" });
    timer = setTimeout(() => finish(null), SEARCH_TIMEOUT_MS);
    worker.onerror = (e) => {
      // Said in the drawer: not an error for the page to show.
      e.preventDefault();
      console.error("Finding outlines failed:", e.message);
      finish(null);
    };
    worker.onmessage = (e: MessageEvent<OutlinesFound[]>) => {
      clearTimeout(timer);
      const steps = drawFound(e.data);
      const some = () => {
        if (stopped) return;
        const until = performance.now() + DRAW_FOR_MS;
        while (performance.now() < until) {
          const step = steps.next();
          if (step.done) return finish(step.value);
        }
        timer = setTimeout(some);
      };
      some();
    };
    worker.postMessage(requests);
  };
  // The sizes told apart by line style take a while too.
  if (fixing) begin();
  else whenSizesFound(begin);
  return stop;
}

/** Cleans up what was found in one piece (or a pattern not split into pieces yet, with several in it). */
function cleanLayer({ layer, found, pieces }: PlannedLayer, allSizes: readonly SizeToClean[], choice: CleanUpChoice, fixes: CleanUpFixes, result: CleanedUp) {
  const { items } = found;
  const sizeLayerOf = (size: number) => allSizes[size]?.layer;
  const wanted = (size: number) => !choice.sizes || allSizes.length === 0 || choice.sizes.has(size);
  const redrawn: Redrawn[][] = pieces.map((piece) =>
    piece.outlines.map(({ outline, clean, already }) => {
      const drawn = wanted(outline.size) && !choice.leaveOut?.has(piece.id) ? clean : null;
      return { outline, clean: drawn, line: drawn?.path ?? already };
    }),
  );
  const missing = pieces.map((p) => allSizes.some((_, size) => !p.outlines.some((o) => o.outline.size === size)));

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
    const shared = allSizes.length > 0 && !allSizes.some((s) => s.layer === items.get(id)!.data?.layer);
    return !shared || uses.every((u) => !missing[u.piece] && redrawn[u.piece].every((r) => r.line));
  };

  // Before the old lines go: the new ones are drawn like them, on their layers.
  for (const { outline, clean } of redrawn.flat()) if (clean) styleOutline(clean.path, outline, found, sizeLayerOf(outline.size));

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
        if (usedIn.has(id) || fixes.leftOut.has(id) || item.data?.layer !== own || isAttached(item) || !item.bounds.intersects(clean.path.bounds, 1)) continue;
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
    const { id, name, outlines, unclosed } = pieces[i];
    if (drawn.length > 0) result.cleaned.push({ piece: name, sizes: drawn.length, widestGap: widestGap(drawn) });
    if (choice.leaveOut?.has(id)) return;
    if (outlines.some((o) => o.attached && wanted(o.outline.size))) result.skipped.push({ piece: name, why: "attached" });
    const open = unclosed.filter(wanted);
    if (open.length > 0) result.unclosed.push({ piece: name, sizes: open.map((size) => allSizes[size].name) });
  });
}

/** The widest gap filled in to close any of these outlines, in pattern units. */
export const widestGap = (outlines: readonly { clean: CleanOutline | null }[]) => Math.max(0, ...outlines.flatMap((o) => o.clean?.gaps.map((g) => g.length) ?? []));

/** Whether all of a line is on an outline, as when it's drawn twice. */
const onlyOverOutline = (item: paper.Item, from: ReturnType<typeof fromOutlines>) => besideOutlines(item, from, true)?.length === 0;

/**
 * Draws the outlines of the pattern's pieces again as one solid closed line each, as `plan` has it.
 * The pattern has to be as it was when that was worked out, and a plan can be used once. Sizes told
 * apart by their dashes get a layer each first, which they need once their lines are solid. Doesn't
 * record the step: the caller does, before.
 */
export function cleanUpOutlines(plan: CleanUpPlan, choice: CleanUpChoice = {}): CleanedUp {
  const result: CleanedUp = { cleaned: [], unclosed: [], skipped: plan.pieces.filter((p) => p.altered).map((p) => ({ piece: p.name, why: "altered" })) };
  const styles = plan.sizes.flatMap((s) => (s.style ? [s.style] : []));
  const added = styles.length > 0 ? giveStyleSizesLayers(styles) : [];
  const sizes = plan.sizes.map((s, i) => ({ ...s, layer: s.layer ?? added[i]?.id }));
  for (const layer of plan.layers) cleanLayer(layer, sizes, choice, plan.fixes, result);
  if (result.cleaned.length > 0) addOriginalLinesLayer();
  showPatternLayers();
  return result;
}
