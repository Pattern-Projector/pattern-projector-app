/**
 * Fit the sleeve cap: makes the half of a sleeve's cap sewn to one piece longer or shorter, to match
 * an armhole that's changed (by a dart moved out of it, say). The other half isn't touched, so it
 * and its notches still match the piece they're sewn to.
 *
 * That half is stretched (or squeezed) along the line between the underarms, keeping the cap's
 * height and the way it runs over the top. So the sleeve gets a little wider or narrower at that
 * underarm, easing back to as it was at the hem, and its underarm seams stay as long as each other.
 *
 * The amount is typed, or measured from an altered piece (armhole.ts).
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { SpreadDirection, SpreadUnit } from "./types";
import type { AlterationDef } from "./registry";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { formatFractionOrDecimal, isGrainPart, piecesOf, renderOriginalGhost, resetAlteredLayer } from "./utils";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN, PIECE_TINTS, sayNoCuttingLine } from "./draw";
import { isCorner, layerNamed, originalOutline, outlineOf, PX_PER_IN, seamEnd, toPoint, toXY } from "./dart-geometry";
import { lengthAlong, pointAt } from "./true-up";
import { seamChange, type SeamChange } from "./armhole";
import { alterationSteps, originalOf } from "./steps";

type XY = { x: number; y: number };
type CapMark = "cap" | "left" | "right";
type Half = "left" | "right";
type Marks = Record<CapMark, paper.Point>;

interface CapFitSettings {
  marks: Record<CapMark, XY>;
  half: Half;
  amount: number;
  unit: SpreadUnit;
  /** Add to make it longer, remove to make it shorter. */
  direction: SpreadDirection;
}

const MARKS: CapMark[] = ["cap", "left", "right"];
/** The narrowest and widest the half can be made, of its width. */
const NARROWEST = 0.5;
const WIDEST = 1.5;
/** How near a corner (on screen) a mark goes onto it. */
const CORNER_SNAP = 12;
/** A change less than this (a 32nd of an inch) is none. */
const UNCHANGED = PX_PER_IN / 32;

let marks: Marks | null = null;
let half: Half = "right";
let made = false;
/** How much wider the sleeve is at the underarm. */
let wider = 0;
let problem: "marksDontFit" | "tooMuch" | null = null;
/** The altered piece the amount was measured from, and where its armhole's mark was dragged to. */
let sewnTo: string | null = null;
let armholeAt: paper.Point | null = null;
let armhole: SeamChange | null = null;

const originalPiece = () => layerNamed(alterState.originalLayerName);

