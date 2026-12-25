/**
 * The lines inside a piece (darts, hem lines, pockets) when its sizes are blended. A line drawn to
 * the outline, or joined to one that is, like a dart's two legs, is blended with it: each point goes
 * between where it is on each size, so its end stays on the blended outline. Any other line, like a
 * pocket's, is kept as one size draws it. Lines joined end to end, and the same line on each
 * size, are kept or left out together, so none comes out with a part missing.
 */
import type { SizedOutline } from "./blend-sizes";
import { matchOutlines, matchToEach, placesOf, pointAtPlace, type MatchOptions, type OutlineMatch } from "./match-sizes";
import { followOutline, nearestOn, pairMarks } from "./move-lines";
import { distanceToPolygon, polylineLength, samplePolyline } from "./polygon";
import type { Point2D } from "./types";

/** A line inside a piece, drawn for one size. */
export interface SizedLine {
  id: string;
  size: number;
  centre: Point2D;
  /** Its points from end to end, or null when it isn't one open line. */
  points: Point2D[] | null;
}

/** A line blended between sizes. */
interface BlendedLine {
  /** The line it's drawn like: the largest size's. */
  id: string;
  /** Its points on each size blended, smallest first, all going the same way. */
  bySize: { size: number; points: Point2D[] }[];
  /** Whether each end is on the outline. */
  onOutline: [boolean, boolean];
}

export interface LinePlan {
  blended: BlendedLine[];
  /** The other lines, each with the middle of all it's kept or left out with (see `markingsToKeep`). */
  kept: { id: string; size: number; centre: Point2D }[];
}

/** How many points along two lines are compared to tell if they're the same line. */
const COMPARED = 9;

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
const endsOf = (points: readonly Point2D[]) => [points[0], points[points.length - 1]];

/** Numbers put in groups: `join` puts two in the same one, and `of` gives a number that stands for a number's group. */
function groups(n: number) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const of = (i: number): number => (parent[i] === i ? i : (parent[i] = of(parent[i])));
  return { of, join: (i: number, j: number) => void (parent[of(i)] = of(j)) };
}

/**
 * Whether two lines are a dart's legs that stop short of each other at the tip: they start apart
 * at the outline, or a little short of it, and come together inside the piece.
 */
function areDartLegs(a: readonly Point2D[], b: readonly Point2D[], outline: readonly Point2D[], gap: number): boolean {
  const [as, bs] = [endsOf(a), endsOf(b)];
  return [0, 1].some((i) => [0, 1].some((j) => {
    const [tips, mouth] = [[as[i], bs[j]], [as[1 - i], bs[1 - j]]];
    const apart = distance(tips[0], tips[1]);
    return apart <= gap && apart * 2 <= distance(mouth[0], mouth[1])
      && mouth.every((p) => distanceToPolygon(p, outline) <= gap)
      && tips.every((p) => distanceToPolygon(p, outline) > gap);
  }));
}

/** Where each point inside the matched outline `a` should be on `b`, going by the two outlines. */
function moveBetween(match: OutlineMatch): (p: Point2D) => Point2D {
  return followOutline(match.a.points, placesOf(match).a.map((place) => pointAtPlace(match, "b", place)));
}

/**
 * Which of a piece's lines are blended between the sizes `picked`, and which are kept from one
 * size. A line is only blended when every size picked has it, and so has every line it's joined to.
 * Lines too short to be a dart's leg (bits of a dashed line, often) are left out of all that, and
 * a line drawn twice counts once.
 */
