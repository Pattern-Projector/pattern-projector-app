import { paperScope, settings, activeFabric, getTopVisibleLayer } from "../state";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { stretchesOf } from "@/lib/pattern-geometry/stretches";
import { collectLeafItems, itemToPolylines } from "../piece-detect";
import { notchOf } from "./notch";
import { pushHistory } from "../history";
import { inkLabel, styleGuideLine } from "../ink";

interface GuidelineHooks {
  saveSettings?: () => void;
}

let guidelineHooks: GuidelineHooks = {};

export function setGuidelineHooks(hooks: GuidelineHooks) {
  guidelineHooks = { ...guidelineHooks, ...hooks };
}

export let guidelinesGroup: paper.Group | null = null;
let liveGuidelineGroup: paper.Group | null = null;

export function clearGuidelinesOverlay() {
  if (guidelinesGroup) {
    guidelinesGroup.remove();
    guidelinesGroup = null;
  }
  clearLiveGuidelinePreview();
}

export function clearLiveGuidelinePreview() {
  if (liveGuidelineGroup) {
    liveGuidelineGroup.remove();
    liveGuidelineGroup = null;
  }
}

/**
 * A measurement: a stitched line in the key colour with a short tick across each end, like the
 * marks on a tape, and its length and angle beside it.
 */
function drawMeasurement(group: paper.Group, p0: paper.Point, p1: paper.Point, unit: "in" | "cm", zoom: number): string {
  const scope = paperScope!;
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const dist = (p0.getDistance(p1) / ppi).toFixed(2);
  if (p0.getDistance(p1) === 0) return dist;
  group.addChild(styleGuideLine(new scope.Path.Line(p0, p1), { width: 2 }));
  const across = p1.subtract(p0).normalize(10 / zoom).rotate(90, new scope.Point(0, 0));
  for (const end of [p0, p1]) {
    group.addChild(styleGuideLine(new scope.Path.Line(end.subtract(across), end.add(across)), { width: 2, dashed: false }));
  }
  let a = (Math.atan2(-(p1.y - p0.y), p1.x - p0.x) * 180) / Math.PI;
  if (a < 0) a += 360;
  const angle = Math.round(a) % 360;
  const mid = p0.add(p1).divide(2);
  group.addChild(inkLabel(mid.add(new scope.Point(0, -16 / zoom)), `${dist}${unit} ${angle}°`, zoom));
  return dist;
}

/** The shortest line that's labelled, in pattern units (1/16 in): a notch's or a hem's tick isn't one to measure. */
const SHORTEST_LABELLED = 6;
/** The most labels drawn at once, so a busy pattern doesn't fill the screen. */
const MOST_LABELS = 300;

/**
 * Each line between corners of the lines being looked at (the ones picked, or all of them when
 * nothing is), labelled with its length along it.
 */
function drawLineLengths(group: paper.Group, zoom: number) {
  const scope = paperScope!;
  const ppi = (activeFabric().unit || "in") === "in" ? 96 : 96 / 2.54;
  const options = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);
  const leaves: paper.Item[] = [];
  for (const layer of scope.project.layers) {
    if (layer.name === "Background" || layer.data?.isHelper || layer.visible === false) continue;
    collectLeafItems(layer, leaves);
  }
  const lines = leaves.filter((item) => {
    const d = item.data || {};
    return item.className === "Path" && !d.isGrainline && !d.isSeamAllowance && !d.isArrowHead && !d.isCenterLine && !d.isMirrorLine && !notchOf(item);
  });
  const picked = lines.filter((item) => item.selected);
  let labels = 0;
  for (const item of picked.length > 0 ? picked : lines) {
    for (const { points, closed } of itemToPolylines(item)) {
      // A closed line comes with its first point again at the end.
      const own = closed ? points.slice(0, -1) : points;
      for (const stretch of stretchesOf(own, closed, options)) {
        if (stretch.length < SHORTEST_LABELLED || labels >= MOST_LABELS) continue;
        labels++;
        const at = new scope.Point(stretch.middle.x, stretch.middle.y);
        group.addChild(inkLabel(at.add(new scope.Point(0, -8 / zoom)), (stretch.length / ppi).toFixed(2), zoom));
      }
    }
  }
}

