import { paperScope, settings, activeFabric, getTopVisibleLayer, type EditGuideline } from "../state";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { stretchesOf } from "@/lib/pattern-geometry/stretches";
import { caught, chainAt, DEFAULT_CHAIN_OPTIONS, positionOn, stretchOf, wayRound, type AlongLine, type Chain, type ChainOptions } from "@/lib/pattern-geometry/along";
import { polylineLength } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { sizeStyleKeyOf } from "../size-outlines";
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

/** The point halfway along a run of points, and the way the run goes there. */
function halfway(points: readonly Point2D[]): { at: Point2D; dir: Point2D } {
  const half = polylineLength(points) / 2;
  let run = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (run + len >= half && len > 0) {
      const u = (half - run) / len;
      return { at: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, dir: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } };
    }
    run += len;
  }
  return { at: points[0], dir: { x: 1, y: 0 } };
}

/** The way a run of points leaves its end `end` (inward from it), over the first `reach` of it. */
function endDirection(points: readonly Point2D[], end: 0 | 1, reach: number): paper.Point {
  const scope = paperScope!;
  const run = end === 0 ? points : [...points].reverse();
  const from = new scope.Point(run[0].x, run[0].y);
  for (const p of run) {
    const q = new scope.Point(p.x, p.y);
    if (q.getDistance(from) >= reach) return q.subtract(from);
  }
  const last = run[run.length - 1];
  return new scope.Point(last.x, last.y).subtract(from);
}

/**
 * A measurement along a line: the stretch of it, stitched in the key colour, with a tick across it
 * at each end and its length beside it.
 */
function drawAlongMeasurement(group: paper.Group, points: readonly Point2D[], unit: "in" | "cm", zoom: number): string {
  const scope = paperScope!;
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const length = polylineLength(points);
  const dist = (length / ppi).toFixed(2);
  if (points.length < 2 || length === 0) return dist;
  group.addChild(styleGuideLine(new scope.Path(points.map((p) => new scope.Point(p.x, p.y))), { width: 3 }));
  for (const end of [0, 1] as const) {
    const p = points[end === 0 ? 0 : points.length - 1];
    const at = new scope.Point(p.x, p.y);
    const dir = endDirection(points, end, 4 / zoom);
    if (dir.length === 0) continue;
    const across = dir.normalize(10 / zoom).rotate(90, new scope.Point(0, 0));
    group.addChild(styleGuideLine(new scope.Path.Line(at.subtract(across), at.add(across)), { width: 2, dashed: false }));
  }
  // Beside the middle of it, on the outside of the curve (above a straight line), clear of it:
  // further off beside a line running up and down, as the text is wider than it's tall.
  const mid = halfway(points);
  const first = points[0];
  const last = points[points.length - 1];
  let side = new scope.Point(mid.dir.y, -mid.dir.x);
  const bulge = new scope.Point(mid.at.x - (first.x + last.x) / 2, mid.at.y - (first.y + last.y) / 2);
  if (bulge.length * zoom > 4 ? side.dot(bulge) < 0 : side.y > 0) side = side.multiply(-1);
  const off = (14 + Math.abs(side.x) * 26) / zoom;
  group.addChild(inkLabel(new scope.Point(mid.at.x, mid.at.y).add(side.multiply(off)).add(new scope.Point(0, 5 / zoom)), `${dist}${unit}`, zoom));
  return dist;
}

/** The shortest line that's labelled, in pattern units (1/16 in): a notch's or a hem's tick isn't one to measure. */
const SHORTEST_LABELLED = 6;
/** The most labels drawn at once, so a busy pattern doesn't fill the screen. */
const MOST_LABELS = 300;

