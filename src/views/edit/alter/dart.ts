/**
 * Adding a dart to a seam, or making one that's there deeper or shallower (The Fitting Book: back
 * neck gaping, p. 84; back waist gaping, p. 232; waist or hips too tight, p. 196).
 *
 * The dart sits on the piece's cutting line at `seamAt`, with its point inside the piece. Its legs
 * are the amount apart along the seam. A dart already on the pattern is opened or closed by the
 * amount instead, half each way. It's where its marks are (dart-marks.ts): on one found by findDarts
 * to start with, or put there by hand. A dart drawn as a V in the cutting line stays a
 * V; one drawn as lines gets a cap on the cutting line, the shape the seam takes so it comes out
 * straight once the dart is sewn and pressed to one side.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { AddDartSettings, DartSettings } from "./types";
import { fishEye } from "./dart-fisheye";
import { drawMoveGuides, moveHandles, moveMade, moveMoveHandle, movePress, moveSettings, pressMoveOtherWay, refreshMove, resetMove, startMove } from "./dart-move";
import type { AlterationDef } from "./registry";
import { forgetSizes } from "./largest-size";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { formatFractionOrDecimal, renderOriginalGhost, resetAlteredLayer } from "./utils";
import { capPoint, dartsOn, isCorner, layerNamed, linesOf, moveCorner, onLeg, originalOutline, outlineOf, replaceSeam, seamEnd, PX_PER_IN, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { dartFromMarks, dartTemplate, legLines, marksOf, moveMarks, snapLeg, snapMarks, snapTip, type DartMarks } from "./dart-marks";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN, guideTint, sayNoCuttingLine } from "./draw";
import { drawTemplateButtons } from "./template-buttons";

/** How far a dart can be from where it was saved and still be it, after an earlier step has changed the piece. */
const PICK_REACH = 1.5 * PX_PER_IN;
/** How far into the piece a new dart's point starts. */
const NEW_LENGTH = 3 * PX_PER_IN;

/** Where a new dart is: on the seam, and its point. */
let seamAt: paper.Point | null = null;
let point: paper.Point | null = null;
/** Which leg the dart is pressed toward (in the order the cutting line runs). */
let press: 0 | 1 = 0;
/** The darts drawn on the piece as it was. */
let found: FoundDart[] = [];
/** Whether the dart worked out, the last time it was. */
/** It's a dart on the pattern that's changed, not a new one. */
let onPattern = false;
/** Where that dart is, and the one found that its marks are on (until one's moved). */
let marks: DartMarks | null = null;
let marksFrom: FoundDart | null = null;
/** The dart found that the marks were last put on, so nudging its tip doesn't put its legs back. */
let lastFound: FoundDart | null = null;
/** The mark being dragged. */
let dragged: string | null = null;
/** The marks are as they were found or saved, on the piece even if a step before this one has changed it. */
let settled = false;
let made = false;
/** The dart as it was last worked out, to draw its guides by. */
let lastPlan: DartPlan | null = null;
/**
 * Keep seam length: the seam the dart's on is lengthened by what the dart takes up, at one of its
 * ends, so it still matches the seam it's sewn to (a back shoulder with a dart, p. 84). `end` is
 * which: 0 before the dart along the cutting line, 1 after; null for the end farther from it.
 */
let keepLength = false;
let end: 0 | 1 | null = null;
/** Where the seam was lengthened to, the last time it was: the end's handle. */
let lengthenedTo: paper.Point | null = null;
/** Why it couldn't be made, when it couldn't. */
let problem: "pointOutside" | "noDart" | "tooShallow" | "offSeam" | null = null;

