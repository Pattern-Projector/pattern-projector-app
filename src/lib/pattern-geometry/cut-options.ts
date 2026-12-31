/**
 * The other places a piece can be cut: lines printed inside its outline that run from one place on
 * it to another, like a higher leg, a second waist or a shorts line on pants. Each cuts part of the
 * piece off. Works on one size's outline.
 */
import { lineOf, pointOn, positionOn, stretchOf, type Line } from "./along";
import { findDarts } from "./darts";
import { DEFAULT_LOOP_OPTIONS, endDirection, nearestOnPolyline, type OutlineRun } from "./loops";
import { bboxesOverlap, bboxOf, pointInPolygon, pointToSegment, polygonArea, polylineLength, samplePolyline } from "./polygon";
import type { Point2D, Stroke } from "./types";

/** A line a piece can be cut on. */
export interface CutOption {
  /** From `from` to `to`, its ends right on the outline. */
  points: Point2D[];
  /** The lines it's drawn with. */
  strokeIds: string[];
  /** Drawn like the outline. A line drawn another way is less surely one to cut on: a fold line, say. */
  asOutline: boolean;
  /** What's cut off is the outline from here on to `to` (how far along it each is; `to` is the larger, and can be past the start again). */
  from: number;
  to: number;
  /** How much of the piece is cut off, as a share of its area. */
  share: number;
}

interface CutOptionSettings {
  /** Pattern units to the inch: 96 in the edit view, 72 for the corpus readers. */
  unitsPerInch: number;
  /** Lines that aren't choices: the grainline, or a printed lengthen or shorten line. */
  skip?: ReadonlySet<string>;
}

// Distances are in inches.
/** A line this near the outline is on it. */
const ON_OUTLINE = 0.055;
/** ...and this near, touching it. */
const TOUCHING = 0.005;
/** An end can stop this far short of the outline. */
const END_REACH = 0.125;
/** A line can run on this far past the outline: one drawn once for every size does on the smaller ones. Further, it's a grid, or a page's edge. */
const MOST_PAST = 3;
/** Lines that carry on from each other, with gaps up to this, are one line as far as running on goes (a grid drawn page by page). */
const GRID_GAP = 1.5;
/** A line drawn like the outline can stop this far short of it, if it's headed there. */
const SHORT_OF = 0.85;
/** Ends of two lines this close meet. */
const MEET = 0.055;
/** A line drawn as separate dashes can have gaps between them up to as long as an outline can. */
const DASH_GAP = DEFAULT_LOOP_OPTIONS.gapTolerance / 72;
/** The outline is looked for this near a point. Further off is only "away from it". */
const LOOK = 0.3;
/** A line that never gets this far from the outline follows it (a hem, a line drawn twice). */
const LEAST_DEPTH = 0.25;
/** A line is looked at in steps this long. */
const STEP = 0.05;
/** A line goes on into the next where it turns no more than this, in degrees. Sharper is a dart's point, or the corner of a page or a fold bracket. */
const MOST_TURN = 60;
/** The least of a piece a line can cut off, as a share of it. Less is a notch or a corner's mark. */
const LEAST_SHARE = 0.01;
/** An edge this much longer than straight across between its ends isn't straight. */
const STRAIGHT = 1.002;
/** Up to this share of the piece, it's plain that the smaller part is what's cut off. */
const PLAIN_SHARE = 1 / 3;

const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

/** The outline, with a quick way to the place on it nearest a point, or null when that's further off than `LOOK`. */
interface Outline extends Line {
  near(p: Point2D): { at: number; distance: number } | null;
}

