/**
 * Changing a dart that's on the pattern: how deep it is, how long, and how much of it moves somewhere
 * else, all on the one set of marks (plans/change-a-dart.md).
 *
 * It's always worked out in the same order, whatever order it was set in. The dart's made deeper or
 * shallower (dart-depth.ts), and its seam lengthened to match. Then that dart is moved, or its point
 * is (dart-move.ts, which also has the marks, the apex and where the new dart goes). So half of it
 * moved is half of the dart as deepened. The shape of its legs (dart-contour.ts) goes on last: the new dart's, once there is one.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { AddDartSettings, ChangeDartSettings, MoveDartSettings, SpreadUnit } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { applyDart, depthPx, depthSummary, keepSeamLength, nearerEnd, planDart, type DartPlan } from "./dart-depth";
import { drawnBow, fitBow } from "./dart-contour";
import { freshCopy, joinOutline, layerNamed, originalOutline, outlineOf, PX_PER_IN, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { mouthOf } from "./dart-marks";
import { applyMove, CUP_SET_BACK, drawMoveGuides, drawnPress, dropMoveHandle, followMarks, marksAtPoint, moveApex, moveHandles, moveMoveHandle, movePart, movePress, moveProblem, movesDart, moveSettings, moveSourceIsDart, moveSummary, opensNew, otherDarts, pressMoveOtherWay, setMoveSetBack, startMove } from "./dart-move";
import { addMark, addPressArrow, GUIDE_BLUE } from "./draw";
import { leftUntouched } from "./held-piece";
import { formatFractionOrDecimal } from "./utils";

/** How near the part that turned a point can be and still be on it: the part's a copy that cuts its corners a little. */
const TURNED_WITHIN = 8;

/** How far the New point mark keeps from the marks beside it, and its name from it, on screen. */
const CLEAR_OF_MARKS = 32;
const NAME_AWAY = 38;

/** The leg the dart on the pattern is pressed toward, in the order the cutting line runs. Null until it's chosen: it's as it's drawn. */
let ownPress: 0 | 1 | null = null;
/** Keep seam length, and which end of the seam it's lengthened at: null for the one farther from the dart. */
let keepLength = false;
let end: 0 | 1 | null = null;
/** Where the seam was lengthened to, the last time it was: the end's handle. */
let lengthenedTo: paper.Point | null = null;
/** The dart on the pattern is a V in the cutting line. */
let isV = false;
/**
 * How much wider the dart is halfway down for the curve of its legs, in inches: more than nought is fitted, less is looser.
 * Null until it's chosen: they're as they're drawn.
 */
let contour: number | null = null;
/** Legs the pattern came with keep their curve. Not in steps from before there was contour, which drew them straight. */
let keepsShape = true;
/** How curved the legs of the dart on the pattern are, in pattern units. */
let drawn = 0;
let made = false;
/** The dart as it was last made deeper or shallower. */
let deepened: DartPlan | null = null;
/** The dart as it is now: the new one once there is one, else the one on the pattern. What the New point mark is on. Null when it's closed. */
let shown: { legs: [paper.Point, paper.Point]; tip: paper.Point } | null = null;
/** While New point's dragged: how far the mark is from the point, where the apex was, and whether the apex has been taken along. */
let grip: { by: paper.Point; apex: paper.Point; pushed: boolean } | null = null;
/** Why it couldn't all be done, when it couldn't. */
let problem: "offSeam" | "tooShallow" | "noneLeft" | "contourMost" | ReturnType<typeof moveProblem> = null;

