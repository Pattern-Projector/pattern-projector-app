/**
 * Matching a piece's corners by hand, for grading between sizes: which corner on one size is which on the others, for when
 * the app can't tell or gets it wrong. A corner is selected on each size in turn, with that size's line picked out, as sizes
 * can be too close together to choose between. blend-sizes.ts grades with them, and keeps them with its settings.
 */
import * as Engine from "@/views/edit/engine";
import { cornersOf, startingCorners } from "@/lib/pattern-geometry/match-sizes";
import type { SizedOutline } from "@/lib/pattern-geometry/blend-sizes";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { CORNER_OPTIONS, handCorners, nearestOnOutline, type SizeCorner } from "@/views/edit/engine/size-corners";
import { openDefinition } from "./registry";
import { getHelperGroup } from "./state";
import { GUIDE_WARN } from "./draw";

/** A size being matched, smallest first. */
interface MatchedSize {
  id: string;
  colour: string;
  outline: SizedOutline;
}

/** The corners matched, or null when the app's own are used. */
let corners: SizeCorner[] | null = null;
let sizes: MatchedSize[] = [];
let open = false;
/** Which corner is picked, to take out. */
let picked: number | null = null;
/** Which corner is out of order round the piece, as last worked out. */
let wrong: number | null = null;

/** The corners of an outline as the app finds them, kept as they're needed for every press. */
const found = new WeakMap<readonly Point2D[], Point2D[]>();
function cornersOn(size: MatchedSize): Point2D[] {
  const { points } = size.outline.loop;
  const known = found.get(points) ?? cornersOf(points, CORNER_OPTIONS);
  found.set(points, known);
  return known;
}

/** Works the grading out again with the corners as they are now. */
const changed = () => openDefinition()?.refresh();

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
const placeOn = (corner: SizeCorner | undefined, id: string) => corner?.find((p) => p.size === id);

export const cornersNow = () => corners;
export const isMatchingCorners = () => open;
export const hasWrongCorner = () => wrong !== null;

export function setCorners(to: readonly SizeCorner[] | null) {
  corners = to && to.length > 0 ? to.map((c) => c.map((p) => ({ ...p }))) : null;
  open = false;
  picked = null;
  wrong = null;
}

export function setWrongCorner(index: number | null) {
  wrong = index;
}

/** The sizes the corners are matched on. Ones matched on some of them are put on any other the app can tell them on. */
export function setMatchedSizes(to: MatchedSize[]) {
  sizes = to;
  if (corners && sizes.length > 1) {
    const filled = numbered()!;
    corners = corners.map((corner, i) => [
      ...corner,
      ...sizes.flatMap(({ id, outline }) => (placeOn(corner, id) || !filled[i][outline.size] ? [] : [{ size: id, ...filled[i][outline.size] }])),
    ]);
  }
}

/** The corners as the grading takes them, in the same order as they're kept in. */
export function numbered() {
  return corners ? handCorners(corners, (id) => sizes.find((s) => s.id === id)?.outline.size, sizes.map((s) => s.outline)) : undefined;
}

/** How many corners are on every size: two are the fewest that can be graded between. */
const cornersMatched = () => (corners ?? []).filter((c) => sizes.every((s) => placeOn(c, s.id))).length;

/** Starts matching by hand, from the corners matched before or else those the app can tell. */
export function openCornerMatching() {
  open = true;
  if (!corners) corners = foundCorners();
}

/** The corners the app can tell. */
const foundCorners = (): SizeCorner[] =>
  startingCorners(sizes.map((s) => s.outline), CORNER_OPTIONS).map((corner) => sizes.flatMap(({ id, outline }) => (corner[outline.size] ? [{ size: id, ...corner[outline.size] }] : [])));

/** Back to the corners the app can tell. */
export function startCornersAgain() {
  corners = foundCorners();
  picked = null;
  changed();
}

/** Goes back to grading. With too few corners matched, the app's own are used again. */
export function closeCornerMatching() {
  open = false;
  picked = null;
  if (cornersMatched() < 2) corners = null;
  // One left part done isn't used.
  else corners = corners!.filter((c) => sizes.every((s) => placeOn(c, s.id)));
}

/** What to select next: a corner that isn't on every size yet, on the first size it's missing from, or a new one on the smallest. */
function nextPlace(): { index: number; size: MatchedSize } {
  const all = corners ?? [];
  const index = all.findIndex((c) => sizes.some((s) => !placeOn(c, s.id)));
  if (index < 0) return { index: all.length, size: sizes[0] };
  return { index, size: sizes.find((s) => !placeOn(all[index], s.id))! };
}

/** The size a corner is to be selected on, and whether it's the same corner as one already selected on another size. */
export function nextToMatch(): { id: string; same: boolean } | null {
  if (sizes.length < 2) return null;
  const { index, size } = nextPlace();
  return { id: size.id, same: index < (corners?.length ?? 0) };
}

/** A size's corners that nothing's matched to, but for the corner at `except`. One matched in the middle of a clipped corner is on both its ends. */
const freeCorners = (size: MatchedSize, except?: number) =>
  cornersOn(size).filter((c) => !(corners ?? []).some((corner, i) => {
    const at = i === except ? undefined : placeOn(corner, size.id);
    return at && distance(at, c) <= CORNER_OPTIONS.cornerReach;
  }));