function outlineOf(points: readonly Point2D[], inch: number): Outline {
  const line = lineOf([...points], true);
  const cell = LOOK * inch;
  const sides = new Map<string, Set<number>>();
  points.forEach((a, i) => {
    for (const p of inSteps([a, points[(i + 1) % points.length]], cell / 2)) {
      const [cx, cy] = [Math.floor(p.x / cell), Math.floor(p.y / cell)];
      for (let x = cx - 1; x <= cx + 1; x++) {
        for (let y = cy - 1; y <= cy + 1; y++) {
          const key = `${x},${y}`;
          (sides.get(key) ?? sides.set(key, new Set()).get(key)!).add(i);
        }
      }
    }
  });
  const near = (p: Point2D) => {
    let best: { at: number; distSq: number } | null = null;
    for (const i of sides.get(`${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`) ?? []) {
      const { distSq, t } = pointToSegment(p, points[i], points[(i + 1) % points.length]);
      if (!best || distSq < best.distSq) best = { at: line.at[i] + (line.at[i + 1] - line.at[i]) * t, distSq };
    }
    return best && best.distSq <= cell * cell ? { at: best.at, distance: Math.sqrt(best.distSq) } : null;
  };
  return { ...line, near };
}

/** A stretch of a drawn line inside the outline, and whether each end is on it. */
interface Inside {
  points: Point2D[];
  strokeIds: string[];
  styleKey: string;
  startsOn: boolean;
  endsOn: boolean;
}

/** The lines less any drawn again exactly the same: some patterns draw each one many times over. */
function withoutCopies(strokes: readonly Stroke[]): Stroke[] {
  const seen = new Set<string>();
  return strokes.filter((s) => {
    const key = `${s.styleKey} ${s.polylines.map((l) => [l.points.length, ...[0, l.points.length >> 1, l.points.length - 1].map((i) => `${l.points[i]?.x.toFixed(2)},${l.points[i]?.y.toFixed(2)}`)].join(" ")).join(" ")}`;
    return !seen.has(key) && !!seen.add(key);
  });
}

