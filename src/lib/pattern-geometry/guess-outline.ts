/**
 * A best guess at a size's outline of a piece, where its own lines don't close. Where it should run is
 * worked out from the sizes that do close (`gradePiece`), as a new size is. It follows the size's own
 * lines wherever they lie close to that, and is only guessed between them.
 */
import { gradePiece } from "./grade-sizes";
import type { Loop, OutlineRun } from "./loops";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions, type MatchOptions } from "./match-sizes";
import { bboxContainsPoint, bboxOf, pointToSegment, polygonArea, polylineLength, type BBox } from "./polygon";
import type { SizeOutline } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

interface GuessOptions {
  /** How far from where the outline should run a line can be, and still be the outline. */
  reach: number;
  /** ...when it goes the same way, within this many degrees. */
  turn: number;
  /** A line has to run along it at least this far, or for most of its own length: a shorter stretch only crosses it. */
  leastRun: number;
  /** Lines this close along the outline are joined straight up, as the outline finder does. A wider gap is guessed. */
  joinUp: number;
  /** How far apart the places looked at along the outline are. */
  step: number;
  /** Lines have to draw at least this much of the outline (0 to 1), or it isn't `enough`. */
  leastDrawn: number;
  /** ...and the size's own at least this much: the rest can be lines all the sizes share, such as a fold. */
  leastOwn: number;
  match: MatchOptions;
}

/**
 * In points (1/72 in). From hiding sizes that do close, on the pattern corpus (`npm run outline-eval`): sizes far
 * apart have less than 0.7 drawn, a guess that's often 1/4 in out, and follow lines that aren't the outline.
 */
export const DEFAULT_GUESS_OPTIONS: GuessOptions = { reach: 6, turn: 25, leastRun: 18, joinUp: 18, step: 3, leastDrawn: 0.7, leastOwn: 0.4, match: DEFAULT_MATCH_OPTIONS };

export const scaleGuessOptions = (o: GuessOptions, k: number): GuessOptions => ({ ...o, reach: o.reach * k, leastRun: o.leastRun * k, joinUp: o.joinUp * k, step: o.step * k, match: scaleMatchOptions(o.match, k) });

/** A size's outline worked out from the others. */
interface GuessedOutline {
  /** Its `runs` have no line for the stretches that are only guessed. */
  loop: Loop;
  /** How much of it (0 to 1) runs along lines. */
  drawn: number;
  /** How much of it (0 to 1) runs along the size's own lines. */
  own: number;
  /** Whether that's enough to go by. If not, it's no more than where the outline should run. */
  enough: boolean;
}

const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

/** A line to follow, and whether it's drawn for this size, not for all of them. */
interface LineToFollow {
  id: string;
  own: boolean;
  points: Point2D[];
  closed: boolean;
  box: BBox;
  /** The boxes of its parts, `PART` segments each, so only those near a place are looked at. */
  parts: BBox[];
  length: number;
}

/** How many segments of a line are in each of its `parts`. */
const PART = 32;

const partsOf = (points: readonly Point2D[]): BBox[] =>
  Array.from({ length: Math.ceil((points.length - 1) / PART) }, (_, k) => bboxOf(points.slice(k * PART, (k + 1) * PART + 1)));

/** A line next to a place on the outline: the point of it nearest, and whether it's drawn the way the outline goes there or back. */
interface Beside {
  line: LineToFollow;
  forwards: boolean;
  at: Point2D;
  off: number;
}

/** Places round a closed outline: its own points, and enough between them. */
function placesRound(outline: readonly Point2D[], step: number): Point2D[] {
  return outline.flatMap((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const count = Math.ceil(distance(a, b) / step - 1e-6);
    return Array.from({ length: count }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / count, y: a.y + ((b.y - a.y) * k) / count }));
  });
}