function refresh() {
  const { origLayer, alteredLayer } = freshCopy();
  clearHelpers();
  made = false;
  deepened = lengthenedTo = shown = problem = null;
  drawn = 0;
  const depth = depthPx();
  if (alteredLayer) {
    // Making it deeper changes only the line it's on. The rest needs the cutting line in one.
    const changes = depth !== 0 || movesDart() || ownPress !== null || contour !== null;
    const outline = changes && (depth === 0 || movesDart()) ? joinOutline(alteredLayer) : outlineOf(alteredLayer);
    const dart = outline && followMarks(outline);
    isV = dart?.drawn === "outline";
    if (dart) drawn = drawnBow(alteredLayer, outline, dart, !keepsShape);
    if (dart) shown = { legs: [toPoint(dart.legs[0]), toPoint(dart.legs[1])], tip: toPoint(dart.point) };
    if (!changes || !dart) leftUntouched(alteredLayer, origLayer);
    else if (depth === 0) moveIt(alteredLayer, outline, dart);
    else deepen(alteredLayer, outline, dart, depth);
  }
  if (made && !problem && shown && contour !== null && Math.abs(contour) * PX_PER_IN - Math.abs(fitBow(shown.legs, shown.tip, contour * PX_PER_IN)) > 1) problem = "contourMost";
  drawGuides();
}

/** How curved the dart on the pattern's legs are to be, in pattern units: as was chosen, unless that's for the new dart. */
const ownBow = () => (contour === null || opensNew() ? drawn : contour * PX_PER_IN);

/** Moves the dart, whose legs are now as curved as `was`. One that's split shares its curve out with the new dart. */
function moveIt(altered: paper.Layer, outline: paper.Path, dart: FoundDart, was = drawn) {
  const part = opensNew() ? movePart() : 0;
  const bows = { drawn: was, own: ownBow() * (1 - part), opened: contour === null ? drawn * part : contour * PX_PER_IN };
  const plan = applyMove(altered, outline, dart, ownPress, bows);
  problem = moveProblem();
  if (!plan) return;
  made = true;
  shown = plan.opened ?? plan.left ?? shown;
  // The seam's end can be on the part that turned.
  const turn = plan.turn;
  if (lengthenedTo && turn && (turn.part.contains(lengthenedTo) || turn.part.getNearestPoint(lengthenedTo).getDistance(lengthenedTo) < TURNED_WITHIN)) lengthenedTo = lengthenedTo.rotate(turn.angle, turn.part.firstSegment.point);
}

/** Makes the dart deeper or shallower, then moves the dart that makes. */
function deepen(altered: paper.Layer, outline: paper.Path, dart: FoundDart, depth: number) {
  const plan = planDart(outline, dart, depth, ownPress ?? drawnPress(outline, dart, drawn), ownBow());
  made = !!plan && applyDart(altered, outline, plan);
  if (!plan || !made) return void (problem = "offSeam");
  deepened = plan;
  shown = plan.closes ? null : plan;
  if (keepLength) lengthenedTo = keepSeamLength(altered, plan, end, otherDarts(dart));
  if (plan.closes) problem = movesDart() ? "noneLeft" : plan.depth - depth > 1 ? "tooShallow" : null;
  else if (movesDart()) moveIt(altered, outlineOf(altered)!, { ...dart, legs: plan.legs, point: plan.tip }, plan.bow);
}

function drawGuides() {
  drawMoveGuides(made, problem);
  if (lengthenedTo) addMark(getHelperGroup(), lengthenedTo, "end", t("Dart.lengthened"), GUIDE_BLUE, toPoint({ x: 0, y: -14 }));
  const at = pointMark();
  if (!at || !shown) return;
  // A V's sewn as it's cut, with no way it's pressed.
  if (made && (opensNew() || !isV)) addPressArrow(getHelperGroup(), shown, change.press());
  const along = middleOf(shown.legs).subtract(shown.tip);
  addMark(getHelperGroup(), at, "newPoint", t("Dart.newPoint"), GUIDE_BLUE, along.rotate(90, toPoint({ x: 0, y: 0 })).normalize(NAME_AWAY));
}

const middleOf = (legs: [paper.Point, paper.Point]) => legs[0].add(legs[1]).divide(2);

/**
 * Where the New point mark is: on the dart's point, or as far along from it toward the seam as keeps it clear of the
 * marks that are there, as the apex is to start with.
 */
