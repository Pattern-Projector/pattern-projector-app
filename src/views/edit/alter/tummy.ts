/**
 * Tummy or seat adjustment: makes a skirt, trousers or a dress longer over a full tummy or seat (or
 * shorter over a flat one) at the centre only, and opens the waist darts to match (see
 * tummy-plan.ts for how).
 *
 * Like the bicep adjustment, it starts as a template: the top of a skirt, to move, turn and flip onto
 * the piece. Its marks are the centre and side seams at the waist, and where the level cut meets each of
 * them. Once they're all on the cutting line it can be made.
 *
 * Each dart is a new one, a mark on the waist (its point a little above the level cut), or one that's on
 * the pattern, marked as in dart-marks.ts, which is made deeper. Until they're changed, they start on the
 * waist darts that are found.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { SpreadDirection, SpreadUnit } from "./types";
import type { AlterationDef } from "./registry";
import { forgetSizes } from "./largest-size";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { findCentreFrontSide, formatFractionOrDecimal, isGrainPart, renderOriginalGhost, templateBox, useSeamAllowance } from "./utils";
import { addHaloText, addHingeMarker, addMark, addSpreadWedge, GUIDE_BLUE, GUIDE_WARN, guideTint, sayNoCuttingLine } from "./draw";
import { contouredCap, drawLegs, drawnCurve, fitCurve, legSegments, STRAIGHT_LEGS, type LegCurve } from "./dart-contour";
import { dartsOn, freshCopy, joinOutline, layerNamed, originalOutline, outlineOf, PX_PER_IN, rayHit, seamEnd, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { leftUntouched } from "./held-piece";
import { dartFromMarks, dragMark, drawReplacedLegs, legLines, marksOf, moveMarks, snapMarks, snapTip, type DartMarks } from "./dart-marks";
import { moveParts, turnedApart } from "./parts";
import { drawTemplateButtons } from "./template-buttons";
import { allOnLine, drawTemplateShape, flippedAbout, snappedToLine } from "./template-marks";
import { pointAt, replaceStretch, trueSeam } from "./true-up";
import { BELOW, tummyPlan, type TummyPlan } from "./tummy-plan";

type XY = { x: number; y: number };

const MARK_ORDER = ["centreTop", "sideTop", "centre", "side"] as const;
type TummyMark = (typeof MARK_ORDER)[number];

/** A dart that takes up the change at the waist: a new one, or with `marks`, one on the pattern. */
interface TummyDart {
  /** Where a new one is on the waist. */
  at: paper.Point;
  marks: DartMarks | null;
  /** The found dart its marks are on, until one's moved. */
  from: FoundDart | null;
  /** The marks are as they were saved, so they count as on the piece even if it's changed under them. */
  settled: boolean;
  /** Its marks put somewhere by hand: placing another doesn't move them. */
  placed?: string[];
}

interface SavedDart {
  at: XY;
  /** Its marks, when it's on the pattern; `found` when they're where the app found it. Unset on older ones: on a dart if there's one there. */
  marked?: { tip: XY; legs: [XY, XY]; found: boolean } | null;
}

interface TummySettings {
  /** The marks at the waist are null on older ones: they're worked out when it's opened. */
  marks: { centreTop: XY | null; sideTop: XY | null; centre: XY; side: XY };
  /**
   * On ones saved before there was a mark at the waist, a place straight up from the centre's mark the way the
   * seam goes there, so they stay as they were made. A place, not a direction, as saved points are moved with the piece.
   */
  upTo?: XY;
  darts: SavedDart[];
  amount: number;
  unit: SpreadUnit;
  /** Add for a full tummy or seat, remove for a flat one. */
  direction: SpreadDirection;
  seamAllowance: string;
  seamAllowanceUnit: SpreadUnit;
}

/** How near a dart's middle on the waist a mark has to be to be on that dart. */
const PICK_REACH = PX_PER_IN;
/** How far above the level cut a new dart's point is. */
const NEW_TIP_ABOVE = PX_PER_IN;
/** The narrowest a dart can be left. */
const NARROWEST = 4;

/** The template at true size, in inches from the top of the centre seam: the waist, and the level cut 4¼ in below it. */
const TEMPLATE: Record<TummyMark, [number, number]> = { centreTop: [0, 0.25], sideTop: [8.5, 0], centre: [0, 4.25], side: [10, 4.25] };
const TEMPLATE_SIZE = { width: 10, height: 7.25 };
/** How far below the level cut the template goes on, as a share of what's above it. */
const TEMPLATE_BELOW = 0.7;

