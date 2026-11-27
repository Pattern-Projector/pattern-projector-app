import paper from "paper";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import * as Engine from "@/views/edit/engine";
import type { BustTemplate } from "../types";
import { alterState } from "../state";
import { clearViewArea, findCentreFrontSide } from "../utils";
import { refreshBustWorkflow, resetPlacedBustHandles } from "./adjust";
import { drawBustTemplateHelpers } from "./helpers";
import { placePrincessTemplates } from "./princess-template";
import { isPrincess } from "./variants";

export function computeWaistPointFromCf(
  apex: paper.Point,
  cfNeck: paper.Point,
  wCenter: paper.Point,
  wSide: paper.Point
): paper.Point {
  const cfVec = wCenter.subtract(cfNeck);
  const wVec = wSide.subtract(wCenter);
  const denom = cfVec.x * wVec.y - cfVec.y * wVec.x;
  if (Math.abs(denom) > 1e-4) {
    const diff = wCenter.subtract(apex);
    const u = (diff.x * wVec.y - diff.y * wVec.x) / denom;
    return apex.add(cfVec.multiply(u));
  }
  return new Engine.paperScope!.Point(apex.x, wCenter.y);
}

/**
 * A plain bodice front, in inches-ish units: centre front at x = 0, the side seam at x = 10, the
 * neck point (high point of the shoulder) level with y = 0, the waist at y = 17. Each point is
 * where the template's landmark sits on that outline.
 */
const BODICE = {
  cfNeck: [0, 3.5],
  neckPoint: [2.1, 2.5],
  shoulderPoint: [5.35, 0.9],
  armholePoint4: [7.3, 3.8],
  armholePoint5: [7.6, 6.6],
  armholePoint1: [10, 8.5],
  apex: [3.75, 10],
  waistCenter: [0, 17],
  waistSide: [10, 17],
} as const;
/**
 * An armhole princess seam's side front, in the same units: its panel seam (the centre front
 * side) at x = 0, from the armhole corner at y = 0 to the waist at y = 12.5, the side seam at
 * x = 6.5. The bust point is near the panel seam. The neckline and shoulder points aren't on this
 * piece: they're above it, where they'd be on the whole bodice, and aren't shown.
 */
const PRINCESS = {
  cfNeck: [0, -2],
  neckPoint: [-1, -4.5],
  shoulderPoint: [1.5, -5.4],
  armholePoint4: [3, -2],
  armholePoint5: [2.3, 0],
  armholePoint1: [6.5, 3.4],
  apex: [1.4, 5.6],
  waistCenter: [0.9, 12.5],
  waistSide: [6.5, 12.5],
} as const;
type Layout = { [K in keyof typeof BODICE]: readonly [number, number] };
/** Each style's template, and how big it is (x, y). */
const LAYOUTS: Record<"bodice" | "princess", { points: Layout; size: [number, number] }> = {
  bodice: { points: BODICE, size: [10, 17] },
  princess: { points: PRINCESS, size: [6.5, 12.5] },
};

function layoutKind(): "bodice" | "princess" {
  return isPrincess(alterState.bustPatternType) ? "princess" : "bodice";
}

function layoutFor(): (typeof LAYOUTS)["bodice"] {
  return LAYOUTS[layoutKind()];
}

const PX_PER_INCH = 96;

/** How wide the template's waist is, in its own units (inches). */
function waistWidthOf(layout: Layout): number {
  return Math.abs(layout.waistSide[0] - layout.waistCenter[0]);
}

/** Widths the template's waist can be remembered at, in inches: anything else is a slip. */
const SANE_WAIST_INCHES = [2, 30] as const;

function readRememberedWaists(): Partial<Record<"bodice" | "princess", number>> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.BUST_TEMPLATE_SIZE) || "{}") ?? {};
  } catch {
    return {};
  }
}

/**
 * How big the template is, as a multiple of its own units (inches): 1 at true size, or what the
 * last one was dragged onto a piece at, for this style.
 */
function templateScale(): number {
  const waist = readRememberedWaists()[layoutKind()];
  if (!waist || waist < SANE_WAIST_INCHES[0] || waist > SANE_WAIST_INCHES[1]) return 1;
  return waist / waistWidthOf(layoutFor().points);
}

/**
 * Keeps how wide the template's waist is now (once it's been put on a piece), so the next one for
 * this style starts at that size. Kept for every pattern, not just this one.
 */