/** How much longer the half's made: less than nought for shorter. */
function amountPx(): number {
  const sign = alterState.spreadDirection === "remove" ? -1 : 1;
  return sign * alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** Where a point goes when the half's made `scale` times as wide. */
type Warp = (pt: paper.Point) => paper.Point;

/** The lines the half is stretched from: down from the cap's top, and across at the underarm. */
interface Frame {
  across: paper.Point;
  down: paper.Point;
  width: number;
  underarm: number;
  hem: number;
}

/** Measured from the cap's top. Null if the marks don't make a cap: its top between and above the underarms. */
function frameOf(outline: paper.Path, m: Marks): Frame | null {
  const end = m[half];
  const other = m[half === "left" ? "right" : "left"];
  const across = end.subtract(other).normalize();
  let down = across.rotate(90, new Engine.paperScope!.Point(0, 0));
  if (down.dot(end.subtract(m.cap)) < 0) down = down.multiply(-1);
  const width = end.subtract(m.cap).dot(across);
  const underarm = end.subtract(m.cap).dot(down);
  if (width < 10 || underarm < 10 || other.subtract(m.cap).dot(across) > -10) return null;
  // Down the underarm seam: away from the cap, to the next corner.
  const at = outline.getNearestLocation(end).offset;
  const ends = ([1, -1] as const).map((way) => seamEnd(outline, at, way)?.point.subtract(m.cap).dot(down) ?? 0);
  return { across, down, width, underarm, hem: Math.max(...ends, underarm + 1) };
}

function warpFor(f: Frame, top: paper.Point, scale: number): Warp {
  return (pt) => {
    const from = pt.subtract(top);
    const out = from.dot(f.across);
    if (out <= 0) return pt;
    const fade = Math.min(1, Math.max(0, (f.hem - from.dot(f.down)) / (f.hem - f.underarm)));
    return pt.add(f.across.multiply(out * (scale - 1) * fade));
  };
}

/** Moves a line's points and handles, with points added where the warp changes so the rest of it stays as it was. */
function warpPath(path: paper.Path, f: Frame, top: paper.Point, warp: Warp) {
  const scope = Engine.paperScope!;
  const far = 100000;
  const level = top.add(f.down.multiply(f.underarm));
  for (const [at, way] of [[top, f.down], [level, f.across]] as const) {
    const line = new scope.Path.Line({ from: at.subtract(way.multiply(far)), to: at.add(way.multiply(far)), insert: false });
    for (const pt of path.getIntersections(line).map((h) => h.point)) pointAt(path, pt);
  }
  const moved = path.segments.map((s) => ({
    point: warp(s.point),
    handleIn: s.handleIn.isZero() ? null : warp(s.point.add(s.handleIn)),
    handleOut: s.handleOut.isZero() ? null : warp(s.point.add(s.handleOut)),
  }));
  path.segments.forEach((s, i) => {
    const { point, handleIn, handleOut } = moved[i];
    s.point = point;
    if (handleIn) s.handleIn = handleIn.subtract(point);
    if (handleOut) s.handleOut = handleOut.subtract(point);
  });
}

/** How much wider to make the half for its seam to be `px` longer. Null if it can't be. */
function scaleFor(outline: paper.Path, m: Marks, f: Frame, px: number): number | null {
  const longer = (scale: number) => {
    const copy = outline.clone({ insert: false }) as paper.Path;
    const warp = warpFor(f, m.cap, scale);
    warpPath(copy, f, m.cap, warp);
    // The other half doesn't change, so the whole cap changes by as much as this one.
    return (lengthAlong(copy, warp(m.left), m.cap, warp(m.right)) ?? NaN) - (lengthAlong(outline, m.left, m.cap, m.right) ?? NaN);
  };
  let [low, high] = [NARROWEST, WIDEST];
  if (!(longer(low) <= px && longer(high) >= px)) return null;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (longer(middle) < px) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** Moves everything on that half of the sleeve: lines are reshaped, notches and stamps moved whole. The grainline and writing stay. */
function warpPiece(layer: paper.Layer, f: Frame, top: paper.Point, warp: Warp) {
  const items: paper.Item[] = [];
  for (const child of [...layer.children]) piecesOf(child, items);
  for (const item of items) {
    if (isGrainPart(item) || item.className === "PointText" || item.className === "Raster") continue;
    if (item.data?.isNotch || item.data?.isStamp || item.data?.isArrowGroup) {
      const at = item.bounds.center;
      item.translate(warp(at).subtract(at));
    } else if (item.className === "CompoundPath") (item.children as paper.Path[]).forEach((p) => warpPath(p, f, top, warp));
    else if (item.className === "Path") warpPath(item as paper.Path, f, top, warp);
  }
}

function refresh() {
  if (!Engine.paperScope?.project || alterState.mode !== "cap_fit") return;
  const { origLayer, alteredLayer } = resetAlteredLayer();
  made = false;
  problem = null;
  wider = 0;
  const outline = origLayer ? outlineOf(origLayer) : null;
  const frame = outline && marks ? frameOf(outline, marks) : null;
  if (!frame) problem = "marksDontFit";
  else if (amountPx() !== 0) {
    const scale = scaleFor(outline!, marks!, frame, amountPx());
    if (scale === null) problem = "tooMuch";
    else {
      warpPiece(alteredLayer!, frame, marks!.cap, warpFor(frame, marks!.cap, scale));
      wider = frame.width * (scale - 1);
      made = true;
    }
  }
  drawGuides();
}

function lengthText(px: number): string {
  const unit = alterState.spreadUnit;
  return `${formatFractionOrDecimal(Math.abs(px) / (unit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN), unit, 16)} ${unit}`;
}

/** The marks, the half that changes, what it does to the sleeve, and the armhole it was measured from. */
function drawGuides() {
  clearHelpers();
  const outline = originalOutline();
  if (sayNoCuttingLine(outline)) return;
  if (!marks) {
    // It has a cutting line, but no corners to be its underarms.
    addHaloText(getHelperGroup(), outline!.bounds.center, t("CapFit.noCorners"), 11, GUIDE_WARN);
    return;
  }
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const below = (n: number) => new scope.Point(0, (16 * n) / zoom);
  if (made) renderOriginalGhost();
  const line = new scope.Path.Line({ from: marks.cap, to: marks[half], strokeColor: problem ? GUIDE_WARN : GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
  line.data = { isHelper: true };
  group.addChild(line);
  const middle = marks.left.add(marks.right).divide(2);
  for (const key of MARKS) {
    const away = marks[key].subtract(key === "cap" ? middle : marks.cap);
    addMark(group, marks[key], key, t(key === "cap" ? "CapFit.cap" : "CapFit.underarm"), GUIDE_BLUE, away.length > 1 ? away.normalize(22).add(new scope.Point(0, 3)) : undefined);
  }
  const noteAt = outline!.bounds.center.add(below(-1));
  if (problem) addHaloText(group, noteAt, t(`CapFit.${problem}`), 10, GUIDE_WARN);
  else if (made) addHaloText(group, noteAt, t(wider > 0 ? "CapFit.wider" : "CapFit.narrower").replace("{amount}", lengthText(wider)), 10);

  const piece = layerNamed(sewnTo);
  if (!piece) return;
  const shape = outlineOf(piece)?.clone({ insert: false });
  if (shape) {
    Object.assign(shape, { strokeColor: GUIDE_BLUE, strokeWidth: 1, strokeScaling: false, dashArray: [4, 4], fillColor: null, data: { isHelper: true } });
    group.addChild(shape);
    if (!armhole) addHaloText(group, shape.bounds.center, t("CapFit.cantCompare"), 10, GUIDE_WARN);
  }
  if (armhole) {
    const seam = armhole.line.clone({ insert: false }) as paper.Path;
    Object.assign(seam, { strokeColor: PIECE_TINTS[1], strokeWidth: 3, strokeScaling: false, data: { isHelper: true } });
    group.addChild(seam);
    const { change } = armhole;
    const key = Math.abs(change) < UNCHANGED ? "CapFit.armholeSame" : change > 0 ? "CapFit.armholeLonger" : "CapFit.armholeShorter";
    addMark(group, armhole.middle, "armhole", t(key).replace("{amount}", lengthText(change)), PIECE_TINTS[1]);
  }
  group.bringToFront();
}

/** Where new marks go: the cap's top, and the corner each way from it. */
function placeMarks(layer: paper.Layer) {
  const outline = outlineOf(layer);
  if (!outline) return;
  const top = outline.segments.reduce((best, s) => (s.point.y < best.y ? s.point : best), outline.firstSegment.point);
  // The highest place on the line can be between its points.
  const { bounds } = outline;
  const cap = top.y - bounds.top < 0.5 ? top : outline.getNearestPoint(new Engine.paperScope!.Point(bounds.center.x, bounds.top));
  const at = outline.getNearestLocation(cap).offset;
  const ends = ([1, -1] as const).map((way) => seamEnd(outline, at, way)?.point);
  const [a, b] = ends;
  if (!a || !b) return;
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  marks = { cap: cap.clone(), left: left.clone(), right: right.clone() };
}

/** Measures the armhole of the piece it's sewn to, and sets the amount to how much that's changed. */
function measure() {
  const piece = layerNamed(sewnTo);
  const original = piece ? layerNamed(originalOf(piece)) : null;
  armhole = piece && original ? seamChange(piece, original, armholeAt) : null;
  if (!armhole) return;
  const { change } = armhole;
  const cm = alterState.spreadUnit === "cm";
  const length = Math.abs(change) < UNCHANGED ? 0 : Math.abs(change) / (cm ? PX_PER_IN / 2.54 : PX_PER_IN);
  alterState.spreadAmount = cm ? Math.round(length * 10) / 10 : Math.round(length * 16) / 16;
  if (length) alterState.spreadDirection = change > 0 ? "add" : "remove";
}

/** The altered pieces an armhole can be measured on. */
export function capFitPieces(): paper.Layer[] {
  const mine = [alterState.originalLayerName, alterState.alteredLayerName, alterState.stepPieceName];
  return Engine.getLayoutPieces().filter((l) => !mine.includes(l.name) && alterationSteps(l).length > 0 && !!layerNamed(originalOf(l)));
}

/** The piece the amount is measured from; null when it's typed. */
export const capFitPiece = (): string | null => sewnTo;

export function setCapFitPiece(name: string | null) {
  sewnTo = name;
  armholeAt = null;
  measure();
  refresh();
}

/** Changes the other half of the cap instead. */
export function swapCapHalf() {
  half = half === "left" ? "right" : "left";
  refresh();
}

function settings(): CapFitSettings | null {
  if (!marks) return null;
  return {
    marks: { cap: toXY(marks.cap), left: toXY(marks.left), right: toXY(marks.right) },
    half,
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
  };
}

export const capFit: AlterationDef<CapFitSettings> = {
  version: 1,
  start(saved) {
    const original = originalPiece();
    alterState.spreadDirection = saved?.direction ?? "remove";
    alterState.spreadAmount = saved?.amount ?? 0;
    if (saved) {
      marks = { cap: toPoint(saved.marks.cap), left: toPoint(saved.marks.left), right: toPoint(saved.marks.right) };
      half = saved.half;
      alterState.spreadUnit = saved.unit;
    } else if (original) placeMarks(original);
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
    marks = null;
    half = "right";
    made = false;
    wider = 0;
    problem = null;
    sewnTo = null;
    armholeAt = null;
    armhole = null;
  },
  drawGuides,
  handles: () => [...(marks ? MARKS.map((key) => ({ key: key as string, point: marks![key] })) : []), ...(armhole ? [{ key: "armhole", point: armhole.middle }] : [])],
  moveHandle(key, pt) {
    if (key === "armhole") {
      armholeAt = pt;
      measure();
    } else if (marks && key in marks) {
      const original = originalPiece();
      const outline = original ? outlineOf(original) : null;
      if (!outline) return;
      const near = outline.getNearestPoint(pt);
      const reach = CORNER_SNAP / (Engine.settings?.zoom || 1);
      const corner = key === "cap" ? null : outline.segments.find((s) => s.point.getDistance(near) < reach && isCorner(outline, s));
      marks[key as CapMark] = (corner?.point ?? near).clone();
    }
    refresh();
  },
  summary: (s) => t(s.direction === "remove" ? "CapFit.shorterAmount" : "CapFit.longerAmount").replace("{amount}", `${formatFractionOrDecimal(s.amount, s.unit, 16)} ${s.unit}`),
};
