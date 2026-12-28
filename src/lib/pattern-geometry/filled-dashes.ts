/**
 * Finds dashed lines that are drawn as small filled shapes, one for each dash, and gives each back as
 * one line down the middle of its shapes, with how long its dashes and gaps are. No paper.js here.
 */
import { unit } from "./loops";
import { distanceToLines } from "./near-lines";
import { bboxContainsPoint, bboxOf, polygonArea, polylineLength, samplePolyline } from "./polygon";
import type { Point2D } from "./types";

/** A small filled shape that could be a dash. */
export interface FilledShape {
  id: string;
  /** Its colour: a line's dashes are all in one. */
  paint: string;
  /** Round its edge, without the first point again at the end. */
  points: readonly Point2D[];
}

/** A dashed line drawn as filled shapes. */
interface FilledRow {
  paint: string;
  width: number;
  /** The lengths of its dashes and gaps, in turn. */
  dashes: number[];
  points: Point2D[];
  /** The shapes it's drawn with, in order along it. */
  ids: string[];
}

/** A shape that's as wide all along: a dash or, when it's no longer than it's wide, a dot. */
interface Dash {
  shape: FilledShape;
  width: number;
  length: number;
  /** Down its middle, from one end to the other. Only its centre, for a dot. */
  middle: Point2D[];
}

/** Longer than this many times its width, a shape says which way its line goes. */
const DASH_AT_LEAST = 1.25;
/** The longest a dash can be, in pattern units: an inch and a half. */
export const LONGEST_DASH = 144;
/** Widths this much apart, as a share, can be of one line. */
const SAME_WIDTH = 0.2;
/** Lengths this much apart, as a share, are one dash or gap of the pattern. */
const SAME_LENGTH = 0.15;
/** This share of a line's dashes and gaps have to repeat. */
const REPEATS = 0.8;
/** The most dashes there are in a pattern before it repeats. */
const MOST_IN_PATTERN = 6;
/** A line has at least this many. */
const FEWEST_DASHES = 3;
/** ...and a line of only dots this many. */
const FEWEST_DOTS = 8;
/** ...and one that's only known by the order it's drawn in, this many. */
const FEWEST_IN_ORDER = 8;
/** The widest a gap can be, in pattern units. */
const FURTHEST = 72;
/** A line turns less than this from one dash to the next (the cosine of 35 degrees). */
const GOES_ON = 0.82;

const between = (a: Point2D, b: Point2D): Point2D => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);
const median = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const isAlike = (a: number, b: number, within: number) => Math.abs(a - b) <= within * Math.max(a, b);

/** Reads a shape as a dash, or gives null when it isn't as wide all along (a letter, a notch, an arrow). */
export function dashOf(shape: FilledShape): Dash | null {
  const points = shape.points.filter((p, i, all) => distance(p, all[(i + 1) % all.length]) > 1e-3);
  if (points.length < 3) return null;
  const box = bboxOf(points);
  if (Math.max(box.maxX - box.minX, box.maxY - box.minY) > LONGEST_DASH) return null;
  const area = polygonArea(points);
  const half = polylineLength(points, true) / 2;
  if (area <= 0) return null;
  // A strip's area is its length times its width, and half way round it is the two together.
  const apart = Math.sqrt(Math.max(0, half * half - 4 * area));
  const width = (half - apart) / 2;
  if ((half + apart) / 2 < DASH_AT_LEAST * width) {
    const across = Math.sqrt(area);
    const [w, h] = [box.maxX - box.minX, box.maxY - box.minY];
    // A square or a round dot fills most of its box, whichever way it's turned; a triangle doesn't.
    if (points.length < 4 || !isAlike(w, h, 0.35)) return null;
    return { shape, width: across, length: across, middle: [{ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }] };
  }
  const middle = middleOf(points, width);
  return middle && { shape, width, length: polylineLength(middle), middle };
}

