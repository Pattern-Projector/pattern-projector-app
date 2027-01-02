/**
 * Changing a dart that's on the pattern, all on the one set of marks (plans/change-a-dart.md). There are two tools: Change a dart
 * sets how deep it is, how long, and the shape of its legs, and Move a dart moves some or all of it somewhere else.
 * A step that did both, from when they were one tool, opens with everything.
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
import { applyDart, depthMade, depthPx, depthSummary, isCutShort, keepSeamLength, nearerEnd, planDart, type DartPlan } from "./dart-depth";
import { curveThrough, drawnCurve, fitCurve, fullestOn, HALFWAY, sameCurve, shareOf, STRAIGHT_LEGS, type LegCurve } from "./dart-contour";
import { freshCopy, furthestPoint, joinOutline, layerNamed, originalOutline, outlineOf, PX_PER_IN, toPoint, toXY, type FoundDart } from "./dart-geometry";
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

/** Change a dart, Move a dart, or both in one, for a step that did both. */
export type DartTool = "change" | "move" | "changeAndMove";

/** The leg the dart on the pattern is pressed toward, in the order the cutting line runs. Null until it's chosen: it's as it's drawn. */
let ownPress: 0 | 1 | null = null;
/** Which tool is open. */
let tool: DartTool = "change";
/** Keep seam length, and which end of the seam it's lengthened at: null for the one farther from the dart. */
let keepLength = false;
let end: 0 | 1 | null = null;
/** Where the seam was lengthened to, the last time it was: the end's handle. */
let lengthenedTo: paper.Point | null = null;
/** The dart on the pattern is a V in the cutting line. */
let isV = false;
/**
 * How much wider the dart is where it's fullest for the curve of its legs, in inches: more than nought is fitted, less is looser.
 * Null until it's chosen: they're as they're drawn.
 */
let contour: number | null = null;
/** How far from the point to the seam the legs are fullest, from 0 to 1. Null until it's chosen. */
let contourAt: number | null = null;
/** Contour's in the toolbar, and its mark on the dart. */
let showsContour = false;
/** While the Curve mark's dragged: how far it's drawn from where the leg's fullest. */
let curveGrip: paper.Point | null = null;
/** Legs the pattern came with keep their curve. Not in steps from before there was contour, which drew them straight. */
let keepsShape = true;
/** How the legs of the dart on the pattern curve. */
let drawn = STRAIGHT_LEGS;
let made = false;
/** The dart as it was last made deeper or shallower. */
let deepened: DartPlan | null = null;
/** The dart as it is now: the new one once there is one, else the one on the pattern. What the New point and Curve marks are on. Null when it's closed. */
let shown: { legs: [paper.Point, paper.Point]; tip: paper.Point; curve: LegCurve } | null = null;
/** While New point's dragged: how far the mark is from the point, where the apex was, and whether the apex has been taken along. */
let grip: { by: paper.Point; apex: paper.Point; pushed: boolean } | null = null;
/** The point was dragged past the piece's edge, and stopped short of it. */
let stoppedShort = false;
/** Why it couldn't all be done, when it couldn't. */
let problem: "offSeam" | "noRoom" | "tooDeep" | "tooLong" | "tooShallow" | "noneLeft" | "contourMost" | ReturnType<typeof moveProblem> = null;

function refresh() {
  const { origLayer, alteredLayer } = freshCopy();
  clearHelpers();
  made = false;
  deepened = lengthenedTo = shown = problem = null;
  drawn = STRAIGHT_LEGS;
  const depth = depthPx();
  if (alteredLayer) {
    // Making it deeper changes only the line it's on. The rest needs the cutting line in one.
    const changes = depth !== 0 || movesDart() || ownPress !== null || contour !== null;
    const outline = changes && (depth === 0 || movesDart()) ? joinOutline(alteredLayer) : outlineOf(alteredLayer);
    const dart = outline && followMarks(outline);
    isV = dart?.drawn === "outline";
    if (dart) drawn = drawnCurve(alteredLayer, outline, dart, !keepsShape);
    if (dart) shown = { legs: [toPoint(dart.legs[0]), toPoint(dart.legs[1])], tip: toPoint(dart.point), curve: drawn };
    if (!changes || !dart) leftUntouched(alteredLayer, origLayer);
    else if (depth === 0) moveIt(alteredLayer, outline, dart);
    else deepen(alteredLayer, outline, dart, depth);
  }
  if (made && !problem && shown && contour !== null && Math.abs(contour) * PX_PER_IN - Math.abs(shown.curve.bow) > 1) problem = "contourMost";
  if (made && !problem && stoppedShort) problem = "tooLong";
  drawGuides();
}