/** How many corners have none to go with: the most there are on any one size. */
export const cornersLeft = () => Math.max(0, ...sizes.map((s) => freeCorners(s).length));

/** Where a press puts a corner (a new one, or the one at `moving`) on a size: at a corner of its line when one's within `snap`, or anywhere along the line. Null when the line's further off than `reach`. */
function settled(size: MatchedSize, at: Point2D, reach: number, snap: number, moving?: number): Point2D | null {
  const near = freeCorners(size, moving).sort((a, b) => distance(a, at) - distance(b, at))[0];
  if (near && distance(near, at) <= snap) return near;
  const on = nearestOnOutline(size.outline.loop.points, at);
  return on.distance <= reach ? on.point : null;
}

/** The matched corner nearest a press, within `reach`. */
export function cornerAt(at: Point2D, reach: number): { index: number; size: string } | null {
  let best: { index: number; size: string; d: number } | null = null;
  (corners ?? []).forEach((corner, index) => {
    for (const place of corner) {
      const d = distance(place, at);
      if (d <= reach && (!best || d < best.d) && sizes.some((s) => s.id === place.size)) best = { index, size: place.size, d };
    }
  });
  return best;
}

/** A tap: puts a corner on the size it's asked for on, or picks a matched one that's nearer. False when it did neither. */
export function tapCorner(at: Point2D, reach: number): boolean {
  if (sizes.length < 2) return false;
  const { index, size } = nextPlace();
  const place = settled(size, at, reach, reach);
  const matched = cornerAt(at, reach);
  // Part way through a corner, a tap is for the next size, however near another corner is.
  const starting = index === (corners?.length ?? 0);
  if (matched && starting) {
    const nearest = placeOn(corners![matched.index], matched.size)!;
    const free = place && freeCorners(size).some((c) => distance(c, place) < 1e-6);
    if (!free || distance(nearest, at) < distance(place!, at)) {
      picked = picked === matched.index ? null : matched.index;
      openDefinition()?.drawGuides?.();
      return true;
    }
  }
  if (!place) return false;
  picked = null;
  const all = [...(corners ?? [])];
  all[index] = [...(all[index] ?? []), { size: size.id, ...place }];
  corners = all;
  changed();
  return true;
}

/** Drags a matched corner along its size's line, settling on a corner of it. */
export function moveCorner(index: number, id: string, at: Point2D, snap: number) {
  const size = sizes.find((s) => s.id === id);
  if (!size || !corners?.[index]) return;
  const place = settled(size, at, Infinity, snap, index);
  if (!place) return;
  corners = corners.map((c, i) => (i === index ? c.map((p) => (p.size === id ? { size: id, x: place.x, y: place.y } : p)) : c));
  changed();
}

/** The corner Delete takes out: the one picked, or the one part way through. */
function toRemove(): number | null {
  if (!open || !corners) return null;
  if (picked !== null) return picked;
  const { index } = nextPlace();
  return index < corners.length ? index : null;
}

export const canRemoveCorner = () => toRemove() !== null;

export function removeCorner() {
  const index = toRemove();
  if (index === null) return;
  corners = corners!.filter((_, i) => i !== index);
  picked = null;
  changed();
}

/** Draws each size's line in its own colour, the corners matched joined up, and a ring at each one still to match on the size being done. */
export function drawCorners() {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  if (sizes.length < 2) return;
  const now = nextPlace();
  const add = <T extends paper.Path>(path: T, colour: string, width: number): T => {
    path.strokeColor = new scope.Color(colour);
    path.strokeWidth = width;
    path.strokeScaling = false;
    path.data = { isHelper: true };
    group.addChild(path);
    return path;
  };
  const point = (p: Point2D) => new scope.Point(p.x, p.y);
  // The size being done on top.
  for (const size of [...sizes].sort((a, b) => Number(a === now.size) - Number(b === now.size))) {
    const line = add(new scope.Path({ segments: size.outline.loop.points.map(point), closed: true }), size.colour, size === now.size ? 3 : 1.5);
    line.opacity = size === now.size ? 1 : 0.4;
  }
  (corners ?? []).forEach((corner, index) => {
    const places = sizes.flatMap((s) => { const at = placeOn(corner, s.id); return at ? [{ at, colour: s.colour }] : []; });
    const isPicked = index === picked || index === now.index;
    const mark = index === wrong ? GUIDE_WARN : null;
    if (places.length > 1) add(new scope.Path({ segments: places.map(({ at }) => point(at)) }), mark ?? "#2c2520", isPicked ? 2.5 : 1.5);
    for (const { at, colour } of places) {
      const dot = add(new scope.Path.Circle(point(at), (isPicked || mark ? 7 : 4.5) / zoom), isPicked ? "#2c2520" : "#ffffff", isPicked ? 2 : 1);
      dot.fillColor = new scope.Color(mark ?? colour);
      dot.data.isMatchedCorner = true;
    }
  });
  for (const at of freeCorners(now.size)) {
    const ring = add(new scope.Path.Circle(point(at), 8 / zoom), now.size.colour, 2.5);
    ring.fillColor = new scope.Color(1, 1, 1, 0.6);
    ring.data.isFreeCorner = true;
  }
}
