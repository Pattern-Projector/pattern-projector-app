/**
 * Marks for a dart that's already on the pattern: its tip and the end of each leg. They say where the
 * dart is, however well the app found it. They start on a dart that was found, or as a small dart to
 * drag onto the one that's drawn, and they snap to the pattern's lines when they're let near them.
 */
import * as Engine from "@/views/edit/engine";
import { isCurvedLegs, linesOf, onLeg, PX_PER_IN, toPoint, type FoundDart } from "./dart-geometry";
import { templateBox } from "./utils";
import { GUIDE_BLUE } from "./draw";

export interface DartMarks {
  tip: paper.Point;
  legs: [paper.Point, paper.Point];
}

/** How near (on screen) a leg's mark goes onto the cutting line, and any mark onto the end or corner of a line. */
const EDGE_SNAP = 40;
const END_SNAP = 14;
/** How far from the cutting line the end of a drawn leg can be and still be where the leg meets it. */
const LEG_GAP = PX_PER_IN / 4;
/** Nearer the cutting line than this is on it. */
const ON_LINE = 1;
/** The narrowest a dart can be marked. */
const NARROWEST = 4;

/** The dart to drag onto the pattern, in the middle of the screen: 1 in by 4 in, or bigger when that's too small to take hold of. */
export function dartTemplate(): DartMarks {
  const zoom = Engine.settings?.zoom || 1;
  const box = templateBox(Math.max(PX_PER_IN, 90 / zoom), Math.max(4 * PX_PER_IN, 180 / zoom));
  return { tip: box.bottomCenter, legs: [box.topLeft, box.topRight] };
}

/** How near a place a dart that was found has to be to be the one meant there. An earlier step can have moved it a little. */
const PICK_REACH = 1.5 * PX_PER_IN;

/** The middle of a dart on the seam, between its legs. */
export const mouthOf = (dart: FoundDart): paper.Point => toPoint(dart.legs[0]).add(toPoint(dart.legs[1])).divide(2);

/** Whether a dart that was found is the one meant at a place on the seam. */
export const isAt = (dart: FoundDart, at: paper.Point) => mouthOf(dart).getDistance(at) < PICK_REACH;

/** The dart nearest a place on the seam, if there's one near it. */
export function dartNear(darts: FoundDart[], at: paper.Point): FoundDart | null {
  const near = darts.filter((d) => isAt(d, at));
  return near.sort((a, b) => mouthOf(a).getDistance(at) - mouthOf(b).getDistance(at))[0] ?? null;
}

export const marksOf = (dart: FoundDart): DartMarks => ({ tip: toPoint(dart.point), legs: [toPoint(dart.legs[0]), toPoint(dart.legs[1])] });

export const moveMarks = (m: DartMarks, to: (p: paper.Point) => paper.Point): DartMarks => ({ tip: to(m.tip), legs: [to(m.legs[0]), to(m.legs[1])] });

const nearest = (points: paper.Point[], to: paper.Point, within: number): paper.Point | null =>
  points.filter((p) => p.getDistance(to) <= within).sort((a, b) => a.getDistance(to) - b.getDistance(to))[0] ?? null;

/** The points a line is drawn through that something could be marked at: its ends, and where it turns. */
function endsAndCorners(line: paper.Path): paper.Point[] {
  return line.segments.filter((s) => !s.isSmooth()).map((s) => s.point);
}

/** Where a leg's mark goes: where a drawn leg meets the cutting line, a corner of it, or anywhere along it, when it's near. */
function snapLeg(piece: paper.Layer, outline: paper.Path, pt: paper.Point): paper.Point {
  const zoom = Engine.settings?.zoom || 1;
  const near = outline.getNearestPoint(pt);
  if (near.getDistance(pt) > EDGE_SNAP / zoom) return pt.clone();
  const drawn = linesOf(piece)
    .filter((l) => !l.closed)
    .flatMap((l) => [l.firstSegment.point, l.lastSegment.point])
    .map((end) => ({ end, on: outline.getNearestPoint(end) }))
    .filter(({ end, on }) => on.getDistance(end) <= LEG_GAP)
    .map(({ on }) => on);
  return (nearest([...drawn, ...endsAndCorners(outline)], near, END_SNAP / zoom) ?? near).clone();
}

/** The lines drawn from the legs' marks, when each has one, and where they meet, carried on if they stop short of the point. */
function drawnLegs(piece: paper.Layer, legs: DartMarks["legs"]): { lines: paper.Path[]; meet: paper.Point } | null {
  const open = linesOf(piece).filter((l) => !l.closed && l.length > LEG_GAP);
  const [a, b] = legs.map((leg) => {
    const gap = (l: paper.Path) => Math.min(l.firstSegment.point.getDistance(leg), l.lastSegment.point.getDistance(leg));
    const line = open.filter((l) => gap(l) <= LEG_GAP).sort((p, q) => gap(p) - gap(q))[0];
    if (!line) return null;
    const outward = line.firstSegment.point.getDistance(leg) < line.lastSegment.point.getDistance(leg);
    return { line, end: outward ? line.lastSegment.point : line.firstSegment.point, way: outward ? line.getTangentAt(line.length) : line.getTangentAt(0).multiply(-1) };
  });
  if (!a || !b || a.line === b.line) return null;
  const across = a.way.cross(b.way);
  const gap = b.end.subtract(a.end);
  if (gap.length < 1 || Math.abs(across) < 1e-3) return null;
  const [onA, onB] = [gap.cross(b.way) / across, gap.cross(a.way) / across];
  // Behind either end, they cross; far past it, they're side by side. Neither is legs stopping short.
  return onA < 0 || onB < 0 || onA > a.line.length || onB > b.line.length ? null : { lines: [a.line, b.line], meet: a.end.add(a.way.multiply(onA)) };
}