/** The curve that's been chosen, or if none has, `asDrawn`. */
const chosenCurve = (asDrawn: LegCurve): LegCurve => (contour === null ? asDrawn : { bow: contour * PX_PER_IN, at: contourAt ?? (drawn.bow ? drawn.at : HALFWAY) });

/** How the dart on the pattern's legs are to curve: as was chosen, unless that's for the new dart. */
const ownCurve = () => (opensNew() ? drawn : chosenCurve(drawn));

/** Moves the dart, whose legs are now as curved as `was`. One that's split shares its curve out with the new dart. */
function moveIt(altered: paper.Layer, outline: paper.Path, dart: FoundDart, was = drawn) {
  const part = opensNew() ? movePart() : 0;
  const curves = { drawn: was, own: shareOf(ownCurve(), 1 - part), opened: chosenCurve(shareOf(drawn, part)) };
  const plan = applyMove(altered, outline, dart, ownPress, curves);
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
  const plan = planDart(outline, dart, depth, ownPress ?? drawnPress(outline, dart, drawn), ownCurve());
  made = !!plan && applyDart(altered, outline, plan);
  if (!plan || !made) return void (problem = plan ? "offSeam" : "noRoom");
  deepened = plan;
  shown = plan.closes ? null : plan;
  if (keepLength) lengthenedTo = keepSeamLength(altered, plan, end, otherDarts(dart));
  if (plan.closes) problem = movesDart() ? "noneLeft" : plan.depth - depth > 1 ? "tooShallow" : null;
  else if (movesDart()) moveIt(altered, outlineOf(altered)!, { ...dart, legs: plan.legs, point: plan.tip }, plan.curve);
  if (!problem && isCutShort(plan)) problem = "tooDeep";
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
  const curve = curveMark();
  if (!curve) return;
  const line = new Engine.paperScope!.Path.Line({ from: curve.on, to: curve.at, strokeColor: GUIDE_BLUE, strokeWidth: 1, strokeScaling: false, data: { isHelper: true } });
  getHelperGroup().addChild(line);
  addMark(getHelperGroup(), curve.at, "curve", t("Dart.curve"), GUIDE_BLUE, curve.out.multiply(NAME_AWAY / 2).add(toPoint({ x: 0, y: 3 })));
}

const middleOf = (legs: [paper.Point, paper.Point]) => legs[0].add(legs[1]).divide(2);

/**
 * Where the New point mark is: on the dart's point, or as far along from it toward the seam as keeps it clear of the
 * marks that are there, as the apex is to start with.
 */
function pointMark(): paper.Point | null {
  // Move a dart sets only the new dart's.
  if (!shown || (tool === "move" && !opensNew())) return null;
  if (grip) return shown.tip.add(grip.by);
  const zoom = Engine.settings?.zoom || 1;
  const reach = middleOf(shown.legs).subtract(shown.tip);
  const at = (by: number) => shown!.tip.add(reach.normalize(by));
  const isClear = (p: paper.Point) => marksAtPoint().every((m) => m.getDistance(p) >= CLEAR_OF_MARKS / zoom);
  const most = Math.min((2 * CLEAR_OF_MARKS) / zoom, reach.length / 2);
  for (let by = 0; by < most; by += 2 / zoom) if (isClear(at(by))) return at(by);
  return at(most);
}

