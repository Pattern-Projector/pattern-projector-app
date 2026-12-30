import { paperScope, settings, activeFabric, getTopVisibleLayer, type EditGuideline } from "../state";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { stretchesOf } from "@/lib/pattern-geometry/stretches";
import { caught, chainAt, DEFAULT_CHAIN_OPTIONS, positionOn, stretchOf, wayRound, type Chain, type ChainOptions } from "@/lib/pattern-geometry/along";
import { polylineLength } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { itemToPolylines } from "../piece-detect";
import { notchOf } from "./notch";
import { alongLines, detach, isPutAway, patternLines, placed, setAlong, settleMeasurements } from "./measure-follow";
import { pushHistory } from "../history";
import { inkLabel, inkPoint, styleGuideLine } from "../ink";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { t } from "@/lib/i18n";

interface GuidelineHooks {
  saveSettings?: () => void;
}

let guidelineHooks: GuidelineHooks = {};

export function setGuidelineHooks(hooks: GuidelineHooks) {
  guidelineHooks = { ...guidelineHooks, ...hooks };
}

export let guidelinesGroup: paper.Group | null = null;
let liveGuidelineGroup: paper.Group | null = null;

/** What the overlay was last drawn from: while that's the same, it's left as it is. */
let drawnFrom = "";

/** Whether measurements show now: with Measure on, or whatever tool is on if they're kept. */
function measurementsShown(): boolean {
  return settings.keepMeasurements || settings.activeTool === "guideline" || settings.activeTool === "measure";
}

/** The unit measurements are shown in: the one picked, or the fabric's until one is. */
export function measureUnit(): "in" | "cm" {
  return settings.measureUnit ?? (activeFabric().unit || "in");
}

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

/** A line's stretches as last worked out, and the shape (its points and handles) they're for. */
const stretchCache = new WeakMap<paper.Item, { shape: number; stretches: ReturnType<typeof stretchesOf> }>();

/** A number for a line's shape, which changes when any of its points or handles do. */
function shapeOf(path: paper.Path): number {
  let hash = path.closed ? 1 : 2;
  const add = (n: number) => (hash = (Math.imul(hash, 31) + Math.round(n * 1000)) | 0);
  for (const { point, handleIn, handleOut } of path.segments) {
    for (const p of [point, handleIn, handleOut]) {
      add(p.x);
      add(p.y);
    }
  }
  return hash;
}

/** A line's stretches between corners, worked out again only when it's changed: this runs on every redraw while lengths are kept showing. */
function stretchesOfLine(item: paper.Item): ReturnType<typeof stretchesOf> {
  const shape = shapeOf(item as paper.Path);
  const known = stretchCache.get(item);
  if (known?.shape === shape) return known.stretches;
  const options = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);
  const stretches = itemToPolylines(item).flatMap(({ points, closed }) =>
    // A closed line comes with its first point again at the end.
    stretchesOf(closed ? points.slice(0, -1) : points, closed, options),
  );
  stretchCache.set(item, { shape, stretches });
  return stretches;
}

/**
 * A label for each line between corners of the lines being looked at (the ones picked, or all of
 * them when nothing is): its length along it.
 */
function lineLengthLabels(): { at: Point2D; text: string }[] {
  const ppi = measureUnit() === "in" ? 96 : 96 / 2.54;
  const lines = patternLines().filter((item) => item.className === "Path" && !notchOf(item));
  const picked = lines.filter((item) => item.selected);
  const labels: { at: Point2D; text: string }[] = [];
  for (const item of picked.length > 0 ? picked : lines) {
    for (const stretch of stretchesOfLine(item)) {
      if (stretch.length < SHORTEST_LABELLED) continue;
      if (labels.length >= MOST_LABELS) return labels;
      labels.push({ at: stretch.middle, text: (stretch.length / ppi).toFixed(2) });
    }
  }
  return labels;
}