/** A run of points with more added, none further than `step` from the next. */
function inSteps(points: readonly Point2D[], step: number): Point2D[] {
  const out = points.slice(0, 1);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const n = Math.ceil(dist(a, b) / step);
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

/** A run of points without those on a straight line between their neighbours. */
function withoutSteps(points: readonly Point2D[], within: number): Point2D[] {
  const out: Point2D[] = [];
  points.forEach((p, i) => {
    const next = points[i + 1];
    if (out.length > 0 && next && pointToSegment(p, out[out.length - 1], next).distSq <= within * within) return;
    out.push(p);
  });
  return out;
}

/**
 * Where a line that has come near the outline ends, going one way from step `i`: where it touches it, or
 * its own end. Lines can run close beside the outline for a long way before they do. One that goes
 * off again without touching ends where it's nearest.
 */
function endOnOutline(steps: readonly Point2D[], off: readonly number[], i: number, way: 1 | -1, outline: Outline, inch: number): number {
  let nearest = i;
  for (let k = i + way; k >= 0 && k < steps.length; k += way) {
    if (off[k] > ON_OUTLINE * inch) return nearest;
    if (off[k] <= TOUCHING * inch) return k;
    // Gone across it.
    if (!pointInPolygon(steps[k], outline.points)) return k - way;
    if (off[k] < off[nearest]) nearest = k;
  }
  return way > 0 ? steps.length - 1 : 0;
}

/** The parts of a line that are inside the outline and away from it, each carried on to where it ends on the outline. */
function insideParts(points: readonly Point2D[], stroke: Stroke, outline: Outline, inch: number): Inside[] {
  const steps = inSteps(points, STEP * inch);
  const off = steps.map((p) => outline.near(p)?.distance ?? Infinity);
  const isOff = (i: number) => off[i] > ON_OUTLINE * inch;
  /** Whether the line goes on far outside from step `i`, going one way. */
  const runsOn = (i: number, way: 1 | -1) => {
    let k = i + way;
    while (k >= 0 && k < steps.length && !isOff(k)) k += way;
    const far = k + way * Math.round(MOST_PAST / STEP);
    return far >= 0 && far < steps.length && !pointInPolygon(steps[k], outline.points);
  };
  const parts: Inside[] = [];
  for (let i = 0; i < steps.length; i++) {
    if (!isOff(i)) continue;
    let end = i;
    while (end + 1 < steps.length && isOff(end + 1)) end++;
    if (pointInPolygon(steps[(i + end) >> 1], outline.points)) {
      const first = endOnOutline(steps, off, i, -1, outline, inch);
      const last = endOnOutline(steps, off, end, 1, outline, inch);
      const reach = END_REACH * inch;
      if (!runsOn(first, -1) && !runsOn(last, 1)) {
        parts.push({ points: steps.slice(first, last + 1), strokeIds: [stroke.id], styleKey: stroke.styleKey, startsOn: off[first] <= reach, endsOn: off[last] <= reach });
      }
    }
    i = end;
  }
  return parts;
}

/** How much a line turns (degrees) going on from its end into another's start. */
function turnInto(line: readonly Point2D[], next: readonly Point2D[], inch: number): number {
  const out = endDirection(line, false, MEET * inch * 2);
  const back = endDirection(next, true, MEET * inch * 2);
  return (Math.acos(Math.max(-1, Math.min(1, -(out.x * back.x + out.y * back.y)))) * 180) / Math.PI;
}

/**
 * Whether a line goes on from its end into another's start, with a gap of up to `gap` inches between them.
 * Over more than a hair, the other has to be ahead: neither end turns sharply to go across the gap.
 */
function goesInto(line: readonly Point2D[], next: readonly Point2D[], gap: number, inch: number): boolean {
  const [end, start] = [line[line.length - 1], next[0]];
  const away = dist(end, start);
  if (away > gap * inch || turnInto(line, next, inch) > MOST_TURN) return false;
  if (away <= MEET * inch) return true;
  const over = [end, start];
  return turnInto(line, over, inch) <= MOST_TURN && turnInto(over, next, inch) <= MOST_TURN;
}

const reversed = (p: Inside): Inside => ({ ...p, points: [...p.points].reverse(), startsOn: p.endsOn, endsOn: p.startsOn });

/** Carries the ends that stop short of the outline on to it, straight ahead, where no other line goes on from them (over a gap of up to `gap` inches). */
function carriedOn(parts: readonly Inside[], outline: Outline, inch: number, gap: number): Inside[] {
  // A last bit so short that both its ends count as on the outline isn't one to go on into.
  const eachWay = parts.flatMap((p) => [p, reversed(p)]).filter((p) => !p.startsOn).map((p) => p.points);
  const atEnd = (part: Inside): Inside => {
    if (part.endsOn) return part;
    const end = part.points[part.points.length - 1];
    const way = endDirection(part.points, false, MEET * inch * 2);
    for (let d = STEP; d <= SHORT_OF; d += STEP) {
      const p = { x: end.x + way.x * d * inch, y: end.y + way.y * d * inch };
      if ((outline.near(p)?.distance ?? Infinity) > STEP * inch) continue;
      const goesOn = eachWay.some((other) => goesInto(part.points, other, gap, inch));
      return goesOn ? part : { ...part, points: [...part.points, p], endsOn: true };
    }
    return part;
  };
  return parts.map((p) => reversed(atEnd(reversed(atEnd(p)))));
}

/** Whether a line goes on past either end, far outside the piece, in other lines drawn the same way. `sides` are all the straight bits of those. */
function isInGrid(line: Inside, sides: readonly [Point2D, Point2D][], inch: number): boolean {
  return [true, false].some((atStart) => {
    const end = atStart ? line.points[0] : line.points[line.points.length - 1];
    const way = endDirection(line.points, atStart, MEET * inch * 2);
    // Each straight bit in line with this end, as how far on from it it starts and stops.
    const on = sides
      .filter((side) => side.every((p) => Math.abs((p.x - end.x) * way.y - (p.y - end.y) * way.x) <= MEET * inch))
      .map((side) => side.map((p) => (p.x - end.x) * way.x + (p.y - end.y) * way.y).sort((a, b) => a - b))
      .sort((a, b) => a[0] - b[0]);
    let reach = 0;
    for (const [from, to] of on) if (from <= reach + GRID_GAP * inch) reach = Math.max(reach, to);
    return reach > MOST_PAST * inch;
  });
}

/**
 * The lines that go in from the outline and come back to it, each followed from its first part on
 * through whichever goes on from there turning least, or across gaps (`gap`, in inches) the nearest.
 * Ends on the outline are never joined: the choices for one edge often meet there.
 */
function linesAcross(parts: readonly Inside[], inch: number, gap: number): Inside[] {
  const cell = gap * inch;
  const cellOf = (p: Point2D) => [Math.floor(p.x / cell), Math.floor(p.y / cell)];
  // The parts by where they start, each way round.
  const starts = new Map<string, { id: number; part: Inside }[]>();
  parts.forEach((p, id) => {
    for (const part of [p, reversed(p)]) {
      if (part.startsOn) continue;
      const key = cellOf(part.points[0]).join();
      (starts.get(key) ?? starts.set(key, []).get(key)!).push({ id, part });
    }
  });
  const onFrom = (points: readonly Point2D[], styleKey: string, used: ReadonlySet<number>) => {
    const end = points[points.length - 1];
    const [cx, cy] = cellOf(end);
    let best: { id: number; part: Inside; by: number } | null = null;
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const { id, part } of starts.get(`${x},${y}`) ?? []) {
          if (used.has(id) || part.styleKey !== styleKey || !goesInto(points, part.points, gap, inch)) continue;
          const by = gap > MEET ? dist(end, part.points[0]) : turnInto(points, part.points, inch);
          if (!best || by < best.by) best = { id, part, by };
        }
      }
    }
    return best;
  };
  /** The dash after one, over a gap, when it's also the nearest one back from there. Where lines cross or run close, it often isn't. */
  const nextDash = (id: number, dash: Inside, used: ReadonlySet<number>) => {
    // Which way a dash goes is its own: with those before it, a short one round a corner would seem to go their way.
    const next = onFrom(dash.points, dash.styleKey, used);
    return next && onFrom(reversed(next.part).points, dash.styleKey, new Set([next.id]))?.id === id ? next : null;
  };
  const found: Inside[] = [];
  parts.forEach((p, id) => {
    if (p.startsOn && p.endsOn) return void found.push(p);
    if (!p.startsOn && !p.endsOn) return;
    let line = p.startsOn ? p : reversed(p);
    let last = { id, part: line };
    const used = new Set([id]);
    while (!line.endsOn) {
      const next = gap > MEET ? nextDash(last.id, last.part, used) : onFrom(line.points, line.styleKey, used);
      if (!next) return;
      used.add(next.id);
      last = next;
      line = { ...line, points: [...line.points, ...next.part.points], strokeIds: [...new Set([...line.strokeIds, ...next.part.strokeIds])], endsOn: next.part.endsOn };
    }
    found.push(line);
  });
  return found;
}