/** The depth asked for, in pattern units: negative to make a dart shallower. */
function depthPx(): number {
  const sign = alterState.spreadDirection === "remove" ? -1 : 1;
  return sign * alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

const mouthOf = (d: FoundDart) => toPoint(d.legs[0]).add(toPoint(d.legs[1])).divide(2);

/** The dart found nearest a place on the seam, if there's one near it. */
function foundNear(at: paper.Point): FoundDart | null {
  const near = found.filter((d) => mouthOf(d).getDistance(at) < PICK_REACH);
  return near.sort((a, b) => mouthOf(a).getDistance(at) - mouthOf(b).getDistance(at))[0] ?? null;
}

/** Puts the marks on a dart that was found. */
function markFound(dart: FoundDart) {
  marks = marksOf(dart);
  marksFrom = lastFound = dart;
  settled = true;
}

/** The dart on the pattern that's made deeper or shallower: the one found, as it was, until a mark's moved. */
function markedDart(outline: paper.Path): FoundDart | null {
  if (!onPattern || !marks) return null;
  return marksFrom ?? dartFromMarks(outline, marks, settled);
}

/** What the dart does to the cutting line: its legs on it, its point, and the cap between the legs (none for a V). */
interface DartPlan {
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  /** A point between the legs on the cutting line as it was, to tell which way round the stretch they replace goes. */
  through: paper.Point;
  cap: paper.Point | null;
  /** The dart drawn there, if it was. */
  was: FoundDart | null;
}

/** The dart on `outline` (the piece as it was), or null if it can't be made. */
function planDart(outline: paper.Path, depth: number): DartPlan | null {
  const was = markedDart(outline);
  const tip = was ? toPoint(was.point) : point;
  if (onPattern ? !was : !seamAt) return null;
  if (!tip || (was?.drawn !== "outline" && !outline.contains(tip))) return null;
  const len = outline.length;
  const at = (o: number) => outline.getPointAt(((o % len) + len) % len);
  const offsetOf = (p: paper.Point) => outline.getNearestLocation(p).offset;
  const ahead = (from: number, to: number) => (((to - from) % len) + len) % len;
  if (was?.drawn === "outline") {
    // A V in the cutting line: its legs run into the piece, so they're opened along the seam either side of it.
    let o0 = offsetOf(toPoint(was.legs[0]));
    let o1 = offsetOf(toPoint(was.legs[1]));
    const tipAt = offsetOf(toPoint(was.point));
    if (ahead(o0, tipAt) > ahead(o0, o1)) [o0, o1] = [o1, o0];
    const leg0 = at(o0);
    const leg1 = at(o1);
    const width = leg0.getDistance(leg1);
    if (width + depth < 1) return null;
    const legs: [paper.Point, paper.Point] =
      depth >= 0 ? [at(o0 - depth / 2), at(o1 + depth / 2)] : [leg0.add(leg1.subtract(leg0).normalize(-depth / 2)), leg1.add(leg0.subtract(leg1).normalize(-depth / 2))];
    return { legs, tip, through: tip, cap: null, was };
  }
  // On a seam: from the dart drawn there (its legs as they meet the seam), or from nothing.
  let o0 = offsetOf(was ? toPoint(was.legs[0]) : seamAt!);
  let o1 = offsetOf(was ? toPoint(was.legs[1]) : seamAt!);
  if (ahead(o0, o1) > len / 2) [o0, o1] = [o1, o0];
  const width = ahead(o0, o1);
  if (width + depth < 1) return null;
  const legs: [paper.Point, paper.Point] = [at(o0 - depth / 2), at(o0 + width + depth / 2)];
  const away = press === 0 ? at(o0 - depth / 2 - 10).subtract(legs[0]) : at(o0 + width + depth / 2 + 10).subtract(legs[1]);
  return { legs, tip, through: at(o0 + width / 2), cap: capPoint(tip, legs, press, away), was };
}

/** The dart made on the working copy: the cutting line changed, and its legs drawn. */
function makeDart(altered: paper.Layer, outline: paper.Path, plan: DartPlan) {
  const scope = Engine.paperScope!;
  const across = new scope.Path({ segments: plan.cap ? [plan.legs[0], plan.cap, plan.legs[1]] : [plan.legs[0], plan.tip, plan.legs[1]], insert: false });
  if (!replaceSeam(altered, outline, plan.legs[0], plan.through, plan.legs[1], across)) return false;
  if (!plan.cap) return true;
  // The legs drawn before go; the dart's legs are drawn again where they are now.
  if (plan.was) legLines(altered, outline, plan.was).forEach((line) => line.remove());
  new scope.Path({
    segments: [plan.legs[0], plan.tip, plan.legs[1]],
    strokeColor: outline.strokeColor,
    strokeWidth: outline.strokeWidth,
    strokeScaling: outline.strokeScaling,
    parent: altered,
    data: { isDartLegs: true },
  });
  return true;
}

/**
 * Lengthens the seam the dart's on by `by` at its end `which` (0 before the dart, 1 after), along
 * the way the seam's going there. The end's point moves, so the seam beyond it carries on from
 * where it is now. Returns where it was and where it went, or null if the seam has no end to lengthen.
 */
function lengthenSeam(outline: paper.Path, legs: [paper.Point, paper.Point], which: 0 | 1, by: number): { from: paper.Point; to: paper.Point } | null {
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const way = which === 1 ? 1 : -1;
  const from = outline.getNearestLocation(legs[which]).offset;
  const corner = seamEnd(outline, from, way);
  if (!corner) return null;
  const lengthTo = () => wrap(way * (corner.location.offset - outline.getNearestLocation(legs[which]).offset));
  const target = lengthTo() + by;
  const before = corner.point.clone();
  // Out along the seam at its end; again until it's as long as it should be (a curve changes as it's moved).
  for (let i = 0; i < 4; i++) {
    const going = outline.getTangentAt(wrap(corner.location.offset - way * 0.5)).multiply(way);
    const short = target - lengthTo();
    if (Math.abs(short) < 0.01) break;
    corner.point = corner.point.add(going.normalize(short));
  }
  return { from: before, to: corner.point.clone() };
}

/**
 * Takes the darts on the seam beyond a lengthened end along with it (a side seam's dart, when the
 * waist is lengthened). The seam swings about its other end, where \`from\` went to \`to\` at this
 * one, going on along the cutting line \`which\` way (as lengthenSeam).
 */
function carryDarts(layer: paper.Layer, outline: paper.Path, which: 0 | 1, { from, to }: { from: paper.Point; to: paper.Point }, darts: FoundDart[]) {
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const way = which === 1 ? 1 : -1;
  const offsetOf = (p: paper.Point) => outline.getNearestLocation(p).offset;
  const start = offsetOf(to);
  const ahead = (p: paper.Point) => wrap(way * (offsetOf(p) - start));
  const spans = darts.map((dart) => {
    const [a, b] = dart.legs.map(toPoint);
    const [near, far] = [ahead(a), ahead(b)].sort((x, y) => x - y);
    return { a, b, tip: toPoint(dart.point), near, far };
  });
  const inDart = (o: number) => spans.some((d) => o > d.near - 1 && o < d.far + 1);
  const others = outline.segments.map((seg) => ({ seg, at: ahead(seg.point) })).filter(({ at }) => at > 0.5 && at < len - 0.5);
  others.sort((a, b) => a.at - b.at);
  const farEnd = others.find(({ seg, at }) => !inDart(at) && isCorner(outline, seg));
  if (!farEnd) return;
  const onSeam = spans.filter((d) => d.far < farEnd.at);
  if (!onSeam.length) return;
  const chord = farEnd.seg.point.subtract(from);
  /** How far the seam moves beside \`p\`: all the way at the lengthened end, not at all at the other. */
  const shift = (p: paper.Point) => to.subtract(from).multiply(Math.min(Math.max(1 - p.subtract(from).dot(chord) / chord.dot(chord), 0), 1));
  // A dart's point moves with the middle of its mouth, so it keeps its shape.
  const moveOf = (p: paper.Point) => {
    const dart = onSeam.find((d) => p.getDistance(d.tip) < 1 || onLeg(p, d.tip, d.a.add(d.b).divide(2)));
    return dart ? shift(dart.a.add(dart.b).divide(2)) : shift(p);
  };
  // Lines drawn inside the dart: its legs, and its middle.
  for (const line of linesOf(layer)) {
    if (line === outline || line.closed) continue;
    const drawn = onSeam.some(({ a, b, tip }) => line.segments.every((seg) => [a, b, a.add(b).divide(2)].some((end) => onLeg(seg.point, tip, end))));
    if (drawn) line.segments.forEach((seg) => (seg.point = seg.point.add(moveOf(seg.point))));
  }
  const moves = others.filter(({ at }) => at < farEnd.at).map(({ seg }) => ({ seg, from: seg.point.clone(), to: seg.point.add(moveOf(seg.point)) }));
  for (const move of moves) {
    if (outline.parent) move.seg.point = move.to;
    else moveCorner(layer, move.from, move.to);
  }
}

/** The darts found on the piece besides the one that's changing. */
function otherDarts(was: FoundDart | null): FoundDart[] {
  // Marked by hand, it can still be one that was found, a little off.
  return found.filter((d) => d !== was && !(was && was !== marksFrom && mouthOf(d).getDistance(mouthOf(was)) < PICK_REACH));
}

/** Which end of the seam to lengthen: the one asked for, or the one farther from the dart. */
function endToLengthen(outline: paper.Path, plan: DartPlan): 0 | 1 {
  if (end !== null) return end;
  const len = outline.length;
  const wrap = (o: number) => ((o % len) + len) % len;
  const reach = (which: 0 | 1) => {
    const way = which === 1 ? 1 : -1;
    const from = outline.getNearestLocation(plan.legs[which]).offset;
    const corner = seamEnd(outline, from, way);
    return corner ? wrap(way * (corner.location.offset - from)) : 0;
  };
  return reach(0) > reach(1) ? 0 : 1;
}

function refresh() {
  if (!Engine.paperScope?.project || alterState.mode !== "dart") return;
  const { alteredLayer } = resetAlteredLayer();
  clearHelpers();
  made = false;
  lastPlan = null;
  problem = null;
  lengthenedTo = null;
  const outline = alteredLayer ? outlineOf(alteredLayer) : null;
  const depth = depthPx();
  if (alteredLayer && outline && depth !== 0) {
    lastPlan = planDart(outline, depth);
    made = !!lastPlan && makeDart(alteredLayer, outline, lastPlan);
    if (made && keepLength && lastPlan) {
      // Joined again from open lines, now they have the dart.
      const now = outlineOf(alteredLayer);
      const which = now && endToLengthen(now, lastPlan);
      const moved = now && lengthenSeam(now, lastPlan.legs, which!, depth);
      if (moved) {
        if (!now.parent) moveCorner(alteredLayer, moved.from, moved.to);
        carryDarts(alteredLayer, now, which!, moved, otherDarts(lastPlan.was));
        lengthenedTo = moved.to;
      }
    }
    if (!made) problem = lastPlan ? "offSeam" : onPattern ? (markedDart(outline) ? "tooShallow" : null) : point && !outline.contains(point) ? "pointOutside" : "noDart";
  }
  drawHelpers();
}

/** An arrow from the middle of the dart toward the leg it's pressed toward, halfway down it. */
function drawPressArrow(group: paper.Group) {
  if (!lastPlan) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const { legs, tip: point } = lastPlan;
  const mid = legs[0].add(legs[1]).divide(2);
  const from = point.add(mid.subtract(point).multiply(0.5));
  const to = point.add(legs[press].subtract(point).multiply(0.5));
  const along = to.subtract(from);
  if (along.length <= 1e-6) return;
  const tip = from.add(along.normalize(Math.max(along.length, 14 / zoom)));
  const back = along.normalize(7 / zoom);
  const arrow = new scope.Path({
    segments: [from, tip, tip.subtract(back.rotate(30, new scope.Point(0, 0))), tip, tip.subtract(back.rotate(-30, new scope.Point(0, 0)))],
    strokeColor: GUIDE_BLUE,
    strokeWidth: 1.5,
    strokeScaling: false,
  });
  arrow.data = { isHelper: true };
  group.addChild(arrow);
}

/** The marked dart as a shape, to turn it about the middle of. */
const marksShape = (m: DartMarks) => new Engine.paperScope!.Path({ segments: [m.legs[0], m.tip, m.legs[1]], closed: true, insert: false });

/**
 * The guides on a dart that's on the pattern: its three marks, with the lines that'll be replaced
 * picked out. Until the marks are on a dart, they're a shape to move, turn and flip onto it.
 */
function drawMarks(outline: paper.Path) {
  if (!marks) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const dart = markedDart(outline);
  if (made) renderOriginalGhost();
  if (dart) {
    for (const line of legLines(layerNamed(alterState.originalLayerName)!, outline, dart)) {
      const copy = line.clone({ insert: false }) as paper.Path;
      Object.assign(copy, { strokeColor: GUIDE_BLUE, strokeWidth: 3, strokeScaling: false, opacity: 0.5, fillColor: null, data: { isHelper: true, isReplacedLeg: true } });
      group.addChild(copy);
    }
  }
  if (!made) {
    const shape = marksShape(marks);
    Object.assign(shape, { fillColor: guideTint(dart ? 0.12 : 0.38), strokeColor: GUIDE_BLUE, strokeWidth: 1.2, strokeScaling: false, dashArray: [4, 4], data: { isHelper: true } });
    group.addChild(shape);
    if (!dart) drawTemplateButtons(group, shape.bounds);
  }
  drawPressArrow(group);
  const { tip, legs } = marks;
  const mid = legs[0].add(legs[1]).divide(2);
  const down = tip.subtract(mid).length > 1e-6 ? tip.subtract(mid).normalize(18) : new scope.Point(0, 18);
  const text = new scope.Point(0, 3);
  legs.forEach((leg, i) => {
    const out = leg.subtract(mid);
    addMark(group, leg, `leg${i}`, t("Dart.leg"), GUIDE_BLUE, (out.length > 1e-6 ? out.normalize(22) : down.multiply(-1)).add(text));
  });
  if (lengthenedTo) addMark(group, lengthenedTo, "end", t("Dart.lengthened"), GUIDE_BLUE, new scope.Point(0, -14));
  addMark(group, tip, "tip", t("Dart.point"), GUIDE_BLUE, down.add(text));
  const note = problem ?? (dart ? null : "putOnDart");
  if (note) addHaloText(group, tip.add(down.multiply(2).divide(zoom)).add(text), t(`Dart.${note}`), 11, problem ? GUIDE_WARN : undefined);
  group.bringToFront();
}

/**
 * The guides: the piece as it was, dashed, once the dart's made; a line from the seam to the point
 * before then; the two handles; which way it's pressed; and why it can't be made, when it can't.
 */
function drawHelpers() {
  clearHelpers();
  const outline = originalOutline();
  if (sayNoCuttingLine(outline)) return;
  if (onPattern) return drawMarks(outline!);
  if (!seamAt || !point) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  if (made) renderOriginalGhost();
  else {
    const line = new scope.Path.Line({ from: seamAt, to: point, strokeColor: GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  }
  drawPressArrow(group);
  const away = seamAt.subtract(point);
  const out = away.length > 1e-6 ? away.normalize(18) : new scope.Point(0, -14);
  addMark(group, seamAt, "seam", t("Dart.seam"), GUIDE_BLUE, out.add(new scope.Point(0, 3)));
  if (lengthenedTo) addMark(group, lengthenedTo, "end", t("Dart.lengthened"), GUIDE_BLUE, new scope.Point(0, -14));
  addMark(group, point, "point", t("Dart.point"), problem === "pointOutside" ? GUIDE_WARN : GUIDE_BLUE, out.multiply(-1).add(new scope.Point(0, 3)));
  if (problem) addHaloText(group, point.add(out.multiply(-2.2).divide(zoom)), t(`Dart.${problem}`), 10, GUIDE_WARN);
  group.bringToFront();
}

/** Which leg the dart is pressed toward: 0 or 1, in the order the cutting line runs. */
export function dartPress(): 0 | 1 {
  return kind === "move" ? movePress() : kind === "fishEye" ? fishEye.press() : press;
}

/** Whether the seam the dart's on keeps its length. */
export function dartKeepsSeamLength(): boolean {
  return keepLength;
}

export function setDartKeepsSeamLength(on: boolean) {
  keepLength = on;
  refresh();
}

/** Presses the dart the other way. */
export function pressDartOtherWay() {
  if (kind === "move") return pressMoveOtherWay();
  if (kind === "fishEye") return fishEye.pressOtherWay();
  press = press === 0 ? 1 : 0;
  refresh();
}

/** Whether it's a dart on the pattern that's made deeper or shallower, not a new one. */
export const dartIsOnPattern = (): boolean => onPattern;

/** A new dart, which starts in the middle of the piece's top edge, or one on the pattern: the first one found, or marks to put on it. */
export function setDartOnPattern(on: boolean) {
  onPattern = on;
  const outline = originalOutline();
  if (on) {
    if (!marks && found[0]) markFound(found[0]);
    marks ??= dartTemplate();
  } else {
    alterState.spreadDirection = "add";
    if (outline && !seamAt) {
      seamAt = outline.getNearestPoint(outline.bounds.topCenter);
      point = inward(outline, seamAt);
    }
  }
  refresh();
}

/** Moves the marks by hand: they're where they're put from then on, not on the dart that was found. */
function remark(moved: DartMarks) {
  marks = moved;
  marksFrom = null;
  settled = false;
}

/** A point the length of a new dart into the piece, square to the seam at `at`. */
function inward(outline: paper.Path, at: paper.Point): paper.Point {
  const normal = outline.getNormalAt(outline.getNearestLocation(at).offset);
  const tryOut = at.add(normal.multiply(NEW_LENGTH));
  return outline.contains(tryOut) ? tryOut : at.subtract(normal.multiply(NEW_LENGTH));
}

function settings(): AddDartSettings | null {
  const at = onPattern ? marks && marks.legs[0].add(marks.legs[1]).divide(2) : seamAt;
  const tip = onPattern ? marks?.tip : point;
  if (!at || !tip) return null;
  return {
    seamAt: toXY(at),
    point: toXY(tip),
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
    press,
    ...(keepLength ? { keepLength, ...(end !== null ? { lengthenEnd: end } : {}) } : {}),
    marked: onPattern && marks ? { legs: [toXY(marks.legs[0]), toXY(marks.legs[1])], found: !!marksFrom } : null,
  };
}

/** Moves all three marks, off the piece until they're let go. */
function moveTemplate(to: (p: paper.Point) => paper.Point) {
  if (!marks) return;
  remark(moveMarks(marks, to));
  drawHelpers();
}

/** Adding a dart, or making one deeper or shallower. */
const addDart: AlterationDef<AddDartSettings> = {
  version: 1,
  start(saved) {
    const original = layerNamed(alterState.originalLayerName);
    found = original ? dartsOn(original) : [];
    marks = marksFrom = lastFound = seamAt = point = null;
    settled = onPattern = false;
    if (saved) {
      const at = toPoint(saved.seamAt);
      const near = saved.marked === undefined || saved.marked?.found ? foundNear(at) : null;
      onPattern = !!near || !!saved.marked;
      if (near) markFound(near);
      else if (saved.marked) {
        marks = { tip: toPoint(saved.point), legs: [toPoint(saved.marked.legs[0]), toPoint(saved.marked.legs[1])] };
        settled = true;
      } else [seamAt, point] = [at, toPoint(saved.point)];
      press = saved.press;
      keepLength = !!saved.keepLength;
      end = saved.lengthenEnd ?? null;
      alterState.spreadAmount = saved.amount;
      alterState.spreadUnit = saved.unit;
      alterState.spreadDirection = saved.direction;
    } else {
      press = 0;
      keepLength = false;
      end = null;
      alterState.spreadAmount = 0;
      alterState.spreadDirection = "add";
      setDartOnPattern(found.length > 0);
      return;
    }
    refresh();
  },
  refresh,
  isReady: () => made && alterState.spreadAmount > 0,
  current: settings,
  finish() {
    refresh();
    const piece = layerNamed(alterState.alteredLayerName);
    const saved = settings();
    return piece && saved && made && alterState.spreadAmount > 0 ? { pieces: [piece], settings: saved } : null;
  },
  reset() {
    seamAt = point = marks = marksFrom = lastFound = dragged = null;
    onPattern = settled = false;
    press = 0;
    found = [];
    made = false;
    lastPlan = null;
    problem = null;
    keepLength = false;
    end = null;
    lengthenedTo = null;
  },
  drawGuides: drawHelpers,
  handles: () => [
    ...(onPattern && marks
      ? [...marks.legs.map((leg, i) => ({ key: `leg${i}`, point: leg })), { key: "tip", point: marks.tip }]
      : seamAt && point
        ? [{ key: "seam", point: seamAt }, { key: "point", point }]
        : []),
    ...(lengthenedTo ? [{ key: "end", point: lengthenedTo }] : []),
  ],
  moveHandle(key, pt) {
    const original = layerNamed(alterState.originalLayerName);
    const outline = original ? outlineOf(original) : null;
    if (!original || !outline) return;
    dragged = key;
    if (key === "end") {
      // Dragged toward the seam's other end: lengthened there instead.
      const alteredOutline = layerNamed(alterState.alteredLayerName);
      const now = alteredOutline ? outlineOf(alteredOutline) : null;
      if (now && lastPlan) {
        const corners = ([0, 1] as const).map((which) => seamEnd(now, now.getNearestLocation(lastPlan!.legs[which]).offset, which === 1 ? 1 : -1));
        const d = corners.map((c) => (c ? c.point.getDistance(pt) : Infinity));
        if (d[0] !== d[1]) end = d[0] < d[1] ? 0 : 1;
      }
    } else if (key === "point") point = pt;
    else if (key === "seam" && seamAt && point) {
      // The point comes along.
      const at = outline.getNearestPoint(pt);
      point = point.add(at.subtract(seamAt));
      seamAt = at;
    } else if (marks && key === "tip") remark({ ...marks, tip: snapTip(original, outline, { ...marks, tip: pt }) });
    else if (marks && key.startsWith("leg")) {
      const leg = snapLeg(original, outline, pt);
      remark({ ...marks, legs: key === "leg0" ? [leg, marks.legs[1]] : [marks.legs[0], leg] });
    }
    refresh();
  },
  dropHandle() {
    const original = layerNamed(alterState.originalLayerName);
    const outline = originalOutline();
    if (dragged?.startsWith("leg") && marks && original && outline) {
      // With both legs on theirs, the tip can go to where they meet.
      const tip = snapTip(original, outline, marks);
      if (!tip.equals(marks.tip)) {
        remark({ ...marks, tip });
        refresh();
      }
    }
    // The tip dropped on another dart that was found: that one, legs and all.
    const other = dragged === "tip" && marks ? found.find((d) => d !== lastFound && toPoint(d.point).getDistance(marks!.tip) < 1) : null;
    dragged = null;
    if (!other) return;
    markFound(other);
    refresh();
  },
  template: {
    // Shown (to move, turn and flip) until the marks are on a dart.
    area: () => {
      const outline = originalOutline();
      return onPattern && marks && outline && !markedDart(outline) ? marksShape(marks) : null;
    },
    move: (delta) => moveTemplate((p) => p.add(delta)),
    turn: (degrees, centre) => moveTemplate((p) => p.rotate(degrees, centre)),
    flip: (upAndDown) => {
      const centre = marks && marksShape(marks).bounds.center;
      if (centre) moveTemplate((p) => (upAndDown ? new Engine.paperScope!.Point(p.x, 2 * centre.y - p.y) : new Engine.paperScope!.Point(2 * centre.x - p.x, p.y)));
    },
    settle: () => {
      const original = layerNamed(alterState.originalLayerName);
      const outline = originalOutline();
      if (marks && original && outline) remark(snapMarks(original, outline, marks));
      refresh();
    },
  },
  summary: (s) => `${s.direction === "remove" ? "−" : ""}${formatFractionOrDecimal(s.amount, s.unit, 16)} ${s.unit}`,
};

/** Which dart tool it is: adding or deepening one, moving one (dart-move.ts), or a fish-eye (dart-fisheye.ts). */
type DartKind = "add" | "move" | "fishEye";
let kind: DartKind = "add";

/** Which dart tool is open. */
export const dartKind = (): DartKind => kind;

/** What each dart tool does, the same way round. */
interface KindOps {
  refresh(): void;
  ready(): boolean;
  settings(): DartSettings | null;
  guides(): void;
  handles(): { key: string; point: paper.Point }[];
  moveHandle(key: string, pt: paper.Point): void;
}

const ops = (): KindOps =>
  kind === "move"
    ? { refresh: refreshMove, ready: moveMade, settings: moveSettings, guides: drawMoveGuides, handles: moveHandles, moveHandle: moveMoveHandle }
    : kind === "fishEye"
      ? fishEye
      : { refresh: () => addDart.refresh(), ready: () => addDart.isReady(), settings: () => addDart.current(), guides: () => addDart.drawGuides!(), handles: () => addDart.handles!(), moveHandle: (k, p) => addDart.moveHandle!(k, p) };

/** Adding or deepening a dart; or, offered as "move" or "fishEye" (or saved that way), moving one or a fish-eye. */
export const dart: AlterationDef<DartSettings> = {
  version: 1,
  // A fish-eye carried across a seam alters the piece there too.
  stepFor: (s) => !(s.kind === "fishEye" && s.other),
  start(saved, preset) {
    forgetSizes();
    kind = saved ? (saved.kind ?? "add") : preset === "move" || preset === "fishEye" ? preset : "add";
    if (kind === "move") startMove(saved?.kind === "move" ? saved : undefined);
    else if (kind === "fishEye") fishEye.start(saved?.kind === "fishEye" ? saved : undefined);
    else addDart.start(saved?.kind === undefined || saved.kind === "add" ? saved : undefined);
  },
  refresh: () => ops().refresh(),
  isReady: () => ops().ready(),
  current: () => ops().settings(),
  finish() {
    if (kind === "add") return addDart.finish();
    ops().refresh();
    const pieces = [alterState.alteredLayerName, kind === "fishEye" ? alterState.cfAlteredLayerName : null].map(layerNamed).filter((l) => l !== null);
    const saved = ops().settings();
    return pieces.length > 0 && saved && ops().ready() ? { pieces, settings: saved } : null;
  },
  finished(piece) {
    if (kind === "fishEye") fishEye.finished(piece);
  },
  reset() {
    addDart.reset();
    resetMove();
    fishEye.reset();
    forgetSizes();
    kind = "add";
  },
  drawGuides: () => ops().guides(),
  // Its buttons are only drawn for a dart being marked.
  template: addDart.template,
  handles: () => ops().handles(),
  moveHandle: (key, pt) => ops().moveHandle(key, pt),
  dropHandle() {
    if (kind === "add") addDart.dropHandle!();
  },
  summary: (s) => (s.kind === "move" ? (s.part ? `${Math.round(s.part * 100)}%` : "") : s.kind === "fishEye" ? `${formatFractionOrDecimal(s.width, s.unit, 16)} ${s.unit}` : addDart.summary!(s)),
};