export function renderLiveGuidelinePreview(startPt: paper.Point, endPt: paper.Point) {
  clearLiveGuidelinePreview();
  if (!paperScope || !paperScope.project) return;
  liveGuidelineGroup = new paperScope.Group();
  liveGuidelineGroup.data = { isHelper: true };
  const zoom = paperScope.view.zoom || settings.zoom || 1;
  drawMeasurement(liveGuidelineGroup, startPt, endPt, measureUnit(), zoom);

  const topLayer = getTopVisibleLayer();
  if (topLayer) topLayer.addChild(liveGuidelineGroup);
  liveGuidelineGroup.bringToFront();
}

/** Draws the measurements, and the length of each line if that's on, or takes them away if they don't show now. */
export function updateGuidelinesOverlay() {
  if (!paperScope || !paperScope.project) return;
  if (!measurementsShown()) {
    if (guidelinesGroup) clearGuidelinesOverlay();
    return;
  }
  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const labels = settings.lineLengths ? lineLengthLabels() : [];
  const topLayer = getTopVisibleLayer();
  // Which one's picked, when there are several and Measure is on to do something with it.
  const picked = settings.activeTool === "guideline" && settings.guidelines.length > 1 ? activeIndex() : -1;
  const now = placed();
  // All in the one unit, whichever each was measured in.
  for (const { gl } of now) gl.unit = measureUnit();
  const from = JSON.stringify([zoom, picked, now.map(({ gl, lost, hidden }) => [gl.points, gl.along, gl.unit, lost, hidden]), labels]);
  if (guidelinesGroup && from === drawnFrom && guidelinesGroup.isInserted() && guidelinesGroup.parent === topLayer) return;
  drawnFrom = from;
  guidelinesGroup?.remove();
  guidelinesGroup = null;
  if (now.every((m) => m.hidden) && labels.length === 0) return;

  const overlay = new paperScope.Group();
  overlay.data = { isHelper: true };
  guidelinesGroup = overlay;

  now.forEach(({ gl, lost, hidden }, i) => {
    if (hidden) return;
    const group = new paperScope!.Group();
    group.data = { isHelper: true, measurement: i };
    // What it measured is gone, so it's faint: its length is only what it was.
    if (lost) group.opacity = 0.35;
    overlay.addChild(group);
    const [p0, p1] = gl.points.map((p) => new paperScope!.Point(p.x, p.y));
    if (gl.along && gl.along.length >= 2) gl.distance = drawAlongMeasurement(group, gl.along, gl.unit, zoom);
    else if (p0.getDistance(p1) > 0) gl.distance = drawMeasurement(group, p0, p1, gl.unit, zoom);
    if (i === picked) {
      for (const end of [p0, p1]) {
        const point = inkPoint(end, 5, zoom, { filled: true });
        point.data = { isHelper: true };
        group.addChild(point);
      }
    }
  });
  for (const { at, text } of labels) overlay.addChild(inkLabel(new paperScope.Point(at.x, at.y - 8 / zoom), text, zoom));

  if (topLayer) topLayer.addChild(overlay);
  overlay.bringToFront();
}

/** The measurement picked, of several: its place among them. The newest is, until another's picked; not one whose piece is put away. -1 for none. */
let pickedMeasurement: number | null = null;

function activeIndex(): number {
  const list = settings.guidelines;
  const shows = (i: number) => i < list.length && !isPutAway(list[i]);
  if (pickedMeasurement !== null && shows(pickedMeasurement)) return pickedMeasurement;
  let i = list.length - 1;
  while (i >= 0 && !shows(i)) i--;
  return i;
}

/** The measurement picked: what Delete, the arrows and dragging an end change. */
export function activeMeasurement(): EditGuideline | undefined {
  return settings.guidelines[activeIndex()];
}

/** Puts in a new measurement, picked: added to the others if they're kept, or else (or to `replace` it) in place of the one picked. */
function putMeasurement(gl: EditGuideline, replace = false) {
  const list = [...settings.guidelines];
  const picked = activeIndex();
  const at = picked >= 0 && (replace || !settings.keepMeasurements) ? picked : list.length;
  list[at] = gl;
  settings.guidelines = list;
  pickedMeasurement = at;
}