/** The leg the Curve mark's on: the one across the dart from New point's name. */
const curveLeg = (dart: NonNullable<typeof shown>): 0 | 1 => {
  const side = (leg: paper.Point) => middleOf(dart.legs).subtract(dart.tip).cross(leg.subtract(dart.tip));
  return side(dart.legs[0]) < side(dart.legs[1]) ? 0 : 1;
};

/** Where the Curve mark is, while contour's on: where the leg's fullest, or as far out from there as keeps it clear of the other marks. */
function curveMark(): { on: paper.Point; at: paper.Point; out: paper.Point } | null {
  if (!shown || !hasContour()) return null;
  const which = curveLeg(shown);
  const at = shown.curve.bow ? shown.curve.at : (contourAt ?? HALFWAY);
  const on = fullestOn(shown.legs, shown.tip, which, { bow: shown.curve.bow, at });
  const out = fullestOn(shown.legs, shown.tip, which, { bow: 2, at }).subtract(fullestOn(shown.legs, shown.tip, which, { bow: 0, at }));
  if (curveGrip) return { on, at: on.add(curveGrip), out };
  const zoom = Engine.settings?.zoom || 1;
  const others = [...moveHandles().map((h) => h.point), pointMark(), lengthenedTo].filter((p): p is paper.Point => !!p);
  const isClear = (p: paper.Point) => others.every((m) => m.getDistance(p) >= CLEAR_OF_MARKS / zoom);
  let by = 0;
  while (by < 2 * CLEAR_OF_MARKS && !isClear(on.add(out.multiply(by / zoom)))) by += 2;
  return { on, at: on.add(out.multiply(by / zoom)), out };
}