let marks: Record<TummyMark, paper.Point> | null = null;
/** The way up the centre seam as an older one was made with, until its marks are moved. */
let savedUp: paper.Point | null = null;
let darts: TummyDart[] = [];
/** How many darts were asked for, if it's been chosen. */
let wanted: 1 | 2 | null = null;
/** The darts are as they were placed or saved; until then they go where they're found. */
let dartsSet = false;
let found: FoundDart[] = [];
/** The marks are as saved, on the piece: they count as on it even when a step before this one has changed it. */
let asSaved = false;
let onPiece = false;
let dragged: string | null = null;
let plan: TummyPlan | null = null;
let made = false;
let problem: "marksDontFit" | "tooMuch" | null = null;
/** The darts the plan's cuts go through, in its order: all of them, or those that fit. */
let used: TummyDart[] = [];
/** How much shorter the waist gets, where the darts had less to give than the centre lost. */
let waistShorter = 0;

const middleOf = (d: FoundDart) => toPoint(d.legs[0]).add(toPoint(d.legs[1])).divide(2);

/** The dart found near a place on the waist, if there is one. */
function foundNear(at: paper.Point): FoundDart | null {
  const near = found.filter((d) => middleOf(d).getDistance(at) < PICK_REACH);
  return near.sort((a, b) => middleOf(a).getDistance(at) - middleOf(b).getDistance(at))[0] ?? null;
}

const newDart = (at: paper.Point): TummyDart => ({ at, marks: null, from: null, settled: false });
const onFound = (dart: FoundDart): TummyDart => ({ at: middleOf(dart), marks: marksOf(dart), from: dart, settled: true });

/** The dart on the pattern that's made deeper: the one found, as it was, until a mark's moved. */
const dartOf = (d: TummyDart, outline: paper.Path): FoundDart | null => d.from ?? (d.marks && dartFromMarks(outline, d.marks, d.settled));

