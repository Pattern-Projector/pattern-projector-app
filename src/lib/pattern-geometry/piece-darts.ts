/**
 * The darts drawn inside a piece for one of its sizes: two straight legs, often in dashes, that meet
 * at a point inside the piece and end on its outline. Each is given as it should be drawn, with its
 * legs meeting at the point and ending right on the outline. Anything that isn't plainly a dart is
 * left out. Distances are in the pattern units of the edit view, 96 an inch.
 */
import { nearestOnPolyline } from "./loops";
import { bboxContainsPoint, bboxOf, pointInPolygon, polygonArea } from "./polygon";
import type { Point2D, Stroke } from "./types";

interface PieceDart {
  /** From the end of one leg, by its point, to the end of the other. */
  points: [Point2D, Point2D, Point2D];
  /** The lines it's drawn with. None of them draws anything else, but for a bit of the outline at a leg's end. */
  strokeIds: string[];
  /** It's drawn like this already: in unbroken legs that meet, and end on the outline. */
  exact: boolean;
}

const LEAST_LEG = 72;
const LONGEST_LEG = 1152;
/** The shorter leg is at least this share of the longer one. */
const LEG_RATIO = 0.75;
/** The angle between the legs, in degrees. */
const ANGLE = [1.5, 55];
/** How far a dart's point is from the outline, at least. */
const LEAST_DEPTH = 67;
/** Legs that stop further than this (3/8 in) from their point or the outline aren't surely a dart's. */
const REACH = 36;
/** Ends this close are one point. */
const SAME_POINT = 1;
/** A line is straight where its points are this close to it. */
const STRAIGHT_WITHIN = 1.2;
/** Shorter bits say nothing about which way a line goes. */
const LEAST_PART = 2;
/** Parts of one leg point the same way: the cosine of the angle between them. */
const SAME_WAY = 0.985;
/** The gap between two dashes of a leg: up to as long as what's found of it so far, between these. */
const DASH_GAP = [14, 40];
/** At least this share of a leg is drawn. */
const LEAST_DRAWN = 0.3;
/** A dart's point is often marked with a circle, up to this wide. */
const POINT_MARK = 24;
/** All of a dart's lines are this close to its legs. */
const ON_LEG = 3;

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);
/** How far `p` is from the line through `a` and `b`, and how far along it from `a`. `length` is from `a` to `b`, for where it's known: it's slow to work out thousands of times. */
const across = (p: Point2D, a: Point2D, b: Point2D, length = dist(a, b)) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
const along = (p: Point2D, a: Point2D, b: Point2D, length = dist(a, b)) => ((b.x - a.x) * (p.x - a.x) + (b.y - a.y) * (p.y - a.y)) / length;

/** Whether a line is a small circle (or square), and not a dash: it fills most of its box. */
function isPointMark({ points, closed }: Stroke["polylines"][number]): boolean {
  if (!closed && dist(points[0], points[points.length - 1]) > SAME_POINT) return false;
  const { minX, minY, maxX, maxY } = bboxOf(points);
  const [w, h] = [maxX - minX, maxY - minY];
  return Math.max(w, h) <= POINT_MARK && Math.min(w, h) >= LEAST_PART && polygonArea(points) > (w * h) / 2;
}

interface Leg {
  a: Point2D;
  b: Point2D;
  length: number;
  /** How much of it is drawn. */
  drawn: number;
  parts: number;
  strokeIds: Set<string>;
}

/** A run of points as straight lines, cut where it bends. */
function straightParts(points: readonly Point2D[]): [Point2D, Point2D][] {
  if (points.length < 2) return [];
  const [a, b] = [points[0], points[points.length - 1]];
  const isLoop = dist(a, b) <= SAME_POINT;
  let far = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const off = isLoop ? dist(points[i], a) : Math.abs(across(points[i], a, b));
    // Past an end of the line between them is as far off it as beside it.
    const past = isLoop ? 0 : Math.max(-along(points[i], a, b), along(points[i], a, b) - dist(a, b));
    if (Math.max(off, past) > far) [far, at] = [Math.max(off, past), i];
  }
  if (far > STRAIGHT_WITHIN) return [...straightParts(points.slice(0, at + 1)), ...straightParts(points.slice(at))];
  return isLoop ? [] : [[a, b]];
}