/** The pattern's lines that can be measured (and notches): not its grainlines, seam allowances or the app's helpers. */
function patternLines(): paper.Item[] {
  const leaves: paper.Item[] = [];
  for (const layer of paperScope!.project.layers) {
    if (layer.name === "Background" || layer.data?.isHelper || layer.visible === false) continue;
    collectLeafItems(layer, leaves);
  }
  return leaves.filter((item) => {
    const d = item.data || {};
    return (item.className === "Path" || item.className === "CompoundPath") && !d.isGrainline && !d.isSeamAllowance && !d.isArrowHead && !d.isCenterLine && !d.isMirrorLine;
  });
}

/**
 * Each line between corners of the lines being looked at (the ones picked, or all of them when
 * nothing is), labelled with its length along it.
 */
function drawLineLengths(group: paper.Group, zoom: number) {
  const scope = paperScope!;
  const ppi = (activeFabric().unit || "in") === "in" ? 96 : 96 / 2.54;
  const options = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);
  const lines = patternLines().filter((item) => item.className === "Path" && !notchOf(item));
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
    if (gl.along && gl.along.length >= 2) {
      gl.distance = drawAlongMeasurement(guidelinesGroup!, gl.along, gl.unit, zoom);
      return;
    }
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
export function moveMeasureEnd(end: 0 | 1, to: { x: number; y: number }, catchWithin = 0) {
  const gl = settings.guidelines[0];
  if (!gl) return;
  if (gl.along) {
    const holding = held?.end === end;
    if (!holding) holdMeasureEndAlong(end);
    const stretch = held ? heldStretch(to, catchWithin) : null;
    if (!holding) releaseMeasureAlong();
    if (stretch) {
      setAlong(gl, end === 1 ? stretch.points : [...stretch.points].reverse());
      updateGuidelinesOverlay();
      return;
    }
    // Its line's gone: it's measured straight across now.
    delete gl.along;
  }
  gl.points[end] = { x: to.x, y: to.y };
  updateGuidelinesOverlay();
}

// Measuring along a line.

function chainOptions(): ChainOptions {
  // Lines within a few pixels of each other on screen are as near a tap.
  const zoom = paperScope?.view.zoom || settings.zoom || 1;
  return { ...DEFAULT_CHAIN_OPTIONS, tie: 3 / zoom, corners: scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72) };
}

/** How bold a line's drawn: its width, more for a darker colour, less for a fainter one. */
function weightOf(item: paper.Item): number {
  const c = item.strokeColor;
  if (!c) return 0;
  const lightness = c.type === "rgb" || c.type === "gray" || c.type === "hsb" || c.type === "hsl" ? c.convert("gray").gray : 0;
  return (item.strokeWidth || 1) * (1 - 0.8 * lightness) * (item.opacity ?? 1) * (c.alpha ?? 1);
}

/** The pattern's lines as the measure along them sees them, flattened, each with its size: its layer and its look (sizes nested in one layer are told apart by their dashes). */
function alongLines(): AlongLine[] {
  const out: AlongLine[] = [];
  for (const item of patternLines()) {
    // A shape that's only filled (the page, a filled mark) isn't a line to measure.
    const weight = weightOf(item);
    if (weight === 0) continue;
    const key = `${item.data?.layer ?? ""}|${sizeStyleKeyOf(item) ?? ""}`;
    for (const { points, closed } of itemToPolylines(item)) out.push({ points, closed, key, weight });
  }
  return out;
}

/**
 * The line a measurement's along, while an end of it is moved: found once, when that starts. `from` is how far along it the end that stays is, `last` where the other
 * was last (to keep going the same way round a piece), and `end` which end's being moved.
 */
let held: { chain: Chain; from: number; last: number; end: 0 | 1 } | null = null;