/** The line down the middle of a strip, or null when its sides aren't the same way apart all along. */
function middleOf(points: readonly Point2D[], width: number): Point2D[] | null {
  const n = points.length;
  const at = (i: number) => points[((i % n) + n) % n];
  // Square ends: the two edges as long as it's wide, with the sides between them as long as each other.
  const edges = points.flatMap((p, i) => (isAlike(distance(p, at(i + 1)), width, 0.3) ? [i] : []));
  const side = (from: number, to: number) => {
    const run = [at(from)];
    for (let i = from; i !== to; i = (i + 1) % n) run.push(at(i + 1));
    return run;
  };
  type Sides = [Point2D[], Point2D[]];
  const cuts: { sides: Sides; off: number }[] = [];
  for (const [k, i] of edges.entries()) {
    for (const j of edges.slice(k + 1)) {
      const sides: Sides = [side((i + 1) % n, j), side((j + 1) % n, i).reverse()];
      if (sides[0].length < 2 || sides[1].length < 2) continue;
      const apart = Math.abs(polylineLength(sides[0]) - polylineLength(sides[1]));
      if (apart > 3 * width) continue;
      // Along a curve, a piece of its side can be as long as its end.
      cuts.push({ sides, off: apart + Math.abs(distance(at(i), at(i + 1)) - width) + Math.abs(distance(at(j), at(j + 1)) - width) });
    }
  }
  for (const { sides } of cuts.sort((a, b) => a.off - b.off).slice(0, MOST_CUTS)) {
    const middle = halfwayBetween(sides, width, false);
    if (middle) return middle;
  }
  // Round ends: it's cut at the two points furthest apart.
  let far = { i: 0, j: 0, d: 0 };
  points.forEach((p, i) => points.forEach((q, j) => (j > i && distance(p, q) > far.d ? (far = { i, j, d: distance(p, q) }) : 0)));
  return halfwayBetween([side(far.i, far.j), side(far.j, far.i).reverse()], width, true);
}

/** How many ways to cut a shape's ends off are tried. */
const MOST_CUTS = 6;

/** The line halfway between two sides, or null when they aren't this far apart all along. */
function halfwayBetween([a, b]: [Point2D[], Point2D[]], width: number, round: boolean): Point2D[] | null {
  const paired = !round && a.length === b.length;
  const count = paired ? a.length : Math.max(9, Math.min(33, Math.ceil(polylineLength(a) / 3) + 1));
  const [left, right] = paired ? [a, b] : [samplePolyline(a, count), samplePolyline(b, count)];
  const isStrip = left.every((p, i) => {
    const apart = distance(p, right[i]);
    // Round ends come to a point, and the outside of a corner is further from the inside.
    return apart <= 1.6 * width && (apart >= 0.6 * width || (round && (i < 0.3 * count || i > 0.7 * count - 1)));
  });
  return isStrip ? straightened(left.map((p, i) => between(p, right[i]))) : null;
}

/** A run of points without those that are on the line between the ones beside them. */
function straightened(points: readonly Point2D[]): Point2D[] {
  const kept = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b] = [kept[kept.length - 1], points[i + 1]];
    const way = unit(b.x - a.x, b.y - a.y);
    if (Math.abs((points[i].x - a.x) * way.y - (points[i].y - a.y) * way.x) > 0.02) kept.push(points[i]);
  }
  return [...kept, points[points.length - 1]];
}

/** A way into a dash: the end, and the way its line goes on from there into it. None for a dot, which can be entered any way. */
interface Entry {
  dash: number;
  at: Point2D;
  into: Point2D | null;
  end: 0 | 1;
  /** How it is for a line that enters it here: a dash wider than it's long can be a dot of a line across it. */
  as: Dash;
}

/** The gaps seen along a line so far: how many, and the lengths they come in. */
interface Gaps {
  count: number;
  lengths: number[];
}

/** After this many, a line's gaps are all known. */
const GAPS_TO_KNOW = 5;
const isGap = (known: number, gap: number, width: number) => Math.abs(known - gap) <= Math.max(0.5 * width, SAME_LENGTH * known);

/** ...and after this many, one can be known round a corner. */
const GAPS_TO_TURN = 3;
/** The sharpest corner to follow, as the sine of its angle. */
const SHARPEST = 0.2;

/** Going on along a line: into which dash, over how wide a gap, and the corner in the gap if there is one. */
interface Step {
  entry: Entry;
  gap: number;
  corner?: Point2D;
}

const CELL = 24;

