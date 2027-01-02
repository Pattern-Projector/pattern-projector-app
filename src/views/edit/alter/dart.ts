/**
 * Adding a dart to a seam (The Fitting Book: back neck gaping, p. 84; back waist gaping, p. 232), and which of the dart
 * tools is open: this one, changing or moving one that's on the pattern (dart-change.ts) or a fish-eye.
 *
 * The dart sits on the piece's cutting line at `seamAt`, with its point inside the piece. Its legs
 * are the amount apart along the seam, with a cap on the cutting line between them (dart-depth.ts).
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { AddDartSettings, DartSettings } from "./types";
import { fishEye } from "./dart-fisheye";
import { drawMoveGuides, moveHandles, moveMade, moveMoveHandle, movePress, moveSettings, moveSummary, moveTemplate, pressMoveOtherWay, refreshMove, resetMove, startMove } from "./dart-move";
import type { AlterationDef } from "./registry";
import { forgetSizes } from "./largest-size";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { formatFractionOrDecimal, renderOriginalGhost } from "./utils";
import { dartsOn, freshCopy, furthestPoint, layerNamed, originalOutline, outlineOf, PX_PER_IN, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { leftUntouched } from "./held-piece";
import { applyDart, depthMade, depthPx, isCutShort, depthSummary, keepSeamLength, nearerEnd, planDart, type DartPlan } from "./dart-depth";
import { change, startChange, type DartTool } from "./dart-change";
import { addHaloText, addMark, addPressArrow, GUIDE_BLUE, GUIDE_WARN, sayNoCuttingLine } from "./draw";

/** How far into the piece a new dart's point starts. */
const NEW_LENGTH = 3 * PX_PER_IN;

/** Where a new dart is: on the seam, and its point. */
let seamAt: paper.Point | null = null;
let point: paper.Point | null = null;
/** Where the dart's point is: where it was put, or as near as stays on the piece. Null when there's nowhere. */
let tip: paper.Point | null = null;
/** Which leg the dart is pressed toward (in the order the cutting line runs). */
let press: 0 | 1 = 0;
/** The darts drawn on the piece as it was. */
let found: FoundDart[] = [];
/** Whether the dart worked out, the last time it was. */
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
let problem: "pointOutside" | "noDart" | "noRoom" | "offSeam" | "tooDeep" | "tooLong" | null = null;

function refresh() {
  if (!Engine.paperScope?.project || alterState.mode !== "dart") return;
  const { origLayer, alteredLayer } = freshCopy();
  clearHelpers();
  made = false;
  lastPlan = null;
  problem = null;
  lengthenedTo = null;
  const outline = alteredLayer ? outlineOf(alteredLayer) : null;
  const depth = depthPx();
  tip = outline && seamAt && point && furthestPoint(outline, seamAt, point);
  if (alteredLayer && outline && depth !== 0) {
    lastPlan = seamAt && tip && planDart(outline, { seamAt, tip }, depth, press);
    made = !!lastPlan && applyDart(alteredLayer, outline, lastPlan);
    if (made && keepLength && lastPlan) lengthenedTo = keepSeamLength(alteredLayer, lastPlan, end, found);
    if (!made) problem = lastPlan ? "offSeam" : !tip ? "pointOutside" : depth > 0 ? "noRoom" : "noDart";
    else if (lastPlan && isCutShort(lastPlan)) problem = "tooDeep";
  } else leftUntouched(alteredLayer, origLayer);
  if (!problem && tip && point && tip !== point) problem = "tooLong";
  drawHelpers();
}

/**
 * The guides: the piece as it was, dashed, once the dart's made; a line from the seam to the point
 * before then; the two handles; which way it's pressed; and why it can't be made, when it can't.
 */