/** The lines beside a place on the outline, each way it goes there (`ways`, two at a corner). */
function linesBeside(p: Point2D, ways: readonly Point2D[], lines: readonly LineToFollow[], { reach, turn, step }: GuessOptions): Beside[] {
  const same = Math.cos((turn * Math.PI) / 180);
  return lines.flatMap((line) => {
    if (!bboxContainsPoint(line.box, p, reach)) return [];
    let there: Beside | null = null;
    let back: Beside | null = null;
    for (let i = 0; i + 1 < line.points.length; i++) {
      if (i % PART === 0 && !bboxContainsPoint(line.parts[i / PART], p, reach)) {
        i += PART - 1;
        continue;
      }
      const [a, b] = [line.points[i], line.points[i + 1]];
      const { distSq, t } = pointToSegment(p, a, b);
      const off = Math.sqrt(distSq);
      if (off > reach || (there && back && off >= there.off && off >= back.off)) continue;
      const length = distance(a, b) || 1;
      // Past the end of the line, it isn't there any more.
      const past = (t === 0 && i === 0) || (t === 1 && i === line.points.length - 2) ? Math.abs((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length - t * length : 0;
      if (past > step && !line.closed) continue;
      const along = ways.map((w) => (w.x * (b.x - a.x) + w.y * (b.y - a.y)) / length);
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (Math.max(...along) >= same && off < (there?.off ?? Infinity)) there = { line, forwards: true, at, off };
      if (Math.min(...along) <= -same && off < (back?.off ?? Infinity)) back = { line, forwards: false, at, off };
    }
    return [there, back].filter((b): b is Beside => b !== null);
  });
}

/** Which line the outline is on at each place round it, or null: as close as can be, changing as seldom as can be. */
function followLines(places: readonly Point2D[], lines: readonly LineToFollow[], options: GuessOptions): (Beside | null)[] {
  const { reach, step } = options;
  const n = places.length;
  const way = (a: Point2D, b: Point2D) => {
    const d = distance(a, b) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  const beside = places.map((p, i) => [null, ...linesBeside(p, [way(places[(i + n - 1) % n], p), way(p, places[(i + 1) % n])], lines, options)]);
  const change = 3 * reach;
  const goesOn = (a: Beside | null, b: Beside | null) => (a && b ? a.line === b.line && a.forwards === b.forwards && distance(a.at, b.at) <= step + reach : a === b);
  // Twice round, so that where it starts makes no difference.
  let costs = beside[0].map(() => 0);
  const cameFrom: number[][] = [];
  for (let k = 1; k <= 2 * n; k++) {
    const [before, now] = [beside[(k - 1) % n], beside[k % n]];
    const least = costs.indexOf(Math.min(...costs));
    const from = now.map((b) => {
      const same = before.reduce((best, a, j) => (goesOn(a, b) && (best < 0 || costs[j] < costs[best]) ? j : best), -1);
      return same >= 0 && costs[same] <= costs[least] + change ? same : least;
    });
    costs = now.map((b, j) => costs[from[j]] + (goesOn(before[from[j]], b) ? 0 : change) + (b ? b.off + (b.line.own ? 0 : 1) : reach));
    cameFrom.push(from);
  }
  const on: (Beside | null)[] = [];
  let state = costs.indexOf(Math.min(...costs));
  for (let k = 2 * n; k > n / 2; k--) {
    if (k <= 1.5 * n) on[k % n] = beside[k % n][state];
    state = cameFrom[k - 1][state];
  }
  return on;
}

/** Places next to each other that are on the same line, or on none. `to` can be past the last place, on round. */
interface Stretch {
  on: LineToFollow | null;
  from: number;
  to: number;
}

function stretchesOf(on: readonly (Beside | null)[], { step, reach }: GuessOptions): Stretch[] {
  const n = on.length;
  const goesOn = (a: Beside | null, b: Beside | null) => a?.line === b?.line && a?.forwards === b?.forwards && (!a || !b || distance(a.at, b.at) <= step + reach);
  const start = on.findIndex((b, i) => !goesOn(on[(i + n - 1) % n], b));
  if (start < 0) return [{ on: on[0]?.line ?? null, from: 0, to: n }];
  const stretches: Stretch[] = [];
  for (let i = start; i < start + n; i++) {
    const last = stretches[stretches.length - 1];
    if (last && goesOn(on[(i - 1) % n], on[i % n])) last.to = i;
    else stretches.push({ on: on[i % n]?.line ?? null, from: i, to: i });
  }
  return stretches;
}

/** The end of an open line that's just past where the outline left it, or null. */
function endPast({ line, forwards, at }: Beside, ahead: boolean, reach: number): Point2D | null {
  if (line.closed) return null;
  const end = line.points[forwards === ahead ? line.points.length - 1 : 0];
  return distance(end, at) <= reach ? end : null;
}

/** How much the outline turns at a corner, in degrees, at least. */
const CORNER = 30;

/**
 * Where a line stops being the outline (`i` is the last place on it, `ahead` or back): the place on the outline
 * to go on from, and how far the outline is moved there. That's only sideways, as a line can stop anywhere
 * along a side, unless it stops at a corner: that's where the corner is.
 */
function movedAtEnd(places: readonly Point2D[], i: number, beside: Beside, ahead: boolean, reach: number): { i: number; by: Point2D } {
  const n = places.length;
  const place = (k: number) => places[((k % n) + n) % n];
  const way = ahead ? 1 : -1;
  const p = place(i);
  const end = endPast(beside, ahead, reach);
  for (let k = 0, gone = 0; end && gone <= reach && k < n; k++) {
    const [a, b, c] = [place(i + way * (k - 1)), place(i + way * k), place(i + way * (k + 1))];
    const turn = Math.abs(Math.atan2((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x), (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)));
    if ((turn * 180) / Math.PI >= CORNER) return { i: i + way * k, by: { x: end.x - b.x, y: end.y - b.y } };
    gone += distance(b, c);
  }
  const before = place(i - way);
  const along = distance(before, p) || 1;
  const [dx, dy] = [(p.x - before.x) / along, (p.y - before.y) / along];
  const off = { x: beside.at.x - p.x, y: beside.at.y - p.y };
  const t = off.x * dx + off.y * dy;
  return { i, by: { x: off.x - t * dx, y: off.y - t * dy } };
}

/**
 * Moves the places onto the lines they're on, and those between by as much as the ones either side of
 * them: the sizes only say about where the outline runs, and the size's own lines say exactly.
 */
function movedOnto(places: readonly Point2D[], on: readonly (Beside | null)[], stretches: readonly Stretch[], reach: number): Point2D[] {
  const n = places.length;
  const moved = places.map((p, i) => on[i]?.at ?? p);
  const followed = stretches.filter((s) => s.on);
  followed.forEach((s, k) => {
    const next = followed[(k + 1) % followed.length];
    const nextFrom = next.from + (next.from <= s.to ? n : 0);
    if (nextFrom - s.to < 2) return;
    const [a, b] = [movedAtEnd(places, s.to, on[s.to % n]!, true, reach), movedAtEnd(places, nextFrom, on[nextFrom % n]!, false, reach)];
    const lengths = [0];
    for (let i = a.i + 1; i <= b.i; i++) lengths.push(lengths[lengths.length - 1] + distance(places[(i - 1) % n], places[i % n]));
    const total = lengths[lengths.length - 1] || 1;
    for (let i = s.to + 1; i < nextFrom; i++) {
      const t = i <= a.i ? 0 : i >= b.i ? 1 : lengths[i - a.i] / total;
      const p = places[i % n];
      moved[i % n] = { x: p.x + a.by.x + (b.by.x - a.by.x) * t, y: p.y + a.by.y + (b.by.y - a.by.y) * t };
    }
  });
  return moved;
}

/** Where the outline should run in a size: from the sizes either side and, in case those don't match, from the ones to each side. */
function expectedOutlines(outlines: readonly SizeOutline[], size: number, match: MatchOptions): Point2D[][] {
  const others = outlines.filter((o) => o.size !== size);
  const [below, above] = [others.filter((o) => o.size < size), others.filter((o) => o.size > size)];
  return (below.length > 0 && above.length > 0 ? [others, below, above] : [others]).flatMap((from) => {
    const graded = gradePiece(from, size, match);
    return graded && "outline" in graded ? [graded.outline] : [];
  });
}

/** How many times the outline is moved onto the lines found and looked at again, as more can be near it then. */
const TIMES = 3;

const enoughDrawn = (drawn: number, own: number, { leastDrawn, leastOwn }: GuessOptions) => ({ drawn, own, enough: drawn >= leastDrawn && own >= leastOwn });

/** An outline that follows the lines it's near, from where it should run. */
function guessFrom(expected: readonly Point2D[], lines: readonly LineToFollow[], options: GuessOptions): GuessedOutline {
  const { leastRun, joinUp, reach } = options;
  const from = placesRound(expected, options.step);
  let places = from;
  const n = () => places.length;
  let on: (Beside | null)[] = [];
  let stretches: Stretch[] = [];
  const pointsOf = (s: Stretch, of: (i: number) => Point2D) => Array.from({ length: s.to - s.from + 1 }, (_, k) => of((s.from + k) % n()));
  for (let time = 0; time < TIMES; time++) {
    on = followLines(places, lines, options);
    // A line that's only crossed isn't followed.
    for (const s of stretchesOf(on, options)) {
      if (!s.on || polylineLength(pointsOf(s, (i) => places[i])) >= Math.min(leastRun, 0.7 * s.on.length)) continue;
      for (let i = s.from; i <= s.to; i++) on[i % n()] = null;
    }
    stretches = stretchesOf(on, options);
    places = movedOnto(from, on, stretches, reach);
  }
  let own = 0;
  const runs = stretches.flatMap((s, k): OutlineRun[] => {
    if (s.on) {
      const points = pointsOf(s, (i) => on[i]!.at);
      const [start, end] = [endPast(on[s.from % n()]!, false, reach), endPast(on[s.to % n()]!, true, reach)];
      const run = [...(start ? [start] : []), ...points, ...(end ? [end] : [])];
      if (s.on.own) own += polylineLength(run);
      return [{ strokeId: s.on.id, points: run }];
    }
    const [before, after] = [stretches[(k + stretches.length - 1) % stretches.length], stretches[(k + 1) % stretches.length]];
    const points = pointsOf(s, (i) => places[i]);
    if (!before.on || !after.on) return [{ strokeId: null, guessed: true, points }];
    const [a, b] = [on[before.to % n()]!, on[after.from % n()]!];
    const all = [endPast(a, true, reach) ?? a.at, ...points, endPast(b, false, reach) ?? b.at];
    return distance(all[0], all[all.length - 1]) <= joinUp && polylineLength(all) <= 2 * joinUp ? [] : [{ strokeId: null, guessed: true, points: all }];
  });
  const points = runs.flatMap((r) => r.points);
  const strokeIds = runs.flatMap((r) => r.strokeId ?? []);
  const round = polylineLength(points, true);
  const guessed = runs.reduce((sum, r) => sum + (r.guessed ? polylineLength(r.points) : 0), 0);
  return { loop: { points, strokeIds, styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points), runs }, ...enoughDrawn(1 - guessed / round, own / round, options) };
}

/**
 * A size's outline of a piece, from the outlines of its other sizes. `strokes` are the pattern's lines,
 * with the size's own in the style `key`. A line of no size (`keys` has them all) is followed only
 * where the other sizes' outlines do. Null when the other sizes can't say where it should run.
 */
export function guessOutline(outlines: readonly SizeOutline[], size: number, strokes: readonly Stroke[], keys: readonly string[], options: GuessOptions = DEFAULT_GUESS_OPTIONS): GuessedOutline | null {
  const expected = expectedOutlines(outlines, size, options.match);
  if (expected.length === 0) return null;
  const area = bboxOf(expected.flat());
  const theirs = new Set(outlines.flatMap((o) => o.loop.strokeIds));
  const lines = strokes.flatMap((s): LineToFollow[] => {
    const own = s.styleKey === keys[size];
    if (!own && (keys.includes(s.styleKey) || !theirs.has(s.id))) return [];
    return s.polylines.flatMap(({ points: drawn, closed }) => {
      const points = closed ? [...drawn, drawn[0]] : drawn;
      const box = bboxOf(points);
      const apart = box.minX > area.maxX + options.reach || box.maxX < area.minX - options.reach || box.minY > area.maxY + options.reach || box.maxY < area.minY - options.reach;
      return apart || points.length < 2 ? [] : [{ id: s.id, own, points, closed: closed || distance(points[0], points[points.length - 1]) < 1, box, parts: partsOf(points), length: polylineLength(points) }];
    });
  });
  return expected.map((e) => guessFrom(e, lines, options)).reduce((a, b) => (b.drawn > a.drawn + 0.02 ? b : a));
}
