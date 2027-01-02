/**
 * The sizes on a princess seam's pieces. Each is altered as it would be if it were the only one, going by where
 * the marks would be on it. Sizes can be far apart, so the marks are found from one size to the next.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { besideOutlines, cleanOutline, fromOutlines } from "@/views/edit/engine/clean-outline";
import { keepPart } from "@/views/edit/engine/clean-up-apply";
import { freshCopy, joinOutline } from "../dart-geometry";
import { closeUp } from "../true-up";
import { isGrainPart, isHiddenSize, piecesOf } from "../utils";
import type { PrincessMarks } from "./princess";
import { cornersOf, linesLikeIt, nearest } from "./in-parts";

/** How near a corner a mark is to be on it, in pattern units. */
const ON_CORNER = 10;
/** How far apart two neighbouring sizes' corners can be. */
const CORNER_APART = 96;

/** Bigger than this, something on a piece isn't a mark by a seam (a grainline, a label). */
const MARK_SIZE = 288;
/** How far apart a line's own ends can be for it to go all the way round a piece. */
const ENDS_APART = 20;

const endsMeet = (line: paper.Path) => line.segments.length > 2 && line.firstSegment.point.getDistance(line.lastSegment.point) < ENDS_APART;

/** The piece's sizes that aren't one line going all the way round, the lines each is drawn with and the one to draw it like, and whether it's hidden. */
function sizesInPieces(layer: paper.Layer) {
  const found = Engine.pieceSizesOf(layer);
  if (!found || found.sizes.length < 2) return null;
  const { sizes, items, sizeOf } = found;
  const open = sizes.flatMap(({ loop, layer: id }, size) => {
    const ids = [...new Set(loop.strokeIds)];
    const own = ids.filter((line) => sizeOf(items.get(line)!) === size);
    const like = (own.length ? own : ids).map((line) => items.get(line)!).sort((a, b) => b.bounds.width + b.bounds.height - a.bounds.width - a.bounds.height)[0];
    const isHidden = own.length > 0 && own.every((line) => isHiddenSize(items.get(line)!));
    const line = like as paper.Path;
    const goesRound = like.className === "Path" && (line.closed || (endsMeet(line) && Math.abs(Math.abs(line.area) - loop.area) < loop.area * 0.02));
    return goesRound && !isHidden ? [] : [{ loop, ids, like, isHidden, id }];
  });
  return { open, items };
}

/** How far a notch's tick goes from the line it's on, at most, and how many points it takes to go along it and back. */
const TICK_REACH = 24;
const TICK_POINTS = 4;
/** Points this close are the same place. */
const SAME_PLACE = 1;

/** Takes the ticks of notches out of an outline that goes along them and back, so its seams measure what they should. The notches are drawn on their own too. */
function leaveOutTicks(outline: paper.Path) {
  for (let i = 0; i < outline.segments.length; i++) {
    const { point } = outline.segments[i];
    for (let j = Math.min(i + TICK_POINTS, outline.segments.length - 1); j >= i + 2; j--) {
      const between = outline.segments.slice(i + 1, j);
      if (outline.segments[j].point.getDistance(point) > SAME_PLACE || between.some((s) => s.point.getDistance(point) > TICK_REACH)) continue;
      outline.segments[i].handleOut = outline.segments[j].handleOut.clone();
      outline.removeSegments(i + 1, j + 1);
      break;
    }
  }
}

/** Draws each size that's shown as one closed line, where it's drawn as several or shares an edge with others. Hidden ones stay as they are. */
function closeSizes(layer: paper.Layer) {
  // Lines long enough to go round a piece. Finding the sizes takes a while, so it's only done when some are open.
  const long = (layer.getItems({ class: paper.Path }) as paper.Path[]).filter((line) => !line.closed && line.length > MARK_SIZE && !isGrainPart(line) && !isHiddenSize(line));
  const open = long.filter((line) => !endsMeet(line));
  for (const line of long) if (endsMeet(line) && !closeUp(line)) line.closed = true;
  const found = open.length > 0 ? sizesInPieces(layer) : null;
  if (found) drawClosed(layer, found);
}

/** Draws the sizes that are in pieces as closed lines, in place of what they were drawn with. */
function drawClosed(layer: paper.Layer, { open, items }: NonNullable<ReturnType<typeof sizesInPieces>>) {
  const lineOf = (id: string) => items.get(id)!;
  const drawn = open.filter(({ isHidden }) => !isHidden).flatMap((size) => {
    const path = cleanOutline(size.loop, items)?.path;
    return path ? [{ ...size, path }] : [];
  });
  for (const { path, like, id } of drawn) {
    leaveOutTicks(path);
    path.style = like.style;
    path.fillColor = null;
    path.opacity = like.opacity;
    path.data = { ...like.data, ...(id ? { layer: id } : {}) };
  }
  // The lines they were drawn with go, but not what those draw besides the outlines.
  for (const line of new Set(drawn.flatMap(({ ids }) => ids))) {
    const item = lineOf(line);
    const left = besideOutlines(item, fromOutlines(drawn.filter(({ ids }) => ids.includes(line)).map(({ path }) => path)));
    if (!left) continue;
    for (const part of left) keepPart(part, item, layer);
    // A hidden size that shares it keeps one of its own.
    for (const { id } of open.filter(({ isHidden, ids }) => isHidden && ids.includes(line))) {
      if (id && item.data?.layer !== id) item.clone().data = { ...item.data, layer: id };
    }
    item.remove();
  }
  layer.addChildren(drawn.map(({ path }) => path));
}