/** Whether every point of a run is on another. */
function isAlong(points: readonly Point2D[], other: readonly Point2D[], within: number): boolean {
  const line = lineOf([...other], false);
  return samplePolyline(points, 24).every((p) => positionOn(line, p).distance <= within);
}

/**
 * The lines across, from those drawn like the outline (`own`) and any others. An end that stops short is carried
 * straight on, which goes wrong where a line is drawn in dashes and turns a corner. So those are joined dash by
 * dash as well, and that's what is taken when it has all of a line found the first way, and more.
 */
function allAcross(own: readonly Inside[], others: readonly Inside[], outline: Outline, inch: number): Inside[] {
  const straightOn = linesAcross([...carriedOn(own, outline, inch, MEET), ...others], inch, MEET);
  // The lines with no dash ahead of either end are whole already.
  const whole = new Set(linesAcross([...carriedOn(own, outline, inch, DASH_GAP), ...others], inch, MEET).flatMap((l) => l.strokeIds));
  const rest = own.filter((p) => !p.strokeIds.some((id) => whole.has(id)));
  const dashed = linesAcross(carriedOn(rest, outline, inch, DASH_GAP), inch, DASH_GAP).filter((d) => d.strokeIds.length > 1);
  const hasAll = (d: Inside, l: Inside) => l.strokeIds.every((id) => d.strokeIds.includes(id));
  const added = dashed.filter((d) =>
    straightOn.every((l) => hasAll(d, l) || !(l.strokeIds.some((id) => d.strokeIds.includes(id)) || isAlong(d.points, l.points, END_REACH * inch))),
  );
  return [...straightOn.filter((l) => !added.some((d) => hasAll(d, l))), ...added];
}