/** Joins the dashes of each straight line. */
function joinDashes(parts: { a: Point2D; b: Point2D; strokeId: string }[]): Leg[] {
  const left = parts.map((p) => ({ ...p, length: dist(p.a, p.b) })).sort((m, n) => n.length - m.length);
  const legs: Leg[] = [];
  const used = new Set<number>();
  left.forEach((first, i) => {
    if (used.has(i)) return;
    used.add(i);
    const leg: Leg = { a: first.a, b: first.b, length: first.length, drawn: first.length, parts: 1, strokeIds: new Set([first.strokeId]) };
    for (let grew = true; grew; ) {
      grew = false;
      for (let j = i + 1; j < left.length; j++) {
        if (used.has(j)) continue;
        const { a, b, length, strokeId } = left[j];
        // Most dashes are of other lines: this leaves them out first, as there can be thousands.
        const near = Math.max(1.5, Math.min(ON_LEG, 0.03 * leg.length));
        if (Math.abs(across(a, leg.a, leg.b, leg.length)) > near || Math.abs(across(b, leg.a, leg.b, leg.length)) > near) continue;
        const gap = Math.min(DASH_GAP[1], Math.max(DASH_GAP[0], leg.length));
        const [from, to] = [along(a, leg.a, leg.b, leg.length), along(b, leg.a, leg.b, leg.length)].sort((m, n) => m - n);
        if (to < -gap || from > leg.length + gap || to - from < SAME_WAY * length) continue;
        used.add(j);
        grew = true;
        leg.parts++;
        leg.drawn += Math.max(0, -from) - Math.max(0, -to) + Math.max(0, to - leg.length) - Math.max(0, from - leg.length);
        leg.strokeIds.add(strokeId);
        const ends = [leg.a, leg.b, a, b].sort((m, n) => along(m, first.a, first.b) - along(n, first.a, first.b));
        [leg.a, leg.b] = [ends[0], ends[3]];
        leg.length = dist(leg.a, leg.b);
      }
    }
    legs.push(leg);
  });
  return legs;
}

/** Where the lines through two legs cross, or null when they don't. */
function crossing(a: Point2D, b: Point2D, c: Point2D, d: Point2D): Point2D | null {
  const [r, s] = [{ x: b.x - a.x, y: b.y - a.y }, { x: d.x - c.x, y: d.y - c.y }];
  const cross = r.x * s.y - r.y * s.x;
  if (Math.abs(cross) < 1e-9) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / cross;
  return { x: a.x + r.x * t, y: a.y + r.y * t };
}

/** Where a leg from `tip` to `end` meets the outline when it's carried on or cut back, or null when that's too far off. */
function onOutline(tip: Point2D, end: Point2D, ring: readonly Point2D[]): Point2D | null {
  const { seg, t, distSq } = nearestOnPolyline(end, ring);
  if (distSq <= SAME_POINT ** 2) return { x: ring[seg].x + (ring[seg + 1].x - ring[seg].x) * t, y: ring[seg].y + (ring[seg + 1].y - ring[seg].y) * t };
  let best: Point2D | null = null;
  for (let i = 0; i + 1 < ring.length; i++) {
    const [p, q] = [ring[i], ring[i + 1]];
    if (across(p, tip, end) * across(q, tip, end) > 0) continue;
    const at = crossing(tip, end, p, q);
    if (at && dist(at, end) <= (best ? dist(best, end) : REACH)) best = at;
  }
  return best;
}

