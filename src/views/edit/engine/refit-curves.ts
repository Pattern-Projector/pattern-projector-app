/**
 * Refitting curves drawn as many tiny pieces. A PDF can draw a curve as dozens of short curves or
 * lines, a point at each join, and in Points they crowd the line so it can't be shaped by hand.
 * The pieces between corners are fitted again with a few smooth curves, kept only where the new
 * curve stays within a hair of the old one all the way along. Corners stay where they are, and so
 * does a long straight line.
 */

/** How far (pattern units, 96 an inch) the refitted curve may stray from the one drawn: well under a printed line's width. */
const MOST_STRAY = 0.25;
/**
 * The most the refit may stray (pattern units) where it's fitted to a curve drawn as straight
 * pieces: a smooth curve through them is off each piece's middle by how much it bends (its sagitta).
 */
const MOST_STRAY_ON_STRAIGHT_PIECES = 1;

/** How closely the fitting follows the points it's fitted to (paper.js's simplify): tighter than the stray allowed. */
const FIT_ERROR = 0.1;
/** A line turning more than this (degrees) where two pieces meet has a corner there. */
export const CORNER_TURN = 20;
/** A straight piece longer than this is a straight line of its own, not part of a curve drawn in pieces. */
const LONG_STRAIGHT = 12;
/** Fewer pieces than this in a row aren't worth fitting again. */
const FEWEST_PIECES = 4;
/** A refit is kept only if it takes out at least this share of the points. */
const LEAST_SAVED = 1 / 3;

/** Data the app keeps on a path that a refit leaves right: the layer it's in. Anything else (a seam allowance's sides by point, a line drawn here) means its points matter. */
const DATA_A_REFIT_KEEPS = new Set(["layer", "styleGroupId"]);

interface Seg {
  point: paper.Point;
  handleIn: paper.Point;
  handleOut: paper.Point;
}

const segOf = (s: paper.Segment): Seg => ({ point: s.point.clone(), handleIn: s.handleIn.clone(), handleOut: s.handleOut.clone() });

/** How many degrees the line turns from one direction to the next (0 when either has no direction). */
export function turn(a: paper.Point, b: paper.Point): number {
  if (a.length === 0 || b.length === 0) return 0;
  return Math.abs(a.getDirectedAngle(b));
}

/** A straight piece meeting another at a turn this slight or more (and short of a corner) is a piece of a curve drawn in straight pieces. */
const SLIGHT_TURN = 0.5;

/** How much the line turns from curve `a` into curve `b`. */
const turnBetween = (a: paper.Curve, b: paper.Curve) => turn(a.getTangentAtTime(1), b.getTangentAtTime(0));

/**
 * Whether each of a path's curves is a piece of a curve drawn in pieces, not a straight line of
 * its own: short, curved, or a long straight piece turning slightly into another long straight
 * piece beside it (a curve drawn as long straight pieces). A long straight line running into
 * short pieces is a line of its own, as a side seam running into a curve drawn in tiny pieces.
 */
export function fittableCurves(curves: paper.Curve[], closed: boolean): boolean[] {
  const n = curves.length;
  const neighbour = (i: number) => (closed ? curves[(i + n) % n] : curves[i]);
  return curves.map((c, i) => {
    if (!c.isStraight() || c.length <= LONG_STRAIGHT) return true;
    return [neighbour(i - 1), neighbour(i + 1)].some((o, k) => {
      if (!o || o === c || !o.isStraight() || o.length <= LONG_STRAIGHT) return false;
      const t = k === 0 ? turnBetween(o, c) : turnBetween(c, o);
      return t >= SLIGHT_TURN && t <= CORNER_TURN;
    });
  });
}

/** How far apart (pattern units) the points standing for a path are, at most... */
const SAMPLE_STEP = 2;
/** ...but no more than this many along any one straight stretch: where it strays most is found well enough. */
const MOST_SAMPLES_ALONG = 8;