/** How much longer the centre's made: less than nought for a flat tummy or seat. */
function amountPx(): number {
  const sign = alterState.spreadDirection === "remove" ? -1 : 1;
  return sign * alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** The way the centre seam runs, towards the waist. */
const upCentre = () => savedUp ?? marks!.centreTop.subtract(marks!.centre);

function planFor(outline: paper.Path, px: number, tried = darts): TummyPlan | null {
  const up = marks && upCentre();
  if (!marks || !up || up.length < 1 || !tried.length) return null;
  const cuts = [];
  for (const d of tried) {
    const was = dartOf(d, outline);
    if (d.marks && !was) return null;
    cuts.push(was ? { waist: middleOf(was), tip: toPoint(was.point) } : { waist: d.at, tip: null });
  }
  return tummyPlan(marks.centre, marks.side, cuts, up, px, alterState.seamAllowancePx);
}

/** The plan with every dart, or if they don't fit together, with the first that does by itself. */
function planThatFits(outline: paper.Path, px: number): TummyPlan | null {
  for (const tried of [darts, ...(darts.length > 1 ? darts.map((d) => [d]) : [])]) {
    const fits = planFor(outline, px, tried);
    if (!fits) continue;
    used = tried;
    return fits;
  }
  return null;
}

/** A dart as it is once the cuts have opened: its legs (by the side, by the centre) and its point. */
interface OpenedDart {
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  was: FoundDart | null;
  /** How deep it is, less than nought when its legs have crossed. */
  depth: number;
}

function openedDarts(p: TummyPlan, outline: paper.Path): OpenedDart[] {
  const along = marks!.centre.subtract(marks!.side).normalize();
  return p.uprights.map(({ index, foot, bySide, byCentre }) => {
    const was = dartOf(used[index], outline);
    const at = used[index].at;
    const both = (pt: paper.Point) => bySide.transform(pt).add(byCentre.transform(pt)).divide(2);
    let legs: [paper.Point, paper.Point] = [at, at];
    if (was) {
      const [a, b] = [toPoint(was.legs[0]), toPoint(was.legs[1])];
      legs = a.dot(along) < b.dot(along) ? [a, b] : [b, a];
    }
    const now: [paper.Point, paper.Point] = [bySide.transform(legs[0]), byCentre.transform(legs[1])];
    let tip: paper.Point;
    if (was) {
      const point = toPoint(was.point);
      // A long dart's point is below the level cut, where nothing moves.
      tip = p.partAt(point) === BELOW ? point : both(point);
    } else {
      const bottom = both(foot);
      const upward = now[0].add(now[1]).divide(2).subtract(bottom);
      tip = bottom.add(upward.normalize(Math.min(NEW_TIP_ABOVE, upward.length / 2)));
    }
    return { legs: now, tip, was, depth: now[1].subtract(now[0]).dot(along) };
  });
}

/** Draws a dart where it is now: its cap on the waist and its legs. A V in the cutting line stays a V, and legs that curved still do. */
function drawDart(layer: paper.Layer, outline: paper.Path, dart: OpenedDart, wasCurve: LegCurve) {
  const scope = Engine.paperScope!;
  const { legs, tip, was } = dart;
  const middle = legs[0].add(legs[1]).divide(2);
  const curve = fitCurve(legs, tip, wasCurve);
  let turn: paper.Point | null = null;
  let through = tip;
  if (was?.drawn !== "outline") {
    // Pressed towards the centre, as waist darts are.
    const len = outline.length;
    const at = outline.getNearestLocation(legs[1]).offset;
    const either = [10, -10].map((by) => outline.getPointAt((at + by + len) % len));
    const beyond = either[0].getDistance(legs[0]) > either[1].getDistance(legs[0]) ? either[0] : either[1];
    turn = contouredCap(tip, legs, 1, beyond.subtract(legs[1]), curve);
    through = middle;
  }
  replaceStretch(outline, legs[0], through, legs[1], new scope.Path({ segments: turn ? [legs[0], turn, legs[1]] : legSegments(legs, tip, curve), insert: false }));
  if (was?.drawn !== "outline") drawLegs(layer, outline, legs, tip, curve);
}

/** Takes a dart out of the cutting line: it goes straight across where the cap or V was. */
function takeOff(line: paper.Path, was: FoundDart) {
  const [a, b] = marksOf(was).legs;
  const len = line.length;
  const [from, to] = [a, b].map((leg) => line.getNearestLocation(leg).offset);
  const ahead = (to - from + len) % len;
  // Between its legs the short way round, or by its point.
  const through = was.drawn === "outline" ? toPoint(was.point) : line.getPointAt(ahead <= len / 2 ? (from + ahead / 2) % len : (to + (len - ahead) / 2) % len);
  replaceStretch(line, a, through, b, new Engine.paperScope!.Path.Line({ from: a, to: b, insert: false }));
}

/** Trues the side seam where it bends at its mark, short of the waist. */
function trueSideSeam(line: paper.Path, p: TummyPlan) {
  const { side, sideTop } = marks!;
  const bend = pointAt(line, side);
  const waist = pointAt(line, p.moves[p.partAt(sideTop)].transform(sideTop));
  if (bend) trueSeam(bend, bend, turnedApart(p.moves[BELOW], p.uprights[0].bySide), waist ? [waist] : []);
}

function refresh() {
  if (!Engine.paperScope?.project || alterState.mode !== "tummy_adjustment") return;
  const { origLayer, alteredLayer } = freshCopy();
  made = false;
  problem = null;
  plan = null;
  used = [];
  waistShorter = 0;
  const outline = alteredLayer ? outlineOf(alteredLayer) : null;
  onPiece = !!marks && !!outline && (asSaved || allOnLine(outline, MARK_ORDER.map((key) => marks![key])));
  if (!dartsSet && outline) placeDarts(outline);
  if (onPiece && outline && !dragged) mergeSameDart(outline);
  // The piece isn't changed until the template's marks are all on it.
  if (onPiece && outline) {
    plan = planThatFits(outline, amountPx());
    // With a dart still to be put on the pattern's, it says so there.
    if (!plan && darts.every((d) => !d.marks || dartOf(d, outline))) problem = planThatFits(outline, 0) ? "tooMuch" : "marksDontFit";
  }
  if (plan && outline && alteredLayer && amountPx() !== 0) {
    const opened = openedDarts(plan, outline);
    // One with nothing left of it is taken off, and the waist's joined there: it's shorter by what the dart didn't have to give.
    const isClosed = (d: OpenedDart) => d.depth < NARROWEST;
    waistShorter = opened.reduce((sum, d) => sum + Math.max(0, -d.depth), 0);
    const line = joinOutline(alteredLayer)!;
    // The side seam below the cut stays as it is: it bends at the mark, not from its last point.
    pointAt(line, marks!.side);
    const curves = opened.map((d) => (d.was ? drawnCurve(alteredLayer, line, d.was, true) : STRAIGHT_LEGS));
    // The legs drawn before go, and are drawn again where they are now.
    for (const d of opened) {
      if (d.was) legLines(alteredLayer, line, d.was).forEach((leg) => leg.remove());
      if (d.was && isClosed(d)) takeOff(line, d.was);
    }
    const closedCuts = plan.cuts.filter((_, i) => i > 0 && isClosed(opened[i - 1]));
    moveParts(alteredLayer, { ...plan, stays: isGrainPart, trues: (cut) => closedCuts.includes(cut) });
    opened.forEach((dart, i) => !isClosed(dart) && drawDart(alteredLayer, line, dart, curves[i]));
    trueSideSeam(line, plan);
    made = true;
  }
  if (!made) leftUntouched(alteredLayer, origLayer);
  drawGuides();
}

/** The top of a skirt the marks make: the waist, the side curving out to the level cut, and a little below it. */
function templateShape(m: Record<TummyMark, paper.Point>): paper.Path {
  const scope = Engine.paperScope!;
  const [down, sideDown] = [m.centre.subtract(m.centreTop), m.side.subtract(m.sideTop)];
  const waist = m.sideTop.subtract(m.centreTop);
  return new scope.Path({
    segments: [
      new scope.Segment(m.centreTop, undefined, waist.rotate(down.cross(waist) < 0 ? 5 : -5, new scope.Point(0, 0)).multiply(0.3)),
      new scope.Segment(m.sideTop, waist.multiply(-0.3), down.multiply(0.3).add(sideDown.multiply(0.15))),
      new scope.Segment(m.side, down.multiply(-0.4)),
      m.side.add(down.multiply(TEMPLATE_BELOW)),
      m.centre.add(down.multiply(TEMPLATE_BELOW)),
    ],
    closed: true,
    insert: false,
  });
}

/** The template in the middle of the clear part of the screen, turned the way the piece looks to be. */
function placedTemplate(layer: paper.Layer): Record<TummyMark, paper.Point> {
  const scope = Engine.paperScope!;
  const front = findCentreFrontSide(layer);
  const sideways = front === "top" || front === "bottom";
  const box = templateBox(TEMPLATE_SIZE.width * PX_PER_IN, TEMPLATE_SIZE.height * PX_PER_IN, sideways);
  const per = box.height / TEMPLATE_SIZE.height;
  const turn = front === "top" ? 90 : front === "bottom" ? -90 : 0;
  const at = ([x, y]: [number, number]) =>
    box.topLeft.add(new scope.Point(front === "right" ? TEMPLATE_SIZE.width - x : x, y).multiply(per)).rotate(turn, box.center);
  return { centreTop: at(TEMPLATE.centreTop), sideTop: at(TEMPLATE.sideTop), centre: at(TEMPLATE.centre), side: at(TEMPLATE.side) };
}

/**
 * The guides: the template until it's made, then the gap (or overlap) at the level cut; the cuts, the
 * marks, and what to do next or why it can't be made.
 */
function drawGuides() {
  clearHelpers();
  const outline = originalOutline();
  if (sayNoCuttingLine(outline) || !outline || !marks) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const { centre, side, centreTop, sideTop } = marks;
  const dashed = (from: paper.Point, to: paper.Point) => {
    const line = new scope.Path.Line({ from, to, strokeColor: problem ? GUIDE_WARN : GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  };
  const shape = templateShape(marks);
  if (made && plan) {
    renderOriginalGhost();
    const { hinge, uprights, centreMove } = plan;
    // Along the top of the gap: from the hinge, over each upright cut's end, to the centre.
    const top = [...uprights.map((u) => u.bySide.transform(u.foot)), centreMove.transform(centre)];
    addSpreadWedge(group, [hinge, ...top, centre], alterState.spreadDirection === "remove");
  } else {
    drawTemplateShape(group, shape);
    drawTemplateButtons(group, shape.bounds);
  }
  dashed(side, centre);
  if (onPiece) {
    for (const { index, foot } of plan?.uprights ?? []) {
      const was = dartOf(used[index], outline);
      dashed(was ? middleOf(was) : used[index].at, foot);
    }
    if (plan) addHingeMarker(group, plan.hinge, side, centre);
  }
  const text = new scope.Point(0, 3);
  const across = centre.subtract(side);
  const out = across.length > 1e-6 ? across.normalize(30) : new scope.Point(30, 0);
  const up = centreTop.subtract(centre);
  const above = up.length > 1e-6 ? up.normalize(16) : new scope.Point(0, -16);
  addMark(group, centreTop, "centreTop", t("Tummy.centreTop"), GUIDE_BLUE, out.add(above).add(text));
  addMark(group, sideTop, "sideTop", t("Tummy.sideTop"), GUIDE_BLUE, out.multiply(-1).add(above).add(text));
  addMark(group, centre, "centre", t("Tummy.centre"), GUIDE_BLUE, out.add(text));
  addMark(group, side, "side", t("Tummy.side"), GUIDE_BLUE, out.multiply(-1).add(text));
  darts.forEach((d, i) => drawDartMarks(group, outline, d, i));
  const middle = centre.add(side).divide(2);
  if (!made) {
    // Nearer the centre, clear of a dart's name.
    addHaloText(group, centre.add(across.multiply(-0.2)).subtract(above.divide(zoom)).add(text.divide(zoom)), t("Tummy.level"), 10);
  }
  const below = (made ? middle : middle.subtract(up.multiply(TEMPLATE_BELOW))).subtract(above.multiply(1.6).divide(zoom)).add(text.divide(zoom));
  if (problem) addHaloText(group, below, t(`Tummy.${problem}`), 10, GUIDE_WARN);
  else if (!onPiece || !plan) addHaloText(group, below, t(onPiece ? "Dart.putOnDart" : "Tummy.putOnPiece"), 11);
  // What's different from what was asked for, without stopping it.
  const notes = [
    ...(plan && used.length < darts.length ? [t("Tummy.dartLeftOut")] : []),
    ...(made && waistShorter > 1 ? [t("Tummy.waistShorter").replace("{amount}", `${formatFractionOrDecimal(waistShorter / (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN), alterState.spreadUnit, 16)} ${alterState.spreadUnit}`)] : []),
  ];
  notes.forEach((note, i) => addHaloText(group, below.subtract(above.multiply(i).divide(zoom)), note, 10, GUIDE_WARN));
  group.bringToFront();
}

/** A dart's marks: one on the waist for a new dart, or the legs and tip of one on the pattern. */
function drawDartMarks(group: paper.Group, outline: paper.Path, d: TummyDart, i: number) {
  const scope = Engine.paperScope!;
  const text = new scope.Point(0, 3);
  if (!d.marks) {
    // Named inside the piece, clear of the template's buttons.
    const inward = marks!.centre.subtract(marks!.centreTop);
    return addMark(group, d.at, `dart${i}`, t("Tummy.newDart"), GUIDE_BLUE, (inward.length > 1e-6 ? inward.normalize(18) : new scope.Point(0, 18)).add(text));
  }
  const { tip, legs } = d.marks;
  const dart = dartOf(d, outline);
  if (dart) drawReplacedLegs(group, layerNamed(alterState.originalLayerName)!, outline, dart);
  if (!made) {
    const shape = new scope.Path({ segments: [legs[0], tip, legs[1]], closed: true, strokeColor: GUIDE_BLUE, strokeWidth: 1.2, strokeScaling: false, dashArray: [4, 4] });
    shape.fillColor = guideTint(0.2);
    shape.data = { isHelper: true };
    group.addChild(shape);
  }
  const middle = legs[0].add(legs[1]).divide(2);
  const down = tip.getDistance(middle) > 1e-6 ? tip.subtract(middle).normalize(18) : new scope.Point(0, 18);
  legs.forEach((leg, n) => {
    const out = leg.subtract(middle);
    // Once they're on a dart, only the tip is named, so two darts' names don't run into each other.
    addMark(group, leg, `dart${i}-leg${n}`, dart ? "" : t("Dart.leg"), GUIDE_BLUE, (out.length > 1e-6 ? out.normalize(22) : down.multiply(-1)).add(text));
  });
  addMark(group, tip, `dart${i}-tip`, t(dart ? "Tummy.dart" : "Dart.point"), GUIDE_BLUE, down.add(text));
}

/**
 * The darts, until they're changed by hand: evenly along the template's waist, then, once it's on the
 * piece, on the waist darts found there, or new ones over the level cut.
 */
function placeDarts(outline: paper.Path) {
  if (!marks) return;
  const { centreTop, sideTop } = marks;
  if (!onPiece) {
    const count = wanted ?? 1;
    darts = Array.from({ length: count }, (_, i) => newDart(sideTop.add(centreTop.subtract(sideTop).multiply((i + 1) / (count + 1)))));
    return;
  }
  const up = upCentre();
  // Down from the waist, not in from the side, and one the level cut can go through.
  const waist = found.filter((d) => {
    const run = middleOf(d).subtract(toPoint(d.point));
    return run.length > 1 && run.normalize().dot(up.normalize()) > 0.7 && !!planFor(outline, 0, [onFound(d)]);
  });
  darts = waist.slice(0, wanted ?? 2).map(onFound);
  if (darts.length === 2 && !planFor(outline, 0)) darts = darts.slice(0, 1);
  if (!darts.length) darts = spacedDarts(outline, wanted ?? 1).map(newDart);
  else if (wanted === 2 && darts.length === 1) addSecondDart(outline);
}

/** The way up from the level cut, square to it. */
function squareUp(): paper.Point {
  const up = marks!.centre.subtract(marks!.side).rotate(90, new Engine.paperScope!.Point(0, 0));
  return up.dot(upCentre()) < 0 ? up.multiply(-1) : up;
}

/** `count` places on the waist, evenly spaced over the level cut. */
function spacedDarts(outline: paper.Path, count: number): paper.Point[] {
  const { centre, side } = marks!;
  return Array.from({ length: count }, (_, i) => side.add(centre.subtract(side).multiply((i + 1) / (count + 1))))
    .map((from) => rayHit(outline, from, squareUp()))
    .filter((p): p is paper.Point => !!p);
}

/** Where a dart is on the waist: its mark, or the middle of its legs. */
const placeOf = (d: TummyDart) => (d.marks ? d.marks.legs[0].add(d.marks.legs[1]).divide(2) : d.at);

/** A second dart, on another found on the waist, or in the middle of the wider side of the first. */
function addSecondDart(outline: paper.Path) {
  const [first] = darts;
  const other = onPiece && found.map(onFound).find((d) => d.at.getDistance(placeOf(first)) > PICK_REACH && !!planFor(outline, 0, [first, d]));
  if (other) {
    darts = [first, other];
    return;
  }
  const [from, to] = onPiece ? [marks!.side, marks!.centre] : [marks!.sideTop, marks!.centreTop];
  const across = to.subtract(from);
  const at = placeOf(first).subtract(from).dot(across) / across.dot(across);
  const between = from.add(across.multiply(at > 0.5 ? at / 2 : (1 + at) / 2));
  const hit = onPiece ? rayHit(outline, between, squareUp()) : between;
  if (hit) darts = [first, newDart(hit)];
}

/** Two darts put on the same one are that one: there's nothing between them to turn. */
function mergeSameDart(outline: paper.Path) {
  if (darts.length < 2 || darts.some((d) => d.marks && !dartOf(d, outline))) return;
  const mouth = Math.max(...darts.map((d) => (d.marks ? d.marks.legs[0].getDistance(d.marks.legs[1]) : 0)));
  if (placeOf(darts[0]).getDistance(placeOf(darts[1])) >= mouth / 2) return;
  // The one that was found, or marked, over a new one.
  darts = [darts.find((d) => d.from) ?? darts.find((d) => d.marks) ?? darts[0]];
}

/** The darts, from the side to the centre: which each is, and whether it's one that's on the pattern. */
export function tummyDarts(): { index: number; onPattern: boolean }[] {
  if (!marks) return [];
  const along = marks.centre.subtract(marks.side);
  return darts
    .map((d, index) => ({ index, onPattern: !!d.marks, at: placeOf(d).dot(along) }))
    .sort((a, b) => a.at - b.at)
    .map(({ index, onPattern }) => ({ index, onPattern }));
}

/** One or two darts. */
export function setTummyDarts(count: 1 | 2) {
  const outline = originalOutline();
  if (!outline || !marks) return;
  wanted = count;
  if (dartsSet && count < darts.length) darts = darts.slice(0, 1);
  else if (dartsSet && count > darts.length) addSecondDart(outline);
  refresh();
}

/** Makes a dart one that's on the pattern (the one found there, or marks to put on it), or a new one. */
export function setTummyDartOnPattern(index: number, on: boolean) {
  const outline = originalOutline();
  const dart = darts[index];
  if (!outline || !marks || !dart || !!dart.marks === on) return;
  dartsSet = true;
  const at = placeOf(dart);
  const near = on && onPiece ? foundNear(at) : null;
  // Not one that the other dart's on.
  if (near && !darts.some((d) => d.from === near)) darts[index] = onFound(near);
  else if (on) {
    // Off the edge, so it isn't made until it's been put on the dart.
    const zoom = Engine.settings?.zoom || 1;
    const down = marks.centre.subtract(marks.centreTop);
    const half = down.rotate(90, new Engine.paperScope!.Point(0, 0)).normalize(Math.max(PX_PER_IN / 2, 30 / zoom));
    const top = at.add(down.multiply(0.2));
    darts[index] = { at, marks: { tip: at.add(down.multiply(0.8)), legs: [top.add(half), top.subtract(half)] }, from: null, settled: false };
  } else darts[index] = newDart(onPiece ? outline.getNearestPoint(at) : at);
  refresh();
}

/** Moves the template, off the piece until it's let go. */
function moveTemplate(to: (p: paper.Point) => paper.Point) {
  if (!marks) return;
  leaveSaved();
  for (const key of MARK_ORDER) marks[key] = to(marks[key]);
  darts = darts.map((d) => ({ ...d, at: to(d.at), marks: d.marks && moveMarks(d.marks, to), from: null, settled: false }));
  onPiece = false;
  plan = null;
  problem = null;
  drawGuides();
}

/** The marks are where they're put by hand from now on, not as they were saved. */
function leaveSaved() {
  asSaved = false;
  savedUp = null;
}

/** The marks at the waist for one saved before it had them: up each seam to its corner. */
function waistMarks(outline: paper.Path | null, centre: paper.Point, side: paper.Point, toWaist: paper.Point) {
  const { Point } = Engine.paperScope!;
  /** Which way along the line goes up from a mark, and the way the seam's going there. */
  const upFrom = (mark: paper.Point) => {
    const len = outline!.length;
    const at = outline!.getNearestLocation(mark).offset;
    const along = outline!.getPointAt((at + 10) % len).subtract(outline!.getPointAt((at - 10 + len) % len));
    const way: 1 | -1 = along.dot(toWaist) < 0 ? -1 : 1;
    return { at, way, up: along.multiply(way) };
  };
  if (!outline) return { up: toWaist, centreTop: centre.add(toWaist), sideTop: side.add(toWaist) };
  const [byCentre, bySide] = [upFrom(centre), upFrom(side)];
  const top = (from: ReturnType<typeof upFrom>, mark: paper.Point) => (seamEnd(outline, from.at, from.way)?.point ?? outline.getNearestPoint(mark.add(toWaist))).clone();
  return { up: byCentre.up.length > 0 ? byCentre.up : new Point(0, -1), centreTop: top(byCentre, centre), sideTop: top(bySide, side) };
}

function settings(): TummySettings | null {
  if (!marks || !darts.length) return null;
  return {
    marks: { centreTop: toXY(marks.centreTop), sideTop: toXY(marks.sideTop), centre: toXY(marks.centre), side: toXY(marks.side) },
    ...(savedUp ? { upTo: toXY(marks.centre.add(savedUp)) } : {}),
    darts: darts.map((d) => ({
      at: toXY(placeOf(d)),
      marked: d.marks && { tip: toXY(d.marks.tip), legs: [toXY(d.marks.legs[0]), toXY(d.marks.legs[1])], found: !!d.from },
    })),
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
    seamAllowance: alterState.seamAllowanceStr,
    seamAllowanceUnit: alterState.seamAllowanceUnit,
  };
}

/** Opens it as it was saved. */
function openSaved(saved: TummySettings) {
  const [centre, side] = [toPoint(saved.marks.centre), toPoint(saved.marks.side)];
  darts = saved.darts.map(({ at, marked }) => {
    const near = marked === undefined || marked?.found ? foundNear(toPoint(at)) : null;
    if (near) return onFound(near);
    const kept = marked && { tip: toPoint(marked.tip), legs: [toPoint(marked.legs[0]), toPoint(marked.legs[1])] as DartMarks["legs"] };
    return { at: toPoint(at), marks: kept ?? null, from: null, settled: true, placed: ["leg0", "leg1", "tip"] };
  });
  const { centreTop, sideTop } = saved.marks;
  if (centreTop && sideTop) {
    marks = { centreTop: toPoint(centreTop), sideTop: toPoint(sideTop), centre, side };
    savedUp = saved.upTo ? toPoint(saved.upTo).subtract(centre) : null;
  } else {
    const toWaist = darts.reduce((sum, d) => sum.add(placeOf(d)), new Engine.paperScope!.Point(0, 0)).divide(darts.length).subtract(centre);
    const { up, ...tops } = waistMarks(originalOutline(), centre, side, toWaist);
    marks = { ...tops, centre, side };
    savedUp = up;
  }
  asSaved = dartsSet = true;
  wanted = darts.length === 2 ? 2 : 1;
  alterState.spreadUnit = saved.unit;
  useSeamAllowance(saved.seamAllowance, saved.seamAllowanceUnit);
}

export const tummyAdjustment: AlterationDef<TummySettings> = {
  version: 2,
  // The first version had marks only on the level cut, and a place on the waist for each dart.
  upgrade: (old) => {
    const saved = old.settings as (Omit<TummySettings, "marks" | "darts"> & { centre: XY; side: XY; darts: XY[] }) | undefined;
    if (!saved?.centre || !saved.side || !saved.darts?.length) return null;
    const { centre, side, darts: at, ...rest } = saved;
    return { ...rest, marks: { centreTop: null, sideTop: null, centre, side }, darts: at.map((p) => ({ at: p })) };
  },
  start(saved) {
    tummyAdjustment.reset();
    const original = layerNamed(alterState.originalLayerName);
    found = original ? dartsOn(original) : [];
    alterState.spreadDirection = saved?.direction ?? "add";
    alterState.spreadAmount = saved?.amount ?? 0;
    if (saved) openSaved(saved);
    else if (original) marks = placedTemplate(original);
    refresh();
  },
  refresh,
  isReady: () => made,
  current: settings,
  finish() {
    refresh();
    const piece = layerNamed(alterState.alteredLayerName);
    const saved = settings();
    return piece && saved && made ? { pieces: [piece], settings: saved } : null;
  },
  reset() {
    forgetSizes();
    marks = savedUp = wanted = plan = problem = dragged = null;
    darts = [];
    used = [];
    found = [];
    waistShorter = 0;
    dartsSet = asSaved = onPiece = made = false;
  },
  template: {
    // Shown (to move, turn and flip) until it's made.
    area: () => (marks && !made ? templateShape(marks) : null),
    move: (delta) => moveTemplate((p) => p.add(delta)),
    turn: (degrees, centre) => moveTemplate((p) => p.rotate(degrees, centre)),
    flip: (upAndDown) => {
      const centre = marks && templateShape(marks).bounds.center;
      if (centre) moveTemplate(flippedAbout(centre, upAndDown));
    },
    // Marks let go of near what they go on go onto it.
    settle: () => {
      const original = layerNamed(alterState.originalLayerName);
      const outline = originalOutline();
      if (!marks || !original || !outline) return;
      for (const key of MARK_ORDER) marks[key] = snappedToLine(outline, marks[key]);
      darts = darts.map((d) => ({ ...d, at: snappedToLine(outline, d.at), marks: d.marks && snapMarks(original, outline, d.marks) }));
      refresh();
    },
  },
  drawGuides,
  handles: () => [
    ...(marks ? MARK_ORDER.map((key) => ({ key, point: marks![key] })) : []),
    ...darts.flatMap((d, i) =>
      d.marks
        ? [...d.marks.legs.map((point, n) => ({ key: `dart${i}-leg${n}`, point })), { key: `dart${i}-tip`, point: d.marks.tip }]
        : [{ key: `dart${i}`, point: d.at }],
    ),
  ],
  moveHandle(key, pt) {
    const original = layerNamed(alterState.originalLayerName);
    const outline = originalOutline();
    if (!original || !outline || !marks) return;
    dragged = key;
    if (key in marks) {
      leaveSaved();
      marks[key as TummyMark] = snappedToLine(outline, pt);
    } else {
      const [, i, mark] = /^dart(\d)(?:-(\w+))?$/.exec(key) ?? [];
      const dart = darts[Number(i)];
      if (!dart) return;
      dartsSet = true;
      darts[Number(i)] = dart.marks && mark
        ? { at: dart.at, marks: dragMark(original, outline, dart.marks, mark, pt), from: null, settled: false, placed: [...(dart.placed ?? []), mark] }
        : newDart(onPiece ? outline.getNearestPoint(pt) : snappedToLine(outline, pt));
    }
    refresh();
  },
  dropHandle() {
    const [, i, mark] = /^dart(\d)-(\w+)$/.exec(dragged ?? "") ?? [];
    dragged = null;
    const dart = darts[Number(i)];
    const original = layerNamed(alterState.originalLayerName);
    const outline = originalOutline();
    // Worked out again now it's let go, in case it's been put on the other dart.
    if (!dart?.marks || !original || !outline) return refresh();
    if (mark === "tip") {
      // Dropped on the tip of a dart that was found: that one, legs and all, unless they've been placed by hand.
      const other = !dart.placed?.some((key) => key !== "tip") && found.find((d) => toPoint(d.point).getDistance(dart.marks!.tip) < 1 && !darts.some((o) => o.from === d));
      if (other) darts[Number(i)] = onFound(other);
    } else if (!dart.placed?.includes("tip")) {
      // With both legs on theirs, the tip can go to where they meet, if it hasn't been placed.
      darts[Number(i)] = { ...dart, marks: { ...dart.marks, tip: snapTip(original, outline, dart.marks) } };
    }
    refresh();
  },
  summary: (s) => t(s.direction === "remove" ? "Tummy.flatAmount" : "Tummy.fullAmount").replace("{amount}", `${formatFractionOrDecimal(s.amount, s.unit, 16)} ${s.unit}`),
};