/** Drops the lines drawn over another one. */
function drawnOnce<T extends { points: Point2D[] }>(lines: readonly T[], within: number): T[] {
  const kept: T[] = [];
  for (const l of [...lines].sort((a, b) => polylineLength(b.points) - polylineLength(a.points))) {
    if (!kept.some((k) => isAlong(l.points, k.points, within))) kept.push(l);
  }
  return kept;
}

/** The part of the piece a line cuts off. */
export function cutOffPart({ from, to, points }: Pick<CutOption, "from" | "to" | "points">, outline: readonly Point2D[]): Point2D[] {
  return [...stretchOf(lineOf([...outline], true), from, to).points, ...[...points].reverse()];
}

/** The other way to cut on a line: what was kept is cut off, and what was cut off is kept. */
export function otherSide(option: CutOption, outline: readonly Point2D[]): CutOption {
  const { total } = lineOf([...outline], true);
  const to = option.from + total;
  const back = option.to >= total ? total : 0;
  return { ...option, points: [...option.points].reverse(), from: option.to - back, to: to - back, share: 1 - option.share };
}

/** Whether all of what `a` cuts off is cut off by `b` too. */
function isWithin(a: CutOption, b: CutOption, total: number, slack: number): boolean {
  return [-total, 0, total].some((k) => a.from + k >= b.from - slack && a.to + k <= b.to + slack);
}

/** Whether two lines both cut off some of the same part. */
function overlaps(a: CutOption, b: CutOption, total: number, slack: number): boolean {
  return [-total, 0, total].some((k) => Math.min(a.to + k, b.to) - Math.max(a.from + k, b.from) > slack);
}

/**
 * Which part each line cuts off to begin with. The smaller part, where that's plain. A line near the
 * middle goes the same way as the nearest line that is plain, so shorts cut off the leg as capris do.
 */
function settleSides(options: readonly CutOption[], outline: readonly Point2D[], slack: number): CutOption[] {
  const { total } = lineOf([...outline], true);
  const smaller = options.map((o) => (o.share > 0.5 ? otherSide(o, outline) : o));
  const plain = smaller.filter((o) => o.share <= PLAIN_SHARE);
  return smaller.map((o) => {
    if (o.share <= PLAIN_SHARE) return o;
    let best = { option: o, between: PLAIN_SHARE };
    for (const side of [o, otherSide(o, outline)]) {
      for (const p of plain) {
        const between = side.share - p.share;
        if (isWithin(p, side, total, slack) && between < best.between) best = { option: side, between };
      }
    }
    return best.option;
  });
}

/**
 * The lines a piece can be cut on, besides its outline: with both ends on it, and going inside it
 * between them. Darts, lines that follow the outline and lines that stop inside aren't. `strokes`
 * are the lines of the outline's size, and those every size shares: another size's outline would
 * be taken for one. `styleKeys` are what the outline is drawn in.
 */