export function rememberBustTemplateSize() {
  const t = alterState.baseBustTemplate ?? alterState.bustTemplate;
  if (!t) return;
  const inches = t.waistCenter.getDistance(t.waistSide) / PX_PER_INCH;
  if (!isFinite(inches) || inches < SANE_WAIST_INCHES[0] || inches > SANE_WAIST_INCHES[1]) return;
  try {
    localStorage.setItem(STORAGE_KEYS.BUST_TEMPLATE_SIZE, JSON.stringify({ ...readRememberedWaists(), [layoutKind()]: Math.round(inches * 100) / 100 }));
  } catch {
    // Can't be kept: the next one starts at true size.
  }
}

/** The box the last template was put in (for tests), to put the next style's there too. */
let lastBox: paper.Rectangle | undefined;
/** How much of the clear part of the screen the template can take up. */
const TEMPLATE_FILL = 0.9;

/**
 * Where the template goes, standing upright (shoulder to waist): its true size in inches (or the
 * size it was last), in the middle of the clear part of the screen. Smaller only when it wouldn't
 * fit there. Sideways, its height goes across the screen.
 */
function defaultTemplateBox(sideways: boolean): paper.Rectangle {
  const scope = Engine.paperScope!;
  const clear = clearViewArea() ?? new scope.Rectangle(100, 100, 600, 500);
  // Room above it for its Turn and Flip buttons.
  const row = Engine.topButtonRow(clear, Engine.settings.zoom || 1);
  const buttons = clear.top - row.y + row.r;
  const area = new scope.Rectangle(clear.left, clear.top + buttons, clear.width, Math.max(clear.height - buttons, clear.height / 2));
  const across = (sideways ? area.height : area.width) * TEMPLATE_FILL;
  const down = (sideways ? area.width : area.height) * TEMPLATE_FILL;
  const [width, height] = layoutFor().size;
  const ratio = width / height;
  const trueHeight = height * templateScale() * PX_PER_INCH;
  const h = Math.min(trueHeight, down, across / ratio);
  const w = h * ratio;
  return new scope.Rectangle(area.center.x - w / 2, area.center.y - h / 2, w, h);
}

/**
 * Puts the bust template on the screen as a plain bodice front, so it's clear where each point
 * goes, with its centre front on the side of the piece's (its longest straight line, or a label).
 * The points are then dragged onto the piece. `box` (for tests) is a box the template is drawn
 * in, its waist 85% of the way down.
 */
export function initBustTemplate(box?: paper.Rectangle) {
  const scope = Engine.paperScope;
  if (!scope || !scope.project) return;
  lastBox = box;
  alterState.bustTemplateMoved = false;

  const alteredLayer = alterState.alteredLayerName
    ? scope.project.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;
  const layer = alteredLayer || scope.project.activeLayer;
  if (!layer) return;

  const cfSide = findCentreFrontSide(layer);
  const sideways = cfSide === "top" || cfSide === "bottom";
  // Shoulder to waist, upright; turned a quarter afterwards if the centre front is up or down.
  const bounds = box ? new scope.Rectangle(box.left, box.top, box.width, box.height * 0.85) : defaultTemplateBox(sideways);
  const isCfOnRight = cfSide === "right";
  const { points: BODICE_AT, size: [BODICE_WIDTH, BODICE_HEIGHT] } = layoutFor();
  const at = ([x, y]: readonly [number, number]) =>
    new scope.Point(
      isCfOnRight ? bounds.right - (x / BODICE_WIDTH) * bounds.width : bounds.left + (x / BODICE_WIDTH) * bounds.width,
      bounds.top + (y / BODICE_HEIGHT) * bounds.height,
    );

  const waistCenter = at(BODICE_AT.waistCenter);
  const waistSide = at(BODICE_AT.waistSide);
  const cfNeck = at(BODICE_AT.cfNeck);
  const apex = at(BODICE_AT.apex);
  const waistPoint = computeWaistPointFromCf(apex, cfNeck, waistCenter, waistSide);
  const neckPoint = at(BODICE_AT.neckPoint);
  const shoulderPoint = at(BODICE_AT.shoulderPoint);
  const armholePoint4 = at(BODICE_AT.armholePoint4);
  const armholePoint5 = at(BODICE_AT.armholePoint5);
  const armholePoint1 = at(BODICE_AT.armholePoint1);
  const sideSeamControl = armholePoint1.add(waistSide).multiply(0.5);

  const armscyeSide = armholePoint1.clone();

  // A new template: what the adjustment's measured from starts again too.
  resetPlacedBustHandles();
  alterState.baseBustTemplate = null;
  alterState.bustTemplate = {
    apex,
    cfNeck,
    waistPoint,
    neckPoint,
    shoulderPoint,
    armholePoint4,
    armholePoint5,
    armholePoint1,
    armscyeSide,
    waistSide,
    waistCenter,
    waistSlashStart: waistCenter.clone(),
    waistSlashEnd: waistSide.clone(),
    sideSeamControl,
  };

  alterState.waistCutStart = waistCenter.clone();
  alterState.waistCutEnd = waistSide.clone();

  if (sideways) {
    // A quarter turn clockwise takes the left side to the top; the other way, to the bottom.
    const turn = cfSide === "top" ? 90 : -90;
    const t = alterState.bustTemplate;
    for (const key of Object.keys(t) as (keyof typeof t)[]) {
      const v = t[key];
      if (v instanceof scope.Point) (t as unknown as Record<string, paper.Point>)[key] = v.rotate(turn, bounds.center);
    }
    alterState.waistCutStart = t.waistSlashStart.clone();
    alterState.waistCutEnd = t.waistSlashEnd.clone();
  }

  // A princess seam has its own templates, the side front's and the centre front's.
  if (isPrincess(alterState.bustPatternType)) placePrincessTemplates(box, box ? undefined : templateScale());

  refreshBustWorkflow();
}