export function renderLiveGuidelinePreview(startPt: paper.Point, endPt: paper.Point) {
  clearLiveGuidelinePreview();
  if (!paperScope || !paperScope.project) return;
  liveGuidelineGroup = new paperScope.Group();
  liveGuidelineGroup.data = { isHelper: true };
  const zoom = paperScope.view.zoom || settings.zoom || 1;
  drawMeasurement(liveGuidelineGroup, startPt, endPt, activeFabric().unit || "in", zoom);

  const topLayer = getTopVisibleLayer();
  if (topLayer) topLayer.addChild(liveGuidelineGroup);
  liveGuidelineGroup.bringToFront();
}

export function updateGuidelinesOverlay() {
  if (!paperScope || !paperScope.project) return;
  if (guidelinesGroup) {
    guidelinesGroup.remove();
    guidelinesGroup = null;
  }
  if (settings.activeTool !== "guideline" && settings.activeTool !== "measure" && settings.guidelines.length === 0) return;

  guidelinesGroup = new paperScope.Group();
  guidelinesGroup.data = { isHelper: true };
  const zoom = paperScope.view.zoom || settings.zoom || 1;

  settings.guidelines.forEach((gl) => {
    const p0 = new paperScope!.Point(gl.points[0].x, gl.points[0].y);
    const p1 = new paperScope!.Point(gl.points[1].x, gl.points[1].y);
    if (p0.getDistance(p1) === 0) return;
    gl.distance = drawMeasurement(guidelinesGroup!, p0, p1, gl.unit, zoom);
  });

  if (settings.lineLengths && (settings.activeTool === "guideline" || settings.activeTool === "measure")) drawLineLengths(guidelinesGroup, zoom);

  const topLayer = getTopVisibleLayer();
  if (topLayer) topLayer.addChild(guidelinesGroup);
  guidelinesGroup.bringToFront();
}

/** Measure: a new measurement replaces the last one, so there's only ever one to see. */
export function addGuideline(startPt: paper.Point, endPt: paper.Point, unit: "in" | "cm" = "in") {
  pushHistory();
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const dist = (startPt.getDistance(endPt) / ppi).toFixed(2);
  settings.guidelines = [{
    points: [
      { x: startPt.x, y: startPt.y },
      { x: endPt.x, y: endPt.y }
    ],
    distance: dist,
    unit,
    arrowEndIndex: 1
  }];
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

/** Measure: the end of the measurement picked, to move a pixel at a time on a touch screen. */
let selectedMeasureEnd: 0 | 1 | null = null;

export function setSelectedMeasureEnd(end: 0 | 1 | null) {
  selectedMeasureEnd = end;
}

/** The end picked and where it is, while there's a measurement and the measure tool is on. */
export function getSelectedMeasureEnd(): { end: 0 | 1; at: paper.Point } | null {
  const gl = settings.guidelines[0];
  if (selectedMeasureEnd === null || !gl || settings.activeTool !== "guideline" || !paperScope) return null;
  const p = gl.points[selectedMeasureEnd];
  return { end: selectedMeasureEnd, at: new paperScope.Point(p.x, p.y) };
}

/** The end of the measurement under a point (within `tolerance`, pattern units), if any. */
export function measureEndAt(pt: paper.Point, tolerance: number): 0 | 1 | null {
  const gl = settings.guidelines[0];
  if (!gl) return null;
  const d = (k: 0 | 1) => Math.hypot(gl.points[k].x - pt.x, gl.points[k].y - pt.y);
  const nearest: 0 | 1 = d(0) <= d(1) ? 0 : 1;
  return d(nearest) <= tolerance ? nearest : null;
}

/** Moves an end of the measurement (the step it's part of is recorded by the caller). */
export function moveMeasureEnd(end: 0 | 1, to: { x: number; y: number }) {
  const gl = settings.guidelines[0];
  if (!gl) return;
  gl.points[end] = { x: to.x, y: to.y };
  updateGuidelinesOverlay();
}

/** Takes the measurement away. */
export function clearMeasurement() {
  if (settings.guidelines.length === 0) return;
  pushHistory();
  settings.guidelines = [];
  selectedMeasureEnd = null;
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}