/** Where the tip's mark goes: where the drawn legs meet, or onto the end or corner of a line near it, or just there. */
export function snapTip(piece: paper.Layer, outline: paper.Path, { tip, legs }: DartMarks): paper.Point {
  const reach = END_SNAP / (Engine.settings?.zoom || 1);
  const drawn = drawnLegs(piece, legs);
  // Near the end of just one leg, it's still the dart's point that's meant.
  if (drawn && [drawn.meet, ...drawn.lines.flatMap(endsAndCorners).filter((p) => legs.every((leg) => leg.getDistance(p) > LEG_GAP))].some((p) => p.getDistance(tip) <= reach)) return drawn.meet;
  return (nearest([...linesOf(piece), outline].flatMap(endsAndCorners), tip, reach) ?? tip).clone();
}

export function snapMarks(piece: paper.Layer, outline: paper.Path, m: DartMarks): DartMarks {
  const legs: DartMarks["legs"] = [snapLeg(piece, outline, m.legs[0]), snapLeg(piece, outline, m.legs[1])];
  return { tip: snapTip(piece, outline, { tip: m.tip, legs }), legs };
}

/** The marks with one dragged to `pt`, snapped to what's drawn there. */
export function dragMark(piece: paper.Layer, outline: paper.Path, m: DartMarks, key: string, pt: paper.Point): DartMarks {
  if (key === "tip") return { ...m, tip: snapTip(piece, outline, { ...m, tip: pt }) };
  const leg = snapLeg(piece, outline, pt);
  return { ...m, legs: key === "leg0" ? [leg, m.legs[1]] : [m.legs[0], leg] };
}

/** Picks out the lines that'll be replaced, so a wrong one is noticed. */
export function drawReplacedLegs(group: paper.Group, piece: paper.Layer, outline: paper.Path, dart: FoundDart) {
  for (const line of legLines(piece, outline, dart)) {
    const copy = line.clone({ insert: false }) as paper.Path;
    Object.assign(copy, { strokeColor: GUIDE_BLUE, strokeWidth: 3, strokeScaling: false, opacity: 0.5, fillColor: null, data: { isHelper: true, isReplacedLeg: true } });
    group.addChild(copy);
  }
}

/**
 * The dart the marks make on the cutting line: a V in it when the tip's on it too. Null until both
 * legs are on the line and the tip's on the piece. `settled` marks were on it when they were saved, so
 * they go to the nearest place on it now (a step before this one can have changed the piece).
 */
export function dartFromMarks(outline: paper.Path, m: DartMarks, settled: boolean): FoundDart | null {
  const on = (p: paper.Point) => outline.getNearestPoint(p);
  if (!settled && m.legs.some((leg) => on(leg).getDistance(leg) > ON_LINE)) return null;
  const legs = m.legs.map(on);
  const isV = on(m.tip).getDistance(m.tip) <= ON_LINE;
  if (legs[0].getDistance(legs[1]) < NARROWEST || legs.some((leg) => leg.getDistance(m.tip) < NARROWEST)) return null;
  if (!isV && !outline.contains(m.tip)) return null;
  return { point: isV ? on(m.tip) : m.tip.clone(), legs: [legs[0], legs[1]], drawn: isV ? "outline" : "lines" };
}

/** How far a drawn leg can be from straight between its marks: this share of its length, but well short of the middle of the dart. */
const LEG_STRAYS = 0.05;
const OF_MOUTH = 0.2;
/** The most a drawn leg can turn from the line between its marks, in degrees. */
const LEG_TURNS = 25;

/**
 * The lines a dart's legs are drawn with, a little curved, dashed or off the marks as they may be:
 * down one leg, the other, or both. Not the cutting line, or one that only crosses a leg.
 */
export function legLines(piece: paper.Layer, outline: paper.Path, dart: FoundDart): paper.Path[] {
  if (dart.drawn === "outline") return [];
  const { tip, legs } = marksOf(dart);
  const mouth = legs[0].getDistance(legs[1]);
  const alongLeg = (a: paper.Point, b: paper.Point, leg: paper.Point) => {
    const strays = Math.max(2, Math.min(leg.getDistance(tip) * LEG_STRAYS, mouth * OF_MOUTH));
    if (!onLeg(a, tip, leg, strays) || !onLeg(b, tip, leg, strays)) return false;
    const turn = Math.abs(b.subtract(a).getDirectedAngle(leg.subtract(tip)));
    // Too short to tell which way it runs: a corner at the tip.
    return a.getDistance(b) < 4 || Math.min(turn, 180 - turn) <= LEG_TURNS;
  };
  // Curved by the app: known by their ends.
  const isOurs = (line: paper.Path) =>
    isCurvedLegs(line) && line.segments[1].point.getDistance(tip) < NARROWEST && legs.every((leg) => [line.firstSegment, line.lastSegment].some((end) => end.point.getDistance(leg) < NARROWEST));
  return linesOf(piece).filter(
    (line) =>
      line !== outline &&
      !line.closed &&
      line.length >= NARROWEST &&
      (isOurs(line) || line.curves.every((c) => legs.some((leg) => alongLeg(c.point1, c.point2, leg)))),
  );
}