function pointMark(): paper.Point | null {
  if (!shown) return null;
  if (grip) return shown.tip.add(grip.by);
  const zoom = Engine.settings?.zoom || 1;
  const reach = middleOf(shown.legs).subtract(shown.tip);
  const at = (by: number) => shown!.tip.add(reach.normalize(by));
  const isClear = (p: paper.Point) => marksAtPoint().every((m) => m.getDistance(p) >= CLEAR_OF_MARKS / zoom);
  const most = Math.min((2 * CLEAR_OF_MARKS) / zoom, reach.length / 2);
  for (let by = 0; by < most; by += 2 / zoom) if (isClear(at(by))) return at(by);
  return at(most);
}

/**
 * Drags the dart's point along its middle, which sets how far it is from the apex. Past the apex, the apex goes along,
 * so a dart can be made longer where there's no bust point to put the apex on. Not once there's a new dart, as that turns about it.
 */
function dragPoint(pt: paper.Point) {
  const apex = grip?.apex ?? moveApex();
  const at = pointMark();
  if (!shown || !apex || !at) return;
  grip ??= { by: at.subtract(shown.tip), apex, pushed: false };
  const middle = middleOf(shown.legs);
  const reach = apex.subtract(middle);
  const along = pt.subtract(grip.by).subtract(middle).dot(reach.normalize());
  const isPast = along > reach.length && !opensNew();
  if (isPast) setMoveSetBack(0, middle.add(reach.normalize(along)));
  else {
    // To the 16th or millimetre the toolbar shows.
    const per = alterState.spreadUnit === "cm" ? 25.4 : 16;
    const inches = Math.max(0, reach.length - Math.max(along, 0)) / PX_PER_IN;
    setMoveSetBack(Math.round(inches * per) / per, grip.pushed ? apex : undefined);
  }
  if (isPast) grip.pushed = true;
}

/** The marks, apex and move of a step, as dart-move.ts has them. One that only deepened a dart has its apex at the dart's point, and none of it moved. */
function asMove(saved: AddDartSettings | MoveDartSettings | ChangeDartSettings): MoveDartSettings {
  if (saved.kind === "move") return { ...saved, wedge: 0 };
  if (saved.kind === "change") {
    const { marked, depth, apex, target, part, setBack, setsOwnPoint, press, swapSide, unit } = saved;
    const source = toXY(mouthOf({ legs: marked.legs, point: marked.tip, drawn: "lines" }));
    return { kind: "move", marked, source, apex, target: target ?? source, wedge: depth, part, setBack, setsOwnPoint, press, swapSide, unit };
  }
  const { seamAt, point, amount, unit, marked } = saved;
  return { kind: "move", marked: marked && { ...marked, tip: point }, source: seamAt, apex: point, target: seamAt, wedge: amount, part: 0, setBack: CUP_SET_BACK.B, press: 0, unit };
}

/**
 * Starts it: on the first dart found, or on marks to put on one, or as it was saved by this tool or by the
 * two there were before it. False if what was saved isn't of a dart on the pattern: that's a new dart, or a wedge.
 */
export function startChange(saved?: AddDartSettings | MoveDartSettings | ChangeDartSettings): boolean {
  reset();
  if (saved) {
    const deepens = saved.kind === "move" ? null : saved;
    ownPress = (saved.kind === "change" ? saved.ownPress : deepens && (deepens as AddDartSettings).press) ?? null;
    keepLength = !!deepens?.keepLength;
    end = deepens?.lengthenEnd ?? null;
    contour = (saved.kind === "change" ? saved.contour : null) ?? null;
    keepsShape = saved.kind === "change" && !!saved.keepsShape;
    alterState.spreadDirection = deepens?.direction ?? "add";
  }
  startMove(saved && asMove(saved), { refresh, apexFollows: !!saved && (saved.kind ?? "add") === "add" });
  return moveSourceIsDart();
}