/** Measure: adds a measurement straight across, or puts it in place of the last one if they aren't kept. */
export function addGuideline(startPt: paper.Point, endPt: paper.Point) {
  pushHistory();
  const unit = measureUnit();
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const dist = (startPt.getDistance(endPt) / ppi).toFixed(2);
  putMeasurement({
    points: [
      { x: startPt.x, y: startPt.y },
      { x: endPt.x, y: endPt.y }
    ],
    distance: dist,
    unit,
    arrowEndIndex: 1
  });
  settleMeasurements();
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

/** Remembers on this device what keeps showing, for the next pattern opened. */
function rememberKept() {
  try {
    if (settings.keepMeasurements) localStorage.setItem(STORAGE_KEYS.KEEP_MEASUREMENTS, JSON.stringify({ lineLengths: settings.lineLengths }));
    else localStorage.removeItem(STORAGE_KEYS.KEEP_MEASUREMENTS);
  } catch {
    // Not remembered, then.
  }
}

/** For a pattern being opened: measurements are in the unit picked last, and show from the start if they were being kept showing. */
export function loadKeptMeasuring() {
  pickedMeasurement = null;
  try {
    const unit = localStorage.getItem(STORAGE_KEYS.MEASURE_UNIT);
    settings.measureUnit = unit === "in" || unit === "cm" ? unit : null;
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEYS.KEEP_MEASUREMENTS) ?? "null");
    if (!kept) return;
    settings.keepMeasurements = true;
    settings.lineLengths = kept.lineLengths === true;
  } catch {
    // They start hidden.
  }
}

export function setKeepMeasurements(on: boolean) {
  settings.keepMeasurements = on;
  rememberKept();
}

/** Shows every measurement, and new ones, in `unit`, and remembers it on this device. */
export function setMeasureUnit(unit: "in" | "cm") {
  settings.measureUnit = unit;
  try {
    localStorage.setItem(STORAGE_KEYS.MEASURE_UNIT, unit);
  } catch {
    // Not remembered, then.
  }
  updateGuidelinesOverlay();
  guidelineHooks.saveSettings?.();
}

export function setLineLengths(on: boolean) {
  settings.lineLengths = on;
  rememberKept();
}

/** Measure: the end of the measurement picked, to move a pixel at a time on a touch screen. */
let selectedMeasureEnd: 0 | 1 | null = null;

export function setSelectedMeasureEnd(end: 0 | 1 | null) {
  selectedMeasureEnd = end;
}

/** The end picked and where it is, while there's a measurement and the measure tool is on. */
export function getSelectedMeasureEnd(): { end: 0 | 1; at: paper.Point } | null {
  const gl = activeMeasurement();
  if (selectedMeasureEnd === null || !gl || settings.activeTool !== "guideline" || !paperScope) return null;
  const p = gl.points[selectedMeasureEnd];
  return { end: selectedMeasureEnd, at: new paperScope.Point(p.x, p.y) };
}

/** Picks the measurement with an end under a point (within `tolerance`, pattern units), the nearest, and says which end; null if there's none. */
export function pickMeasureEndAt(pt: paper.Point, tolerance: number): 0 | 1 | null {
  settleMeasurements();
  let best: { index: number; end: 0 | 1; d: number } | null = null;
  settings.guidelines.forEach((gl, index) => {
    if (isPutAway(gl)) return;
    for (const end of [0, 1] as const) {
      const d = Math.hypot(gl.points[end].x - pt.x, gl.points[end].y - pt.y);
      // Two that meet there: the one picked already.
      if (d <= tolerance && (!best || d < best.d - 1e-6 || (d <= best.d + 1e-6 && index === activeIndex()))) best = { index, end, d };
    }
  });
  const found = best as { index: number; end: 0 | 1 } | null;
  if (!found) return null;
  pickedMeasurement = found.index;
  updateGuidelinesOverlay();
  return found.end;
}