/** Drags the leg where it's fullest: out or in for how much, and along it for where. */
function dragCurve(pt: paper.Point) {
  const mark = curveMark();
  if (!shown || !mark) return;
  curveGrip ??= mark.at.subtract(mark.on);
  const { bow, at } = curveThrough(shown.legs, shown.tip, curveLeg(shown), pt.subtract(curveGrip));
  // Halfway is easy to put it back to.
  contourAt = Math.abs(at - HALFWAY) < 0.03 ? HALFWAY : Math.round(at * 100) / 100;
  // To the 16th or millimetre the toolbar shows, and no more than there's room for.
  const per = alterState.spreadUnit === "cm" ? 25.4 : 16;
  const inches = Math.round((bow / PX_PER_IN) * per) / per;
  const fits = fitCurve(shown.legs, shown.tip, { bow: inches * PX_PER_IN, at: contourAt }).bow / PX_PER_IN;
  change.setContour(Math.abs(fits) < Math.abs(inches) ? Math.trunc(fits * per) / per : inches);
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
  const outline = originalOutline();
  // From the point it has now, as the middle of a V's mouth is off the piece.
  const asked = middle.add(reach.normalize(along));
  const reached = (isPast && outline && furthestPoint(outline, shown.tip, asked)) || null;
  stoppedShort = isPast && reached !== asked;
  if (isPast) {
    if (!reached) return refresh();
    setMoveSetBack(0, reached);
  }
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

/** The tool a saved step opens in: the one that does what it did. */
function toolFor(saved: AddDartSettings | MoveDartSettings | ChangeDartSettings): DartTool {
  if (saved.kind !== "move" && saved.kind !== "change") return "change";
  const { part = 1 } = saved;
  if (part === 0) return "change";
  const reshapes = saved.kind === "change" && (saved.depth > 0 || saved.contour !== undefined);
  // With only some of it moved, the dart that's left can be pressed the other way or have its point set too.
  const changesRest = part < 1 && (!!saved.setsOwnPoint || (saved.kind === "change" && saved.ownPress !== undefined));
  return reshapes || changesRest ? "changeAndMove" : "move";
}

/**
 * Starts `offered`, on the first dart found or on marks to put on one, or the tool for a step that was saved. Gives which tool it
 * is, or null if what was saved isn't of a dart on the pattern: that's a new dart, or a wedge.
 */
export function startChange(offered: DartTool, saved?: AddDartSettings | MoveDartSettings | ChangeDartSettings): DartTool | null {
  reset();
  tool = saved ? toolFor(saved) : offered;
  if (saved) {
    const deepens = saved.kind === "move" ? null : saved;
    ownPress = (saved.kind === "change" ? saved.ownPress : deepens && (deepens as AddDartSettings).press) ?? null;
    keepLength = !!deepens?.keepLength;
    end = deepens?.lengthenEnd ?? null;
    contour = (saved.kind === "change" ? saved.contour : null) ?? null;
    contourAt = (saved.kind === "change" ? saved.contourAt : null) ?? null;
    keepsShape = saved.kind === "change" && !!saved.keepsShape;
    alterState.spreadDirection = deepens?.direction ?? "add";
  }
  startMove(saved && asMove(saved), { refresh, apexFollows: !!saved && (saved.kind ?? "add") === "add", canMove: tool !== "change", canSetLength: tool !== "move" });
  return moveSourceIsDart() ? tool : null;
}

function settings(): ChangeDartSettings | null {
  const move = moveSettings();
  if (!move?.marked) return null;
  const { marked, apex, target, setBack, setsOwnPoint, press, swapSide, unit, part = 1 } = move;
  return {
    kind: "change",
    marked,
    depth: depthMade(deepened),
    direction: alterState.spreadDirection,
    ...(ownPress !== null ? { ownPress } : {}),
    ...(keepLength ? { keepLength, ...(end !== null ? { lengthenEnd: end } : {}) } : {}),
    ...(contour !== null ? { contour, ...(contourAt !== null ? { contourAt } : {}) } : {}),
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

/** Pressing it the other way is the new dart's: once there is one, or in Move a dart. */
const pressesNew = () => tool === "move" || opensNew();

const hasContour = () => showsContour || contour !== null;

function reset() {
  ownPress = end = contour = contourAt = curveGrip = null;
  keepsShape = true;
  showsContour = false;
  drawn = STRAIGHT_LEGS;
  keepLength = made = stoppedShort = false;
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
    const curve = curveMark();
    return [...(curve ? [{ key: "curve", point: curve.at }] : []), ...moveHandles(), ...(lengthenedTo ? [{ key: "end", point: lengthenedTo }] : []), ...(at ? [{ key: "newPoint", point: at }] : [])];
  },
  moveHandle(key: string, pt: paper.Point) {
    if (key === "newPoint") return dragPoint(pt);
    if (key === "curve") return dragCurve(pt);
    if (key !== "end") {
      stoppedShort = false;
      return moveMoveHandle(key, pt);
    }
    // Dragged toward the seam's other end: lengthened there instead.
    end = (deepened && nearerEnd(layerNamed(alterState.alteredLayerName), deepened, pt)) ?? end;
    refresh();
  },
  dropHandle() {
    if (grip || curveGrip) {
      grip = curveGrip = null;
      drawGuides();
    }
    dropMoveHandle();
  },
  reset,
  /** Which leg is pressed toward: the new dart's, once there is one. */
  press(): 0 | 1 {
    return pressesNew() ? movePress() : ownPress ?? pressAsDrawn();
  },
  isPressedOver: () => (pressesNew() ? movePress() === 1 : ownPress !== null && ownPress !== pressAsDrawn()),
  pressOtherWay() {
    if (pressesNew()) return pressMoveOtherWay();
    ownPress = change.press() === 0 ? 1 : 0;
    refresh();
  },
  keepsLength: () => keepLength,
  setKeepsLength(on: boolean) {
    keepLength = on;
    refresh();
  },
  /** How curved the legs are, in inches: the new dart's, once there is one. */
  contour: () => contour ?? (drawn.bow * (opensNew() ? movePart() : 1)) / PX_PER_IN,
  setContour(inches: number) {
    contour = inches;
    if (!opensNew() && sameCurve(chosenCurve(drawn), drawn)) contour = null;
    refresh();
  },
  hasContour,
  /** Shows contour in the toolbar, with its mark. Put away, the legs are back to how they're drawn. */
  showContour(on: boolean) {
    showsContour = on;
    if (!on) contour = contourAt = null;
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
