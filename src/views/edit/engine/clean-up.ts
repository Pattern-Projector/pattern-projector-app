/**
 * Clean up outlines: finds the pattern's outlines and draws each again as one solid closed line
 * (clean-outline.ts), without changing the pattern. The new lines go in it as a draft
 * (clean-up-draft.ts), and take the old ones' place once that's applied (clean-up-apply.ts).
 */
import { CLEAN_UP_LINE } from "@/lib/clean-up-draft";
import { t } from "@/lib/i18n";
import { DEFAULT_GUESS_OPTIONS, guessOutline, scaleGuessOptions } from "@/lib/pattern-geometry/guess-outline";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { bboxContainsPoint, bboxOf, bboxOfRuns, polylineLength, type BBox } from "@/lib/pattern-geometry/polygon";
import { shortOutlines } from "@/lib/pattern-geometry/short-sizes";
import type { SizedPiece, SizeOutline } from "@/lib/pattern-geometry/size-outlines";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { cleanOutline, flatPoints, stretchesOn, type CleanOutline } from "./clean-outline";
import { getLayoutPieces } from "./layout-copies";
import { PX_SCALE } from "./piece-plan";
import { gradablePieces, styleSizes, whenSizesFound } from "./grade-size";
import { isSetAside } from "./original-lines";
import { paperScope, settings } from "./state";
import { NO_FIXES, sizesToRedo, type CleanUpFixes } from "./clean-up-fixes";
import { piecesFound, searchForOutlines, type OutlineRequest, type OutlinesFound } from "./size-order";
import { isSizeLine, outlinesToClean, sizesToClean, type OutlinesToClean, type SizeToClean } from "./size-outlines";
import { withFewerPoints } from "./thin-points";

/** An outline of a piece, and the line it would be drawn again as. */
interface PlannedOutline {
  outline: SizeOutline;
  /** The new line, or null when it's clean already, or can't be drawn again. */
  clean: CleanOutline | null;
  /** The new line with fewer points, to edit by hand, when it can do with fewer. */
  toEdit: paper.Path | null;
  /** The one clean line it is already, if it is. */
  already: paper.Path | null;
  /** Something's made from it, so it can't be swapped. */
  attached: boolean;
  /** Why it needs a look, when it's partly guessed from the other sizes or cut short, and where. */
  look?: { why: "guessed" | "short"; at: paper.Path[] };
}

/** A piece found, as it would be cleaned up. */
interface PlannedPiece {
  id: string;
  /** Its name or, in a pattern not split into pieces yet, its number. */
  name: string;
  /** Where it is. */
  box: BBox;
  outlines: PlannedOutline[];
  /** Sizes, by their place in the plan's, with lines in the piece but no outline that closes. */
  unclosed: number[];
}

/** A piece's layer (or a whole pattern not split yet), and the pieces found in it. */
export interface PlannedLayer {
  layer: paper.Layer;
  found: OutlinesToClean;
  /** The outlines found, before they're grouped into pieces, and those found before anything was fixed by hand. */
  outlines: SizeOutline[];
  atFirst: SizeOutline[];
  /** The pieces found. Several share an id where each of their sizes was found as a piece. */
  pieces: PlannedPiece[];
}

/** What cleaning up would do, worked out without changing the pattern. */
export interface CleanUpPlan {
  sizes: SizeToClean[];
  layers: PlannedLayer[];
  /** What was fixed by hand to get it, and the lines left out when everything was last looked for. */
  fixes: CleanUpFixes;
  outAtFirst: ReadonlySet<string>;
}

/** Data on a line that says only where it is or came from. Anything else means something in the app goes with it. */
const PLAIN_DATA = new Set(["layer", "styleGroupId", "splitSource", "closedBySplit", "splitBridge", "drawn", "cleanedUp", CLEAN_UP_LINE]);

/** Whether something was made from a line (a seam allowance, a notch), so it can't be swapped for another. */
export const isAttached = (item: paper.Item) => Object.keys(item.data ?? {}).some((key) => !PLAIN_DATA.has(key));