/** The dashed lines drawn as these shapes. Shapes that aren't part of one are left out. */
export function filledRows(shapes: readonly FilledShape[]): FilledRow[] {
  const all = shapes.flatMap((s) => dashOf(s) ?? []);
  const rows = rowsOf(all);
  // What's left can be dashes shorter than the line is wide, which look like dashes the other way.
  const inRow = new Set(rows.flatMap((r) => r.ids));
  const others = rowsOf(all.flatMap((d) => (inRow.has(d.shape.id) || d.length === d.width || d.length > MOST_ACROSS * d.width ? [] : [across(d)])));
  // Dashes side by side in lines next to each other aren't one: those are further apart.
  rows.push(...others.filter((r) => r.dashes.every((n, i) => i % 2 === 0 || n <= WIDEST_BETWEEN * r.width)));
  inEvenWidths(rows);
  inEvenDashes(rows);
  meet(rows);
  return rows;
}

const isSamePattern = (a: FilledRow, b: FilledRow) => a.paint === b.paint && isAlike(a.width, b.width, SAME_WIDTH) && a.dashes.length === b.dashes.length && a.dashes.every((n, i) => Math.abs(n - b.dashes[i]) <= Math.max(SAME_LENGTH * n, 0.3 * a.width));

/** Gives lines with nearly the same dashes those of the longest one, as measuring them comes out a little different each time. */
function inEvenDashes(rows: readonly FilledRow[]) {
  const patterns: FilledRow[] = [];
  for (const row of [...rows].sort((a, b) => b.ids.length - a.ids.length)) {
    const same = patterns.find((p) => isSamePattern(p, row));
    if (same) row.dashes = same.dashes;
    else patterns.push(row);
  }
}

/** Carries lines on to where they meet: in a gap, one stops short of the corner, or of the next. */
function meet(rows: readonly FilledRow[]) {
  const ends = rows.flatMap((row) => [true, false].map((atStart) => {
    const [at, before] = atStart ? row.points : [...row.points].slice(-2).reverse();
    return { row, atStart, at, way: unit(at.x - before.x, at.y - before.y), widest: Math.max(...row.dashes.filter((_, i) => i % 2)) };
  }));
  const pairs = ends.flatMap((a, i) =>
    ends.slice(i + 1).flatMap((b) => {
      const most = 1.15 * a.widest + a.row.width;
      const [dx, dy] = [b.at.x - a.at.x, b.at.y - a.at.y];
      if (Math.hypot(dx, dy) > most || !isSamePattern(a.row, b.row)) return [];
      const across = a.way.x * b.way.y - a.way.y * b.way.x;
      if (Math.abs(across) < SHARPEST) {
        const along = dx * a.way.x + dy * a.way.y;
        const isAhead = a.way.x * b.way.x + a.way.y * b.way.y < 0 && along > 0 && Math.abs(dx * a.way.y - dy * a.way.x) <= Math.max(a.row.width, 0.25 * along);
        return isAhead ? [{ a, b, gap: along, corner: between(a.at, b.at) }] : [];
      }
      const [on, back] = [(dx * b.way.y - dy * b.way.x) / across, (dx * a.way.y - dy * a.way.x) / across];
      if (on < -a.row.width || back < -a.row.width || on + back > most) return [];
      return [{ a, b, gap: on + back, corner: { x: a.at.x + a.way.x * on, y: a.at.y + a.way.y * on } }];
    }),
  );
  const met = new Set<object>();
  for (const { a, b, corner } of pairs.sort((p, q) => p.gap - q.gap)) {
    if (met.has(a) || met.has(b)) continue;
    for (const end of [a, b]) {
      met.add(end);
      if (end.atStart) end.row.points.unshift({ ...corner });
      else end.row.points.push({ ...corner });
    }
  }
}

/** The widest the gaps can be in a line of dashes shorter than it's wide, in times its width. */
const WIDEST_BETWEEN = 4;
/** Longer than this many times its width, a dash can only go one way. */
const SURELY_ALONG = 3;
/** The most times wider than long a dash can be. */
const MOST_ACROSS = 6;

/** A dash as one of a line that goes across it. */
const across = ({ shape, width, length, middle }: Dash): Dash => ({ shape, width: length, length: width, middle: [between(middle[0], middle[middle.length - 1])] });

