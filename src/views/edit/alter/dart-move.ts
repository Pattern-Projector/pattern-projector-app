/**
 * Moving a dart (The Fitting Book: armhole gaping, p. 117–121): part of the piece turns about the
 * apex, so a dart (or a wedge folded out of a seam) closes where it was and opens as a new dart
 * somewhere else on the cutting line.
 *
 * The source is a dart on the pattern, where its marks are (dart-marker.ts), or a wedge of the amount
 * at the seam (gaping to take out, p. 118). The part of the piece between the source and the target turns:
 * the smaller part. The new dart's point is set back from the
 * apex (by cup size, p. 41), and the seam across it gets a cap, as when a dart is added. Where the
 * source closed, the seam is trued into one smooth curve.
 *
 * Only part of a drawn dart can be moved, as when one is split in two: the piece turns by that part
 * of its angle, and the rest stays where it was as a smaller dart, with its cap drawn again. It
 * starts with none of it moved: then there's no new dart.
 *
 * Change a dart uses the same marks and apex, to set how far the dart's own point is from the apex, which makes
 * it longer or shorter. The wedge isn't offered any more, as adding a dart and then moving it does the same: it's for steps saved with one.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { MoveDartSettings } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { formatFractionOrDecimal, piecesOf, renderOriginalGhost } from "./utils";
import { pointAt, replaceStretch, trueSeam } from "./true-up";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN, sayNoCuttingLine } from "./draw";
import { dartsOn, freshCopy, joinOutline, layerNamed, originalOutline, outlineOf, PX_PER_IN, rayHit, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { dartNear, legLines, mouthOf } from "./dart-marks";
import { contouredCap, drawLegs, fitCurve, legSegments, sameCurve, STRAIGHT_LEGS, type LegCurve } from "./dart-contour";
import { DartMarker } from "./dart-marker";

/** Closer than this, the two ends of the closed source are one point. */
const MERGE = 0.25 * PX_PER_IN;
/** How near the target can be to the source, or the new dart's point to the seam. */
const CLEAR = 0.25 * PX_PER_IN;

/** How far the new dart's point is set back from the apex for each cup size, in inches (p. 41). */
export const CUP_SET_BACK: Record<string, number> = { A: 0.75, B: 1, C: 1.25, D: 1.5, E: 1.75, "E+": 2 };

/** The source is a dart on the pattern, not a wedge. */
let onPattern = false;
/** Where that dart is. */
const marker = new DartMarker();
/** The middle of the source on the seam: the wedge's, or the dart's. */
let source: paper.Point | null = null;
let apex: paper.Point | null = null;
let target: paper.Point | null = null;
/** Whether the apex and target have been put somewhere. Until then, they go by the source dart. */
let apexPlaced = false;
let targetPlaced = false;
/** The other part of the piece turns, not the smaller one: only from a step saved that way. */
let swapped = false;
/** How far the new dart's point is from the apex, in inches. */
let setBack = CUP_SET_BACK.B;
/** The set-back's been chosen, so it's for the dart on the pattern too: until then, that one's point stays where it is. */
let setsOwnPoint = false;
/** What the tool that's open can do to a dart: move it, and set how far its own point is from the apex. */
let canMove = true;
let canSetLength = true;
let press: 0 | 1 = 0;
/** How much of the source dart's angle moves: 0 for none of it, 1 for the whole dart. */
let part = 0;
let found: FoundDart[] = [];
let made = false;
let problem: "apexOutside" | "targetOnSource" | "noWedge" | null = null;
/** Works it out again when something's set: a wedge by itself, or a dart on the pattern (dart-change.ts), which can be made deeper first. */
let rework: () => void = refreshMove;

/** What the move did. */
interface MovePlan {
  /** The part that turned (before it did), and how far. Null when none of the dart moved. */
  turn: { part: paper.Path; angle: number } | null;
  /** The new dart. Null when none of the dart moved. */
  opened: { legs: [paper.Point, paper.Point]; tip: paper.Point; curve: LegCurve } | null;
  /** The dart left at the source: smaller when part of it moved, or with its point somewhere else. */
  left: LeftDart | null;
}

/** What stays of the source dart: its legs (in the order the cutting line runs), its point, and its cap (none for a V). */
interface LeftDart {
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  cap: paper.Point | null;
  curve: LegCurve;
}

/** How curved legs are (dart-contour.ts): the dart's as it's drawn, what's left of it, and the new dart's. */
interface LegCurves {
  drawn: LegCurve;
  own: LegCurve;
  opened: LegCurve;
}