export function planLines(outlines: readonly SizedOutline[], lines: readonly SizedLine[], picked: ReadonlySet<number>, options: MatchOptions): LinePlan {
  const blending = outlines.filter((o) => picked.has(o.size)).sort((a, b) => a.size - b.size);
  const base = blending[blending.length - 1];
  const joined = groups(lines.length);
  const near = (p: Point2D, q: Point2D) => distance(p, q) <= options.touch;
  const outlineOf = new Map(outlines.map((o) => [o.size, o.loop.points]));
  const touches = (size: number, p: Point2D) => distanceToPolygon(p, outlineOf.get(size) ?? []) <= options.touch;
  const open: (SizedLine & { i: number; points: Point2D[]; loose: Point2D[] })[] = [];
  /** Lines drawn over another: each with the one it's the same as. */
  const again: { i: number; as: number }[] = [];
  lines.forEach((l, i) => {
    if (!l.points || polylineLength(l.points) < options.stepSide) return;
    const points = l.points;
    const twin = open.find((o) => {
      if (o.size !== l.size) return false;
      const [[a, b], [c, d]] = [endsOf(o.points), endsOf(points)];
      if (!(near(a, c) && near(b, d)) && !(near(a, d) && near(b, c))) return false;
      return near(samplePolyline(o.points, 3)[1], samplePolyline(points, 3)[1]);
    });
    if (twin) again.push({ i, as: twin.i });
    else open.push({ ...l, i, points, loose: endsOf(points).filter((p) => !touches(l.size, p)) });
  });
  for (const { i, as } of again) joined.join(i, as);
  // Joined end to end in one size, as a dart's legs are at its tip. Lines that only meet at the outline aren't.
  for (const [k, a] of open.entries()) {
    for (const b of open.slice(k + 1)) {
      if (a.size === b.size && a.loose.some((p) => b.loose.some((q) => near(p, q)))) joined.join(a.i, b.i);
    }
  }
  // Legs that stop short of each other at the tip are a dart too, drawn to the outline even if they stop short of that.
  const legs = new Set<number>();
  for (const [k, a] of open.entries()) {
    for (const b of open.slice(k + 1)) {
      if (a.size !== b.size || !areDartLegs(a.points, b.points, outlineOf.get(a.size) ?? [], options.dartGap)) continue;
      joined.join(a.i, b.i);
      legs.add(a.i).add(b.i);
    }
  }
  const drawnTo = new Set(open.filter((l) => l.loose.length < 2 || legs.has(l.i)).map((l) => joined.of(l.i)));

  // Each of the largest size's lines, on the other sizes: where it should be, going by the outlines, there's one like it.
  const own = base ? open.filter((l) => l.size === base.size) : [];
  const same = new Map(own.map((l) => [l.i, [] as { i: number; size: number; points: Point2D[] }[]]));
  const smaller = blending.slice(0, -1);
  const matches = base ? matchToEach(base.loop, smaller.map((o) => o.loop), options) : [];
  for (const o of outlines) {
    if (o === base || own.length === 0) continue;
    const among = smaller.indexOf(o);
    const match = among >= 0 && Array.isArray(matches) ? matches[among] : matchOutlines(base.loop, o.loop, options);
    if ("reason" in match) continue;
    const move = moveBetween(match);
    const theirs = open.filter((l) => l.size === o.size);
    const pairs = pairMarks(own.map((l) => samplePolyline(l.points, COMPARED).map(move)), theirs.map((l) => samplePolyline(l.points, COMPARED)));
    pairs.forEach((pair, k) => {
      if (!pair) return;
      const { i, points } = theirs[pair.index];
      same.get(own[k].i)!.push({ i, size: o.size, points: pair.reversed ? [...points].reverse() : points });
    });
  }

  const onEvery = (l: (typeof own)[number]) => smaller.every((o) => same.get(l.i)!.some((s) => s.size === o.size));
  const blended = blending.length < 2 ? [] : own.filter((l) => drawnTo.has(joined.of(l.i)) && own.every((m) => joined.of(m.i) !== joined.of(l.i) || onEvery(m)));
  const done = new Set(blended.flatMap((l) => [l.i, ...same.get(l.i)!.map((s) => s.i)]));
  for (const { i, as } of again) if (done.has(as)) done.add(i);
  for (const [i, others] of same) for (const s of others) joined.join(i, s.i);

  // The middle of each group: of its lines on each size, so a size with more lines doesn't pull it.
  const members = new Map<number, SizedLine[]>();
  lines.forEach((l, i) => members.set(joined.of(i), [...(members.get(joined.of(i)) ?? []), l]));
  const mean = (points: readonly Point2D[]) => ({ x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length });
  const middle = new Map([...members].map(([group, all]) => [group, mean([...new Set(all.map((l) => l.size))].map((size) => mean(all.filter((l) => l.size === size).map((l) => l.centre))))]));

  return {
    blended: blended.map((l) => ({
      id: l.id,
      bySize: [...same.get(l.i)!.filter((s) => picked.has(s.size)), l].map(({ size, points }) => ({ size, points })).sort((a, b) => a.size - b.size),
      onOutline: endsOf(l.points).map((p) => touches(l.size, p)) as [boolean, boolean],
    })),
    kept: lines.flatMap((l, i) => (done.has(i) ? [] : [{ id: l.id, size: l.size, centre: middle.get(joined.of(i))! }])),
  };
}

/** How far along a line each of its points is, from 0 to 1. */
function sharesOf(points: readonly Point2D[]): number[] {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + distance(points[i - 1], points[i]));
  const total = at[at.length - 1];
  return at.map((s) => (total > 0 ? s / total : 0));
}

/** The point that share of the way along a line. */
function pointAtShare(points: readonly Point2D[], shares: readonly number[], share: number): Point2D {
  const k = Math.max(1, shares.findIndex((s, i) => i > 0 && s >= share - 1e-9));
  const span = shares[k] - shares[k - 1];
  const t = span > 0 ? Math.min(1, Math.max(0, (share - shares[k - 1]) / span)) : 0;
  return { x: points[k - 1].x + (points[k].x - points[k - 1].x) * t, y: points[k - 1].y + (points[k].y - points[k - 1].y) * t };
}

/**
 * A line blended between its sizes. `mix` gives the blended point from the same point on each size
 * (see `sizeMixer`). Lines with as many points on each size go point by point, so a dart's tip stays
 * its tip, and others by how far along they are. Ends on the outline go to the nearest point of the blended one.
 */
export function blendLine(line: BlendedLine, mix: (at: readonly Point2D[]) => Point2D, outline: readonly Point2D[]): Point2D[] {
  const sizes = line.bySize.map((s) => s.points);
  let out: Point2D[];
  if (sizes.every((points) => points.length === sizes[0].length)) out = sizes[0].map((_, k) => mix(sizes.map((points) => points[k])));
  else {
    const shares = sizes.map(sharesOf);
    const places = [...new Set(shares.flat())].sort((a, b) => a - b).filter((s, i, all) => i === 0 || s - all[i - 1] > 1e-6);
    out = places.map((share) => mix(sizes.map((points, i) => pointAtShare(points, shares[i], share))));
  }
  if (line.onOutline[0]) out[0] = nearestOn(outline, out[0]);
  if (line.onOutline[1]) out[out.length - 1] = nearestOn(outline, out[out.length - 1]);
  return out;
}
