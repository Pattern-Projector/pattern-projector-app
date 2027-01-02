/**
 * A seam's stitching line, measured: the seam's edge moved in by the seam allowance, from the
 * waist mark up to where it meets the stitching line of the edge at the top. The waist is marked
 * on the pattern, so nothing comes off there.
 */
import * as Engine from "@/views/edit/engine";

export interface StitchedSeam {
  /** The stitching line, from the waist up. */
  points: paper.Point[];
  /** How far along the stitching line each point is, from the waist. */
  along: number[];
  /** Where on the outline (its offset) each point was moved in from. */
  raw: number[];
  length: number;
}

/** How far apart the seam is sampled, in pattern units (96 an inch). */
const STEP = 3;

/** Where two segments cross, as how far along the first (0 to 1), or null. */
function crossing(a: paper.Point, b: paper.Point, c: paper.Point, d: paper.Point): { t: number; at: paper.Point } | null {
  const r = b.subtract(a);
  const s = d.subtract(c);
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const q = c.subtract(a);
  const t = (q.x * s.y - q.y * s.x) / den;
  const u = (q.x * r.y - q.y * r.x) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, at: a.add(r.multiply(t)) };
}

/**
 * A line without the loops it makes where it crosses itself (within `window` points of where it
 * started the loop): it goes on from the crossing instead.
 */
function withoutLoops(line: { p: paper.Point; o: number }[], window: number): { p: paper.Point; o: number }[] {
  const out: { p: paper.Point; o: number }[] = [];
  let i = 0;
  while (i < line.length) {
    out.push(line[i]);
    if (i >= line.length - 1) break;
    let next = i + 1;
    // The furthest crossing, to take out the whole loop.
    for (let j = Math.min(line.length - 2, i + window); j >= i + 2; j--) {
      const hit = crossing(line[i].p, line[i + 1].p, line[j].p, line[j + 1].p);
      if (hit) {
        out.push({ p: hit.at, o: line[j].o });
        next = j + 1;
        break;
      }
    }
    i = next;
  }
  return out;
}

/**
 * The outline's stretch from `waist` to `top`, the shorter way round: where it starts and ends
 * (as offsets), which way it runs, how long it is, and which way the normal points in.
 */
function seamStretch(outline: paper.Path, waist: paper.Point, top: paper.Point) {
  if (!Engine.paperScope || !outline.closed || outline.length < 1) return null;
  const total = outline.length;
  const from = outline.getNearestLocation(waist).offset;
  const to = outline.getNearestLocation(top).offset;
  const forward = (to - from + total) % total;
  const dir = forward <= total / 2 ? 1 : -1;
  const span = dir === 1 ? forward : total - forward;
  if (span < STEP * 2) return null;
  const wrap = (o: number) => ((o % total) + total) % total;
  // Which way the normal points in: as most of the seam has it (a jog can have it either way).
  let votes = 0;
  for (const f of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    const o = wrap(from + dir * span * f);
    votes += outline.contains(outline.getPointAt(o).add(outline.getNormalAt(o))) ? 1 : -1;
  }
  const inward = votes >= 0 ? 1 : -1;
  return { total, from, to, dir, span, wrap, inward };
}

/**
 * The stitching line of the outline's stretch from `waist` to `top` (the shorter way round),
 * `sa` in from the edge. Its top end is where it meets the next edge's stitching line, past
 * `top`; if they don't meet (the top isn't a corner), it ends level with `top`. Given which way is
 * `down`, it starts level with the waist (the waist line's marked there, with no seam allowance).
 */
