/**
 * Tummy or seat adjustment: makes a skirt, trousers or a dress longer over a full tummy or seat (or
 * shorter over a flat one) at the centre only, and opens the waist darts to match (see
 * tummy-plan.ts for how).
 *
 * The level cut runs between two marks, on the centre seam and the side seam. Each dart mark is on
 * the waist: on a dart drawn there it makes that dart deeper, and anywhere else it adds one, its
 * point a little above the level cut.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { SpreadDirection, SpreadUnit } from "./types";
import type { AlterationDef } from "./registry";
import { forgetSizes } from "./largest-size";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { findCentreFrontSide, formatFractionOrDecimal, isGrainPart, renderOriginalGhost, resetAlteredLayer, useSeamAllowance } from "./utils";
import { addHaloText, addHingeMarker, addMark, addSpreadWedge, GUIDE_BLUE, GUIDE_WARN, sayNoCuttingLine } from "./draw";
import { capPoint, dartsOn, joinOutline, layerNamed, linesOf, onLeg, originalOutline, outlineOf, PX_PER_IN, rayHit, seamEnd, toPoint, toXY, type FoundDart } from "./dart-geometry";
import { moveParts } from "./parts";
import { pointAt, replaceStretch, smoothAcross } from "./true-up";
import { BELOW, tummyPlan, type TummyPlan } from "./tummy-plan";

type XY = { x: number; y: number };

interface TummySettings {
  centre: XY;
  side: XY;
  darts: XY[];
  amount: number;
  unit: SpreadUnit;
  /** Add for a full tummy or seat, remove for a flat one. */
  direction: SpreadDirection;
  seamAllowance: string;
  seamAllowanceUnit: SpreadUnit;
}

/** How near a dart's middle on the waist a mark has to be to be on that dart. */
const PICK_REACH = PX_PER_IN;
/** How far below the waist the level cut starts out (where a tummy is fullest; a seat is lower). */
const FIRST_DROP = 4 * PX_PER_IN;
/** How far above the level cut a new dart's point is. */
const NEW_TIP_ABOVE = PX_PER_IN;
/** The narrowest a dart can be left. */
const NARROWEST = 4;

/** How far either side of its mark the side seam is smoothed. */
const SMOOTH_REACH = 1.5 * PX_PER_IN;

let centre: paper.Point | null = null;
let side: paper.Point | null = null;
let darts: paper.Point[] = [];
let found: FoundDart[] = [];
let plan: TummyPlan | null = null;
let made = false;
let problem: "marksDontFit" | "needsDart" | "tooMuch" | null = null;

const middleOf = (d: FoundDart) => toPoint(d.legs[0]).add(toPoint(d.legs[1])).divide(2);

/** The dart drawn where a mark is, if there is one. */
function dartAt(at: paper.Point): FoundDart | null {
  const near = found.filter((d) => middleOf(d).getDistance(at) < PICK_REACH);
  return near.sort((a, b) => middleOf(a).getDistance(at) - middleOf(b).getDistance(at))[0] ?? null;
}

