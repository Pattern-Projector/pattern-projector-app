/**
 * Finding outlines by treating a pattern's lines as a network. Stretches drawn twice are taken out,
 * the lines are split wherever they cross or meet, small gaps are bridged, and whatever leads
 * nowhere (a line running on past a corner, a notch, a stub) is taken away. Then each outline is
 * found by following the lines as drawn: straight over lines that cross (pieces drawn
 * overlapping, a page's edge), along the outline past a line inside it that ends on it (a pocket
 * or lengthen line, which so can't cut a piece in two), and round corners where lines end at each
 * other. Where that doesn't come round, the outside edge of the lines joined up is used.
 */
import { bboxOf, polygonArea, polylineLength, pointToSegment, samplePolyline, signedArea } from "./polygon";
import {
  DEFAULT_LOOP_OPTIONS,
  endDirection,
  isCornerGap,
  meetJustAhead,
  nearestOnPolyline,
  pushPoints,
  unit,
  type BridgedGap,
  type Fragment,
  type Loop,
  type LoopOptions,
  type LoopResult,
  type OutlineRun,
  type OpenChain,
} from "./loops";
import { lineOf, pointOn } from "./along";
import { reachDartPoints } from "./dart-points";
import type { Point2D, Stroke } from "./types";

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

/** A run of points from a line, or a gap bridged with a straight line, between two points of the network. */
interface Edge {
  id: number;
  a: number;
  b: number;
  points: Point2D[];
  strokeId: string | null;
  styleKey: string | null;
  /** Which lines of the pattern it's part of: one, or more where lines run together (none for a bridged gap). */
  lines: number[];
  length: number;
  /** Set when it's a bridged gap, not a drawn line. */
  bridge: boolean;
}

/** Where a line is cut: after its point `seg`, `t` of the way to the next, at network point `node`. */
interface Cut {
  seg: number;
  t: number;
  node: number;
}

/** A line of the pattern as the network sees it. */
interface Line {
  frag: Fragment;
  /** How far along it each of its points is. */
  along: number[];
  closed: boolean;
  start: number;
  end: number;
  cuts: Cut[];
}