/** Starts moving an end of a measurement along its line (the other end stays): the line's found once, not on each move. */
export function holdMeasureEndAlong(end: 0 | 1) {
  held = null;
  const gl = settings.guidelines[0];
  if (!gl?.along || !paperScope) return;
  const fixed = gl.points[1 - end];
  const chain = chainAt(alongLines(), fixed, 2, chainOptions());
  if (!chain) return;
  const from = positionOn(chain, fixed).at;
  // Round a piece, the way it was measured: the way that's as long as it was.
  const was = polylineLength(gl.along);
  const moving = positionOn(chain, gl.points[end]).at;
  let last = moving;
  if (chain.closed) {
    for (let k = -1; k <= 1; k++) {
      const at = moving + k * chain.total;
      if (Math.abs(Math.abs(at - from) - was) < Math.abs(Math.abs(last - from) - was)) last = at;
    }
  }
  held = { chain, from, last, end };
}

export function releaseMeasureAlong() {
  held = null;
}

/** The held line from where the measurement starts to the place on it nearest `pt`. */
function heldStretch(pt: Point2D, catchWithin: number): { points: Point2D[]; length: number } | null {
  if (!held) return null;
  const { chain } = held;
  let to = wayRound(chain, held.from, positionOn(chain, pt).at, held.last);
  if (catchWithin > 0) to = caught(chain, to, catchWithin);
  held.last = to;
  return stretchOf(chain, held.from, to);
}

/** The measurement's line and ends, from its first end to its second, to two places (pattern units are 1/96 in). */
function setAlong(gl: { points: [Point2D, Point2D]; along?: Point2D[] }, points: Point2D[]) {
  const round = (p: Point2D) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
  gl.along = points.map(round);
  gl.points = [round(points[0]), round(points[points.length - 1])];
}

/** The last tap that measured a line: where, what it measured, and the paths measured from there so far. */
let lastTap: { at: paper.Point; measured: string; passed: Set<number> } | null = null;

/** A measurement's ends, to know it again (saving can put a copy of it in its place). */
const endsOf = (gl: EditGuideline | undefined) => (gl ? JSON.stringify(gl.points) : "");

/**
 * Measures the line tapped at `pt` (within `tolerance`), along it: the stretch of it between the
 * corners, notches or ends either side, replacing the last measurement. False if no line's there.
 */
export function measureLineAt(pt: paper.Point, tolerance: number, unit: "in" | "cm" = "in"): boolean {
  if (!paperScope) return false;
  // Tapped again where the last tap measured: the next line there (lines can lie close together).
  const again = lastTap !== null && lastTap.measured === endsOf(settings.guidelines[0]) && pt.getDistance(lastTap.at) <= tolerance;
  const passed = again ? lastTap!.passed : new Set<number>();
  const lines = alongLines();
  let chain = chainAt(lines, pt, tolerance, chainOptions(), passed);
  // Every line there's had its turn: round again.
  if (chain && chain.paths.every((i) => passed.has(i))) {
    passed.clear();
    chain = chainAt(lines, pt, tolerance, chainOptions());
  }
  if (!chain) return false;
  for (const i of chain.paths) passed.add(i);
  const stretch = stretchOf(chain, ...between(chain, positionOn(chain, pt).at));
  if (stretch.length === 0) return false;
  pushHistory();
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const gl = { points: [stretch.points[0], stretch.points[stretch.points.length - 1]] as [Point2D, Point2D], distance: (stretch.length / ppi).toFixed(2), unit, arrowEndIndex: 1 as const };
  setAlong(gl, stretch.points);
  settings.guidelines = [gl];
  lastTap = { at: pt.clone(), measured: endsOf(gl), passed };
  selectedMeasureEnd = null;
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
  return true;
}

/** The places either side of `s` where the line has a corner, a notch or an end (all the way round a closed line with none). */
function between(chain: Chain, s: number): [number, number] {
  const { catches, total, closed } = chain;
  if (catches.length === 0) return [0, total];
  const before = catches.filter((c) => c <= s);
  const after = catches.filter((c) => c > s);
  if (!closed) return [before[before.length - 1] ?? 0, after[0] ?? total];
  // Round past where a closed line begins.
  const from = before.length > 0 ? before[before.length - 1] : catches[catches.length - 1] - total;
  const to = after.length > 0 ? after[0] : catches[0] + total;
  return [from, to];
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