/** The dashed lines drawn as these dashes. */
function rowsOf(dashes: readonly Dash[]): FilledRow[] {
  const cells = new Map<string, Entry[]>();
  const cellOf = (v: number) => Math.floor(v / CELL);
  const entries = dashes.map((d, dash): Entry[] => {
    const { middle } = d;
    if (middle.length < 2) return [{ dash, at: middle[0], into: null, end: 0, as: d }];
    const last = middle.length - 1;
    return [
      { dash, at: middle[0], into: unit(middle[1].x - middle[0].x, middle[1].y - middle[0].y), end: 0, as: d },
      { dash, at: middle[last], into: unit(middle[last - 1].x - middle[last].x, middle[last - 1].y - middle[last].y), end: 1, as: d },
      ...(d.length <= MOST_ACROSS * d.width ? [across(d)].map((as) => ({ dash, at: as.middle[0], into: null, end: 0 as const, as })) : []),
    ];
  });
  for (const entry of entries.flat()) {
    const key = `${cellOf(entry.at.x)},${cellOf(entry.at.y)}`;
    const there = cells.get(key);
    if (there) there.push(entry);
    else cells.set(key, [entry]);
  }

  const used = new Set<number>();
  /** Takes a dash into a line, or puts it back. */
  const take = (dash: number, isTaken = true) => {
    if (isTaken) used.add(dash);
    else used.delete(dash);
    for (const entry of entries[dash]) {
      const cell = cells.get(`${cellOf(entry.at.x)},${cellOf(entry.at.y)}`)!;
      if (isTaken) cell.splice(cell.indexOf(entry), 1);
      else cell.push(entry);
    }
  };
  /** The dash a line goes on to from a place in one, going `way`, and how far off its near side is. */
  const next = (from: number, own: Dash, at: Point2D, way: Point2D | null, gaps: Gaps): Step | null => {
    const { width, length, shape, middle } = own;
    const reach = Math.min(FURTHEST, Math.max(3 * length, 30 * width, ...gaps.lengths.map((g) => 1.2 * g)));
    const suits = ({ as }: Entry) => as.shape.paint === shape.paint && isAlike(as.width, width, SAME_WIDTH);
    const isKnown = (gap: number) => gaps.lengths.some((g) => isGap(g, gap, width));
    /** How the line goes on to an entry: straight on or, once its gaps are known, round a corner in one. Null when it doesn't. */
    const stepTo = ({ at: to, into, as }: Entry): (Pick<Step, "gap" | "corner"> & { aside: number }) | null => {
      const [dx, dy] = [to.x - at.x, to.y - at.y];
      // The first of a line of dots can go on any way.
      const along = way ? dx * way.x + dy * way.y : Math.hypot(dx, dy);
      const aside = way ? Math.abs(dx * way.y - dy * way.x) : 0;
      const isStraight = along > 0 && aside <= Math.max(0.6 * width, 0.25 * along) && (!into || !way || into.x * way.x + into.y * way.y >= GOES_ON);
      if (isStraight) {
        const gap = Math.hypot(dx, dy) - (into ? 0 : as.length / 2) - (middle.length > 1 ? 0 : length / 2);
        return gap <= 0.1 * width || gap > reach || (gaps.count >= GAPS_TO_KNOW && !isKnown(gap)) ? null : { gap, aside };
      }
      if (!into || !way || (gaps.count < GAPS_TO_TURN && !inOrder)) return null;
      const across = way.x * into.y - way.y * into.x;
      if (Math.abs(across) < SHARPEST) return null;
      // How far on the corner is from this dash, and from the next.
      const [on, back] = [(dx * into.y - dy * into.x) / across, (dy * way.x - dx * way.y) / across];
      const gap = on + back - (middle.length > 1 ? 0 : length / 2);
      if (on < -width || back < -width || gap > reach || (gaps.count >= GAPS_TO_TURN && !isKnown(gap))) return null;
      return { gap, aside: 0, corner: { x: at.x + way.x * on, y: at.y + way.y * on } };
    };
    if (inOrder) {
      const beside = [from + 1, from - 1].flatMap((i) => (dashes[i] && !used.has(i) ? entries[i] : [])).filter((e) => suits(e));
      const steps = beside.flatMap((entry) => {
        const step = stepTo(entry);
        return step ? [{ ...step, entry }] : [];
      });
      return steps.sort((a, b) => a.gap + 3 * a.aside - b.gap - 3 * b.aside)[0] ?? null;
    }
    let best: (Step & { score: number }) | null = null;
    for (let x = cellOf(at.x - reach); x <= cellOf(at.x + reach); x++) {
      for (let y = cellOf(at.y - reach); y <= cellOf(at.y + reach); y++) {
        for (const entry of cells.get(`${x},${y}`) ?? []) {
          if (entry.dash === from || !suits(entry)) continue;
          const step = stepTo(entry);
          if (!step) continue;
          const score = step.gap + 3 * step.aside + (step.corner ? FURTHEST : 0);
          if (!best || score < best.score) best = { ...step, entry, score };
        }
      }
    }
    return best;
  };

  /** The dashes a line goes on to from one end of a dash, and the gaps before each. */
  const walk = (seed: number, own: Dash, end: 0 | 1, gaps: Gaps, first: Point2D | null = null) => {
    const steps: { dash: number; from: 0 | 1; gap: number; as: Dash; corner?: Point2D }[] = [];
    const { at: start, into } = own.middle.length > 1 ? entries[seed][end] : { at: own.middle[0], into: null };
    let [on, as, at, way]: [number, Dash, Point2D, Point2D | null] = [seed, own, start, into ? { x: -into.x, y: -into.y } : first];
    for (;;) {
      const step = next(on, as, at, way, gaps);
      if (!step) return steps;
      const { entry, gap, corner } = step;
      take(entry.dash);
      gaps.count++;
      if (!gaps.lengths.some((g) => isGap(g, gap, as.width))) gaps.lengths.push(gap);
      steps.push({ dash: entry.dash, from: entry.end, gap, as: entry.as, corner });
      if (entry.into) {
        const exit = entries[entry.dash][entry.end ? 0 : 1];
        way = { x: -exit.into!.x, y: -exit.into!.y };
        at = exit.at;
      } else {
        way = unit(entry.at.x - at.x, entry.at.y - at.y);
        at = entry.at;
      }
      [on, as] = [entry.dash, entry.as];
    }
  };

  const rows: FilledRow[] = [];
  // One line's dashes are mostly drawn one after the other, which tells it from others that run over it. What's left goes by where it is.
  let inOrder = true;
  /** Dashes that made no line, to not start from again. */
  const tried = new Set<number>();
  // The longer ones first: a short one can look like it goes the wrong way.
  const isLong = (d: Dash) => d.length > SURELY_ALONG * d.width;
  const seeds = [...dashes.entries()].sort(([, a], [, b]) => Number(isLong(b)) - Number(isLong(a)));
  /** A short dash as the one drawn next to it says it goes: along its line, or across it. */
  const facing = (i: number): Dash => {
    const dash = dashes[i];
    if (dash.middle.length < 2 || isLong(dash)) return dash;
    const [at] = across(dash).middle;
    const [a, b] = [dash.middle[0], dash.middle[dash.middle.length - 1]];
    const beside = [i + 1, i - 1].flatMap((k) => (dashes[k]?.shape.paint === dash.shape.paint ? [across(dashes[k]).middle[0]] : [])).sort((p, q) => distance(p, at) - distance(q, at))[0];
    if (!beside || distance(beside, at) > FURTHEST) return dash;
    const along = Math.abs((beside.x - at.x) * (b.x - a.x) + (beside.y - at.y) * (b.y - a.y)) / (distance(a, b) * distance(beside, at) || 1);
    return along < 0.5 ? across(dash) : dash;
  };
  const start = (i: number) => {
    if (used.has(i) || tried.has(i)) return;
    const dash = facing(i);
    take(i);
    const isDot = dash.middle.length < 2;
    const known: Gaps = { count: 0, lengths: [] };
    const ahead = walk(i, dash, 1, known);
    const second = isDot && ahead.length > 0 ? entries[ahead[0].dash][ahead[0].from].at : null;
    const behind = isDot && !second ? [] : walk(i, dash, 0, known, second && unit(dash.middle[0].x - second.x, dash.middle[0].y - second.y));
    const before = [...behind].reverse();
    const all: { dash: number; as: Dash; flip: boolean; before?: Point2D; after?: Point2D }[] = [...before.map((s) => ({ dash: s.dash, as: s.as, flip: s.from === 0, after: s.corner })), { dash: i, as: dash, flip: false }, ...ahead.map((s) => ({ dash: s.dash, as: s.as, flip: s.from === 1, before: s.corner }))];
    const gaps = [...before.map((s) => s.gap), ...ahead.map((s) => s.gap)];
    const isEnough = all.length >= (inOrder ? FEWEST_IN_ORDER : FEWEST_DOTS) || (all.length >= (inOrder ? FEWEST_IN_ORDER : FEWEST_DASHES) && all.some((s) => s.as.middle.length > 1));
    // A dash says how wide the line is, and a dot isn't always as long as that.
    const strips = all.filter((s) => s.as.length > DASH_AT_LEAST * s.as.width);
    const width = median((strips.length > 0 ? strips : all).map((s) => s.as.width));
    const lengthOf = ({ width: w, length }: Dash) => (w === length ? (w * w) / width : length);
    const pattern = isEnough && patternOf(all.map((s) => lengthOf(s.as)), gaps);
    if (!pattern) {
      // Its dashes can be another line's still.
      for (const s of all) {
        take(s.dash, false);
        tried.add(s.dash);
      }
      return;
    }
    rows.push({
      paint: dash.shape.paint,
      width,
      dashes: pattern,
      points: straightened(all.flatMap(({ as, flip, before, after }) => [...(before ? [before] : []), ...(flip ? [...as.middle].reverse() : as.middle), ...(after ? [after] : [])])),
      ids: all.map((s) => s.as.shape.id),
    });
  };
  for (inOrder of [true, false]) {
    tried.clear();
    for (const [i] of seeds) start(i);
  }
  addDrawnAgain(rows, dashes.filter((_, i) => !used.has(i)));
  return rows;
}