/** Points of the network that are the same point, joined as they're found. */
class Joins {
  private parent: number[] = [];
  add(): number {
    this.parent.push(this.parent.length);
    return this.parent.length - 1;
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  join(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

/**
 * How far a line's points can be moved, in points, when the many tiny segments a curve is drawn
 * with are cut down to fewer: far less than anyone could see or cut, and it makes the network much
 * quicker to build.
 */
const SIMPLIFY_TOLERANCE = 0.25;

/** A run of points with the ones that hardly change its shape left out (Douglas–Peucker). */
export function simplify(points: readonly Point2D[], tol: number): Point2D[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const tolSq = tol * tol;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [i, j] = stack.pop()!;
    let worst = -1;
    let worstSq = tolSq;
    for (let k = i + 1; k < j; k++) {
      const d = pointToSegment(points[k], points[i], points[j]).distSq;
      if (d > worstSq) {
        worst = k;
        worstSq = d;
      }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    stack.push([i, worst], [worst, j]);
  }
  return points.filter((_, k) => keep[k]);
}

/** A number for a square of a grid, from its column and row (each within a million either way). */
const cellKey = (cx: number, cy: number) => (cx + 0x100000) * 0x200000 + (cy + 0x100000);

/** Things in a grid of squares, to find what's near a point without looking at everything. */
class Grid<T> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}
  private key(cx: number, cy: number) {
    return cellKey(cx, cy);
  }
  addBox(item: T, minX: number, minY: number, maxX: number, maxY: number) {
    const s = this.size;
    for (let cx = Math.floor(minX / s); cx <= Math.floor(maxX / s); cx++) {
      for (let cy = Math.floor(minY / s); cy <= Math.floor(maxY / s); cy++) {
        const k = this.key(cx, cy);
        const list = this.cells.get(k);
        if (list) list.push(item);
        else this.cells.set(k, [item]);
      }
    }
  }
  /** The things near the point (one that spans several squares may come more than once). */
  near(p: Point2D, reach: number): T[] {
    const found: T[] = [];
    this.forEach(p, reach, (item) => found.push(item));
    return found;
  }
  /** Each thing near the point (one that spans several squares may come more than once). */
  forEach(p: Point2D, reach: number, fn: (item: T) => void) {
    const s = this.size;
    for (let cx = Math.floor((p.x - reach) / s); cx <= Math.floor((p.x + reach) / s); cx++) {
      for (let cy = Math.floor((p.y - reach) / s); cy <= Math.floor((p.y + reach) / s); cy++) {
        const list = this.cells.get(this.key(cx, cy));
        if (list) for (const item of list) fn(item);
      }
    }
  }
  /** Whether anything near the point passes the test (each may be tested more than once). */
  some(p: Point2D, reach: number, test: (item: T) => boolean): boolean {
    const s = this.size;
    for (let cx = Math.floor((p.x - reach) / s); cx <= Math.floor((p.x + reach) / s); cx++) {
      for (let cy = Math.floor((p.y - reach) / s); cy <= Math.floor((p.y + reach) / s); cy++) {
        const list = this.cells.get(this.key(cx, cy));
        if (list && list.some(test)) return true;
      }
    }
    return false;
  }
  /** Whether there's anything at all in the squares a box covers. */
  anyIn(minX: number, minY: number, maxX: number, maxY: number): boolean {
    const s = this.size;
    for (let cx = Math.floor(minX / s); cx <= Math.floor(maxX / s); cx++) {
      for (let cy = Math.floor(minY / s); cy <= Math.floor(maxY / s); cy++) if (this.cells.has(this.key(cx, cy))) return true;
    }
    return false;
  }
  allCells(): IterableIterator<T[]> {
    return this.cells.values();
  }
  /** Which square a point is in. */
  keyOf(p: Point2D): number {
    return this.key(Math.floor(p.x / this.size), Math.floor(p.y / this.size));
  }
  entries(): IterableIterator<[number, T[]]> {
    return this.cells.entries();
  }
}

/** A stretch of a line has to run along another for at least this many times the overlap tolerance to be the same line drawn twice, not a crossing. */
const MIN_OVERLAP_RUN = 3;
/**
 * The two sides of a narrow dart run along each other near its point, but close in on each other all
 * the way, by at least this much for their length (about 2½°). A line drawn twice stays about as far
 * from itself.
 */
const CLOSING_IN = 0.045;

/**
 * The lines with every stretch that runs along a longer one taken out: a line printed twice where
 * tiled pages overlap, a piece drawn twice a hair apart, or a size's line where it runs along
 * another size's. What's left of a line ends where it meets the longer one, so it joins it there.
 * Lines closing in on each other to a point (a dart's sides) are two lines, and both kept.
 * Longest first, so the line kept is the most whole.
 */
function trimOverlaps(items: { frag: Fragment; closed: boolean }[], tol: number): { frag: Fragment; closed: boolean }[] {
  const sorted = [...items].sort((x, y) => y.frag.length - x.frag.length);
  const kept = new Grid<[Point2D, Point2D]>(Math.max(48, 8 * tol));
  const tolSq = tol * tol;
  const keep = (pts: readonly Point2D[]) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      kept.addBox([a, b], Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
    }
  };
  /** How far a point near a kept line is from it. */
  const awayFrom = (p: Point2D) => {
    let least = tolSq;
    for (const [a, b] of kept.near(p, tol)) least = Math.min(least, pointToSegment(p, a, b).distSq);
    return Math.sqrt(least);
  };
  const isCovered = (p: Point2D) => kept.some(p, tol, ([a, b]) => pointToSegment(p, a, b).distSq <= tolSq);
  /** Whether a stretch goes steadily nearer the kept line, or away from it: how far it is at its start, middle and end. */
  const closesIn = (start: number, middle: number, end: number, length: number) => {
    const by = Math.abs(end - start);
    return by >= CLOSING_IN * length && Math.abs(middle - (start + end) / 2) <= by / 4;
  };
  const out: { frag: Fragment; closed: boolean }[] = [];
  const doubled: DoubledEnd[] = [];
  let nextId = items.reduce((most, i) => Math.max(most, i.frag.id), 0) + 1;
  for (const item of sorted) {
    const pts = item.frag.points;
    const box = item.frag.bbox;
    // Nothing kept near it: nothing to take out.
    if (!kept.anyIn(box.minX - tol, box.minY - tol, box.maxX + tol, box.maxY + tol)) {
      out.push(item);
      keep(pts);
      continue;
    }
    // Points along it, no further apart than the tolerance, marking its own points.
    const samples: { p: Point2D; s: number; vertex: boolean; covered: boolean }[] = [];
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) {
        const [a, b] = [pts[i - 1], pts[i]];
        const len = dist(a, b);
        const steps = Math.floor(len / tol);
        for (let k = 1; k < steps; k++) {
          const t = k / steps;
          samples.push({ p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, s: s + len * t, vertex: false, covered: false });
        }
        s += len;
      }
      samples.push({ p: pts[i], s, vertex: true, covered: false });
    }
    for (const sm of samples) sm.covered = isCovered(sm.p);
    // Stretches along a kept line long enough to be the same line (shorter ones are crossings).
    const drop = samples.map(() => false);
    for (let i = 0; i < samples.length; ) {
      if (!samples[i].covered) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < samples.length && samples[j + 1].covered) j++;
      const run = samples[j].s - samples[i].s;
      if (run >= MIN_OVERLAP_RUN * tol && !closesIn(awayFrom(samples[i].p), awayFrom(samples[(i + j) >> 1].p), awayFrom(samples[j].p), run)) for (let k = i; k <= j; k++) drop[k] = true;
      i = j + 1;
    }
    // A closed line is an outline in its own right: kept whole unless all of it is drawn already
    // (a stitching line along the fold shares a side with the cut line, and is still its own line).
    if (!drop.includes(true) || (item.closed && drop.includes(false))) {
      out.push(item);
      keep(pts);
      continue;
    }
    if (item.closed) continue;
    // What's left, in runs, each reaching just onto the stretch taken out so it ends on the kept line.
    const order = samples.map((_, i) => i);
    let run: Point2D[] = [];
    // The samples it reaches onto, in the stretches taken out before and after it.
    let from: number | undefined;
    const flush = (upTo?: number) => {
      if (run.length >= 2 && polylineLength(run) >= tol) {
        const frag = { id: nextId++, points: run, strokeId: item.frag.strokeId, styleKey: item.frag.styleKey, bbox: bboxOf(run), length: polylineLength(run) };
        out.push({ frag, closed: false });
        keep(run);
        if (upTo !== undefined && drop.slice(upTo).every(Boolean)) doubled.push({ rest: frag, atStart: false, far: pts[pts.length - 1] });
        if (from !== undefined && drop.slice(0, from + 1).every(Boolean)) doubled.push({ rest: frag, atStart: true, far: pts[0] });
      }
      run = [];
      from = undefined;
    };
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      const prev = k > 0 ? order[k - 1] : -1;
      const next = k + 1 < order.length ? order[k + 1] : -1;
      if (!drop[i]) {
        if (run.length === 0 && prev >= 0 && drop[prev]) {
          run.push(samples[prev].p);
          from = prev;
        }
        if (samples[i].vertex || run.length === 0) pushPoints(run, [samples[i].p]);
        if (next < 0 || drop[next]) {
          pushPoints(run, [samples[i].p]);
          if (next >= 0) run.push(samples[next].p);
          flush(next >= 0 ? next : undefined);
        }
      }
    }
    flush();
  }
  return splitAtDividers(out, doubled, items, tol, () => nextId++);
}

/** What's left of a line whose end ran along a longer one: which end of it met that line, and where the line itself ended. */
interface DoubledEnd {
  rest: Fragment;
  atStart: boolean;
  far: Point2D;
}

/** Whether two directions carry on from each other. */
const carriesOn = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y >= Math.cos(STRAIGHT_ON);

/**
 * A line down the middle of a piece (a centre front) can be drawn twice, each half's hem turning up
 * it. It's one line inside the piece, as when it's drawn once, but the hem kept whole would lead up
 * it and round half the piece. So where the outline runs straight on past both ends of a stretch
 * drawn twice, the line kept is cut in two where it turns onto that stretch.
 */
function splitAtDividers(
  lines: { frag: Fragment; closed: boolean }[],
  doubled: readonly DoubledEnd[],
  drawn: readonly { frag: Fragment; closed: boolean }[],
  tol: number,
  newId: () => number,
): { frag: Fragment; closed: boolean }[] {
  const out = [...lines];
  const reach = 2 * tol;
  const ends = doubled.length === 0 ? [] : drawn.filter((l) => !l.closed).flatMap(({ frag: { points } }) => [points, [...points].reverse()]);
  for (const { rest, atStart, far } of doubled) {
    const toward = atStart ? [...rest.points].reverse() : rest.points;
    const met = toward[toward.length - 1];
    const back = setOff([...toward].reverse(), reach);
    const heading = { x: -back.x, y: -back.y };
    // Two lines that start at the far end and carry on from each other.
    const away = ends.filter((pts) => dist(pts[0], far) <= tol).map((pts) => setOff(pts, reach));
    if (!away.some((a, i) => away.some((b, j) => j > i && carriesOn(a, { x: -b.x, y: -b.y })))) continue;
    for (let i = 0; i < out.length; i++) {
      const { frag, closed } = out[i];
      const pts = frag.points;
      if (closed || frag === rest || ![pts[0], pts[pts.length - 1]].some((p) => dist(p, far) <= tol)) continue;
      const at = pts.findIndex((p, k) => k > 0 && k < pts.length - 1 && dist(p, met) <= reach);
      if (at < 0) continue;
      const parts = [pts.slice(0, at + 1), pts.slice(at)];
      const [divider, on] = dist(pts[0], far) <= tol ? [[...parts[0]].reverse(), parts[1]] : [parts[1], [...parts[0]].reverse()];
      if (!carriesOn(heading, setOff(on, reach)) || carriesOn(heading, setOff(divider, reach))) continue;
      out.splice(i, 1, ...parts.map((points) => ({ frag: { ...frag, id: newId(), points, bbox: bboxOf(points), length: polylineLength(points) }, closed: false })));
      const points = atStart ? [pts[at], ...rest.points.slice(1)] : [...rest.points.slice(0, -1), pts[at]];
      Object.assign(rest, { points, bbox: bboxOf(points), length: polylineLength(points) });
      break;
    }
  }
  return out;
}