/** Picks the measurement whose line or length is under a point, if it's not the one picked already. False if there's none. */
export function pickMeasurementAt(pt: paper.Point, tolerance: number): boolean {
  if (settings.guidelines.length < 2 || !guidelinesGroup) return false;
  const hit = [...guidelinesGroup.children].reverse().find((group) =>
    typeof group.data?.measurement === "number" && group.data.measurement !== activeIndex() && !!group.hitTest(pt, { stroke: true, fill: true, tolerance }),
  );
  if (!hit) return false;
  pickedMeasurement = hit.data.measurement;
  selectedMeasureEnd = null;
  // Selected again there, it's the lines' turn: this one's, then any close to it.
  lastTap = { at: pt.clone(), measured: endsOf(activeMeasurement()), passed: new Set(), made: false };
  updateGuidelinesOverlay();
  return true;
}

/** Moves an end of the measurement (the step it's part of is recorded by the caller). */
export function moveMeasureEnd(end: 0 | 1, to: { x: number; y: number }, catchWithin = 0) {
  const gl = activeMeasurement();
  if (!gl) return;
  detach(gl);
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

/**
 * The line a measurement's along, while an end of it is moved: found once, when that starts. `from` is how far along it the end that stays is, `last` where the other
 * was last (to keep going the same way round a piece), and `end` which end's being moved.
 */
let held: { chain: Chain; from: number; last: number; end: 0 | 1 } | null = null;

/** Starts moving an end of a measurement along its line (the other end stays): the line's found once, not on each move. */
export function holdMeasureEndAlong(end: 0 | 1) {
  held = null;
  const gl = activeMeasurement();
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

/** The last tap that measured a line, or picked a measurement (not `made` then): where, what it measured, and the paths measured from there so far. */
let lastTap: { at: paper.Point; measured: string; passed: Set<number>; made: boolean } | null = null;

/** A measurement's ends, to know it again (saving can put a copy of it in its place). */
const endsOf = (gl: EditGuideline | undefined) => (gl ? JSON.stringify(gl.points) : "");

/**
 * Measures the line tapped at `pt` (within `tolerance`), along it: the stretch of it between the
 * corners, notches or ends either side. One that's measured already is picked. False if no line's there.
 */
export function measureLineAt(pt: paper.Point, tolerance: number): boolean {
  if (!paperScope) return false;
  settleMeasurements();
  // Tapped again where the last tap measured: the next line there (lines can lie close together).
  const again = lastTap !== null && lastTap.measured === endsOf(activeMeasurement()) && pt.getDistance(lastTap.at) <= tolerance;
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
  const unit = measureUnit();
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const gl: EditGuideline = { points: [stretch.points[0], stretch.points[stretch.points.length - 1]] as [Point2D, Point2D], distance: (stretch.length / ppi).toFixed(2), unit, arrowEndIndex: 1 };
  setAlong(gl, stretch.points);
  // Measured already: that one's picked, not another put on top of it.
  let made = false;
  const same = settings.guidelines.findIndex((other) => other.along && endsOf(other) === endsOf(gl) && JSON.stringify(other.along) === JSON.stringify(gl.along));
  if (same >= 0) pickedMeasurement = same;
  else {
    pushHistory();
    // Trying the lines there in turn: this one instead of the one just measured.
    putMeasurement(gl, again && lastTap!.made);
    settleMeasurements();
    made = true;
  }
  lastTap = { at: pt.clone(), measured: endsOf(gl), passed, made };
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

/** Takes away measurements, in one step. */
function removeMeasurements(left: EditGuideline[], label?: string) {
  if (settings.guidelines.length === 0) return;
  pushHistory(label);
  settings.guidelines = left;
  pickedMeasurement = null;
  selectedMeasureEnd = null;
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

/** Takes away the measurement that's picked. */
export function deleteMeasurement() {
  const picked = activeIndex();
  if (picked < 0) return;
  removeMeasurements(settings.guidelines.filter((_, i) => i !== picked));
}

/** Takes away every measurement. */
export function clearMeasurements() {
  removeMeasurements([], t("Edit.historyClearedMeasurements"));
}