/** A piece's copy as it was, with each size one closed line, and its cutting line. Null if that doesn't close. */
export function freshPiece(...names: Parameters<typeof freshCopy>): { layer: paper.Layer; outline: paper.Path } | null {
  const { alteredLayer: layer } = freshCopy(...names);
  if (!layer) return null;
  closeSizes(layer);
  const outline = joinOutline(layer);
  return outline?.closed ? { layer, outline } : null;
}

/** The other sizes' closed lines on the piece, which can each be altered. */
export const otherSizes = (layer: paper.Layer, outline: paper.Path) => linesLikeIt(layer, outline).filter((line) => line.closed);

/** A mark further than this from every size's line isn't one size's. */
const MARK_REACH = 144;

export const isSmallMark = ({ bounds }: paper.Item) => bounds.width < MARK_SIZE && bounds.height < MARK_SIZE;

/**
 * Says which size's line each thing on a piece goes with: the one drawn on the same pattern layer, or the one a mark's
 * nearest. The rest goes with the cutting line (the first). Something new is taken to be from the size it's asked about for (`by`).
 */
export function sizeOwners(layer: paper.Layer, lines: paper.Path[]): (item: paper.Item, by: paper.Path) => paper.Path {
  const owners = new Map<paper.Item, paper.Path>(lines.map((line) => [line, line]));
  const layers = lines.map((line) => line.data?.layer as string | undefined);
  const items: paper.Item[] = [];
  piecesOf(layer, items);
  for (const item of items) {
    if (lines.some((line) => item === line || item.isAncestor(line))) continue;
    const own = item.data?.layer ? layers.indexOf(item.data.layer) : -1;
    const { center } = item.bounds;
    const away = (line: paper.Path) => line.getNearestPoint(center).getDistance(center);
    const beside = isSmallMark(item) && !isGrainPart(item) ? lines.map((line) => ({ line, d: away(line) })).reduce((a, b) => (b.d < a.d ? b : a)) : null;
    owners.set(item, own >= 0 && layers.lastIndexOf(layers[own]) === own ? lines[own] : beside && beside.d < MARK_REACH ? beside.line : lines[0]);
  }
  return (item, by) => {
    for (let at: paper.Item | null = item; at && at !== layer; at = at.parent) {
      const owner = owners.get(at);
      if (owner) return owner;
    }
    owners.set(item, by);
    return by;
  };
}

/** Where a mark on one size's line would be on the next: its corner there, or as far down the piece. */
function markOn(line: paper.Path, mark: paper.Point, from: paper.Path, down: paper.Point): paper.Point {
  const corner = nearest(cornersOf(from), mark);
  const next = corner && corner.getDistance(mark) < ON_CORNER ? nearest(cornersOf(line), mark) : undefined;
  if (next && next.getDistance(mark) < CORNER_APART) return next;
  const across = new paper.Point(-down.y, down.x).normalize(line.bounds.width + line.bounds.height);
  const level = new paper.Path.Line({ from: mark.subtract(across), to: mark.add(across), insert: false });
  return nearest(line.getIntersections(level).map((hit) => hit.point), mark) ?? line.getNearestPoint(mark);
}

/** A size's line, the marks on it, and how many sizes up (or down, for less than nought) it is from the one being altered. */
export interface SizeMarks {
  line: paper.Path;
  marks: PrincessMarks;
  step: number;
}

/** Every other size's line, with the marks on it. */
export function marksOnSizes(outline: paper.Path, sizes: paper.Path[], marks: PrincessMarks, down: paper.Point): SizeMarks[] {
  const bigger = (line: paper.Path) => Math.abs(line.area) - Math.abs(outline.area);
  const inOrder = [...sizes].sort((a, b) => Math.abs(bigger(a)) - Math.abs(bigger(b)));
  return [1, -1].flatMap((way) => {
    let last: SizeMarks = { line: outline, marks, step: 0 };
    return inOrder.filter((line) => bigger(line) >= 0 === way > 0).map((line) => {
      const from = last;
      const on = (mark: paper.Point) => markOn(line, mark, from.line, down);
      const { waist, top, waistSide } = from.marks;
      last = { line, marks: { waist: on(waist), top: on(top), waistSide: waistSide && on(waistSide) }, step: from.step + way };
      return last;
    });
  });
}