export function findCutOptions(strokes: readonly Stroke[], outline: readonly Point2D[], styleKeys: readonly string[], settings: CutOptionSettings): CutOption[] {
  const { unitsPerInch: inch, skip } = settings;
  const area = polygonArea(outline);
  if (area === 0) return [];
  const round = outlineOf(outline, inch);
  const box = bboxOf(outline);
  const drawn = withoutCopies(strokes.filter((s) => !skip?.has(s.id)));
  const found = drawn
    .flatMap((s) =>
      s.polylines
        .filter((l) => !l.closed && l.points.length > 1 && bboxesOverlap(bboxOf(l.points), box))
        .flatMap((l) => insideParts(l.points, s, round, inch)),
    );
  const own = found.filter((p) => styleKeys.includes(p.styleKey));
  const others = found.filter((p) => !own.includes(p));
  const sidesOf = new Map<string, [Point2D, Point2D][]>();
  const sidesIn = (style: string) => {
    let sides = sidesOf.get(style);
    if (!sides) {
      sides = drawn.filter((s) => s.styleKey === style).flatMap((s) => s.polylines.flatMap((l) => l.points.slice(1).map((b, i): [Point2D, Point2D] => [l.points[i], b])));
      sidesOf.set(style, sides);
    }
    return sides;
  };
  const options: CutOption[] = [];
  const lines = allAcross(own, others, round, inch)
    .filter((l) => l.points.some((p) => (round.near(p)?.distance ?? Infinity) >= LEAST_DEPTH * inch))
    .map((l) => ({ ...l, points: withoutSteps(l.points, 0.0005 * inch) }));
  for (const line of drawnOnce(lines, (MEET * inch) / 4)) {
    if (findDarts([{ points: line.points, closed: false }], { unitsPerInch: inch }).length > 0) continue;
    if (isInGrid(line, sidesIn(line.styleKey), inch)) continue;
    const from = positionOn(round, line.points[0]).at;
    let to = positionOn(round, line.points[line.points.length - 1]).at;
    if (to < from) to += round.total;
    const points = [pointOn(round, from), ...line.points, pointOn(round, to)];
    // Both ends on one straight edge: a fold bracket, not a cut.
    if (Math.min(to - from, round.total - (to - from)) <= STRAIGHT * dist(points[0], points[points.length - 1])) continue;
    const share = polygonArea(cutOffPart({ from, to, points }, outline)) / area;
    if (Math.min(share, 1 - share) < LEAST_SHARE) continue;
    options.push({ points, strokeIds: line.strokeIds, asOutline: styleKeys.includes(line.styleKey), from, to, share });
  }
  return settleSides(options, outline, END_REACH * inch);
}

/** The lines that are choices for the same edge (they cut off some of the same part), in groups, by their place in `options`. */
export function groupCutOptions(options: readonly CutOption[], outline: readonly Point2D[], unitsPerInch: number): number[][] {
  const { total } = lineOf([...outline], true);
  let groups: number[][] = [];
  options.forEach((o, i) => {
    const same = groups.filter((g) => g.some((j) => overlaps(o, options[j], total, END_REACH * unitsPerInch)));
    groups = [...groups.filter((g) => !same.includes(g)), [...same.flat(), i]];
  });
  return groups;
}

/** The outline left when a piece is cut on these lines: at most one from each group. */
export function trimOutline(outline: readonly Point2D[], chosen: readonly CutOption[]): Point2D[] {
  if (chosen.length === 0) return [...outline];
  const round = lineOf([...outline], true);
  const cuts = [...chosen].sort((a, b) => a.from - b.from);
  return cuts.flatMap((cut, i) => {
    const next = i + 1 < cuts.length ? cuts[i + 1].from : cuts[0].from + round.total;
    // Two lines can end at one corner, a hair past each other.
    const kept = next > cut.to ? stretchOf(round, cut.to, next).points : [];
    return [...cut.points, ...kept].filter((p, k, all) => k === 0 || dist(p, all[k - 1]) > 1e-6);
  }).filter((p, k, all) => dist(p, all[(k + all.length - 1) % all.length]) > 1e-6);
}

/** How near a side of an outline is to the line it's drawn with. */
const DRAWN_WITHIN = 0.005;

/** Which of `strokes` each stretch of a closed outline is drawn with, in order round it. One drawn with none of them is a gap. */
export function runsAlong(outline: readonly Point2D[], strokes: readonly Stroke[], unitsPerInch: number): OutlineRun[] {
  const within = (DRAWN_WITHIN * unitsPerInch) ** 2;
  const runs: OutlineRun[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const places = [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b];
    const isOn = (s: Stroke) => s.polylines.some((l) => places.every((p) => nearestOnPolyline(p, l.closed ? [...l.points, l.points[0]] : l.points).distSq <= within));
    const last = runs[runs.length - 1];
    // Where two lines are drawn over each other, it stays on the one it was on.
    const on = strokes.find((s) => s.id === last?.strokeId && isOn(s)) ?? strokes.find(isOn);
    if (last && last.strokeId === (on?.id ?? null)) last.points.push(b);
    else runs.push({ strokeId: on?.id ?? null, points: [a, b] });
  });
  // The outline can start partway along a line.
  const [first, last] = [runs[0], runs[runs.length - 1]];
  if (runs.length > 1 && first.strokeId === last.strokeId) {
    first.points.unshift(...last.points.slice(0, -1));
    runs.pop();
  }
  return runs;
}