/** Points along a path, close enough together to stand for it (its straight stretches have points along them too), as x, y, x, y... */
function pointsAlong(path: paper.Path): Float64Array {
  const flat = path.clone({ insert: false }) as paper.Path;
  flat.flatten(0.05);
  const corners = flat.segments.map((s) => s.point);
  const out: number[] = [corners[0].x, corners[0].y];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1];
    const b = corners[i];
    const steps = Math.min(MOST_SAMPLES_ALONG, Math.ceil(a.getDistance(b) / SAMPLE_STEP));
    for (let k = 1; k <= steps; k++) out.push(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps);
  }
  return Float64Array.from(out);
}

/** How far the point (px, py) is from the segment from point `j` of `line` to the next. */
function toSegment(px: number, py: number, line: Float64Array, j: number): number {
  const ax = line[2 * j];
  const ay = line[2 * j + 1];
  const dx = line[2 * j + 2] - ax;
  const dy = line[2 * j + 3] - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/** How many segments of `to` ahead of the last nearest are looked at for the next. */
const LOOK_AHEAD = 16;

/**
 * Greatest distance from points along `from` to `to` (or more than `most`, as soon as it is).
 * Both run the same way with no corners, so the nearest place on `to` moves on as the points
 * along `from` do: it's looked for just ahead.
 */
function strayOf(from: Float64Array, to: Float64Array, most: number): number {
  const segments = to.length / 2 - 1;
  let worst = 0;
  let k = 0;
  for (let i = 0; i < from.length; i += 2) {
    let best = Infinity;
    let bestK = k;
    for (let j = Math.max(0, k - 2); j < Math.min(segments, k + LOOK_AHEAD); j++) {
      const d = toSegment(from[i], from[i + 1], to, j);
      if (d < best) {
        best = d;
        bestK = j;
      }
    }
    k = bestK;
    if (best > worst) worst = best;
    if (worst > most) break;
  }
  return worst;
}

/**
 * How far a run's refit may stray: a hair, and as much as its pieces bend where they're straight
 * (a piece L long turning θ at its end is off the curve through it by about L·θ/8 at its middle).
 */
function strayAllowed(segs: Seg[]): number {
  let bend = 0;
  for (let j = 1; j < segs.length - 1; j++) {
    if (!segs[j].handleIn.isZero() || !segs[j].handleOut.isZero()) continue;
    const a = segs[j].point.subtract(segs[j - 1].point);
    const b = segs[j + 1].point.subtract(segs[j].point);
    const length = Math.min(a.length, b.length);
    bend = Math.max(bend, (length * ((turn(a, b) * Math.PI) / 180)) / 8);
  }
  return Math.min(MOST_STRAY_ON_STRAIGHT_PIECES, MOST_STRAY + bend);
}

/** The run of segments fitted again with fewer, or null if that isn't fewer enough or strays too far. */
function fitOnce(scope: paper.PaperScope, segs: Seg[]): Seg[] | null {
  const original = new scope.Path({ segments: segs.map((s) => new scope.Segment(s.point, s.handleIn, s.handleOut)), insert: false });
  if (original.length === 0) return null;
  const fitted = original.clone({ insert: false }) as paper.Path;
  // Fitted to points along the curve as drawn, not only its joins.
  fitted.flatten(0.25);
  fitted.simplify(FIT_ERROR);
  const out = fitted.segments.map(segOf);
  if (out.length > Math.floor(segs.length * (1 - LEAST_SAVED))) return null;
  // Both ways: the new curve near the old all along, and the old near the new.
  const was = pointsAlong(original);
  const now = pointsAlong(fitted);
  const most = strayAllowed(segs);
  if (strayOf(was, now, most) > most || strayOf(now, was, most) > most) return null;
  // Exactly where it began and ended.
  out[0].point = segs[0].point.clone();
  out[out.length - 1].point = segs[segs.length - 1].point.clone();
  return out;
}

/** A run fitted again, or each half of it where the whole strays, or null where neither will do. */
function refitRun(scope: paper.PaperScope, segs: Seg[]): Seg[] | null {
  const whole = fitOnce(scope, segs);
  if (whole || segs.length - 1 < FEWEST_PIECES * 2) return whole;
  const mid = Math.floor((segs.length - 1) / 2);
  const first = segs.slice(0, mid + 1);
  const second = segs.slice(mid);
  const a = refitRun(scope, first) ?? first;
  const b = refitRun(scope, second) ?? second;
  if (a === first && b === second) return null;
  // The halves meet at the point they share: it keeps the way in of the first and the way out of the second.
  const joint = { ...a[a.length - 1], handleOut: b[0].handleOut.clone() };
  return [...a.slice(0, -1), joint, ...b.slice(1)];
}

/** Refits one path's curves drawn in pieces, in place. Returns how many points it took out. */
export function refitPath(scope: paper.PaperScope, path: paper.Path): number {
  const closed = path.closed;
  const n = path.segments.length;
  const curves = path.curves;
  if (curves.length < FEWEST_PIECES) return 0;
  const fittable = fittableCurves(curves, closed);
  const isFittable = (c: paper.Curve) => fittable[c.index];
  // Where the line can't be refitted through: its corners, and where a long straight line starts or ends.
  const breaks = new Set<number>();
  for (let i = 0; i < n; i++) {
    const before = closed ? curves[(i - 1 + curves.length) % curves.length] : curves[i - 1];
    const after = curves[i];
    if (!before || !after) {
      breaks.add(i);
      continue;
    }
    if (isFittable(before) !== isFittable(after)) breaks.add(i);
    else if (turn(before.getTangentAtTime(1), after.getTangentAtTime(0)) > CORNER_TURN) breaks.add(i);
  }
  // A closed line is gone round from a break, so no run wraps past its start.
  const start = closed ? ([...breaks].sort((a, b) => a - b)[0] ?? 0) : 0;
  const segs = path.segments.map(segOf);
  const at = (i: number) => segs[(start + i) % n];
  const curveAt = (i: number) => curves[(start + i) % curves.length];
  const count = curves.length;

  const out: Seg[] = [];
  const push = (s: Seg) => {
    const last = out[out.length - 1];
    if (last && last.point.isClose(s.point, 1e-9)) last.handleOut = s.handleOut.clone();
    else out.push({ point: s.point.clone(), handleIn: s.handleIn.clone(), handleOut: s.handleOut.clone() });
  };
  let taken = 0;
  let i = 0;
  while (i < count) {
    if (!isFittable(curveAt(i))) {
      push(at(i));
      push(at(i + 1));
      i++;
      continue;
    }
    // The run of fittable curves from here to the next break.
    let j = i + 1;
    while (j < count && !breaks.has((start + j) % n)) j++;
    const run = Array.from({ length: j - i + 1 }, (_, k) => at(i + k));
    const fitted = j - i >= FEWEST_PIECES ? refitRun(scope, run) : null;
    if (fitted) {
      taken += run.length - fitted.length;
      fitted.forEach(push);
    } else {
      run.forEach(push);
    }
    i = j;
  }
  if (taken === 0) return 0;
  if (closed && out.length > 1 && out[0].point.isClose(out[out.length - 1].point, 1e-9)) {
    out[0].handleIn = out[out.length - 1].handleIn.clone();
    out.pop();
  }
  path.segments = out.map((s) => new scope.Segment(s.point, s.handleIn, s.handleOut));
  return taken;
}

/** Whether a path's points can be changed: drawn in the pattern, with no data of the app's that counts them. */
function mayRefit(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur.className !== "Layer"; cur = cur.parent) {
    const data = cur.data || {};
    if (cur === item || cur.className === "CompoundPath") {
      if (Object.keys(data).some((k) => !DATA_A_REFIT_KEEPS.has(k))) return false;
    } else if (data.isHelper || data.isSeamAllowance || data.isNotch || data.isGrainline || data.isStamp) return false;
  }
  return !!item.strokeColor;
}

/**
 * Refits the curves drawn as many tiny pieces in what's brought in (see the top of this file).
 * Returns how many points it took out.
 */
export function refitImportedCurves(item: paper.Item, scope: paper.PaperScope): number {
  let taken = 0;
  const paths = item.getItems({ class: scope.Path }) as paper.Path[];
  for (const path of paths) {
    const owner = path.parent?.className === "CompoundPath" ? path.parent : path;
    if (!mayRefit(owner)) continue;
    taken += refitPath(scope, path);
  }
  return taken;
}