/** Adds the dashes left that are over a line found, as when it's drawn twice, to that line's shapes. */
function addDrawnAgain(rows: readonly FilledRow[], left: readonly Dash[]) {
  const near = rows.map((row) => ({ row, box: bboxOf(row.points), off: null as ((p: Point2D) => number) | null }));
  for (const { middle, shape, width, length } of left) {
    const isOver = (n: (typeof near)[number]) => {
      if (n.row.paint !== shape.paint || ![width, length].some((w) => isAlike(n.row.width, w, SAME_WIDTH)) || !bboxContainsPoint(n.box, middle[0], width)) return false;
      n.off ??= distanceToLines([n.row.points], width);
      return middle.every((p) => n.off!(p) <= width / 2);
    };
    near.find(isOver)?.row.ids.push(shape.id);
  }
}

/** The dashes and gaps that repeat along a line, or null when they don't. */
function patternOf(lengths: readonly number[], gaps: readonly number[]): number[] | null {
  if (lengths.length < FEWEST_DASHES) return null;
  // The first and last can be cut short.
  const inner = lengths.slice(1, -1);
  const shares = Array.from({ length: MOST_IN_PATTERN }, (_, i) => {
    const pairs = [inner, gaps].flatMap((all) => all.slice(i + 1).map((v, n) => isAlike(v, all[n], SAME_LENGTH)));
    return inner.length > i && gaps.length >= 2 * (i + 1) ? pairs.filter(Boolean).length / pairs.length : 0;
  });
  const best = Math.max(...shares);
  if (best < REPEATS) return null;
  // Twice a pattern repeats as well as once.
  const k = shares.findIndex((s) => s >= best - 0.05) + 1;
  const every = (all: readonly number[], from: number) => median(all.filter((_, i) => i % k === from));
  return fromLongest(Array.from({ length: k }, (_, i) => [every(inner, i), every(gaps.slice(1), i)] as const));
}