/**
 * Joins the points that are within `tol` of each other, and says which were joined to another.
 * Points are put in squares small enough that any two in one square are that close; each is
 * joined to the first in its square, and checked against the first in each square next to it.
 * That's quick even where thousands of points sit in one spot (many lines meeting).
 */
function joinNear(nodes: readonly number[], at: readonly Point2D[], tol: number, joins: Joins): Set<number> {
  const size = tol / Math.SQRT2;
  const first = new Map<number, number>();
  const met = new Set<number>();
  const cellOf = (p: Point2D) => [Math.floor(p.x / size), Math.floor(p.y / size)];
  for (const n of nodes) {
    const [cx, cy] = cellOf(at[n]);
    const key = cellKey(cx, cy);
    const f = first.get(key);
    if (f === undefined) first.set(key, n);
    else if (f !== n) {
      joins.join(f, n);
      met.add(f).add(n);
    }
  }
  const reach = Math.ceil(tol / size);
  for (const n of nodes) {
    const [cx, cy] = cellOf(at[n]);
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        if (dx === 0 && dy === 0) continue;
        const f = first.get(cellKey(cx + dx, cy + dy));
        if (f === undefined || f === n || dist(at[n], at[f]) > tol) continue;
        joins.join(f, n);
        met.add(f).add(n);
      }
    }
  }
  return met;
}

/** Where two segments cross or touch: how far along each. Null if they don't. */
function crossing(p: Point2D, p2: Point2D, q: Point2D, q2: Point2D): { t: number; u: number } | null {
  const rx = p2.x - p.x;
  const ry = p2.y - p.y;
  const sx = q2.x - q.x;
  const sy = q2.y - q.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((q.x - p.x) * sy - (q.y - p.y) * sx) / denom;
  const u = ((q.x - p.x) * ry - (q.y - p.y) * rx) / denom;
  // Ends included: a line that turns a corner right on another line crosses it there too.
  const eps = 1e-9;
  return t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps ? { t: Math.min(1, Math.max(0, t)), u: Math.min(1, Math.max(0, u)) } : null;
}

/**
 * Where a line meets another at one of its own points (`t` at 0 or 1 on its segment `seg`), whether
 * it goes across there: the points before and after are on either side. One that only touches and
 * turns back, or runs on along it, doesn't cross. Away from its points it crosses.
 */
function reallyCrosses(line: { frag: Fragment; closed: boolean }, seg: number, t: number, q0: Point2D, q1: Point2D): boolean {
  const pts = line.frag.points;
  const n = pts.length;
  let at: number;
  if (t <= 1e-9) at = seg;
  else if (t >= 1 - 1e-9) at = seg + 1;
  else return true;
  const before = at > 0 ? pts[at - 1] : line.closed ? pts[n - 2] : null;
  const after = at < n - 1 ? pts[at + 1] : line.closed ? pts[1] : null;
  // A line's own end isn't a crossing: ends are joined to the lines they meet already.
  if (!before || !after) return false;
  const side = (p: Point2D) => Math.sign((q1.x - q0.x) * (p.y - q0.y) - (q1.y - q0.y) * (p.x - q0.x));
  return side(before) * side(after) < 0;
}

/** How far along a line each of its points is, from its start. */
function lengthsAlong(points: readonly Point2D[]): number[] {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + dist(points[i - 1], points[i]));
  return along;
}

/** The direction a run of points sets off in, looking far enough along to skip a wiggle. */
function setOff(points: readonly Point2D[], reach: number): Point2D {
  const start = points[0];
  for (let k = 1; k < points.length; k++) {
    if (dist(points[k], start) >= reach || k === points.length - 1) return unit(points[k].x - start.x, points[k].y - start.y);
  }
  return { x: 0, y: 0 };
}

/** A line heads at a place when it's at least this much toward it (as a cosine): neither side of a dart's opening is, as both run off into the dart. */
const HEADS_AT = 0.3;
/** The two sides of a gap are a dart's when they close in on each other at least this much as fast as straight ones that meet: a dart's can bend. A strip's don't at all. */
const DART_CLOSES_IN = 0.5;

