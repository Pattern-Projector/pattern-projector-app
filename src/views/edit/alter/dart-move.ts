/**
 * Moving a dart (The Fitting Book: armhole gaping, p. 117–121): part of the piece turns about the
 * apex, so a dart (or a wedge folded out of a seam) closes where it was and opens as a new dart
 * somewhere else on the cutting line.
 *
 * The source is a dart drawn on the piece, or, where there isn't one, a wedge of the amount at the
 * seam (gaping to take out, p. 118). The part of the piece between the source and the target turns:
 * the smaller part, or the other one with Swap side. The new dart's point is set back from the
 * apex (by cup size, p. 41), and the seam across it gets a cap, as when a dart is added. Where the
 * source closed, the seam is trued into one smooth curve.
 *
 * Only part of a drawn dart can be moved, as when one is split in two: the piece turns by that part
 * of its angle, and the rest stays where it was as a smaller dart, with its cap drawn again.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { MoveDartSettings } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { piecesOf, renderOriginalGhost, resetAlteredLayer } from "./utils";
import { pointAt, smoothAcross } from "./true-up";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN } from "./draw";
import { capPoint, dartsOn, joinOutline, layerNamed, onLeg, outlineOf, PX_PER_IN, toPoint, toXY, type FoundDart } from "./dart-geometry";

/** How far from a dart's legs the source can be picked to pick that dart. */
const PICK_REACH = 1.5 * PX_PER_IN;
/** Closer than this, the two ends of the closed source are one point. */
const MERGE = 0.25 * PX_PER_IN;
/** How near the target can be to the source, or the new dart's point to the seam. */
const CLEAR = 0.25 * PX_PER_IN;
/** How far either side of where the source closed the seam is smoothed. */
const SMOOTH_REACH = PX_PER_IN;
/** A turn in the cutting line sharper than this is a corner of the piece, not smoothed over. */
const CORNER_TURN = 30;

/** How far the new dart's point is set back from the apex for each cup size, in inches (p. 41). */
export const CUP_SET_BACK: Record<string, number> = { A: 0.75, B: 1, C: 1.25, D: 1.5, E: 1.75, "E+": 2 };

let source: paper.Point | null = null;
let apex: paper.Point | null = null;
let target: paper.Point | null = null;
/** The other part of the piece turns, not the smaller one. */
let swapped = false;
/** How far the new dart's point is from the apex, in inches. */
let setBack = CUP_SET_BACK.B;
let press: 0 | 1 = 0;
/** How much of the source dart's angle moves: 1 for the whole dart. */
let part = 1;
let found: FoundDart[] = [];
let made = false;
let last: MovePlan | null = null;
let problem: "apexOutside" | "targetOnSource" | "noWedge" | null = null;

/** What the move did: the turn, the new dart, and the part that turned (before it did). */
interface MovePlan {
  angle: number;
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  turned: paper.Path;
  source: FoundDart | null;
  /** The smaller dart left at the source when only part of it moved. */
  left: LeftDart | null;
}

/** What stays of the source dart: its legs (in the order the cutting line runs), its point, and its cap (none for a V). */
interface LeftDart {
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  cap: paper.Point | null;
}

