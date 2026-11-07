import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { alterState } from "../state";
import { detectBodiceOrientation, joinBoundaryPaths } from "../utils";
import { refreshBustWorkflow } from "./adjust";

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

export function initBustTemplate() {
  const scope = Engine.paperScope;
  if (!scope || !scope.project) return;

  const alteredLayer = alterState.alteredLayerName
    ? scope.project.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;
  const layer = alteredLayer || scope.project.activeLayer;
  if (!layer) return;

  const mainOutline = joinBoundaryPaths(layer);

  let bounds: paper.Rectangle;
  if (scope.view && scope.view.bounds && scope.view.bounds.width > 50 && scope.view.bounds.height > 50) {
    const vb = scope.view.bounds;
    if (mainOutline && mainOutline.bounds.width > 20 && mainOutline.bounds.height > 20 && vb.intersects(mainOutline.bounds)) {
      const mob = mainOutline.bounds;
      const padX = mob.width * 0.12;
      const padY = mob.height * 0.12;
      bounds = new scope.Rectangle(
        Math.max(vb.left + 15, mob.left - padX),
        Math.max(vb.top + 15, mob.top - padY),
        Math.min(vb.width - 30, mob.width + 2 * padX),
        Math.min(vb.height - 30, mob.height + 2 * padY)
      );
    } else {
      const padX = vb.width * 0.12;
      const padY = vb.height * 0.12;
      bounds = new scope.Rectangle(
        vb.left + padX,
        vb.top + padY,
        vb.width - 2 * padX,
        vb.height - 2 * padY
      );
    }
  } else {
    bounds = mainOutline?.bounds || new scope.Rectangle(100, 100, 600, 500);
  }

  const w = bounds.width;
  const h = bounds.height;
  const waistY = bounds.top + h * 0.85;

  const { isCfOnRight, needsRotate90 } = detectBodiceOrientation(layer, bounds);

  let apex: paper.Point;
  let waistPoint: paper.Point;
  let neckPoint: paper.Point;
  let shoulderPoint: paper.Point;
  let armholePoint4: paper.Point;
  let armholePoint5: paper.Point;
  let armholePoint1: paper.Point;
  let waistCenter: paper.Point;
  let waistSide: paper.Point;
  let sideSeamControl: paper.Point;

  if (isCfOnRight) {
    waistCenter = new scope.Point(bounds.right, waistY);
    waistSide = new scope.Point(bounds.left, waistY);
    apex = new scope.Point(bounds.left + w * 0.55, bounds.top + h * 0.55);

    const cfNeckDrop = Math.max(28, h * 0.08);
    const cfNeck = new scope.Point(bounds.right, bounds.top + cfNeckDrop);
    waistPoint = computeWaistPointFromCf(apex, cfNeck, waistCenter, waistSide);

    neckPoint = new scope.Point(bounds.right - w * 0.25, bounds.top + h * 0.08);
    shoulderPoint = new scope.Point(bounds.left + w * 0.45, bounds.top + h * 0.04);
    armholePoint4 = new scope.Point(bounds.left + w * 0.18, bounds.top + h * 0.18);
    armholePoint5 = new scope.Point(bounds.left + w * 0.08, bounds.top + h * 0.45);
    armholePoint1 = new scope.Point(bounds.left, bounds.top + h * 0.58);
    sideSeamControl = armholePoint1.add(waistSide).multiply(0.5);
  } else {
    waistCenter = new scope.Point(bounds.left, waistY);
    waistSide = new scope.Point(bounds.right, waistY);
    apex = new scope.Point(bounds.left + w * 0.45, bounds.top + h * 0.55);

    const cfNeckDrop = Math.max(28, h * 0.08);
    const cfNeck = new scope.Point(bounds.left, bounds.top + cfNeckDrop);
    waistPoint = computeWaistPointFromCf(apex, cfNeck, waistCenter, waistSide);

    neckPoint = new scope.Point(bounds.left + w * 0.25, bounds.top + h * 0.08);
    shoulderPoint = new scope.Point(bounds.left + w * 0.55, bounds.top + h * 0.04);
    armholePoint4 = new scope.Point(bounds.left + w * 0.82, bounds.top + h * 0.18);
    armholePoint5 = new scope.Point(bounds.left + w * 0.92, bounds.top + h * 0.45);
    armholePoint1 = new scope.Point(bounds.right, bounds.top + h * 0.58);
    sideSeamControl = armholePoint1.add(waistSide).multiply(0.5);
  }

  const armscyeSide = armholePoint1.clone();

  alterState.bustTemplate = {
    apex,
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

  refreshBustWorkflow();
}

export function flipBustTemplate() {
  if (!alterState.bustTemplate) return;
  const t = alterState.bustTemplate;

  const wCenter = t.waistCenter || t.waistSlashStart;
  const wSide = t.waistSide || t.waistSlashEnd;
  const centerX = Engine.paperScope?.view?.bounds
    ? Engine.paperScope.view.bounds.center.x
    : (wCenter.x + wSide.x) / 2;

  t.apex.x = 2 * centerX - t.apex.x;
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

export function rotateBustTemplate(deg = 90) {
  if (!alterState.bustTemplate) return;
  const t = alterState.bustTemplate;

  const center = Engine.paperScope?.view?.bounds
    ? Engine.paperScope.view.bounds.center
    : t.apex;

  t.apex = t.apex.rotate(deg, center);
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
  refreshBustWorkflow();
}