/** Whether two legs with their ends `t` and `u` together make a dart. */
function isDartShape(t: Point2D, a: Point2D, u: Point2D, b: Point2D): boolean {
  const [la, lb] = [dist(t, a), dist(u, b)];
  if (dist(t, u) > REACH || Math.min(la, lb) < LEG_RATIO * Math.max(la, lb)) return false;
  const cos = ((a.x - t.x) * (b.x - u.x) + (a.y - t.y) * (b.y - u.y)) / (la * lb);
  const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  return angle >= ANGLE[0] && angle <= ANGLE[1];
}

/** The darts inside `outline` (a closed outline's points) drawn with `strokes`: one size's lines, without its outlines. */
export function dartsInPiece(outline: readonly Point2D[], strokes: readonly Stroke[]): PieceDart[] {
  const box = bboxOf(outline);
  const ring = [...outline, outline[0]];
  const own = strokes.filter((s) => s.polylines.some((l) => l.points.some((p) => bboxContainsPoint(box, p))));
  const pointsOf = ({ points, closed }: Stroke["polylines"][number]) => (closed ? [...points, points[0]] : points);
  const parts = own.flatMap((s) => s.polylines.flatMap((l) => (isPointMark(l) ? [] : straightParts(pointsOf(l)).map(([a, b]) => ({ a, b, strokeId: s.id }))))).filter(({ a, b }) => dist(a, b) >= LEAST_PART);
  const legs = joinDashes(parts).filter((l) => l.length >= LEAST_LEG && l.length <= LONGEST_LEG && l.drawn >= LEAST_DRAWN * l.length);

  const found: { dart: PieceDart; legs: [Leg, Leg] }[] = [];
  legs.forEach((m, i) => {
    for (const n of legs.slice(i + 1)) {
      for (const [t, a] of [[m.a, m.b], [m.b, m.a]]) {
        for (const [u, b] of [[n.a, n.b], [n.b, n.a]]) {
          if (!isDartShape(t, a, u, b)) continue;
          const gap = dist(t, u);
          const tip = gap <= SAME_POINT ? { x: (t.x + u.x) / 2, y: (t.y + u.y) / 2 } : crossing(t, a, u, b);
          if (!tip || dist(tip, t) > REACH || dist(tip, u) > REACH || !pointInPolygon(tip, outline)) continue;
          if (nearestOnPolyline(tip, ring).distSq < LEAST_DEPTH ** 2) continue;
          // Another line starts where a leg stops short of the outline: it's a zigzag.
          const goesBack = (leg: Leg, end: Point2D) => nearestOnPolyline(end, ring).distSq > SAME_POINT ** 2 && legs.some((l) => l !== leg && (dist(l.a, end) <= SAME_POINT || dist(l.b, end) <= SAME_POINT));
          if (goesBack(m, a) || goesBack(n, b)) continue;
          const [endA, endB] = [onOutline(tip, a, ring), onOutline(tip, b, ring)];
          if (!endA || !endB) continue;
          const points: PieceDart["points"] = [endA, tip, endB];
          // Along the dart as it will be, or as it's drawn: a leg can go past the outline.
          const isOn = (s: Stroke, lines: readonly (readonly Point2D[])[]) => s.polylines.every((l) => l.points.every((p) => lines.some((line) => nearestOnPolyline(p, line).distSq <= ON_LEG ** 2)));
          const legLines = [points, [a, t, u, b]];
          // A leg's last dash can turn the corner onto the outline.
          const partIds = new Set([...m.strokeIds, ...n.strokeIds]);
          const on = new Set(own.filter((s) => isOn(s, partIds.has(s.id) ? [...legLines, ring] : legLines)).map((s) => s.id));
          // Something else is drawn in the same line.
          if ([...partIds].some((id) => !on.has(id))) continue;
          const exact = gap <= SAME_POINT && m.parts === 1 && n.parts === 1 && dist(a, endA) <= SAME_POINT && dist(b, endB) <= SAME_POINT;
          found.push({ dart: { points, strokeIds: [...on], exact }, legs: [m, n] });
        }
      }
    }
  });
  // A leg that could be of two darts isn't surely either's.
  return found.filter((f) => found.every((g) => g === f || !g.legs.some((l) => f.legs.includes(l)))).map((f) => f.dart);
}