/** How much longer the centre's made: less than nought for a flat tummy or seat. */
function amountPx(): number {
  const sign = alterState.spreadDirection === "remove" ? -1 : 1;
  return sign * alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** The way the centre seam runs at its mark, towards the waist (where the darts are). */
function upCentre(outline: paper.Path): paper.Point {
  const len = outline.length;
  const at = outline.getNearestLocation(centre!).offset;
  const along = outline.getPointAt((at + 10) % len).subtract(outline.getPointAt((at - 10 + len) % len));
  const toWaist = darts.reduce((sum, d) => sum.add(d), new Engine.paperScope!.Point(0, 0)).divide(darts.length).subtract(centre!);
  return along.dot(toWaist) < 0 ? along.multiply(-1) : along;
}

function planFor(outline: paper.Path, px: number): TummyPlan | null {
  if (!centre || !side || !darts.length) return null;
  const cuts = darts.map((at) => {
    const dart = dartAt(at);
    return { waist: at, tip: dart ? toPoint(dart.point) : null };
  });
  return tummyPlan(centre, side, cuts, upCentre(outline), px, alterState.seamAllowancePx);
}

/** A dart as it is once the cuts have opened: its legs (by the side, by the centre) and its point. */
interface OpenedDart {
  legs: [paper.Point, paper.Point];
  tip: paper.Point;
  was: FoundDart | null;
  /** How deep it is, less than nought when its legs have crossed. */
  depth: number;
}

function openedDarts(p: TummyPlan): OpenedDart[] {
  const along = centre!.subtract(side!).normalize();
  return p.uprights.map(({ index, foot, bySide, byCentre }) => {
    const at = darts[index];
    const was = dartAt(at);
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

/** Draws a dart where it is now: its cap on the waist and its legs. A V in the cutting line stays a V. */
function drawDart(layer: paper.Layer, outline: paper.Path, dart: OpenedDart) {
  const scope = Engine.paperScope!;
  const { legs, tip, was } = dart;
  const middle = legs[0].add(legs[1]).divide(2);
  let turn = tip;
  let through = tip;
  if (was?.drawn !== "outline") {
    // Pressed towards the centre, as waist darts are.
    const len = outline.length;
    const at = outline.getNearestLocation(legs[1]).offset;
    const either = [10, -10].map((by) => outline.getPointAt((at + by + len) % len));
    const beyond = either[0].getDistance(legs[0]) > either[1].getDistance(legs[0]) ? either[0] : either[1];
    turn = capPoint(tip, legs, 1, beyond.subtract(legs[1]));
    through = middle;
  }
  replaceStretch(outline, legs[0], through, legs[1], new scope.Path({ segments: [legs[0], turn, legs[1]], insert: false }));
  if (was?.drawn === "outline") return;
  new scope.Path({
    segments: [legs[0], tip, legs[1]],
    strokeColor: outline.strokeColor,
    strokeWidth: outline.strokeWidth,
    strokeScaling: outline.strokeScaling,
    parent: layer,
    data: { isDartLegs: true },
  });
}

/** Smooths the side seam where it bends at its mark, stopping short of the piece's corners. */
function trueSideSeam(outline: paper.Path) {
  const at = outline.getNearestLocation(side!).offset;
  const len = outline.length;
  const reach = ([1, -1] as const).map((way) => {
    const end = seamEnd(outline, at, way)?.location.offset ?? at;
    return (((way * (end - at)) % len) + len) % len || len / 2;
  });
  smoothAcross(outline, side!, Math.min(SMOOTH_REACH, ...reach.map((r) => r - 1)));
}

function refresh() {
  if (!Engine.paperScope?.project || alterState.mode !== "tummy_adjustment") return;
  const { alteredLayer } = resetAlteredLayer();
  made = false;
  problem = null;
  const outline = alteredLayer ? outlineOf(alteredLayer) : null;
  plan = outline ? planFor(outline, amountPx()) : null;
  if (outline && !plan) problem = planFor(outline, 0) ? "tooMuch" : "marksDontFit";
  if (plan && alteredLayer && amountPx() !== 0) {
    const opened = openedDarts(plan);
    const narrow = opened.find((d) => d.depth < NARROWEST);
    if (narrow) problem = narrow.was ? "tooMuch" : "needsDart";
    else {
      const line = joinOutline(alteredLayer)!;
      // The side seam below the cut stays as it is: it bends at the mark, not from its last point.
      pointAt(line, side!);
      // The legs drawn before go, and are drawn again where they are now.
      for (const { was } of opened) {
        if (!was || was.drawn === "outline") continue;
        const [tip, a, b] = [toPoint(was.point), toPoint(was.legs[0]), toPoint(was.legs[1])];
        for (const leg of linesOf(alteredLayer)) {
          if (leg !== line && !leg.closed && leg.segments.every((s) => onLeg(s.point, tip, a) || onLeg(s.point, tip, b))) leg.remove();
        }
      }
      moveParts(alteredLayer, { ...plan, stays: isGrainPart });
      for (const dart of opened) drawDart(alteredLayer, line, dart);
      trueSideSeam(line);
      made = true;
    }
  }
  drawGuides();
}

/** The cuts, the gap (or overlap) at the level one, the marks, and why it can't be made. */
function drawGuides() {
  clearHelpers();
  if (sayNoCuttingLine(originalOutline()) || !centre || !side) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const dashed = (from: paper.Point, to: paper.Point) => {
    const line = new scope.Path.Line({ from, to, strokeColor: problem ? GUIDE_WARN : GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  };
  if (made && plan) {
    renderOriginalGhost();
    const { hinge, uprights, centreMove } = plan;
    // Along the top of the gap: from the hinge, over each upright cut's end, to the centre.
    const top = [...uprights.map((u) => u.bySide.transform(u.foot)), centreMove.transform(centre)];
    addSpreadWedge(group, [hinge, ...top, centre], alterState.spreadDirection === "remove");
  }
  dashed(side, centre);
  for (const upright of plan?.uprights ?? []) dashed(darts[upright.index], upright.foot);
  if (plan) addHingeMarker(group, plan.hinge, side, centre);
  const out = centre.subtract(side).normalize(30);
  addMark(group, centre, "centre", t("Tummy.centre"), GUIDE_BLUE, out.add(new scope.Point(0, 3)));
  addMark(group, side, "side", t("Tummy.side"), GUIDE_BLUE, out.multiply(-1).add(new scope.Point(0, 3)));
  darts.forEach((at, i) => addMark(group, at, `dart${i}`, t(dartAt(at) ? "Tummy.dart" : "Tummy.newDart")));
  if (problem) addHaloText(group, centre.add(side).divide(2).add(new scope.Point(0, 24 / zoom)), t(`Tummy.${problem}`), 10, GUIDE_WARN);
  group.bringToFront();
}

/** Where new marks go: level below the waist, on the darts drawn there, or over the middle of the cut. */
function placeMarks(layer: paper.Layer) {
  const scope = Engine.paperScope!;
  const outline = outlineOf(layer);
  if (!outline) return;
  const box = outline.bounds;
  const y = box.top + Math.min(FIRST_DROP, box.height / 2);
  const line = new scope.Path.Line({ from: [box.left - 10, y], to: [box.right + 10, y], insert: false });
  const hits = outline.getIntersections(line).map((h) => h.point).sort((a, b) => a.x - b.x);
  if (hits.length < 2) return;
  const onLeft = findCentreFrontSide(layer) === "left";
  centre = onLeft ? hits[0] : hits[hits.length - 1];
  side = onLeft ? hits[hits.length - 1] : hits[0];
  // Darts down from the waist between the marks.
  const waist = found.filter((d) => {
    const at = middleOf(d);
    return at.y < Math.min(y, d.point.y) && at.x > hits[0].x && at.x < hits[hits.length - 1].x;
  });
  darts = waist.slice(0, 2).map(middleOf);
  if (!darts.length) darts = spacedDarts(outline, 1);
}

/** `count` places on the waist, evenly spaced over the level cut. */
function spacedDarts(outline: paper.Path, count: number): paper.Point[] {
  const across = centre!.subtract(side!);
  let up = across.rotate(90, new Engine.paperScope!.Point(0, 0));
  if (up.y > 0) up = up.multiply(-1);
  return Array.from({ length: count }, (_, i) => side!.add(across.multiply((i + 1) / (count + 1))))
    .map((from) => rayHit(outline, from, up))
    .filter((p): p is paper.Point => !!p);
}

export const tummyDarts = () => darts.length;

/** One or two darts: a second goes on another dart drawn on the waist, or as far from the first as it can. */
export function setTummyDarts(count: 1 | 2) {
  const original = layerNamed(alterState.originalLayerName);
  const outline = original ? outlineOf(original) : null;
  if (!outline || !centre || !side || count === darts.length) return;
  if (count === 1) darts = darts.slice(0, 1);
  else {
    const first = darts[0];
    const other = found.map(middleOf).find((m) => first && m.getDistance(first) > PICK_REACH && !!planForDarts(outline, [first, m]));
    if (other) darts = [first, other];
    else {
      // In the middle of the wider side of the one there.
      const across = centre.subtract(side);
      const at = first ? first.subtract(side).dot(across) / across.dot(across) : 0;
      const between = side.add(across.multiply(at > 0.5 ? at / 2 : (1 + at) / 2));
      let up = across.rotate(90, new Engine.paperScope!.Point(0, 0));
      if (up.dot(upCentre(outline)) < 0) up = up.multiply(-1);
      const hit = rayHit(outline, between, up);
      if (hit) darts = [...darts, hit];
    }
  }
  refresh();
}

/** Whether the marks would make a plan with these darts. */
function planForDarts(outline: paper.Path, tried: paper.Point[]): TummyPlan | null {
  const kept = darts;
  darts = tried;
  const p = planFor(outline, 0);
  darts = kept;
  return p;
}

function settings(): TummySettings | null {
  if (!centre || !side || !darts.length) return null;
  return {
    centre: toXY(centre),
    side: toXY(side),
    darts: darts.map(toXY),
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
    seamAllowance: alterState.seamAllowanceStr,
    seamAllowanceUnit: alterState.seamAllowanceUnit,
  };
}

export const tummyAdjustment: AlterationDef<TummySettings> = {
  version: 1,
  start(saved) {
    forgetSizes();
    const original = layerNamed(alterState.originalLayerName);
    found = original ? dartsOn(original) : [];
    alterState.spreadDirection = saved?.direction ?? "add";
    alterState.spreadAmount = saved?.amount ?? 0;
    if (saved) {
      centre = toPoint(saved.centre);
      side = toPoint(saved.side);
      darts = saved.darts.map(toPoint);
      alterState.spreadUnit = saved.unit;
      useSeamAllowance(saved.seamAllowance, saved.seamAllowanceUnit);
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
    forgetSizes();
    centre = side = null;
    darts = [];
    found = [];
    plan = null;
    made = false;
    problem = null;
  },
  drawGuides,
  handles: () =>
    centre && side
      ? [{ key: "centre", point: centre }, { key: "side", point: side }, ...darts.map((point, i) => ({ key: `dart${i}`, point }))]
      : [],
  moveHandle(key, pt) {
    const original = layerNamed(alterState.originalLayerName);
    const outline = original ? outlineOf(original) : null;
    if (!outline) return;
    const at = outline.getNearestPoint(pt);
    if (key === "centre") centre = at;
    else if (key === "side") side = at;
    else {
      const i = Number(key.slice("dart".length));
      const dart = dartAt(at);
      if (i in darts) darts[i] = dart ? middleOf(dart) : at;
    }
    refresh();
  },
  summary: (s) => t(s.direction === "remove" ? "Tummy.flatAmount" : "Tummy.fullAmount").replace("{amount}", `${formatFractionOrDecimal(s.amount, s.unit, 16)} ${s.unit}`),
};
