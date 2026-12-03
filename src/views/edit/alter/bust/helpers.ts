import * as Engine from "@/views/edit/engine";
import type { BustTemplate } from "../types";
import { alterState } from "../state";
import {
  buildPanelSeam,
  drawAdjustedSideSeam,
  drawTemplateOverlay,
} from "./helpers-overlay";
import { createBustHelperContext } from "./helpers-context";
import { drawBustGuides, drawShoulderMeasure } from "./helpers-guides";
import { drawHinges, drawSpreadWedges } from "./helpers-hinges";
import { drawBustDarts } from "./helpers-darts";
import { drawCutHandles, drawMoveTurnFlip, drawOuterHandles } from "./helpers-handles";

export { bustTemplateArea } from "./helpers-context";

/** Draws the bust template's guides, handles and measurements on the canvas. */
export function drawBustTemplateHelpers(activeTemplate?: BustTemplate) {
  const c = createBustHelperContext(activeTemplate);
  if (!c) return;
  const panelSeam = buildPanelSeam(c);
  drawTemplateOverlay(c, panelSeam);
  drawAdjustedSideSeam(c);
  const { cfApexPt, slice4Start } = drawBustGuides(c, panelSeam);
  drawShoulderMeasure(c);
  const hinges = drawHinges(c, slice4Start);
  drawSpreadWedges(c, hinges, cfApexPt, slice4Start);
  drawCutHandles(c);
  drawBustDarts(c);
  drawOuterHandles(c);
  drawMoveTurnFlip(c);

  const textItems = c.hGroup.children.filter((i): i is paper.PointText => i instanceof c.scope.PointText);
  for (const item of textItems) {
    item.bringToFront();
  }
}


/** The box the bust marks' places are measured in: the piece as it was before the adjustment. */
export function bustLandmarkBounds(): paper.Rectangle | null {
  const scope = Engine.paperScope;
  if (!scope) return null;
  const alteredLayer = alterState.alteredLayerName
    ? scope.project?.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;
  const layer = alteredLayer || scope.project?.activeLayer;
  const origLayer = alterState.originalLayerName
    ? scope.project?.layers.find((l) => l.name === alterState.originalLayerName)
    : null;
  const bounds = origLayer?.bounds || layer?.bounds;
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
  return bounds;
}

/**
 * Where the bust template's marks are, and its settings: logged after each drag, and read by the
 * store screenshots (marketing/shots) to set up the same adjustment again.
 */
function getBustLandmarkLocations() {
  const t = alterState.bustTemplate;
  const bounds = bustLandmarkBounds();
  if (!t || !bounds) return null;

  const w = bounds.width;
  const h = bounds.height;

  const calcRel = (pt: paper.Point | null | undefined) => {
    if (!pt) return null;
    return {
      x: Number(pt.x.toFixed(1)),
      y: Number(pt.y.toFixed(1)),
      relX: Number(((pt.x - bounds.left) / w).toFixed(3)),
      relY: Number(((pt.y - bounds.top) / h).toFixed(3)),
    };
  };

  return {
    bounds: {
      left: Number(bounds.left.toFixed(1)),
      top: Number(bounds.top.toFixed(1)),
      width: Number(w.toFixed(1)),
      height: Number(h.toFixed(1)),
    },
    apex: calcRel(t.apex),
    cfNeck: calcRel(t.cfNeck),
    neckPoint: calcRel(t.neckPoint),
    shoulderPoint: calcRel(t.shoulderPoint),
    armholePoint4: calcRel(t.armholePoint4),
    armholePoint5: calcRel(t.armholePoint5),
    armscyeSide: calcRel(t.armscyeSide || t.armholePoint1),
    waistSide: calcRel(t.waistSide || t.waistSlashEnd),
    waistCenter: calcRel(t.waistCenter || t.waistSlashStart),
    sideSeamControl: t.sideSeamControl ? calcRel(t.sideSeamControl) : null,
    sideSeamControlUpper: t.sideSeamControlUpper ? calcRel(t.sideSeamControlUpper) : null,
    sideSeamControlLower: t.sideSeamControlLower ? calcRel(t.sideSeamControlLower) : null,
    // A variant's own marks (the darts' legs and points).
    ...Object.fromEntries(Object.entries(t.extraPoints ?? {}).map(([key, pt]) => [key, calcRel(pt)])),
    variant: alterState.bustPatternType,
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
  };
}

export function logBustLandmarkLocations() {
  const locs = getBustLandmarkLocations();
  if (!locs) return;
  console.log("Bust Landmark Locations (Relative to Bodice Bounds):\n", JSON.stringify(locs, null, 2));
}

if (typeof window !== "undefined") {
  (window as any).getBustLandmarkLocations = getBustLandmarkLocations;
  (window as any).printBustLandmarks = logBustLandmarkLocations;
}