/** The middle of the template, which it's flipped and turned about, so it stays where it is. */
function templateCentre(t: BustTemplate): paper.Point {
  const pts = [t.apex, t.cfNeck, t.neckPoint, t.shoulderPoint, t.armholePoint4, t.armholePoint5, t.armscyeSide || t.armholePoint1, t.waistCenter, t.waistSide].filter(Boolean);
  let min = pts[0].clone();
  let max = pts[0].clone();
  for (const p of pts) {
    min = new paper.Point(Math.min(min.x, p.x), Math.min(min.y, p.y));
    max = new paper.Point(Math.max(max.x, p.x), Math.max(max.y, p.y));
  }
  return min.add(max).divide(2);
}

/** The template again, for another style, where the last one was. */
export function reinitBustTemplate() {
  initBustTemplate(lastBox);
}

export function flipBustTemplate() {
  if (!alterState.bustTemplate) return;
  const t = alterState.bustTemplate;

  const centerX = templateCentre(t).x;

  t.apex.x = 2 * centerX - t.apex.x;
  if (t.cfNeck) t.cfNeck.x = 2 * centerX - t.cfNeck.x;
  t.waistPoint.x = 2 * centerX - t.waistPoint.x;
  t.armholePoint1.x = 2 * centerX - t.armholePoint1.x;
  if (t.armscyeSide) t.armscyeSide.x = 2 * centerX - t.armscyeSide.x;
  t.shoulderPoint.x = 2 * centerX - t.shoulderPoint.x;
  t.neckPoint.x = 2 * centerX - t.neckPoint.x;
  t.armholePoint4.x = 2 * centerX - t.armholePoint4.x;
  t.armholePoint5.x = 2 * centerX - t.armholePoint5.x;
  if (t.waistSide) t.waistSide.x = 2 * centerX - t.waistSide.x;
  if (t.waistCenter) t.waistCenter.x = 2 * centerX - t.waistCenter.x;
  if (t.sideSeamControl) t.sideSeamControl.x = 2 * centerX - t.sideSeamControl.x;
  if (t.sideSeamControlUpper) t.sideSeamControlUpper.x = 2 * centerX - t.sideSeamControlUpper.x;
  if (t.sideSeamControlLower) t.sideSeamControlLower.x = 2 * centerX - t.sideSeamControlLower.x;
  for (const p of Object.values(t.extraPoints || {})) p.x = 2 * centerX - p.x;
  t.waistSlashStart.x = 2 * centerX - t.waistSlashStart.x;
  t.waistSlashEnd.x = 2 * centerX - t.waistSlashEnd.x;
  alterState.waistCutStart = t.waistSlashStart.clone();
  alterState.waistCutEnd = t.waistSlashEnd.clone();

  alterState.baseBustTemplate = null;
  refreshBustWorkflow();
}