/** The wedge's depth at the seam, in pattern units, when the source isn't a dart. */
function wedgePx(): number {
  return alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** The darts found on the piece besides `dart`, the one marked. */
export const otherDarts = (dart: FoundDart) => marker.others(found, dart);

/** The piece to mark a dart on, while a dart is the source. */
function pieceToMark() {
  const piece = onPattern ? layerNamed(alterState.originalLayerName) : null;
  const outline = piece && outlineOf(piece);
  return outline ? { piece, outline } : null;
}

/** Where the new dart starts: square to the source from the apex. */
function squareToSource(outline: paper.Path): paper.Point | null {
  const along = source!.subtract(apex!);
  const origin = new Engine.paperScope!.Point(0, 0);
  return rayHit(outline, apex!, along.rotate(90, origin)) ?? rayHit(outline, apex!, along.rotate(-90, origin));
}

/** Whether a new dart opens at the target: not while none of the dart on the pattern moves. */
export const opensNew = () => !onPattern || part > 0;

/** Whether the dart on the pattern has anything done to it here: some of it moved, or its point. */
export const movesDart = () => opensNew() || setsOwnPoint;

/** The point of a dart whose legs' middle is at `mid`: set back from the apex toward it, but not as far as the seam. */
function setBackPoint(mid: paper.Point): paper.Point {
  const reach = mid.subtract(apex!);
  return apex!.add(reach.normalize(Math.min(setBack * PX_PER_IN, Math.max(0, reach.length - CLEAR))));
}

/** Puts the source on the dart marked, and the apex and target by it if they haven't been moved. The dart, or null if it's not marked yet. */
export function followMarks(outline: paper.Path): FoundDart | null {
  const dart = marker.dart(outline);
  source = dart && mouthOf(dart);
  if (!dart || !source) return null;
  if (!apexPlaced) {
    const tip = toPoint(dart.point);
    // A V's point is on the cutting line: the apex goes just inside it.
    apex = dart.drawn === "outline" ? tip.add(tip.subtract(source).normalize(1)) : tip;
  }
  if (!targetPlaced) target = squareToSource(outline);
  return dart;
}

/** The way the seam on `outline` goes on past each leg of a dart, its `legs` in the order the cutting line runs. */
function seamsAway(outline: paper.Path, legs: [paper.Point, paper.Point]): [paper.Point, paper.Point] {
  const len = outline.length;
  const beyond = (leg: paper.Point, by: number) => outline.getPointAt((outline.getNearestLocation(leg).offset + by + len) % len).subtract(leg);
  return [beyond(legs[0], -10), beyond(legs[1], 10)];
}

/** Which leg a dart's drawn pressed toward: the one its cap was drawn for. `legs` are in the order the cutting line runs. */
function pressDrawn(outline: paper.Path, tip: paper.Point, legs: [paper.Point, paper.Point], curve: LegCurve): 0 | 1 {
  const away = seamsAway(outline, legs);
  const off = ([0, 1] as const).map((way) => {
    const cap = contouredCap(tip, legs, way, away[way], curve);
    return outline.getNearestPoint(cap).getDistance(cap);
  });
  return off[1] < off[0] - 0.01 ? 1 : 0;
}

/** Which leg a dart that's drawn on `outline` is pressed toward, in the order the cutting line runs. */
export function drawnPress(outline: paper.Path, dart: FoundDart, curve: LegCurve): 0 | 1 {
  if (dart.drawn === "outline") return 0;
  const [a, b] = [toPoint(dart.legs[0]), toPoint(dart.legs[1])];
  const len = outline.length;
  const ahead = (outline.getNearestLocation(b).offset - outline.getNearestLocation(a).offset + len) % len;
  return pressDrawn(outline, toPoint(dart.point), ahead <= len / 2 ? [a, b] : [b, a], curve);
}

/**
 * The dart left where `dart` was, once one of its `legs` (in the order the cutting line
 * runs, on `outline` as it was) has turned by `angle` about the apex toward the other. Its point
 * turns half as far, so it stays in the middle (and stays put when it's the apex), unless how far
 * it is from the apex has been set. It's pressed as it was drawn, or toward the leg `toward`.
 */
function leftDart(outline: paper.Path, dart: FoundDart, legs: [paper.Point, paper.Point], turns: 0 | 1, angle: number, toward: 0 | 1 | null, curves: LegCurves): LeftDart {
  const origin = new Engine.paperScope!.Point(0, 0);
  const was = toPoint(dart.point);
  const now: [paper.Point, paper.Point] = [legs[0], legs[1]];
  now[turns] = legs[turns].rotate(angle, apex!);
  const tip = setsOwnPoint ? setBackPoint(now[0].add(now[1]).divide(2)) : was.rotate(angle / 2, apex!);
  const curve = fitCurve(now, tip, curves.own);
  if (dart.drawn === "outline") return { legs: now, tip, cap: null, curve };
  const away = seamsAway(outline, legs);
  const way = toward ?? pressDrawn(outline, was, legs, curves.drawn);
  return { legs: now, tip, cap: contouredCap(tip, now, way, way === turns ? away[way].rotate(angle, origin) : away[way], curve), curve };
}

/**
 * The dart on the pattern made longer or shorter, where it is, its legs curved, or pressed `toward` the other leg: its legs stay on the
 * seam and its point goes as far from the apex as was set. Null if that's how it is. `through` is on the
 * cutting line between its legs.
 */
function moveOwnPoint(outline: paper.Path, dart: FoundDart, legs: [paper.Point, paper.Point], through: paper.Point, toward: 0 | 1 | null, curves: LegCurves): MovePlan | null {
  const left = leftDart(outline, dart, legs, 0, 0, toward, curves);
  const isPressed = toward === null || dart.drawn === "outline" || toward === pressDrawn(outline, toPoint(dart.point), legs, curves.drawn);
  if (isPressed && sameCurve(left.curve, curves.drawn) && left.tip.getDistance(toPoint(dart.point)) < 0.5) return null;
  const across = new Engine.paperScope!.Path({ segments: left.cap ? [legs[0], left.cap, legs[1]] : legSegments(legs, left.tip, left.curve), insert: false });
  return replaceStretch(outline, legs[0], through, legs[1], across) ? { turn: null, opened: null, left } : null;
}

/**
 * Turns part of `outline` (the piece as it was, changed in place) about the apex: the source closes
 * and a new dart opens at the target. What's left of the source is pressed `toward` that leg, or as it was drawn. Null, with
 * `problem` set, if it can't be.
 */
function moveDart(outline: paper.Path, dart: FoundDart | null, toward: 0 | 1 | null, curves: LegCurves): MovePlan | null {
  if (!source || !apex || (onPattern && !dart)) return null;
  if (!outline.contains(apex)) return (problem = "apexOutside"), null;
  const len = outline.length;
  const at = (o: number) => outline.getPointAt(((o % len) + len) % len);
  const offsetOf = (p: paper.Point) => outline.getNearestLocation(p).offset;
  const ahead = (from: number, to: number) => (((to - from) % len) + len) % len;

  // The source: its legs on the cutting line, and a point between them on the stretch that goes.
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
  if (dart && !opensNew()) return moveOwnPoint(outline, dart, legs, through, toward, curves);
  if (!target) return null;
  const ot = offsetOf(target);
  const rest = ahead(o1, o0);
  if (ahead(o1, ot) < CLEAR || ahead(o1, ot) > rest - CLEAR) return (problem = "targetOnSource"), null;

  // The two parts either side of the target: P from the source's second leg to it, Q from it to the first.
  const turnsP = ahead(o1, ot) < rest - ahead(o1, ot) !== swapped;
  const whole = turnsP ? legs[1].subtract(apex).getDirectedAngle(legs[0].subtract(apex)) : legs[0].subtract(apex).getDirectedAngle(legs[1].subtract(apex));
  const angle = dart ? whole * part : whole;
  const left = dart && part < 1 ? leftDart(outline, dart, legs, turnsP ? 1 : 0, angle, toward, curves) : null;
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
  // On the line, as a drawn leg can stop short of it (another size's, say).
  const s0 = pointAt(cut, at(o0));
  const s1 = pointAt(cut, at(o1));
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
  const tip = setBackPoint(mid);
  const awayP = tP.handleIn.length > 1e-6 ? tP.handleIn : P[P.length - 2].point.subtract(tP.point);
  const awayQ = tQ.handleOut.length > 1e-6 ? tQ.handleOut : Q[1].point.subtract(tQ.point);
  const curve = fitCurve([tP.point, tQ.point], tip, curves.opened);
  const cap = contouredCap(tip, [tP.point, tQ.point], press, press === 0 ? awayP : awayQ, curve);
  tP.handleOut = origin.clone();
  tQ.handleIn = origin.clone();

  // The source closed: Q's end meets P's start, one point when they're as good as together.
  const first = P[0];
  const lastQ = Q[Q.length - 1];
  const segments = [...P, new Engine.paperScope!.Segment(cap), ...Q];
  const merged = !left && first.point.getDistance(lastQ.point) < MERGE;
  if (left) {
    // Not closed: the smaller dart's cap goes between them, or its point where it's a V.
    const [out, turn, back] = left.cap ? [left.legs[0], left.cap, left.legs[1]].map((p) => new Engine.paperScope!.Segment(p)) : legSegments(left.legs, left.tip, left.curve);
    lastQ.handleOut = out.handleOut;
    first.handleIn = back.handleIn;
    segments.push(turn);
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
  // Where the source closed, short of the new dart's legs.
  if (!left) trueSeam(merged ? added[0] : added[added.length - 1], added[0], angle, kept);
  return { turn: { part: turned, angle }, opened: { legs: newLegs, tip, curve }, left };
}

/**
 * Makes the move on the working copy, whose cutting line is `outline`, one closed line: of `dart`, or of the wedge. What's
 * left of the dart is pressed `toward` that leg, or as it was drawn, and the legs are curved by `curves`. What it did, or null if nothing (moveProblem says why, if there's a reason).
 */
export function applyMove(altered: paper.Layer, outline: paper.Path, dart: FoundDart | null, toward: 0 | 1 | null = null, curves: LegCurves = { drawn: STRAIGHT_LEGS, own: STRAIGHT_LEGS, opened: STRAIGHT_LEGS }): MovePlan | null {
  problem = null;
  // What's on the part that turns, before the cutting line changes.
  const others: paper.Item[] = [];
  for (const child of altered.children) piecesOf(child, others);
  const oldLegs = dart ? legLines(altered, outline, dart) : [];
  const plan = moveDart(outline, dart, toward, curves);
  if (!plan || !apex) return null;
  for (const item of others) {
    if (item === outline) continue;
    // The source's legs go: it's closed, or drawn again smaller.
    if (oldLegs.includes(item as paper.Path)) item.remove();
    else if (plan.turn?.part.contains(item.bounds.center)) item.rotate(plan.turn.angle, apex);
  }
  // The new dart's legs, and those of what's left of the source (a V's are in the cutting line).
  for (const made of [plan.opened, plan.left?.cap ? plan.left : null]) {
    if (made) drawLegs(altered, outline, made.legs, made.tip, made.curve);
  }
  return plan;
}

/** Why the last move couldn't be made, when there's something to say. */
export const moveProblem = () => problem;

/** Works moving a wedge out again from the piece as it was. */
export function refreshMove() {
  const { alteredLayer } = freshCopy();
  clearHelpers();
  made = false;
  problem = null;
  // The move turns a whole part of the piece, so a cutting line drawn as open lines is made one.
  const outline = alteredLayer ? joinOutline(alteredLayer) : null;
  if (alteredLayer && outline) made = !!applyMove(alteredLayer, outline, null);
  drawMoveGuides();
}

/** The dart's tip and the apex start in the same place, and only the apex shows until they're apart. */
const tipIsApart = () => !!marker.marks && !!apex && marker.marks.tip.getDistance(apex) > 2;

/** The marks that are drawn at a dart's own point while there's one: the apex, and the tip once they're apart. */
export const marksAtPoint = (): paper.Point[] => [...(apex ? [apex] : []), ...(marker.marks && tipIsApart() ? [marker.marks.tip] : [])];

/** Whether there's another dart that was found, to drag the source onto. */
const canPickOther = () => found.some((d) => d !== marker.found);

/** The guides: the piece as it was, the source, apex and target with lines from the apex, and why it can't be made. */
export function drawMoveGuides(isMade = made, why: string | null = problem) {
  clearHelpers();
  const outline = originalOutline();
  if (sayNoCuttingLine(outline)) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  if (isMade) renderOriginalGhost();
  if (onPattern) {
    marker.drawShape(group, { piece: layerNamed(alterState.originalLayerName)!, outline: outline! }, isMade);
    const isMarked = !!marker.dart(outline!);
    marker.drawMarks(group, isMarked ? null : t("Dart.putOnDart"), false, !isMarked || tipIsApart());
    group.bringToFront();
    if (!isMarked) return;
  }
  if (!source || !apex) return;
  const to = opensNew() ? target : null;
  // Until some of it's moved, the mark is there to drag, as that's how to move it.
  if (!to && target && canMove) addMark(group, target, "target", t("Dart.dragToMove"), GUIDE_BLUE, target.subtract(apex).normalize(18).add(new scope.Point(0, 3)));
  for (const end of [source, to]) {
    if (!end) continue;
    const line = new scope.Path.Line({ from: apex, to: end, strokeColor: GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  }
  const out = (p: paper.Point) => (p.subtract(apex!).length > 1e-6 ? p.subtract(apex!).normalize(18) : new scope.Point(0, -14));
  if (!onPattern || canPickOther()) addMark(group, source, "source", t(onPattern ? "Dart.source" : "Dart.wedge"), GUIDE_BLUE, out(source).add(new scope.Point(0, 3)));
  if (to) addMark(group, to, "target", t("Dart.target"), GUIDE_BLUE, out(to).add(new scope.Point(0, 3)));
  addMark(group, apex, "apex", t("Dart.apex"), why === "apexOutside" ? GUIDE_WARN : GUIDE_BLUE, new scope.Point(0, 18));
  // Under the New point mark's name, which a dart has beside its apex.
  // On the dart when it's as long as it can be, as the apex is by the piece's edge, and a phone's.
  const by = why === "tooLong" ? source.add(apex).divide(2) : apex;
  if (why) addHaloText(group, by.add(new scope.Point(0, (onPattern ? 58 : 36) / zoom)), t(`Dart.${why}`), 10, GUIDE_WARN);
  group.bringToFront();
}

/** The dart found whose legs are nearest the cutting line: with several sizes drawn, each has its own. The first found, where that's as near. */
function nearestTheLine(outline: paper.Path | null): FoundDart {
  const off = (dart: FoundDart) => (outline ? Math.round(dart.legs.reduce((sum, leg) => sum + outline.getNearestPoint(toPoint(leg)).getDistance(toPoint(leg)), 0)) : 0);
  return found.map((dart) => ({ dart, by: off(dart) })).reduce((a, b) => (b.by < a.by ? b : a)).dart;
}

/** A wedge to start with: in the middle of the top, with the apex in the middle of the piece. */
function startWedge(outline: paper.Path) {
  source = outline.getNearestPoint(outline.bounds.topCenter);
  apex = outline.bounds.center;
  target = squareToSource(outline);
}

/**
 * Starts it: from saved settings, or a wedge at the top, with the target square to it from the apex.
 * For Change a dart and Move a dart (`change`), it's a dart: the first one found, or one to mark where none was. Its apex can follow
 * the dart's point, for settings that don't say where it is.
 */
export function startMove(saved?: MoveDartSettings, change?: { refresh: () => void; apexFollows: boolean; canMove: boolean; canSetLength: boolean }) {
  rework = change?.refresh ?? refreshMove;
  canMove = change?.canMove ?? true;
  canSetLength = change?.canSetLength ?? true;
  const original = layerNamed(alterState.originalLayerName);
  const outline = original ? outlineOf(original) : null;
  found = original ? dartsOn(original) : [];
  marker.clear();
  apexPlaced = !!saved && !change?.apexFollows;
  targetPlaced = !!saved && saved.part !== 0;
  if (saved) {
    source = toPoint(saved.source);
    // Before darts could be marked, it was whichever was found there.
    const near = saved.marked === undefined || saved.marked?.found ? dartNear(found, source) : null;
    onPattern = !!change && (!!near || !!saved.marked);
    if (onPattern && near) marker.putOn(near);
    else if (onPattern && saved.marked) marker.putWhereSaved(saved.marked.tip, saved.marked.legs);
    apex = toPoint(saved.apex);
    target = toPoint(saved.target);
    swapped = !!saved.swapSide;
    setBack = saved.setBack;
    press = saved.press;
    part = saved.part ?? 1;
    setsOwnPoint = !!saved.setsOwnPoint;
    alterState.spreadAmount = saved.wedge;
    alterState.spreadUnit = saved.unit;
  } else {
    swapped = false;
    setBack = CUP_SET_BACK.B;
    press = 0;
    part = 0;
    setsOwnPoint = false;
    alterState.spreadAmount = 0;
    alterState.spreadDirection = "add";
    source = apex = target = null;
    onPattern = !!change;
    if (change && found[0]) marker.putOn(nearestTheLine(outline));
    else if (change) marker.putTemplate();
    else if (outline) startWedge(outline);
  }
  rework();
}

export function moveSettings(): MoveDartSettings | null {
  if (!source || !apex || (opensNew() && !target)) return null;
  const legs = onPattern ? marker.savedLegs() : null;
  return {
    kind: "move",
    source: toXY(source),
    apex: toXY(apex),
    // With no new dart there's nowhere it goes.
    target: toXY(opensNew() ? target! : source),
    marked: legs && { tip: toXY(marker.marks!.tip), legs, found: !!marker.found },
    wedge: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    setBack,
    press,
    ...(onPattern && part < 1 ? { part } : {}),
    ...(onPattern && part < 1 && setsOwnPoint ? { setsOwnPoint } : {}),
    ...(swapped ? { swapSide: true } : {}),
  };
}

export const moveMade = () => made;

export function resetMove() {
  marker.clear();
  onPattern = apexPlaced = targetPlaced = false;
  source = apex = target = null;
  swapped = false;
  setBack = CUP_SET_BACK.B;
  press = 0;
  part = 0;
  setsOwnPoint = false;
  found = [];
  made = false;
  problem = null;
  rework = refreshMove;
}

export function moveHandles(): { key: string; point: paper.Point }[] {
  const outline = originalOutline();
  if (!outline) return [];
  const isMarked = onPattern && !!marker.dart(outline);
  // Until the dart's marked, that's all there is to do.
  if (onPattern && !isMarked) return marker.handles();
  if (!source || !apex) return [];
  return [
    ...(!onPattern || canPickOther() ? [{ key: "source", point: source }] : []),
    { key: "apex", point: apex },
    ...(target && canMove ? [{ key: "target", point: target }] : []),
    ...(onPattern ? marker.handles().filter((h) => h.key !== "tip" || tipIsApart()) : []),
  ];
}

/** The target and a wedge slide along the cutting line, and a dart's marks go onto what's drawn. The apex goes anywhere. */
export function moveMoveHandle(key: string, pt: paper.Point) {
  const original = layerNamed(alterState.originalLayerName);
  const outline = original ? outlineOf(original) : null;
  if (key === "apex") {
    apex = pt;
    apexPlaced = true;
  } else if (outline && key === "target") {
    target = outline.getNearestPoint(pt);
    targetPlaced = true;
    // None of it moved yet: all of it does.
    if (!opensNew()) part = 1;
  } else if (outline && key === "source") {
    // Another dart that was found, legs and all.
    const dart = onPattern ? dartNear(found, pt) : null;
    if (dart) marker.putOn(dart);
    else if (!onPattern) source = outline.getNearestPoint(pt);
  } else if (original && outline) marker.drag({ piece: original, outline }, key, pt);
  rework();
}

export function dropMoveHandle() {
  if (marker.drop(pieceToMark(), found)) rework();
}

export const moveTemplate = marker.template(pieceToMark, () => drawMoveGuides(), () => rework());

/** How much of the dart moved, when it wasn't all of it; or, with none, how far its point is from the apex, once that's been set. */
export function moveSummary({ part, setBack, setsOwnPoint, unit }: Pick<MoveDartSettings, "part" | "setBack" | "setsOwnPoint" | "unit">): string {
  if (part === 0 && !setsOwnPoint) return "";
  if (part === 0) return `${formatFractionOrDecimal(unit === "cm" ? setBack * 2.54 : setBack, unit, 16)} ${unit}`;
  return part ? `${Math.round(part * 100)}%` : "";
}

/** Whether the source is a dart on the pattern (else it's a wedge of the amount). */
export const moveSourceIsDart = () => onPattern;
export const movePress = () => press;
export function pressMoveOtherWay() {
  press = press === 0 ? 1 : 0;
  rework();
}
/** The point the dart's length is measured from, and that it turns about. */
export const moveApex = () => apex;
/** How much of the source dart moves, from 0 (none of it) to 1 (the whole dart). */
export const movePart = () => part;
export function setMovePart(fraction: number) {
  part = fraction;
  rework();
}
/** How far the point's set back from the apex, in inches: the new dart's, or how far the dart on the pattern's own is while there's no new one. */
export function moveSetBack(): number {
  if (opensNew() || setsOwnPoint || !canSetLength || !marker.marks || !apex) return setBack;
  const inches = marker.marks.tip.getDistance(apex) / PX_PER_IN;
  return tipIsApart() ? inches : 0;
}
/** Sets it, and with `to`, puts the apex there. In Move a dart, it's only ever the new dart's. */
export function setMoveSetBack(inches: number, to?: paper.Point) {
  if (to) {
    apex = to;
    apexPlaced = true;
  }
  setBack = inches;
  if (canSetLength) setsOwnPoint = true;
  rework();
}