/** The one path an item is, or null when it's several. */
export function onePath(item: paper.Item | undefined): paper.Path | null {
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
 * Names the pieces found. Where several sizes are drawn in one line style, each of their outlines is
 * found as a piece of its own: they get one id and name, to be listed (and ticked) as the one piece they are.
 */
function groupSizes(pieces: PlannedPiece[], partOf: ReadonlyMap<PlannedPiece, PlannedPiece>, naming: (groups: PlannedPiece[]) => { id: string; name: string }[]) {
  const groups: PlannedPiece[][] = [];
  for (const piece of pieces.filter((p) => !partOf.has(p))) {
    const group = groups.find((g) => g.some((p) => sharedPart(p.box, piece.box) >= SAME_PIECE_SHARE));
    if (group) group.push(piece);
    else groups.push([piece]);
  }
  for (const group of groups) {
    const has = group.flatMap((p) => [...new Set(p.outlines.map((o) => o.outline.size))]);
    // Found several times in one size: which size has no outline can't be told.
    const unclosed = new Set(has.length > new Set(has).size ? [] : group.flatMap((p) => p.unclosed).filter((size) => !has.includes(size)));
    group.forEach((piece, i) => (piece.unclosed = i ? [] : [...unclosed]));
  }
  // A size that's cut short is of the piece it should have been.
  for (const [piece, of] of partOf) groups.find((g) => g.includes(of))!.push(piece);
  const names = naming(groups.map((g) => g[0]));
  groups.forEach((group, i) => group.forEach((piece) => Object.assign(piece, names[i])));
}

/** A piece fixed by hand is the one before that it shares this much of its space with. */
const STILL_THAT_PIECE = 0.3;

/** A piece found before: its row in the list, its name and where it is. */
export type NamedPiece = Pick<PlannedPiece, "id" | "name" | "box">;

let lastId = 0;
/** An id no piece has, not even one of a draft saved before. */
function newId(): string {
  lastId = Math.max(lastId, ...(settings.cleanUp?.pieces ?? []).map((p) => Number(p.id) || 0)) + 1;
  return String(lastId);
}

/**
 * An id and a name for each piece found in a layer: its layer's name or, with several, numbers. When
 * they were found before (`before`), each keeps what it had, so nothing in the list changes places.
 */
function nameThem(pieces: readonly PlannedPiece[], layerName: string, before: readonly NamedPiece[] | null): { id: string; name: string }[] {
  const numbered = (n: number) => t("Edit.pieceName").replace("{n}", String(n));
  if (!before) return pieces.map((_, i) => ({ id: newId(), name: pieces.length > 1 ? numbered(i + 1) : layerName }));
  const names: ({ id: string; name: string } | undefined)[] = pieces.map(() => undefined);
  const pairs = pieces
    .flatMap((piece, i) => before.map((old) => ({ i, old, share: sharedPart(piece.box, old.box) })))
    .filter((p) => p.share >= STILL_THAT_PIECE)
    .sort((a, b) => b.share - a.share);
  const taken = new Set<NamedPiece>();
  for (const { i, old } of pairs) {
    if (names[i] || taken.has(old)) continue;
    taken.add(old);
    names[i] = { id: old.id, name: old.name };
  }
  let n = before.length;
  return names.map((name) => name ?? { id: newId(), name: numbered(++n) });
}

const GUESS_OPTIONS = scaleGuessOptions(DEFAULT_GUESS_OPTIONS, PX_SCALE);

/** Whether a piece is found several times in the same sizes, as one line style draws several there: which size an outline is can't be told. */
export function severalInOne(piece: SizedPiece, pieces: readonly SizedPiece[]): boolean {
  const boxOf = (p: SizedPiece) => p.outlines[0].loop.bbox;
  return pieces.some((p) => p !== piece && p.outlines.some((o) => piece.outlines.some((q) => q.size === o.size)) && sharedPart(boxOf(p), boxOf(piece)) >= SAME_PIECE_SHARE);
}

/** A piece found, with what the sizes next to each other say about its outlines. */
interface JudgedPiece {
  piece: SizedPiece;
  /** The piece its outlines are of, cut short, when it was found on its own. */
  partOf: SizedPiece | null;
  /** Its outlines that are cut short, and where. */
  short: Map<SizeOutline, Point2D[][]>;
  /** Outlines guessed for the sizes it has none for. */
  guessed: SizeOutline[];
  /** Sizes it has none for and too few lines to guess from, though enough to say so. */
  tooLittle: number[];
}

/**
 * Finds the outlines that are cut short, and guesses at those that didn't close. Neither is done where
 * one line style draws several sizes.
 */
function* judge(pieces: readonly SizedPiece[], { search: { strokes, keys } }: OutlinesToClean, leftOut: ReadonlySet<string>): Generator<void, JudgedPiece[]> {
  const short = shortOutlines(pieces).filter((s) => !severalInOne(s.piece, pieces));
  const lines = strokes.filter((s) => !leftOut.has(s.id));
  const judged: JudgedPiece[] = [];
  for (const piece of pieces) {
    const own = short.filter((s) => piece.outlines.includes(s.outline));
    const partOf = own.find((s) => s.piece !== piece)?.piece ?? null;
    const guessed: SizeOutline[] = [];
    const tooLittle: number[] = [];
    const whole = piece.outlines.filter((o) => !own.some((s) => s.outline === o));
    if (keys.length > 0 && !partOf && whole.length >= 2 && !severalInOne(piece, pieces)) {
      for (const size of piece.missing) {
        if (short.some((s) => s.piece === piece && s.outline.size === size)) continue;
        const guess = guessOutline(whole, size, lines, keys, GUESS_OPTIONS);
        yield;
        // It has one after all, found as a piece of its own.
        const there = guess && pieces.some((p) => p.outlines.some((o) => o.size === size && sharedPart(o.loop.bbox, guess.loop.bbox) >= SAME_PIECE_SHARE));
        if (!guess || there) continue;
        if (guess.enough) guessed.push({ size, loop: guess.loop, shared: false });
        else if (guess.own >= UNCLOSED_SHARE) tooLittle.push(size);
      }
    }
    judged.push({ piece, partOf, short: new Map(own.map((s) => [s.outline, s.stray])), guessed, tooLittle });
  }
  return judged;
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
type FoundLayer = Pick<PlannedLayer, "layer" | "found" | "outlines" | "atFirst">;

/** What to fix by hand in a clean-up. */
export interface Fixing {
  fixes: CleanUpFixes;
  sizes: SizeToClean[];
  /** The plan as it was before, or null to look for everything again: it's not known, or the lines have moved since. */
  from: CleanUpPlan | null;
  /** The pieces found in a layer before. */
  named: (layer: paper.Layer) => NamedPiece[];
}

/** Draws the outlines found again, without putting them in the pattern: a step for each, as a big pattern has hundreds. */
function* draw(sizes: SizeToClean[], layers: readonly FoundLayer[], fixing?: Fixing): Generator<void, CleanUpPlan> {
  const fixes = fixing?.fixes ?? NO_FIXES;
  // Those a fix didn't touch are drawn already.
  const drawn = new Map(fixing?.from?.layers.flatMap((l) => l.pieces.flatMap((p) => p.outlines.map((o) => [o.outline, o] as const))));
  const planned: PlannedLayer[] = [];
  for (const foundLayer of layers) {
    const { layer, found, outlines: all } = foundLayer;
    const judged = yield* judge(piecesFound(found.search, all), found, fixes.leftOut);
    const used = new Set([...fixes.leftOut, ...[...all, ...judged.flatMap((j) => j.guessed)].flatMap((o) => o.loop.strokeIds)]);
    const pieces: PlannedPiece[] = [];
    for (const { piece, short, guessed, tooLittle } of judged) {
      const outlines: PlannedOutline[] = [];
      for (const outline of [...piece.outlines, ...guessed]) {
        const before = drawn.get(outline);
        const stray = short.get(outline);
        const shortAt = (path: paper.Path | null): Pick<PlannedOutline, "look"> => (stray && path ? { look: { why: "short", at: stray.flatMap((s) => stretchesOn(path, s)) } } : {});
        if (before) {
          // The sizes next to it can have changed.
          const { look: _, ...same } = before;
          outlines.push({ ...same, ...shortAt(before.clean?.path ?? null) });
          continue;
        }
        const ids = outline.loop.strokeIds;
        const already = cleanAlready(outline, found.items);
        // Next to a piece that isn't closed, a line drawn here before can be found joined to the other's: it stays as it is.
        const drawnBefore = ids.some((s) => found.items.get(s)!.data?.cleanedUp);
        const attached = !already && !drawnBefore && ids.some((s) => isAttached(found.items.get(s)!));
        const clean = already || drawnBefore || attached ? null : cleanOutline(outline.loop, found.items);
        // One that's guessed is only for what can be drawn.
        if (guessed.includes(outline) && !clean) continue;
        const look = guessed.includes(outline) ? { look: { why: "guessed" as const, at: clean!.guessed } } : shortAt(clean?.path ?? null);
        outlines.push({ outline, already, attached, clean, toEdit: clean && withFewerPoints(paperScope!, clean.path), ...look });
        yield;
      }
      const has = new Set([...outlines.map((o) => o.outline.size), ...judged.filter((j) => j.partOf === piece).flatMap((j) => j.piece.outlines.map((o) => o.size))]);
      pieces.push({ id: "", name: "", box: piece.outlines[0].loop.bbox, outlines, unclosed: [...new Set([...tooLittle, ...unclosedIn(piece, found, used)])].filter((size) => !has.has(size)) });
    }
    const placeOf = new Map(judged.map((j, i) => [j.piece, pieces[i]]));
    const partOf = new Map(judged.flatMap((j, i) => (j.partOf ? [[pieces[i], placeOf.get(j.partOf)!] as const] : [])));
    for (const piece of partOf.keys()) piece.unclosed = [];
    groupSizes(pieces, partOf, (groups) => nameThem(groups, layer.name, fixing ? fixing.named(layer) : null));
    planned.push({ ...foundLayer, pieces });
  }
  return { sizes, layers: planned, fixes, outAtFirst: fixing?.from?.outAtFirst ?? fixes.leftOut };
}

/** The pieces that are already altered: they're made again from their steps, so they're left alone. */
export function alteredPieces(): paper.Layer[] {
  const canClean = new Set(gradablePieces());
  return getLayoutPieces().filter((l) => !canClean.has(l));
}

/**
 * Whether Clean up can be started. It's hidden until it's easier to use (plans/clean-up-outline.md). One already
 * under way in a pattern can still be finished or cancelled.
 */
export const canStartCleanUp = (): boolean => false;

/** Whether any piece could still be cleaned up, to offer it when the sizes don't match up. */
export function worthCleaningUp(): boolean {
  return canStartCleanUp() && gradablePieces().some((l) => l.getItems({ match: isSizeLine }).length > 0 && !l.getItem({ match: (i: paper.Item) => !!i.data?.cleanedUp && !isSetAside(i) }));
}

/**
 * What to look for, and how to make a plan of what's found. After a fix by hand, only the sizes it
 * changes are looked for again when it can be, and the rest are kept.
 */
function search(fixing?: Fixing): { requests: OutlineRequest[]; drawFound: (found: readonly OutlinesFound[]) => Generator<void, CleanUpPlan> } {
  const fixes = fixing?.fixes ?? NO_FIXES;
  const leftOut = [...fixes.leftOut];
  if (!fixing?.from) {
    const sizes = fixing?.sizes ?? sizesToClean(styleSizes);
    const layers = gradablePieces().map((layer) => ({ layer, found: outlinesToClean(layer, sizes) }));
    return {
      requests: layers.map((l) => ({ ...l.found.search, leftOut })),
      drawFound: (found) => draw(sizes, layers.map((l, i) => ({ ...l, ...found[i], atFirst: found[i].outlines })), fixing),
    };
  }
  const { from } = fixing;
  const redo = from.layers.map((l) => sizesToRedo(l, from, fixes));
  const again = from.layers.flatMap((l, i) => (redo[i].length > 0 ? [i] : []));
  return {
    requests: again.map((i) => ({ ...from.layers[i].found.search, only: redo[i], leftOut })),
    drawFound: (found) =>
      draw(
        from.sizes,
        from.layers.map((l, i) => {
          const now = found[again.indexOf(i)];
          if (!now) return l;
          return { ...l, outlines: [...l.outlines.filter((o) => !redo[i].includes(o.size)), ...now.outlines] };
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