/**
 * Turns the template `deg` about `center` (its middle unless given). While it's being dragged
 * round, `refresh` is false: only the template is drawn, and the piece is cut again once it's let
 * go (`refreshBustWorkflow`).
 */
export function rotateBustTemplate(deg = 90, center?: paper.Point, refresh = true) {
  if (!alterState.bustTemplate) return;
  const t = alterState.bustTemplate;
  center ??= templateCentre(t);

  t.apex = t.apex.rotate(deg, center);
  if (t.cfNeck) t.cfNeck = t.cfNeck.rotate(deg, center);
  t.waistPoint = t.waistPoint.rotate(deg, center);
  t.armholePoint1 = t.armholePoint1.rotate(deg, center);
  if (t.armscyeSide) t.armscyeSide = t.armscyeSide.rotate(deg, center);
  t.shoulderPoint = t.shoulderPoint.rotate(deg, center);
  t.neckPoint = t.neckPoint.rotate(deg, center);
  t.armholePoint4 = t.armholePoint4.rotate(deg, center);
  t.armholePoint5 = t.armholePoint5.rotate(deg, center);
  if (t.waistSide) t.waistSide = t.waistSide.rotate(deg, center);
  if (t.waistCenter) t.waistCenter = t.waistCenter.rotate(deg, center);
  if (t.sideSeamControl) t.sideSeamControl = t.sideSeamControl.rotate(deg, center);
  if (t.sideSeamControlUpper) t.sideSeamControlUpper = t.sideSeamControlUpper.rotate(deg, center);
  if (t.sideSeamControlLower) t.sideSeamControlLower = t.sideSeamControlLower.rotate(deg, center);
  for (const k of Object.keys(t.extraPoints || {})) t.extraPoints![k] = t.extraPoints![k].rotate(deg, center);
  t.waistSlashStart = t.waistSlashStart.rotate(deg, center);
  t.waistSlashEnd = t.waistSlashEnd.rotate(deg, center);
  alterState.waistCutStart = t.waistSlashStart.clone();
  alterState.waistCutEnd = t.waistSlashEnd.clone();

  alterState.baseBustTemplate = null;
  if (refresh) refreshBustWorkflow();
  else drawBustTemplateHelpers();
}

/**
 * Moves the whole template by `delta`. While it's being dragged, `refresh` is false: only the
 * template is drawn, and the piece is cut again once it's let go (`refreshBustWorkflow`).
 */
export function translateBustTemplate(delta: paper.Point, refresh = true) {
  if (!alterState.bustTemplate) return;
  const t = alterState.bustTemplate;

  t.apex = t.apex.add(delta);
  if (t.cfNeck) t.cfNeck = t.cfNeck.add(delta);
  t.waistPoint = t.waistPoint.add(delta);
  t.armholePoint1 = t.armholePoint1.add(delta);
  if (t.armscyeSide) t.armscyeSide = t.armscyeSide.add(delta);
  t.shoulderPoint = t.shoulderPoint.add(delta);
  t.neckPoint = t.neckPoint.add(delta);
  t.armholePoint4 = t.armholePoint4.add(delta);
  t.armholePoint5 = t.armholePoint5.add(delta);
  if (t.waistSide) t.waistSide = t.waistSide.add(delta);
  if (t.waistCenter) t.waistCenter = t.waistCenter.add(delta);
  if (t.sideSeamControl) t.sideSeamControl = t.sideSeamControl.add(delta);
  if (t.sideSeamControlUpper) t.sideSeamControlUpper = t.sideSeamControlUpper.add(delta);
  if (t.sideSeamControlLower) t.sideSeamControlLower = t.sideSeamControlLower.add(delta);
  for (const k of Object.keys(t.extraPoints || {})) t.extraPoints![k] = t.extraPoints![k].add(delta);
  t.waistSlashStart = t.waistSlashStart.add(delta);
  t.waistSlashEnd = t.waistSlashEnd.add(delta);
  alterState.waistCutStart = t.waistSlashStart.clone();
  alterState.waistCutEnd = t.waistSlashEnd.clone();

  alterState.baseBustTemplate = null;
  if (refresh) refreshBustWorkflow();
  else drawBustTemplateHelpers();
}
