/**
 * The same line to cut on (cut-options.ts) on every size of a piece. A line drawn once for all the
 * sizes is the same one on each. One drawn for each size is found by where its ends are, as places
 * along the largest size's outline, and by how it bends between them.
 */
import { lineOf, pointOn, positionOn, type Line } from "./along";
import { groupCutOptions, otherSide, type CutOption } from "./cut-options";
import type { Loop } from "./loops";
import { DEFAULT_MATCH_OPTIONS, matchOutlines, placeOf, pointAtPlace, scaleMatchOptions } from "./match-sizes";
import { bboxOf, signedArea } from "./polygon";
import type { Point2D } from "./types";

/** One size's outline of a piece, and the lines it can be cut on. */
export interface SizeToCut {
  loop: Loop;
  options: readonly CutOption[];
}

/** A line to cut on, on each of the sizes: null where a size has none. */
export type SizedCut = (CutOption | null)[];

/** How far off (in inches, both ends and the middle added up) a line can be from where the size before has it, and be the same one. */
const SAME_LINE = 2;

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

/** For each size, what gives the place on the largest one's outline that a point on its own is at. */
function placesOnLargest(sizes: readonly SizeToCut[], unitsPerInch: number): ((p: Point2D) => Point2D)[] {
  const settings = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, unitsPerInch / 72);
  const ways: ((p: Point2D) => Point2D)[] = [];
  sizes.forEach(({ loop }, i) => {
    if (i === 0) return void ways.push((p) => p);
    // By way of the size before, when it can't be matched with the largest.
    for (const by of new Set([0, i - 1])) {
      const match = matchOutlines(sizes[by].loop, loop, settings);
      if ("reason" in match) continue;
      return void ways.push((p) => ways[by](pointAtPlace(match, "a", placeOf(match, "b", p))));
    }
    // Their corners don't pair up: the same share of the way across and down.
    const [from, to] = [bboxOf(loop.points), bboxOf(sizes[0].loop.points)];
    const share = (v: number, a: number, b: number, c: number, d: number) => c + ((v - a) / (b - a || 1)) * (d - c);
    ways.push((p) => ({ x: share(p.x, from.minX, from.maxX, to.minX, to.maxX), y: share(p.y, from.minY, from.maxY, to.minY, to.maxY) }));
  });
  return ways;
}

/** Where a line is on the largest size: its ends, so that what it cuts off is the outline from the first on to the second, and its middle as seen from them. */
interface Place {
  from: Point2D;
  to: Point2D;
  bend: Point2D;
  /** How far apart the ends are on its own size. */
  across: number;
}

const turnedRound = ({ from, to, bend, across }: Place): Place => ({ from: to, to: from, bend: { x: 1 - bend.x, y: -bend.y }, across });

function placeOfCut({ points }: CutOption, way: (p: Point2D) => Point2D, isReversed: boolean, round: Line): Place {
  const ends = isReversed ? [...points].reverse() : points;
  const [a, b] = [ends[0], ends[ends.length - 1]];
  const line = lineOf([...ends], false);
  const middle = pointOn(line, line.total / 2);
  const across = dist(a, b) || 1;
  const [ux, uy] = [(b.x - a.x) / across, (b.y - a.y) / across];
  const [mx, my] = [middle.x - a.x, middle.y - a.y];
  const onRound = (p: Point2D) => pointOn(round, positionOn(round, way(p)).at);
  return { from: onRound(a), to: onRound(b), bend: { x: (mx * ux + my * uy) / across, y: (mx * uy - my * ux) / across }, across };
}

const apart = (a: Place, b: Place) => dist(a.from, b.from) + dist(a.to, b.to) + dist(a.bend, b.bend) * Math.min(a.across, b.across);

/**
 * The lines a piece can be cut on, each as it is on every size. `sizes` go from the largest. A line cuts
 * off the same part on all of them: the one it would on most.
 */
export function cutsOnSizes(sizes: readonly SizeToCut[], unitsPerInch: number): SizedCut[] {
  if (sizes.length === 0) return [];
  const round = lineOf(sizes[0].loop.points, true);
  const ways = placesOnLargest(sizes, unitsPerInch);
  const winding = sizes.map((s) => Math.sign(signedArea(s.loop.points)));
  const rows: { cuts: SizedCut; last: Place; lastSize: number; turned: boolean[] }[] = [];
  sizes.forEach(({ options }, size) => {
    const places = options.map((o) => placeOfCut(o, ways[size], winding[size] !== winding[0], round));
    const pairs = rows
      .flatMap((row) =>
        places.map((place, i) => {
          const [same, other] = [apart(row.last, place), apart(row.last, turnedRound(place))];
          // Drawn once for both sizes, it's the same one however far apart they are.
          const isShared = row.cuts[row.lastSize]!.strokeIds.some((id) => options[i].strokeIds.includes(id));
          return { row, i, isTurned: other < same, off: Math.min(same, other) / unitsPerInch, isShared };
        }),
      )
      .filter((p) => p.isShared || p.off <= SAME_LINE)
      .sort((a, b) => Number(b.isShared) - Number(a.isShared) || a.off - b.off);
    const used = new Set<number>();
    for (const { row, i, isTurned } of pairs) {
      if (used.has(i) || row.cuts[size]) continue;
      used.add(i);
      row.cuts[size] = options[i];
      row.last = isTurned ? turnedRound(places[i]) : places[i];
      row.lastSize = size;
      row.turned[size] = isTurned;
    }
    options.forEach((option, i) => {
      if (used.has(i)) return;
      const cuts: SizedCut = sizes.map(() => null);
      cuts[size] = option;
      rows.push({ cuts, last: places[i], lastSize: size, turned: sizes.map(() => false) });
    });
  });
  return rows.map(({ cuts, turned }) => {
    const on = cuts.flatMap((c, i) => (c ? [i] : []));
    const votes = on.filter((i) => turned[i]).length;
    const turn = votes * 2 > on.length || (votes * 2 === on.length && turned[on[0]]);
    return cuts.map((c, i) => (c && turned[i] !== turn ? otherSide(c, sizes[i].loop.points) : c));
  });
}

/** Whether two lines replace each other: on some size, both would cut off some of the same part. */
export function cutsReplace(a: SizedCut, b: SizedCut, sizes: readonly SizeToCut[], unitsPerInch: number): boolean {
  return sizes.some(({ loop }, i) => {
    const [p, q] = [a[i], b[i]];
    return p && q && groupCutOptions([p, q], loop.points, unitsPerInch).length === 1;
  });
}