export function stitchedSeam(outline: paper.Path, waist: paper.Point, top: paper.Point, sa: number, down?: paper.Point): StitchedSeam | null {
  const stretch = seamStretch(outline, waist, top);
  if (!stretch) return null;
  const { total, from, to, dir, span, wrap, inward } = stretch;
  const movedIn = (o: number) => outline.getPointAt(o).add(outline.getNormalAt(o).multiply(inward * sa));

  // The seam, then on past the top along the next edge, far enough to meet its stitching line.
  const n = Math.max(2, Math.ceil(span / STEP));
  const step = span / n;
  // Just inside each end, so a corner there goes by the seam's own direction.
  const eps = Math.min(0.05, step / 4);
  const seam: { p: paper.Point; o: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const o = wrap(from + dir * Math.min(Math.max(step * i, eps), span - eps));
    seam.push({ p: movedIn(o), o });
  }
  const past = Math.min(Math.max(sa * 4, 96), total - span - STEP);
  const next: paper.Point[] = [];
  if (past > 0) {
    const m = Math.max(2, Math.ceil(past / STEP));
    for (let i = 0; i <= m; i++) next.push(movedIn(wrap(to + dir * Math.max((past * i) / m, eps))));
  }

  // Where the seam bends sharply (a jog, or a corner), moving it in makes the line cross itself:
  // the stitching line goes straight across.
  const window = Math.ceil((sa * 6) / step) + 4;
  const cleaned = withoutLoops(seam, window);
  seam.length = 0;
  seam.push(...cleaned);

  // Where the seam's stitching line meets the next edge's, nearest the top.
  let end = seam.length - 1;
  let endPoint: paper.Point | null = null;
  let endRaw = 0;
  const look = Math.min(seam.length - 1, Math.ceil((past + sa * 4) / step));
  outer: for (let i = seam.length - 2; i >= Math.max(0, seam.length - 1 - look); i--) {
    for (let j = 0; j < next.length - 1; j++) {
      const hit = crossing(seam[i].p, seam[i + 1].p, next[j], next[j + 1]);
      if (hit) {
        end = i;
        endPoint = hit.at;
        endRaw = wrap(seam[i].o + dir * hit.t * wrap(dir * (seam[i + 1].o - seam[i].o)));
        break outer;
      }
    }
  }

  const kept = seam.slice(0, end + 1);
  const points = kept.map((s) => s.p);
  const raw = kept.map((s) => s.o);
  // On down (or back up) to the waist's level: moved in square to a slanted seam, it's off it.
  if (down && points.length > 1) {
    const dir = points[0].subtract(points[1]).normalize();
    const way = dir.dot(down);
    const by = (waist.dot(down) - points[0].dot(down)) / way;
    if (Math.abs(way) > 0.2 && Math.abs(by) < sa * 2 + 1) points[0] = points[0].add(dir.multiply(by));
  }
  if (endPoint) {
    points.push(endPoint);
    raw.push(endRaw);
  }
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + points[i].getDistance(points[i - 1]));
  return { points, along, raw, length: along[along.length - 1] };
}

/** How far apart the shaved seam is sampled, before it's smoothed into curves. */
const SHAVE_STEP = 8;

/** How far either side of a point the seam's direction is taken over, for moving it in. */
const SHAVE_REACH = 48;

/** Near the seam, what's on the piece moves as far as the seam does; it fades out further in. */
const MOVES_FULLY = 72;
const MOVES_NONE = 144;

/** How far something at a point is from a seam, and how far it moves with it. */
export type MovedBeside = (p: paper.Point) => { away: number; by: paper.Point };

/** How things move with a seam that went from `was` to `now`, point for point: as the seam beside them, fading out further in. */
export function movedBeside(was: paper.Point[], now: paper.Point[]): MovedBeside {
  return (p) => {
    let nearest = 0;
    for (let i = 1; i < was.length; i++) if (was[i].getDistance(p) < was[nearest].getDistance(p)) nearest = i;
    const away = was[nearest].getDistance(p);
    const f = away <= MOVES_FULLY ? 1 : Math.max(0, (MOVES_NONE - away) / (MOVES_NONE - MOVES_FULLY));
    return { away, by: now[nearest].subtract(was[nearest]).multiply(f) };
  };
}

/** A seam shaved: the new outline, and how far something at a point moves with it. */
interface ShavedSeam {
  outline: paper.Path;
  /** How far to move what's at `p` (a notch, a size number): as the seam beside it, fading out further in. */
  nudge: (p: paper.Point) => paper.Point;
}

/**
 * The outline with its stretch from `waist` to `top` moved in by `by` level with `at`, tapering
 * smoothly to nothing at both ends. Within `gap` of `at` the seam's joined smoothly across (where
 * it was cut and overlapped). The rest of the outline is left as it was.
 */