/** The wedge's depth at the seam, in pattern units, when the source isn't a dart. */
function wedgePx(): number {
  return alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** The dart drawn where the source is, if there is one. */
function sourceDart(): FoundDart | null {
  if (!source) return null;
  const mid = (d: FoundDart) => toPoint(d.legs[0]).add(toPoint(d.legs[1])).divide(2);
  const near = found.filter((d) => mid(d).getDistance(source!) < PICK_REACH);
  return near.sort((a, b) => mid(a).getDistance(source!) - mid(b).getDistance(source!))[0] ?? null;
}

/**
 * Trues the seam where the source closed, between `ends` (one point, or the two sides of a step).
 * It stops short of the piece's corners and of `keep`, the new dart's legs.
 */
function smoothClosed(outline: paper.Path, ends: paper.Segment[], keep: paper.Segment[]) {
  const [a, b] = [ends[0].point, ends[ends.length - 1].point];
  const at = outline.getNearestLocation(a.add(b).divide(2)).offset;
  const len = outline.length;
  // Half the step is part of the stretch too.
  let reach = SMOOTH_REACH + a.getDistance(b) / 2;
  for (const seg of outline.segments) {
    if (ends.includes(seg)) continue;
    const before = seg.previous.curve.getTangentAtTime(1);
    if (!keep.includes(seg) && Math.abs(before.getDirectedAngle(seg.curve.getTangentAtTime(0))) < CORNER_TURN) continue;
    const d = Math.abs(seg.location.offset - at);
    reach = Math.min(reach, Math.min(d, len - d) - 1);
  }
  if (reach > a.getDistance(b) / 2) smoothAcross(outline, outline.getPointAt(at), reach);
}

/**
 * The smaller dart left where `dart` was, once one of its `legs` (in the order the cutting line
 * runs, on `outline` as it was) has turned by `angle` about the apex toward the other. Its point
 * turns half as far, so it stays in the middle (and stays put when it's the apex).
 */
function leftDart(outline: paper.Path, dart: FoundDart, legs: [paper.Point, paper.Point], turns: 0 | 1, angle: number): LeftDart {
  const origin = new Engine.paperScope!.Point(0, 0);
  const was = toPoint(dart.point);
  const tip = was.rotate(angle / 2, apex!);
  const now: [paper.Point, paper.Point] = [legs[0], legs[1]];
  now[turns] = legs[turns].rotate(angle, apex!);
  if (dart.drawn === "outline") return { legs: now, tip, cap: null };
  // The way the seam goes on past each leg.
  const len = outline.length;
  const beyond = (leg: paper.Point, by: number) => outline.getPointAt((outline.getNearestLocation(leg).offset + by + len) % len).subtract(leg);
  const away = [beyond(legs[0], -10), beyond(legs[1], 10)];
  // Pressed the way its cap was drawn for.
  const off = ([0, 1] as const).map((way) => {
    const cap = capPoint(was, legs, way, away[way]);
    return outline.getNearestPoint(cap).getDistance(cap);
  });
  const way = off[1] < off[0] - 0.01 ? 1 : 0;
  return { legs: now, tip, cap: capPoint(tip, now, way, way === turns ? away[way].rotate(angle, origin) : away[way]) };
}

/**
 * Turns part of `outline` (the piece as it was, changed in place) about the apex: the source closes
 * and a new dart opens at the target. Null, with `problem` set, if it can't be.
 */
function moveDart(outline: paper.Path): MovePlan | null {
  if (!source || !apex || !target) return null;
  if (!outline.contains(apex)) return (problem = "apexOutside"), null;
  const len = outline.length;
  const at = (o: number) => outline.getPointAt(((o % len) + len) % len);
  const offsetOf = (p: paper.Point) => outline.getNearestLocation(p).offset;
  const ahead = (from: number, to: number) => (((to - from) % len) + len) % len;

  // The source: its legs on the cutting line, and a point between them on the stretch that goes.
  const dart = sourceDart();
  let legs: [paper.Point, paper.Point];
  let through: paper.Point;
  if (dart) {
    legs = [toPoint(dart.legs[0]), toPoint(dart.legs[1])];
    if (dart.drawn === "outline") through = toPoint(dart.point);
    else {
      // Between its legs the short way round: the cap, or the seam straight across.
      const a = offsetOf(legs[0]);
      const b = offsetOf(legs[1]);
      through = ahead(a, b) <= len / 2 ? at(a + ahead(a, b) / 2) : at(b + ahead(b, a) / 2);
    }
  } else {
    const w = wedgePx();
    if (w <= 0) return (problem = "noWedge"), null;
    const o = offsetOf(source);
    legs = [at(o - w / 2), at(o + w / 2)];
    through = at(o);
  }
  // In the order the cutting line runs through the stretch that goes: legs[0], then it, then legs[1].
  let o0 = offsetOf(legs[0]);
  let o1 = offsetOf(legs[1]);
  if (ahead(o0, offsetOf(through)) > ahead(o0, o1)) {
    legs = [legs[1], legs[0]];
    [o0, o1] = [o1, o0];
  }
  const ot = offsetOf(target);
  const rest = ahead(o1, o0);
  if (ahead(o1, ot) < CLEAR || ahead(o1, ot) > rest - CLEAR) return (problem = "targetOnSource"), null;

  // The two parts either side of the target: P from the source's second leg to it, Q from it to the first.
  const turnsP = ahead(o1, ot) < rest - ahead(o1, ot) !== swapped;
  const whole = turnsP ? legs[1].subtract(apex).getDirectedAngle(legs[0].subtract(apex)) : legs[0].subtract(apex).getDirectedAngle(legs[1].subtract(apex));
  const angle = dart ? whole * part : whole;
  const left = dart && part < 1 ? leftDart(outline, dart, legs, turnsP ? 1 : 0, angle) : null;
  // The part that turns, as it was: the apex and its stretch of the cutting line.
  const from = turnsP ? o1 : ot;
  const span = turnsP ? ahead(o1, ot) : ahead(ot, o0);
  const steps = Math.max(2, Math.ceil(span / 8));
  const turned = new Engine.paperScope!.Path({
    segments: [apex, ...Array.from({ length: steps + 1 }, (_, i) => at(from + (span * i) / steps))],
    closed: true,
    insert: false,
  });

  const cut = outline.clone({ insert: false }) as paper.Path;
  const s0 = pointAt(cut, legs[0]);
  const s1 = pointAt(cut, legs[1]);
  const st = pointAt(cut, at(ot));
  if (!s0 || !s1 || !st) return null;
  const n = cut.segments.length;
  const run = (a: number, b: number) => {
    const out: paper.Segment[] = [];
    for (let i = a; ; i = (i + 1) % n) {
      out.push(cut.segments[i].clone());
      if (i === b) return out;
    }
  };
  const P = run(s1.index, st.index);
  const Q = run(st.index, s0.index);
  const origin = new Engine.paperScope!.Point(0, 0);
  for (const seg of turnsP ? P : Q) {
    seg.point = seg.point.rotate(angle, apex);
    seg.handleIn = seg.handleIn.rotate(angle, origin);
    seg.handleOut = seg.handleOut.rotate(angle, origin);
  }

  // The new dart, between P's end and Q's start: its point set back from the apex toward them.
  const tP = P[P.length - 1];
  const tQ = Q[0];
  const mid = tP.point.add(tQ.point).divide(2);
  const reach = mid.subtract(apex);
  const tip = apex.add(reach.normalize(Math.min(setBack * PX_PER_IN, Math.max(0, reach.length - CLEAR))));
  const awayP = tP.handleIn.length > 1e-6 ? tP.handleIn : P[P.length - 2].point.subtract(tP.point);
  const awayQ = tQ.handleOut.length > 1e-6 ? tQ.handleOut : Q[1].point.subtract(tQ.point);
  const cap = capPoint(tip, [tP.point, tQ.point], press, press === 0 ? awayP : awayQ);
  tP.handleOut = origin.clone();
  tQ.handleIn = origin.clone();

  // The source closed: Q's end meets P's start, one point when they're as good as together.
  const first = P[0];
  const lastQ = Q[Q.length - 1];
  const segments = [...P, new Engine.paperScope!.Segment(cap), ...Q];
  const merged = !left && first.point.getDistance(lastQ.point) < MERGE;
  if (left) {
    // Not closed: the smaller dart's cap goes between them, or its point where it's a V.
    first.handleIn = origin.clone();
    lastQ.handleOut = origin.clone();
    segments.push(new Engine.paperScope!.Segment(left.cap ?? left.tip));
  } else if (merged) {
    first.point = first.point.add(lastQ.point).divide(2);
    first.handleIn = lastQ.handleIn.clone();
    segments.pop();
  } else {
    // Straight across the step.
    first.handleIn = origin.clone();
    lastQ.handleOut = origin.clone();
  }
  outline.removeSegments();
  const added = outline.addSegments(segments);
  const newLegs: [paper.Point, paper.Point] = [tP.point.clone(), tQ.point.clone()];
  const kept = [added[P.length - 1], added[P.length + 1]];
  if (!left) smoothClosed(outline, merged ? [added[0]] : [added[0], added[added.length - 1]], kept);
  return { angle, legs: newLegs, tip, turned, source: dart, left };
}

/** Works the move out again from the piece as it was. */
export function refreshMove() {
  const { alteredLayer } = resetAlteredLayer();
  clearHelpers();
  made = false;
  last = null;
  problem = null;
  // The move turns a whole part of the piece, so a cutting line drawn as open lines is made one.
  const outline = alteredLayer ? joinOutline(alteredLayer) : null;
  if (alteredLayer && outline) {
    // What's on the part that turns, before the cutting line changes.
    const others: paper.Item[] = [];
    for (const child of alteredLayer.children) piecesOf(child, others);
    last = moveDart(outline);
    if (last && apex) {
      const was = last.source;
      for (const item of others) {
        if (item === outline) continue;
        const tip = was ? toPoint(was.point) : null;
        // The source's legs go: it's closed, or drawn again smaller.
        if (was && tip && item instanceof Engine.paperScope!.Path && !item.closed && item.segments.every((s) => onLeg(s.point, tip, toPoint(was.legs[0])) || onLeg(s.point, tip, toPoint(was.legs[1])))) item.remove();
        else if (last.turned.contains(item.bounds.center)) item.rotate(last.angle, apex);
      }
      // The new dart's legs, and those of what's left of the source (a V's are in the cutting line).
      for (const dart of [last, last.left?.cap ? last.left : null]) {
        if (!dart) continue;
        new Engine.paperScope!.Path({
          segments: [dart.legs[0], dart.tip, dart.legs[1]],
          strokeColor: outline.strokeColor,
          strokeWidth: outline.strokeWidth,
          strokeScaling: outline.strokeScaling,
          parent: alteredLayer,
          data: { isDartLegs: true },
        });
      }
      made = true;
    }
  }
  drawMoveGuides();
}

/** The guides: the piece as it was, the source, apex and target with lines from the apex, and why it can't be made. */
export function drawMoveGuides() {
  clearHelpers();
  if (!source || !apex || !target) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  if (made) renderOriginalGhost();
  for (const to of [source, target]) {
    const line = new scope.Path.Line({ from: apex, to, strokeColor: GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  }
  const out = (p: paper.Point) => (p.subtract(apex!).length > 1e-6 ? p.subtract(apex!).normalize(18) : new scope.Point(0, -14));
  addMark(group, source, "source", t(sourceDart() ? "Dart.source" : "Dart.wedge"), GUIDE_BLUE, out(source).add(new scope.Point(0, 3)));
  addMark(group, target, "target", t("Dart.target"), GUIDE_BLUE, out(target).add(new scope.Point(0, 3)));
  addMark(group, apex, "apex", t("Dart.apex"), problem === "apexOutside" ? GUIDE_WARN : GUIDE_BLUE, new scope.Point(0, 18));
  if (problem) addHaloText(group, apex.add(new scope.Point(0, 36 / zoom)), t(`Dart.${problem}`), 10, GUIDE_WARN);
  group.bringToFront();
}

/** Where a line from `from` going `dir` first meets `outline`. */
function rayHit(outline: paper.Path, from: paper.Point, dir: paper.Point): paper.Point | null {
  const ray = new Engine.paperScope!.Path.Line({ from, to: from.add(dir.normalize(100000)), insert: false });
  const hits = outline.getIntersections(ray).map((h) => h.point);
  return hits.sort((a, b) => a.getDistance(from) - b.getDistance(from))[0] ?? null;
}

/** Starts it: from saved settings, or on the dart drawn on the piece (else a wedge at the top), with the target square to it from the apex. */
export function startMove(saved?: MoveDartSettings) {
  const original = layerNamed(alterState.originalLayerName);
  const outline = original ? outlineOf(original) : null;
  found = original ? dartsOn(original) : [];
  if (saved) {
    source = toPoint(saved.source);
    apex = toPoint(saved.apex);
    target = toPoint(saved.target);
    swapped = !!saved.swapSide;
    setBack = saved.setBack;
    press = saved.press;
    part = saved.part ?? 1;
    alterState.spreadAmount = saved.wedge;
    alterState.spreadUnit = saved.unit;
  } else {
    swapped = false;
    setBack = CUP_SET_BACK.B;
    press = 0;
    part = 1;
    alterState.spreadAmount = 0;
    alterState.spreadDirection = "add";
    source = apex = target = null;
    if (outline) {
      const first = found[0];
      source = first ? toPoint(first.legs[0]).add(toPoint(first.legs[1])).divide(2) : outline.getNearestPoint(outline.bounds.topCenter);
      apex = first ? toPoint(first.point) : outline.bounds.center;
      const along = source.subtract(apex);
      target = rayHit(outline, apex, along.rotate(90, new Engine.paperScope!.Point(0, 0))) ?? rayHit(outline, apex, along.rotate(-90, new Engine.paperScope!.Point(0, 0)));
    }
  }
  refreshMove();
}

export function moveSettings(): MoveDartSettings | null {
  if (!source || !apex || !target) return null;
  return {
    kind: "move",
    source: toXY(source),
    apex: toXY(apex),
    target: toXY(target),
    wedge: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    setBack,
    press,
    ...(part < 1 ? { part } : {}),
    ...(swapped ? { swapSide: true } : {}),
  };
}

export const moveMade = () => made;

export function resetMove() {
  source = apex = target = null;
  swapped = false;
  setBack = CUP_SET_BACK.B;
  press = 0;
  part = 1;
  found = [];
  made = false;
  last = null;
  problem = null;
}

export const moveHandles = () =>
  source && apex && target
    ? [
        { key: "source", point: source },
        { key: "apex", point: apex },
        { key: "target", point: target },
      ]
    : [];

/** The source and target slide along the cutting line (the source onto a dart drawn near it); the apex goes anywhere. */
export function moveMoveHandle(key: string, pt: paper.Point) {
  const original = layerNamed(alterState.originalLayerName);
  const outline = original ? outlineOf(original) : null;
  if (key === "apex") apex = pt;
  else if (outline && key === "target") target = outline.getNearestPoint(pt);
  else if (outline && key === "source") {
    source = outline.getNearestPoint(pt);
    const dart = sourceDart();
    if (dart) source = toPoint(dart.legs[0]).add(toPoint(dart.legs[1])).divide(2);
  }
  refreshMove();
}

/** Whether the source is a dart drawn on the piece (else it's a wedge of the amount). */
export const moveSourceIsDart = () => !!sourceDart();
export const movePress = () => press;
export function pressMoveOtherWay() {
  press = press === 0 ? 1 : 0;
  refreshMove();
}
export const moveSwapped = () => swapped;
export function swapMoveSide() {
  swapped = !swapped;
  refreshMove();
}
/** How much of the source dart moves, from 0 to 1 (the whole dart). */
export const movePart = () => part;
export function setMovePart(fraction: number) {
  part = fraction;
  refreshMove();
}
export const moveSetBack = () => setBack;
export function setMoveSetBack(inches: number) {
  setBack = inches;
  refreshMove();
}