function settings(): ChangeDartSettings | null {
  const move = moveSettings();
  if (!move?.marked) return null;
  const { marked, apex, target, setBack, setsOwnPoint, press, swapSide, unit, part = 1 } = move;
  return {
    kind: "change",
    marked,
    depth: alterState.spreadAmount,
    direction: alterState.spreadDirection,
    ...(ownPress !== null ? { ownPress } : {}),
    ...(keepLength ? { keepLength, ...(end !== null ? { lengthenEnd: end } : {}) } : {}),
    ...(contour !== null ? { contour } : {}),
    ...(keepsShape ? { keepsShape } : {}),
    apex,
    ...(part > 0 ? { target } : {}),
    part,
    setBack,
    ...(setsOwnPoint ? { setsOwnPoint } : {}),
    press,
    ...(swapSide ? { swapSide } : {}),
    unit,
  };
}

function reset() {
  ownPress = end = contour = null;
  keepsShape = true;
  drawn = 0;
  keepLength = made = false;
  deepened = lengthenedTo = shown = grip = problem = null;
}

/** The leg the dart on the pattern is drawn pressed toward. */
function pressAsDrawn(): 0 | 1 {
  const outline = originalOutline();
  const dart = outline && followMarks(outline);
  return dart ? drawnPress(outline, dart, drawn) : 0;
}

/** The shape legs have, as it's named. */
export const contourShape = (inches: number) => (inches > 0 ? "fitted" : inches < 0 ? "looser" : "straight");

function contourSummary(inches: number, unit: SpreadUnit): string {
  const name = t(`Dart.${contourShape(inches)}`);
  return inches === 0 ? name : `${name}, ${formatFractionOrDecimal(Math.abs(unit === "cm" ? inches * 2.54 : inches), unit, 16)} ${unit}`;
}

/** What dart.ts does with it, as with the other dart tools. */
export const change = {
  refresh,
  ready: () => made,
  settings,
  guides: drawGuides,
  handles() {
    const at = pointMark();
    return [...moveHandles(), ...(lengthenedTo ? [{ key: "end", point: lengthenedTo }] : []), ...(at ? [{ key: "newPoint", point: at }] : [])];
  },
  moveHandle(key: string, pt: paper.Point) {
    if (key === "newPoint") return dragPoint(pt);
    if (key !== "end") return moveMoveHandle(key, pt);
    // Dragged toward the seam's other end: lengthened there instead.
    end = (deepened && nearerEnd(layerNamed(alterState.alteredLayerName), deepened, pt)) ?? end;
    refresh();
  },
  dropHandle() {
    if (grip) {
      grip = null;
      drawGuides();
    }
    dropMoveHandle();
  },
  reset,
  /** Which leg is pressed toward: the new dart's, once there is one. */
  press(): 0 | 1 {
    return opensNew() ? movePress() : ownPress ?? pressAsDrawn();
  },
  isPressedOver: () => (opensNew() ? movePress() === 1 : ownPress !== null && ownPress !== pressAsDrawn()),
  pressOtherWay() {
    if (opensNew()) return pressMoveOtherWay();
    ownPress = change.press() === 0 ? 1 : 0;
    refresh();
  },
  keepsLength: () => keepLength,
  setKeepsLength(on: boolean) {
    keepLength = on;
    refresh();
  },
  /** How curved the legs are, in inches: the new dart's, once there is one. */
  contour: () => contour ?? (drawn * (opensNew() ? movePart() : 1)) / PX_PER_IN,
  contourIsSet: () => contour !== null,
  /** Null puts it back to how it's drawn. */
  setContour(inches: number | null) {
    const isAsDrawn = !opensNew() && inches !== null && Math.abs(inches * PX_PER_IN - drawn) < 0.5;
    contour = isAsDrawn ? null : inches;
    refresh();
  },
  /** How much moved, or else how much deeper how curved or how far from the apex it is, when it's only one of those. */
  summary(s: ChangeDartSettings): string {
    if (s.part === 0 && [s.depth > 0, s.setsOwnPoint, s.contour !== undefined].filter(Boolean).length > 1) return "";
    if (s.part === 0 && s.contour !== undefined) return contourSummary(s.contour, s.unit);
    if (s.part === 0 && s.depth > 0) return depthSummary(s.depth, s.unit, s.direction);
    return moveSummary(s);
  },
};