/** The outlines in the strokes, and the lines that didn't make one. */
export function findOutlines(strokes: readonly Stroke[], options: LoopOptions = DEFAULT_LOOP_OPTIONS): LoopResult {
  const joins = new Joins();
  const at: Point2D[] = [];
  const addNode = (p: Point2D) => {
    at.push(p);
    return joins.add();
  };

  // The lines, less any stretch drawn twice.
  let nextId = 0;
  const open: Fragment[] = [];
  const closedFrags: Fragment[] = [];
  for (const s of strokes) {
    for (const pl of s.polylines) {
      const pts: Point2D[] = [];
      pushPoints(pts, simplify(pl.points, SIMPLIFY_TOLERANCE));
      if (pts.length < 2) continue;
      const isClosed = pl.closed || (pts.length > 3 && dist(pts[0], pts[pts.length - 1]) <= 1e-6);
      if (isClosed && dist(pts[0], pts[pts.length - 1]) > 1e-6) pts.push(pts[0]);
      if (isClosed && pts.length < 4) continue;
      const frag = { id: nextId++, points: pts, strokeId: s.id, styleKey: s.styleKey, bbox: bboxOf(pts), length: polylineLength(pts) };
      (isClosed ? closedFrags : open).push(frag);
    }
  }
  const lines: Line[] = trimOverlaps(
    [...open.map((frag) => ({ frag, closed: false })), ...closedFrags.map((frag) => ({ frag, closed: true }))],
    options.overlapTolerance,
  ).map(({ frag, closed }) => ({ frag, along: lengthsAlong(frag.points), closed, start: -1, end: -1, cuts: [] as Cut[] }));
  for (const line of lines) {
    const pts = line.frag.points;
    line.start = addNode(pts[0]);
    line.end = line.closed ? line.start : addNode(pts[pts.length - 1]);
  }

  // Every segment in a grid, to find what's near.
  const cellSize = Math.max(48, 8 * options.overlapTolerance);
  const segments = new Grid<{ line: Line; seg: number }>(cellSize);
  for (const line of lines) {
    const pts = line.frag.points;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      segments.addBox({ line, seg: i }, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
    }
  }

  // Ends that meet: the same point.
  const met = joinNear(
    lines.flatMap((l) => (l.closed ? [] : [l.start, l.end])),
    at,
    options.sameEnd,
    joins,
  );

  // An end on another line, or running along it: the line is cut there and they meet.
  const reachSq = options.overlapTolerance * options.overlapTolerance;
  for (const line of lines) {
    if (line.closed) continue;
    for (const atStart of [true, false]) {
      const node = atStart ? line.start : line.end;
      const p = at[node];
      let best: { line: Line; seg: number; t: number; distSq: number } | null = null;
      for (const { line: other, seg } of segments.near(p, options.overlapTolerance)) {
        const op = other.frag.points;
        if (other === line) {
          // Its own line counts only well away from this end (a line that comes round to touch itself).
          const along = (other.along[seg] + other.along[seg + 1]) / 2;
          const fromEnd = atStart ? along : line.frag.length - along;
          if (fromEnd < 4 * options.gapTolerance) continue;
        }
        const r = pointToSegment(p, op[seg], op[seg + 1]);
        if (r.distSq > reachSq || (best && r.distSq >= best.distSq)) continue;
        best = { line: other, seg, t: r.t, distSq: r.distSq };
      }
      if (!best) continue;
      const op = best.line.frag.points;
      // At the other line's own end, the ends meet (or nearly: that's a gap, bridged below).
      const atItsStart = best.seg === 0 && best.t * dist(op[0], op[1]) <= options.nearEnd;
      const last = op.length - 2;
      const atItsEnd = best.seg === last && (1 - best.t) * dist(op[last], op[last + 1]) <= options.nearEnd;
      if (!best.line.closed && (atItsStart || atItsEnd)) continue;
      best.line.cuts.push({ seg: best.seg, t: best.t, node });
      met.add(node);
    }
  }

  // Lines that cross: both cut where they cross. A pair of segments can share several squares of
  // the grid, so each crossing is taken in the square it's in.
  for (const [key, cell] of segments.entries()) {
    for (let i = 0; i < cell.length; i++) {
      const A = cell[i];
      const ap = A.line.frag.points;
      const a0 = ap[A.seg];
      const a1 = ap[A.seg + 1];
      for (let j = i + 1; j < cell.length; j++) {
        const B = cell[j];
        // A line crossing itself counts too, but not where one segment runs into the next.
        if (A.line === B.line && (Math.abs(A.seg - B.seg) <= 1 || (A.line.closed && Math.abs(A.seg - B.seg) === A.line.frag.points.length - 2))) continue;
        const bp = B.line.frag.points;
        const b0 = bp[B.seg];
        const b1 = bp[B.seg + 1];
        if (Math.max(a0.x, a1.x) < Math.min(b0.x, b1.x) || Math.max(b0.x, b1.x) < Math.min(a0.x, a1.x)) continue;
        if (Math.max(a0.y, a1.y) < Math.min(b0.y, b1.y) || Math.max(b0.y, b1.y) < Math.min(a0.y, a1.y)) continue;
        const x = crossing(a0, a1, b0, b1);
        if (!x || !reallyCrosses(A.line, A.seg, x.t, b0, b1) || !reallyCrosses(B.line, B.seg, x.u, a0, a1)) continue;
        const p = { x: a0.x + (a1.x - a0.x) * x.t, y: a0.y + (a1.y - a0.y) * x.t };
        if (segments.keyOf(p) !== key) continue;
        const node = addNode(p);
        A.line.cuts.push({ seg: A.seg, t: x.t, node });
        B.line.cuts.push({ seg: B.seg, t: x.u, node });
      }
    }
  }

  let edges: Edge[] = [];
  const addEdge = (a: number, b: number, points: Point2D[], line: Line | null, bridge: boolean) => {
    const length = polylineLength(points);
    if (joins.find(a) === joins.find(b) && length <= options.shortestStretch) return;
    edges.push({ id: edges.length, a, b, points, strokeId: line?.frag.strokeId ?? null, styleKey: line?.frag.styleKey ?? null, lines: line ? [line.frag.id] : [], length, bridge });
  };

  // Gaps: an end that meets nothing, across a short gap from another line's end that it heads at
  // (or turns toward, at a corner). Every such gap is bridged; the ones that lead nowhere go with
  // the dead ends below, so a wrong one does no harm.
  const allEnds = lines.flatMap((line) =>
    line.closed
      ? []
      : [
          { line, node: line.start, atStart: true },
          { line, node: line.end, atStart: false },
        ],
  );
  const free = allEnds.filter((e) => !met.has(e.node));
  const freeGrid = new Grid<(typeof free)[number]>(cellSize);
  for (const e of allEnds) freeGrid.addBox(e, at[e.node].x, at[e.node].y, at[e.node].x, at[e.node].y);
  const lookBack = Math.max(options.lookBack, 1);
  const { tipReach, bridgeClearance } = options;
  const bridged = new Set<string>();
  // A gap is bridged across empty space only: not over another line (that line's end is nearer).
  const passesOverLine = (a: Point2D, b: Point2D, own: Line, other: Line) => {
    const len = dist(a, b);
    const n = Math.ceil(len / bridgeClearance);
    const nearSq = bridgeClearance * bridgeClearance;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (t * len < bridgeClearance || (1 - t) * len < bridgeClearance) continue;
      const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const over = segments.some(q, bridgeClearance, ({ line, seg }) => {
        if (line === own || line === other) return false;
        const lp = line.frag.points;
        return pointToSegment(q, lp[seg], lp[seg + 1]).distSq <= nearSq;
      });
      if (over) return true;
    }
    return false;
  };
  for (const e of free) {
    const end = at[e.node];
    const dir = endDirection(e.line.frag.points, e.atStart, lookBack);
    for (const f of freeGrid.near(end, options.gapTolerance)) {
      if (f.node === e.node || joins.find(f.node) === joins.find(e.node)) continue;
      const key = e.node < f.node ? `${e.node}|${f.node}` : `${f.node}|${e.node}`;
      if (bridged.has(key)) continue;
      const p = at[f.node];
      const d = dist(end, p);
      if (d > options.gapTolerance) continue;
      const u = unit(p.x - end.x, p.y - end.y);
      const fDir = endDirection(f.line.frag.points, f.atStart, lookBack);
      const dotA = dir.x * u.x + dir.y * u.y;
      const dotB = -(fDir.x * u.x + fDir.y * u.y);
      const perpA = Math.abs((p.x - end.x) * -dir.y + (p.y - end.y) * dir.x);
      const perpB = Math.abs((end.x - p.x) * -fDir.y + (end.y - p.y) * fDir.x);
      const straight = dotA >= 0.85 && dotB >= 0.85 && perpA <= options.perpTolerance;
      const corner = d <= options.cornerGapTolerance && isCornerGap(dotA, dotB, perpA, perpB, options);
      const tip = d <= tipReach && meetJustAhead(end, dir, p, fDir, tipReach);
      if (!straight && !corner && !tip) continue;
      if (passesOverLine(end, p, e.line, f.line)) continue;
      bridged.add(key);
      addEdge(e.node, f.node, [end, p], null, true);
    }
  }

  // The lines, cut into edges between the points where they meet others.
  for (const line of lines) {
    const pts = line.frag.points;
    const cuts = [...line.cuts].sort((x, y) => x.seg - y.seg || x.t - y.t);
    const pointAt = (c: Cut) => ({ x: pts[c.seg].x + (pts[c.seg + 1].x - pts[c.seg].x) * c.t, y: pts[c.seg].y + (pts[c.seg + 1].y - pts[c.seg].y) * c.t });
    const stops: Cut[] = line.closed && cuts.length > 0 ? cuts : [{ seg: 0, t: 0, node: line.start }, ...cuts, { seg: pts.length - 2, t: 1, node: line.end }];
    const runs = line.closed && cuts.length > 0 ? stops.length : stops.length - 1;
    for (let k = 0; k < runs; k++) {
      const from = stops[k];
      const to = stops[(k + 1) % stops.length];
      const run: Point2D[] = [pointAt(from)];
      if (k + 1 < stops.length) {
        for (let i = from.seg + 1; i <= to.seg; i++) pushPoints(run, [pts[i]]);
      } else {
        // Round the end of a closed line, back to its first cut.
        for (let i = from.seg + 1; i < pts.length; i++) pushPoints(run, [pts[i]]);
        for (let i = 1; i <= to.seg; i++) pushPoints(run, [pts[i]]);
      }
      pushPoints(run, [pointAt(to)]);
      if (run.length < 2) continue;
      addEdge(from.node, to.node, run, line, false);
    }
  }
  // Points of the network this close together are one point, however they came about (a crossing
  // right by a line's end, say): two points side by side would let lines pass each other without
  // meeting, and the outside edge couldn't be followed.
  joinNear([...new Set(edges.flatMap((e) => [e.a, e.b]))], at, options.samePoint, joins);
  for (const e of edges) {
    e.a = joins.find(e.a);
    e.b = joins.find(e.b);
  }
  // A line whose ends are one point of the network is an outline only if there's some width inside
  // it. A notch drawn across that point, or out and back, has none, and would tangle the way round.
  const hasInside = (e: Edge) => (2 * polygonArea(e.points)) / e.length > options.leastInside;
  edges = edges.filter((e) => e.a !== e.b || hasInside(e));
  // A bridged gap that passes over another point of the network, joined to both its ends, is the
  // long way round two shorter gaps (three line ends in a row): only the short ones are kept.
  {
    const joined = new Set(edges.map((e) => `${Math.min(e.a, e.b)}|${Math.max(e.a, e.b)}`));
    const isJoined = (a: number, b: number) => joined.has(`${Math.min(a, b)}|${Math.max(a, b)}`);
    const points = new Grid<number>(cellSize);
    const used = [...new Set(edges.flatMap((e) => [e.a, e.b]))];
    for (const n of used) points.addBox(n, at[n].x, at[n].y, at[n].x, at[n].y);
    const nearSq = options.bridgePastPoint * options.bridgePastPoint;
    const overPoint = (e: Edge) => {
      const [p, q] = [at[e.a], at[e.b]];
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      return points.some(
        mid,
        e.length / 2 + options.bridgePastPoint,
        (n) => n !== e.a && n !== e.b && isJoined(e.a, n) && isJoined(n, e.b) && pointToSegment(at[n], p, q).distSq <= nearSq,
      );
    };
    edges = edges.filter((e) => !e.bridge || !overPoint(e));
  }
  edges.forEach((e, i) => (e.id = i));

  // A stretch drawn twice between the same two points (where tiled pages overlap): kept once.
  const between = new Map<string, Edge[]>();
  for (const e of edges) {
    const key = e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`;
    const list = between.get(key);
    if (list) list.push(e);
    else between.set(key, [e]);
  }
  const dropped = new Set<number>();
  for (const list of between.values()) {
    if (list.length < 2) continue;
    list.sort((x, y) => Number(x.bridge) - Number(y.bridge) || y.length - x.length);
    for (let i = 0; i < list.length; i++) {
      if (dropped.has(list[i].id)) continue;
      for (let j = i + 1; j < list.length; j++) {
        if (dropped.has(list[j].id)) continue;
        const [keep, other] = [list[i], list[j]];
        // A gap is bridged once, the shortest way.
        if (keep.bridge && other.bridge) {
          dropped.add((keep.length <= other.length ? other : keep).id);
          if (dropped.has(keep.id)) break;
          continue;
        }
        // All along it, not only at its points: a straight line has none between its ends.
        const samples = samplePolyline(other.points, Math.min(200, Math.max(3, Math.ceil(other.length / options.overlapTolerance) + 1)));
        const close = samples.every((p) => nearestOnPolyline(p, keep.points).distSq <= reachSq);
        if (!close) continue;
        // One stretch, kept once, that both lines run along.
        dropped.add(other.id);
        for (const l of other.lines) if (!keep.lines.includes(l)) keep.lines.push(l);
      }
    }
  }
  let live = edges.filter((e) => !dropped.has(e.id));

  // An outline that stops a little short of where it began: closed with a straight line, where the
  // gap is small next to the way round between its two sides (a gap at the end of a line that ran
  // on past a corner is about as long as the way round, and isn't closed). A dart's opening isn't closed
  // either: a dart drawn as a line of its own isn't a piece.
  {
    const adj = new Map<number, { to: number; length: number }[]>();
    for (const e of live) {
      (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ to: e.b, length: e.length });
      (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push({ to: e.a, length: e.length });
    }
    /** Whether the way round from a to b is shorter than `limit`. */
    const nearerThan = (a: number, b: number, limit: number): boolean => {
      const best = new Map<number, number>([[a, 0]]);
      const todo: [number, number][] = [[0, a]];
      while (todo.length > 0) {
        todo.sort((x, y) => y[0] - x[0]);
        const [d, n] = todo.pop()!;
        if (d > (best.get(n) ?? Infinity) || d >= limit) continue;
        if (n === b) return true;
        for (const { to, length } of adj.get(n) ?? []) {
          const nd = d + length;
          if (nd < (best.get(to) ?? Infinity) && nd < limit) {
            best.set(to, nd);
            todo.push([nd, to]);
          }
        }
      }
      return false;
    };
    const deg = degree(live);
    const loose = [...deg].filter(([, d]) => d === 1).map(([n]) => n);
    const groups = new Joins();
    const groupIndex = new Map<number, number>();
    const groupOf = (n: number) => groupIndex.get(n) ?? (groupIndex.set(n, groups.add()), groupIndex.get(n)!);
    for (const e of live) groups.join(groupOf(e.a), groupOf(e.b));
    const joinedUp = (a: number, b: number) => groups.find(groupOf(a)) === groups.find(groupOf(b));
    const byNode = new Map<number, Edge[]>();
    for (const e of live) {
      (byNode.get(e.a) ?? byNode.set(e.a, []).get(e.a)!).push(e);
      (byNode.get(e.b) ?? byNode.set(e.b, []).get(e.b)!).push(e);
    }
    // How far each loose end's line runs back before it meets another, and which way it's heading.
    const arm = new Map<number, { length: number; heading: Point2D; nodes: Set<number>; points: Point2D[] }>();
    for (const n of loose) {
      const first = byNode.get(n)![0];
      const pts = first.a === n ? [...first.points].reverse() : first.points;
      const heading = endDirection(pts, false, lookBack);
      let length = 0;
      let node = n;
      let via: Edge | null = null;
      const nodes = new Set<number>([n]);
      const back: Point2D[] = [];
      for (;;) {
        const on: Edge[] = (byNode.get(node) ?? []).filter((e) => e !== via);
        if (on.length !== 1 || ((deg.get(node) ?? 0) > 2 && node !== n)) break;
        via = on[0];
        length += via.length;
        pushPoints(back, via.a === node ? via.points : [...via.points].reverse());
        node = via.a === node ? via.b : via.a;
        nodes.add(node);
        if ((deg.get(node) ?? 0) !== 2) break;
      }
      arm.set(n, { length, heading, nodes, points: back });
    }
    /**
     * Whether the gap between the two ends of one line is a dart's opening: neither end heads at the other, and the sides close
     * in on each other as they would to meet at a point halfway round. A strip with an end missing stays about as wide.
     */
    const isDartOpening = (a: number, b: number, gap: number) => {
      const [armA, armB] = [arm.get(a)!, arm.get(b)!];
      const u = unit(at[b].x - at[a].x, at[b].y - at[a].y);
      if (armA.heading.x * u.x + armA.heading.y * u.y >= HEADS_AT || -(armB.heading.x * u.x + armB.heading.y * u.y) >= HEADS_AT) return false;
      // Halfway down the dart, where straight sides are half as far apart.
      const side = lineOf(armA.points, false);
      const width = dist(pointOn(side, armA.length / 4), pointOn(side, (armA.length * 3) / 4));
      return gap - width >= (DART_CLOSES_IN * gap) / 2;
    };
    const nodeGrid = new Grid<number>(cellSize);
    for (const n of deg.keys()) nodeGrid.addBox(n, at[n].x, at[n].y, at[n].x, at[n].y);
    const pairs: { a: number; b: number; d: number }[] = [];
    for (const a of loose) {
      const armA = arm.get(a)!;
      for (const b of nodeGrid.near(at[a], options.closeTolerance)) {
        // A point on its own line is no gap, unless it's the line's other end (a line that comes nearly all the way round).
        if (b === a || (armA.nodes.has(b) && !arm.has(b))) continue;
        const d = dist(at[a], at[b]);
        // Both sides of the gap are lines of some length, not a notch or a stub.
        if (d > options.closeTolerance || armA.length < 2 * d) continue;
        const armB = arm.get(b);
        if (armB) {
          if (b < a || armB.length < 2 * d) continue;
        } else {
          // To a point where lines meet: the loose end has to be heading straight at it.
          const u = unit(at[b].x - at[a].x, at[b].y - at[a].y);
          const perp = Math.abs((at[b].x - at[a].x) * -armA.heading.y + (at[b].y - at[a].y) * armA.heading.x);
          if (armA.heading.x * u.x + armA.heading.y * u.y < 0.85 || perp > Math.max(options.perpTolerance, 0.15 * d)) continue;
        }
        // The gap is at most this share of the whole outline it closes.
        const minWayRound = (d * (1 - options.maxCloseGapRatio)) / options.maxCloseGapRatio;
        if (!joinedUp(a, b) || nearerThan(a, b, minWayRound)) continue;
        // One no wider than any gap in a line is only a break in it.
        if (d > options.gapTolerance && armB && armA.nodes.has(b) && isDartOpening(a, b, d)) continue;
        pairs.push({ a, b, d });
      }
    }
    const used = new Set<number>();
    for (const { a, b, d } of pairs.sort((x, y) => x.d - y.d)) {
      if (used.has(a) || used.has(b)) continue;
      used.add(a);
      used.add(b);
      live.push({ id: edges.length + live.length, a, b, points: [at[a], at[b]], strokeId: null, styleKey: null, lines: [], length: d, bridge: true });
    }
  }

  // Take away what leads nowhere, and lines that are the only way between two parts (they're on
  // no closed path), until only closed paths are left.
  const removed: Edge[] = [];
  const pruneDeadEnds = () => {
    for (;;) {
      const d = degree(live);
      const dead = live.filter((e) => e.a !== e.b && ((d.get(e.a) ?? 0) === 1 || (d.get(e.b) ?? 0) === 1));
      if (dead.length === 0) return;
      const gone = new Set(dead.map((e) => e.id));
      for (const e of dead) removed.push(e);
      live = live.filter((e) => !gone.has(e.id));
    }
  };
  pruneDeadEnds();
  const onlyWays = findOnlyWays(live);
  if (onlyWays.size > 0) {
    for (const e of live) if (onlyWays.has(e.id)) removed.push(e);
    live = live.filter((e) => !onlyWays.has(e.id));
    pruneDeadEnds();
  }

  // The tip of a narrow dart can be drawn as a closed sliver: its short end is where the dart's sides meet it.
  const slivers = closedFrags.map((f) => ({ ...f, points: f.points.slice(0, -1) })).filter((f) => f.points.length > 1);
  const drawn = [...open, ...slivers];
  const loops = outsideEdges(live, at, options).map((cycle) => reachDartPoints(toLoop(cycle, options), drawn, options));
  return { loops, openChains: chainsOf(removed) };
}

/** How many edges meet at each point. */
function degree(edges: readonly Edge[]): Map<number, number> {
  const d = new Map<number, number>();
  for (const e of edges) {
    d.set(e.a, (d.get(e.a) ?? 0) + 1);
    d.set(e.b, (d.get(e.b) ?? 0) + 1);
  }
  return d;
}

/** The edges that are the only way between two parts of the network: on no closed path. */
function findOnlyWays(edges: readonly Edge[]): Set<number> {
  const adj = new Map<number, { to: number; id: number }[]>();
  for (const e of edges) {
    if (e.a === e.b) continue;
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ to: e.b, id: e.id });
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push({ to: e.a, id: e.id });
  }
  const order = new Map<number, number>();
  const low = new Map<number, number>();
  const only = new Set<number>();
  let counter = 0;
  for (const root of adj.keys()) {
    if (order.has(root)) continue;
    // Depth first without recursion (outlines can have thousands of points).
    const stack: { node: number; via: number; i: number }[] = [{ node: root, via: -1, i: 0 }];
    order.set(root, counter);
    low.set(root, counter++);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const next = adj.get(top.node)!;
      if (top.i < next.length) {
        const { to, id } = next[top.i++];
        if (id === top.via) continue;
        if (order.has(to)) {
          low.set(top.node, Math.min(low.get(top.node)!, order.get(to)!));
        } else {
          order.set(to, counter);
          low.set(to, counter++);
          stack.push({ node: to, via: id, i: 0 });
        }
      } else {
        stack.pop();
        const parent = stack[stack.length - 1];
        if (!parent) continue;
        low.set(parent.node, Math.min(low.get(parent.node)!, low.get(top.node)!));
        if (low.get(top.node)! > order.get(parent.node)!) only.add(top.via);
      }
    }
  }
  return only;
}

/** Two ways out of a point this close to straight across from each other (in radians, about 30°) carry on from each other. */
const STRAIGHT_ON = Math.PI / 6;

/** An outline with this much of the area of a group's outside edge is that outline. */
const SAME_OUTLINE = 0.98;

/** One way along an edge. */
interface Half {
  edge: Edge;
  from: number;
  to: number;
  points: Point2D[];
  /** The direction the line heads off in. */
  angle: number;
  /** Which way the line is, a little along it, from the point it leaves: lines that meet there can each start a little to one side of it. */
  bearing: number;
}

/** How far round it is from one direction to another, the short way: more than 0 for clockwise on the page. */
const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/**
 * Puts the ways out of a point in order round it, by the direction each heads off in. Two that head off nearly the same way
 * can start side by side, and cross further on: there it's which side each is on that says which comes first.
 */
function putInOrder(ways: Half[]) {
  ways.sort((x, y) => x.angle - y.angle);
  if (ways.length < 3) return;
  const isSwapped = (x: Half, y: Half) => {
    const apart = turnTo(x.bearing, y.bearing);
    return Math.abs(turnTo(x.angle, y.angle)) <= STRAIGHT_ON && apart < 0 && apart > -Math.PI / 2;
  };
  // Each round can move one along past its neighbour, so it takes no more than there are of them.
  for (let round = 0; round < ways.length; round++) {
    let moved = false;
    for (let i = 0; i < ways.length; i++) {
      const j = (i + 1) % ways.length;
      if (!isSwapped(ways[i], ways[j])) continue;
      [ways[i], ways[j]] = [ways[j], ways[i]];
      moved = true;
    }
    if (!moved) break;
  }
}

/**
 * The outside edge of each joined-up group of edges: the way round it that keeps everything on
 * one side. Where it passes through the same point twice (two outlines touching at a corner), it's
 * split there into separate outlines.
 */
function outsideEdges(edges: readonly Edge[], at: readonly Point2D[], options: LoopOptions): Half[][] {
  const reach = Math.max(options.lookAlong, 1);
  const halves: Half[] = [];
  const out = new Map<number, Half[]>();
  for (const e of edges) {
    const fwd = e.points;
    const back = [...e.points].reverse();
    for (const [from, to, points] of [
      [e.a, e.b, fwd],
      [e.b, e.a, back],
    ] as const) {
      const along = Math.min(reach, e.length / 3);
      const d = setOff(points, along);
      const bearing = Math.atan2(points[0].y + d.y * along - at[from].y, points[0].x + d.x * along - at[from].x);
      const h: Half = { edge: e, from, to, points, angle: Math.atan2(d.y, d.x), bearing };
      halves.push(h);
      (out.get(from) ?? out.set(from, []).get(from)!).push(h);
    }
  }
  for (const list of out.values()) putInOrder(list);
  const twin = new Map<Half, Half>();
  for (let i = 0; i < halves.length; i += 2) {
    twin.set(halves[i], halves[i + 1]);
    twin.set(halves[i + 1], halves[i]);
  }
  /**
   * Which way on from a point, following the lines as drawn. Where two lines cross and both carry
   * on, straight on: a piece's outline doesn't turn where another line crosses it (another piece
   * drawn overlapping it, a page's edge). Where a line ends on another and the walk is along the
   * one that carries on, along it: a line inside a piece (a pocket or lengthen line) or a grid line
   * ending on a page's edge doesn't take the outline off round it. Everywhere else (a corner, or
   * arriving along the line that ends), the next way round from the way back, so that walking
   * one way round keeps the outside on one side (positive area, in the drawing's y-down space).
   */
  // A walk follows the line it's on for as long as that line carries on (a line passing through
  // a point carries on, at whatever angle it turns there; where two lines run together, each
  // carries on). Where it ends, the walk takes up a line that starts straight across from it (an
  // outline drawn in two bits that meet at a page's edge), or else the next way round from the
  // way back, and follows that line. So it goes straight over lines that cross it (another piece
  // drawn overlapping, a page's edge), along an outline past a line inside it that ends on it (a
  // pocket or lengthen line), and round a corner where the lines end at each other. Walked one
  // way round, the outside is on one side (positive area, in the drawing's y-down space).
  const opposite = (a: Half, b: Half) => Math.abs(Math.abs(a.angle - b.angle) - Math.PI) <= STRAIGHT_ON;
  /** A state of a walk: going along a half, following a line (-1 for none: a bridged gap). */
  const halfIndex = new Map<Half, number>(halves.map((h, i) => [h, i]));
  const stateKey = (h: Half, line: number) => halfIndex.get(h)! * 1_000_003 + line + 1;
  const nextState = (h: Half, line: number): [Half, number] => {
    const list = out.get(h.to)!;
    const back = twin.get(h)!;
    if (line >= 0) {
      const on = list.filter((x) => x !== back && x.edge.lines.includes(line));
      if (on.length === 1) return [on[0], line];
      if (on.length > 1) {
        const straight = on.find((x) => opposite(back, x));
        return [straight ?? on[0], line];
      }
    }
    // The line ends here: one that starts here straight across, or the next way round.
    const ends = list.filter((x) => x !== back && x.edge.lines.length > 0 && x.edge.lines.every((l) => list.filter((y) => y.edge.lines.includes(l)).length === 1));
    const across = ends.find((x) => opposite(back, x));
    const to = across ?? list[(list.indexOf(back) + 1) % list.length];
    return [to, to.edge.lines[0] ?? -1];
  };
  // Each state leads to exactly one next, so following them from anywhere ends up going round a
  // closed walk. Each is found once; the ones going round with the outside on the right are outlines.
  const state = new Map<number, number>();
  const outside: { walk: Half[]; area: number }[] = [];
  const found = new Set<string>();
  for (const start of halves) {
    for (const startLine of start.edge.lines.length > 0 ? start.edge.lines : [-1]) {
      if (state.has(stateKey(start, startLine))) continue;
      const path: [Half, number][] = [];
      let cur: [Half, number] = [start, startLine];
      while (!state.has(stateKey(cur[0], cur[1]))) {
        state.set(stateKey(cur[0], cur[1]), 1);
        path.push(cur);
        cur = nextState(cur[0], cur[1]);
      }
      if (state.get(stateKey(cur[0], cur[1])) === 1) {
        const from = path.findIndex(([h, l]) => h === cur[0] && l === cur[1]);
        const walk = path.slice(from).map(([h]) => h);
        // The same way round along the same edges, found following different lines, counts once.
        const id = walk.map((h) => halfIndex.get(h)).sort((a, b) => a! - b!).join(",");
        const pts: Point2D[] = [];
        for (const w of walk) pushPoints(pts, w.points);
        const area = signedArea(pts);
        if (area > 0 && !found.has(id)) {
          found.add(id);
          outside.push({ walk, area });
        }
      }
      for (const [h, l] of path) state.set(stateKey(h, l), 2);
    }
  }

  // Each group's outside edge too, as faces go (the next way round at every point), for where
  // following the lines doesn't come round: used where the outlines found don't account for it.
  // Where they do (an outline the same as it, or pieces drawn overlapping that add up to more than
  // the outside edge round them all), it's left out.
  const faceNext = (h: Half): Half => {
    const list = out.get(h.to)!;
    return list[(list.indexOf(twin.get(h)!) + 1) % list.length];
  };
  const g = new Joins();
  const idx = new Map<number, number>();
  const gid = (n: number) => idx.get(n) ?? (idx.set(n, g.add()), idx.get(n)!);
  for (const e of edges) g.join(gid(e.a), gid(e.b));
  const groupOf = (walk: readonly Half[]) => g.find(gid(walk[0].from));
  const outer = new Map<number, { walk: Half[]; area: number }>();
  const seenFace = new Set<Half>();
  for (const h of halves) {
    if (seenFace.has(h)) continue;
    const walk: Half[] = [];
    for (let cur = h; !seenFace.has(cur); cur = faceNext(cur)) {
      seenFace.add(cur);
      walk.push(cur);
    }
    const pts: Point2D[] = [];
    for (const w of walk) pushPoints(pts, w.points);
    const area = signedArea(pts);
    const k = groupOf(walk);
    if (area > 0 && area > (outer.get(k)?.area ?? 0)) outer.set(k, { walk, area });
  }
  const followed = new Map<number, number[]>();
  for (const f of outside) (followed.get(groupOf(f.walk)) ?? followed.set(groupOf(f.walk), []).get(groupOf(f.walk))!).push(f.area);
  for (const [k, face] of outer) {
    const areas = followed.get(k) ?? [];
    const same = areas.some((a) => a >= SAME_OUTLINE * face.area);
    const overlapping = areas.reduce((t, a) => t + a, 0) >= face.area;
    if (!same && !overlapping) outside.push(face);
  }

  const cycles: Half[][] = [];
  for (const { walk } of outside) {
    // Split where it passes through a point twice.
    const stack: Half[] = [];
    const placeOf = new Map<number, number>();
    placeOf.set(walk[0].from, 0);
    for (const h of walk) {
      stack.push(h);
      const seenAt = placeOf.get(h.to);
      if (seenAt !== undefined) {
        const cycle = stack.splice(seenAt);
        for (const c of cycle) placeOf.delete(c.to);
        if (cycle.length > 0) cycles.push(cycle);
        placeOf.set(h.to, stack.length);
      } else {
        placeOf.set(h.to, stack.length);
      }
    }
    if (stack.length > 0) cycles.push(stack);
  }
  return cycles;
}

/** A closed walk as an outline. */
function toLoop(cycle: readonly Half[], options: LoopOptions): Loop {
  const points: Point2D[] = [];
  for (const h of cycle) pushPoints(points, h.points);
  if (points.length > 2 && dist(points[0], points[points.length - 1]) < 1e-6) points.pop();
  const bridgedGaps: BridgedGap[] = cycle
    .filter((h) => h.edge.bridge && h.edge.length > options.leastGap)
    .map((h) => ({ a: h.points[0], b: h.points[h.points.length - 1], length: h.edge.length }));
  const drawn = cycle.filter((h) => !h.edge.bridge);
  return {
    points,
    strokeIds: [...new Set(drawn.map((h) => h.edge.strokeId!))],
    styleKeys: [...new Set(drawn.map((h) => h.edge.styleKey!))],
    bridgedGaps,
    area: polygonArea(points),
    bbox: bboxOf(points),
    runs: runsOf(cycle),
  };
}

/** The lines a closed walk follows, in order: one run for as long as it stays on a line. */
function runsOf(cycle: readonly Half[]): OutlineRun[] {
  const runs: OutlineRun[] = [];
  for (const { edge, points } of cycle) {
    const last = runs[runs.length - 1];
    if (last && last.strokeId === edge.strokeId) pushPoints(last.points, points);
    else runs.push({ strokeId: edge.strokeId, points: [...points] });
  }
  // The walk can start partway along a line: its two parts are one run.
  if (runs.length > 1 && runs[0].strokeId === runs[runs.length - 1].strokeId) {
    const end = runs.pop()!;
    pushPoints(end.points, runs[0].points);
    runs[0] = end;
  }
  return runs;
}

/** What was taken away, joined back up into runs. */
function chainsOf(edges: readonly Edge[]): OpenChain[] {
  const byNode = new Map<number, Edge[]>();
  for (const e of edges) {
    (byNode.get(e.a) ?? byNode.set(e.a, []).get(e.a)!).push(e);
    (byNode.get(e.b) ?? byNode.set(e.b, []).get(e.b)!).push(e);
  }
  const used = new Set<number>();
  const chains: OpenChain[] = [];
  const startsFirst = [...edges].sort((x, y) => Number((byNode.get(x.a)?.length ?? 0) !== 1) - Number((byNode.get(y.a)?.length ?? 0) !== 1));
  for (const first of startsFirst) {
    if (used.has(first.id)) continue;
    used.add(first.id);
    const run: Edge[] = [first];
    const pts: Point2D[] = [];
    pushPoints(pts, first.points);
    let node = first.b;
    for (;;) {
      const on = (byNode.get(node) ?? []).filter((e) => !used.has(e.id));
      if (on.length !== 1 || (byNode.get(node)?.length ?? 0) > 2) break;
      const e = on[0];
      used.add(e.id);
      run.push(e);
      pushPoints(pts, e.a === node ? e.points : [...e.points].reverse());
      node = e.a === node ? e.b : e.a;
    }
    const drawn = run.filter((e) => !e.bridge);
    if (drawn.length === 0) continue;
    chains.push({ points: pts, strokeIds: [...new Set(drawn.map((e) => e.strokeId!))], styleKeys: [...new Set(drawn.map((e) => e.styleKey!))] });
  }
  return chains;
}