export function shaveSeam(outline: paper.Path, waist: paper.Point, top: paper.Point, at: paper.Point, by: number, gap = 0): ShavedSeam | null {
  const scope = Engine.paperScope;
  const stretch = seamStretch(outline, waist, top);
  if (!scope || !stretch || by < 0) return null;
  const { total, from, to, dir, span, wrap } = stretch;
  const atOffset = outline.getNearestLocation(at).offset;
  const peak = Math.min(Math.max(wrap(dir * (atOffset - from)), span * 0.05), span * 0.95);
  // Nothing at the ends, all of it at the peak, and level (no corner) at each.
  const amount = (d: number) => {
    const f = d < peak ? d / peak : (span - d) / (span - peak);
    return by * Math.sin((Math.PI / 2) * Math.max(0, Math.min(1, f))) ** 2;
  };
  const edgeAt = (d: number) => outline.getPointAt(wrap(from + dir * Math.min(Math.max(d, 0), span)));
  // Across the gap, a curve carrying on the seam's direction from each side of it.
  const g0 = Math.max(peak - gap, 0);
  const g1 = Math.min(peak + gap, span);
  const p0 = edgeAt(g0);
  const p1 = edgeAt(g1);
  const tangent = (d: number) => {
    const t = edgeAt(d + 2).subtract(edgeAt(d - 2));
    return t.length > 1e-6 ? t.normalize(p0.getDistance(p1)) : p1.subtract(p0);
  };
  const t0 = tangent(g0);
  const t1 = tangent(g1);
  const pointAt = (d: number) => {
    if (gap <= 0 || d <= g0 || d >= g1) return edgeAt(d);
    const u = (d - g0) / (g1 - g0);
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
    const h10 = u ** 3 - 2 * u ** 2 + u;
    const h01 = -2 * u ** 3 + 3 * u ** 2;
    const h11 = u ** 3 - u ** 2;
    return p0.multiply(h00).add(t0.multiply(h10)).add(p1.multiply(h01)).add(t1.multiply(h11));
  };
  // In: square to the seam's direction over a little way, so a jog or a kink doesn't turn it.
  const across = (d: number) => {
    const chord = pointAt(d + SHAVE_REACH).subtract(pointAt(d - SHAVE_REACH));
    return chord.length > 1e-6 ? new scope.Point(-chord.y, chord.x).normalize() : new scope.Point(0, 0);
  };
  const mid = span / 2;
  const side = outline.contains(pointAt(mid).add(across(mid).multiply(2))) ? 1 : -1;
  const n = Math.max(4, Math.ceil(span / SHAVE_STEP));
  const points: paper.Point[] = [];
  const was: paper.Point[] = [];
  for (let i = 0; i <= n; i++) {
    const d = (span * i) / n;
    const shift = amount(d);
    points.push(shift > 0 ? pointAt(d).add(across(d).multiply(side * shift)) : pointAt(d));
    was.push(edgeAt(d));
  }
  const beside = movedBeside(was, points);
  const nudge = (p: paper.Point) => beside(p).by;
  const seam = new scope.Path({ segments: points, insert: false });
  seam.simplify(0.5);

  // The rest of the outline, from the top round to the waist (or the waist round to the top),
  // then the shaved seam back to where it started.
  const rest = outline.clone({ insert: false }) as paper.Path;
  rest.splitAt(dir === 1 ? to : from);
  rest.splitAt(total - span)?.remove();
  if (dir === -1) seam.reverse();
  const segs = seam.segments;
  rest.lastSegment.handleOut = segs[0].handleOut.clone();
  for (let i = 1; i < segs.length - 1; i++) rest.add(segs[i].clone());
  rest.firstSegment.handleIn = segs[segs.length - 1].handleIn.clone();
  rest.closed = true;
  return { outline: rest, nudge };
}

/** How far along the stitching line, from the waist, it's first level with `level` (how far down along `down`). */
export function alongToLevel(seam: StitchedSeam, level: number, down: paper.Point): number {
  const { points, along } = seam;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].dot(down) - level;
    const b = points[i].dot(down) - level;
    if (a >= 0 && b <= 0) return along[i - 1] + (along[i] - along[i - 1]) * (a / Math.max(a - b, 1e-9));
  }
  return seam.length / 2;
}

/** The point on the stitching line `distance` along it from the waist, and the outline offset it's from. */
export function alongSeam(seam: StitchedSeam, distance: number): { point: paper.Point; raw: number } {
  const { along, points, raw } = seam;
  for (let i = 1; i < along.length; i++) {
    if (along[i] >= distance) {
      const f = Math.max(0, (distance - along[i - 1]) / Math.max(along[i] - along[i - 1], 1e-9));
      return { point: points[i - 1].add(points[i].subtract(points[i - 1]).multiply(f)), raw: f < 0.5 ? raw[i - 1] : raw[i] };
    }
  }
  return { point: points[points.length - 1], raw: raw[raw.length - 1] };
}