function drawHelpers() {
  clearHelpers();
  const outline = originalOutline();
  if (sayNoCuttingLine(outline)) return;
  const at = tip ?? point;
  if (!seamAt || !at) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  if (made) renderOriginalGhost();
  else {
    const line = new scope.Path.Line({ from: seamAt, to: at, strokeColor: GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  }
  if (lastPlan) addPressArrow(group, lastPlan, press);
  const away = seamAt.subtract(at);
  const out = away.length > 1e-6 ? away.normalize(18) : new scope.Point(0, -14);
  addMark(group, seamAt, "seam", t("Dart.seam"), GUIDE_BLUE, out.add(new scope.Point(0, 3)));
  if (lengthenedTo) addMark(group, lengthenedTo, "end", t("Dart.lengthened"), GUIDE_BLUE, new scope.Point(0, -14));
  addMark(group, at, "point", t("Dart.point"), problem === "pointOutside" ? GUIDE_WARN : GUIDE_BLUE, out.multiply(-1).add(new scope.Point(0, 3)));
  // On the dart when it's as long as it can be, as its point's by the piece's edge, and a phone's.
  const note = problem === "tooLong" ? seamAt.add(at).divide(2) : at.add(out.multiply(-2.2).divide(zoom));
  if (problem) addHaloText(group, note, t(`Dart.${problem}`), 10, GUIDE_WARN);
  group.bringToFront();
}

/** Which leg the dart is pressed toward: 0 or 1, in the order the cutting line runs. */
export function dartPress(): 0 | 1 {
  return isOnPattern() ? change.press() : kind === "wedge" ? movePress() : kind === "fishEye" ? fishEye.press() : press;
}

/** Whether it's been pressed the other way from how it starts. */
export const dartIsPressedOver = (): boolean => (isOnPattern() ? change.isPressedOver() : dartPress() === 1);

/** The curve of the legs of the dart being changed, in inches: how much wider it is where it's fullest (fitted), or with a minus, narrower (looser). */
export const dartContour = change.contour;
export const setDartContour = change.setContour;
/** Whether contour's in the toolbar, with its mark on the dart. */
export const showsDartContour = change.hasContour;
export const showDartContour = change.showContour;

/** Whether the seam the dart's on keeps its length. */
export function dartKeepsSeamLength(): boolean {
  return isOnPattern() ? change.keepsLength() : keepLength;
}

export function setDartKeepsSeamLength(on: boolean) {
  if (isOnPattern()) return change.setKeepsLength(on);
  keepLength = on;
  refresh();
}

/** Presses the dart the other way. */
export function pressDartOtherWay() {
  if (isOnPattern()) return change.pressOtherWay();
  if (kind === "wedge") return pressMoveOtherWay();
  if (kind === "fishEye") return fishEye.pressOtherWay();
  press = press === 0 ? 1 : 0;
  refresh();
}

/** A point the length of a new dart into the piece, square to the seam at `at`. */
function inward(outline: paper.Path, at: paper.Point): paper.Point {
  const normal = outline.getNormalAt(outline.getNearestLocation(at).offset);
  const tryOut = at.add(normal.multiply(NEW_LENGTH));
  return outline.contains(tryOut) ? tryOut : at.subtract(normal.multiply(NEW_LENGTH));
}

function settings(): AddDartSettings | null {
  if (!seamAt || !point) return null;
  return {
    seamAt: toXY(seamAt),
    point: toXY(tip ?? point),
    amount: depthMade(lastPlan),
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
    press,
    ...(keepLength ? { keepLength, ...(end !== null ? { lengthenEnd: end } : {}) } : {}),
    marked: null,
  };
}

/** Adding a dart. */
const addDart: AlterationDef<AddDartSettings> = {
  version: 1,
  start(saved) {
    const original = layerNamed(alterState.originalLayerName);
    found = original ? dartsOn(original) : [];
    if (saved) {
      [seamAt, point] = [toPoint(saved.seamAt), toPoint(saved.point)];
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
      // In the middle of the piece's top edge.
      const outline = originalOutline();
      seamAt = outline && outline.getNearestPoint(outline.bounds.topCenter);
      point = outline && seamAt && inward(outline, seamAt);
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
    seamAt = point = tip = null;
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
    ...(seamAt && point ? [{ key: "seam", point: seamAt }, { key: "point", point: tip ?? point }] : []),
    ...(lengthenedTo ? [{ key: "end", point: lengthenedTo }] : []),
  ],
  moveHandle(key, pt) {
    const original = layerNamed(alterState.originalLayerName);
    const outline = original ? outlineOf(original) : null;
    if (!original || !outline) return;
    if (key === "end") {
      // Dragged toward the seam's other end: lengthened there instead.
      end = (lastPlan && nearerEnd(layerNamed(alterState.alteredLayerName), lastPlan, pt)) ?? end;
    } else if (key === "point") point = pt;
    else if (key === "seam" && seamAt && point) {
      // The point comes along.
      const at = outline.getNearestPoint(pt);
      point = point.add(at.subtract(seamAt));
      seamAt = at;
    }
    refresh();
  },
  summary: (s) => depthSummary(s.amount, s.unit, s.direction),
};

/**
 * Which dart tool it is: adding one, changing or moving one that's on the pattern (dart-change.ts), or a fish-eye (dart-fisheye.ts).
 * Moving a wedge (dart-move.ts) isn't offered any more, only opened from a step that did it.
 */
type DartKind = "add" | DartTool | "wedge" | "fishEye";
let kind: DartKind = "add";

/** The tools for a dart that's on the pattern. */
const ON_PATTERN: readonly string[] = ["change", "move", "changeAndMove"] satisfies DartTool[];
const isDartTool = (name: string | undefined): name is DartTool => !!name && ON_PATTERN.includes(name);
const isOnPattern = () => isDartTool(kind);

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

const addOps: KindOps = { refresh: () => addDart.refresh(), ready: () => addDart.isReady(), settings: () => addDart.current(), guides: () => addDart.drawGuides!(), handles: () => addDart.handles!(), moveHandle: (k, p) => addDart.moveHandle!(k, p) };
const moveOps: KindOps = { refresh: refreshMove, ready: moveMade, settings: moveSettings, guides: () => drawMoveGuides(), handles: moveHandles, moveHandle: moveMoveHandle };

const ops = (): KindOps => ({ add: addOps, wedge: moveOps, fishEye, change, move: change, changeAndMove: change })[kind];

/** Adding a dart; or, offered as "change", "move" or "fishEye" (or saved that way), changing one, moving one, or a fish-eye. */
export const dart: AlterationDef<DartSettings> = {
  version: 1,
  // A fish-eye carried across a seam alters the piece there too.
  stepFor: (s) => !(s.kind === "fishEye" && s.other),
  start(saved, preset) {
    forgetSizes();
    if (saved?.kind === "fishEye" || (!saved && preset === "fishEye")) {
      kind = "fishEye";
      return fishEye.start(saved?.kind === "fishEye" ? saved : undefined);
    }
    // A saved step on a dart that's on the pattern opens in the tool that does what it did, whichever made it.
    const tool = saved || isDartTool(preset) ? startChange(isDartTool(preset) ? preset : "change", saved) : null;
    kind = tool ?? (saved?.kind === "move" || (!saved && preset === "wedge") ? "wedge" : "add");
    if (tool) return;
    if (kind === "wedge") startMove(saved?.kind === "move" ? saved : undefined);
    else addDart.start(saved?.kind === undefined || saved.kind === "add" ? saved : undefined);
  },
  refresh: () => ops().refresh(),
  isReady: () => ops().ready(),
  current: () => ops().settings(),
  finish() {
    if (kind === "add") return addDart.finish();
    ops().refresh();
    if (kind === "fishEye") fishEye.leaveOther();
    const pieces = [alterState.alteredLayerName, kind === "fishEye" ? alterState.cfAlteredLayerName : null].map(layerNamed).filter((l) => l !== null);
    const saved = ops().settings();
    return pieces.length > 0 && saved && ops().ready() ? { pieces, settings: saved } : null;
  },
  finished(piece) {
    if (kind === "fishEye") fishEye.finished(piece);
  },
  reset() {
    addDart.reset();
    change.reset();
    resetMove();
    fishEye.reset();
    forgetSizes();
    kind = "add";
  },
  drawGuides: () => ops().guides(),
  // Only shown for a dart being marked.
  template: {
    area: () => (isOnPattern() ? moveTemplate.area() : null),
    move: (delta) => moveTemplate.move(delta),
    turn: (degrees, centre) => moveTemplate.turn(degrees, centre),
    flip: (upAndDown) => moveTemplate.flip(upAndDown),
    settle: () => moveTemplate.settle(),
  },
  handles: () => ops().handles(),
  moveHandle: (key, pt) => ops().moveHandle(key, pt),
  dropHandle() {
    if (isOnPattern()) change.dropHandle();
  },
  summary: (s) => (s.kind === "change" ? change.summary(s) : s.kind === "move" ? moveSummary(s) : s.kind === "fishEye" ? `${formatFractionOrDecimal(s.width, s.unit, 16)} ${s.unit}` : addDart.summary!(s)),
};