/** A pattern of dashes and their gaps, from the longest dash on: a line found can start anywhere in it, and go either way. */
function fromLongest(pattern: readonly (readonly [dash: number, gap: number])[]): number[] {
  const n = pattern.length;
  const back = pattern.map((_, i) => [pattern[n - 1 - i][0], pattern[(2 * n - 2 - i) % n][1]] as const);
  const starts = [pattern, back].flatMap((way) => way.map((_, i) => [...way.slice(i), ...way.slice(0, i)].flat()));
  const later = (a: readonly number[], b: readonly number[]) => {
    const i = a.findIndex((v, k) => !isAlike(v, b[k], SAME_LENGTH));
    return i >= 0 && a[i] > b[i];
  };
  return starts.reduce((best, s) => (later(s, best) ? s : best));
}

/** Gives lines measured as nearly the same width the same one: a width is part of what tells one size from another. */
function inEvenWidths(rows: readonly FilledRow[]) {
  const sorted = [...rows].sort((a, b) => a.width - b.width);
  let group: FilledRow[] = [];
  const settle = () => {
    const width = Math.round(median(group.map((r) => r.width)) * 100) / 100;
    for (const row of group) row.width = width;
    group = [];
  };
  for (const row of sorted) {
    if (group.length > 0 && !isAlike(row.width, group[group.length - 1].width, 0.03)) settle();
    group.push(row);
  }
  if (group.length > 0) settle();
}
