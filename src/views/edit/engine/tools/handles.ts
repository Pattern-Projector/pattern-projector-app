import { paperScope, settings, activeTracePath, isLinesTool, getTopVisibleLayer, getSelectedCopy, getTopLevelItems } from "../state";
import { t } from "@/lib/i18n";
import { pointInPolygon } from "@/lib/pattern-geometry/polygon";
import { deletePoints, getSelectedWaypoints, holdWaypoints, isSameWaypoint, lineCurves, selectedWaypointPoints, setSelectedWaypoint, setSelectedWaypoints, splitLineAt, userSegments, waypointLines, waypointMarkers, waypointToPoint, type WaypointRef } from "./waypoints";
import { inkKey, inkPoint, inkSurface } from "../ink";
import { getLayerContentBounds } from "../layout";
import { editedOutline, isHeldLine } from "../clean-up-draft";
import { isSetAside } from "../original-lines";

interface HandlesHooks {
  isLassoLayerEligible?: (layer: paper.Layer | null | undefined) => boolean;
  getSelectedStampItem?: () => paper.Item | null;
  getSelectedTextItem?: () => paper.PointText | null;
  syncGrainlineDataInItem?: (item: paper.Item) => void;
  saveSettings?: () => void;
  pushHistory?: (label?: string) => void;
  commitHistory?: () => boolean;
  onUpdateHandles?: (path: paper.Path) => void;
}

let handlesHooks: HandlesHooks = {};

export function setHandlesHooks(hooks: HandlesHooks) {
  handlesHooks = { ...handlesHooks, ...hooks };
}

let traceNodeGroup: paper.Group | null = null;

export function updateTraceNodeMarkers() {
  if (traceNodeGroup) {
    traceNodeGroup.remove();
    traceNodeGroup = null;
  }
  if (!paperScope || !activeTracePath || activeTracePath.segments.length === 0) return;

  traceNodeGroup = new paperScope.Group();
  traceNodeGroup.data = { isHelper: true };

  const zoom = paperScope.view.zoom || settings.zoom || 1;
  // Each point a square in the key colour, as the line's points are drawn; the first open
  // (selecting it closes the shape).
  activeTracePath.segments.forEach((seg, index) => {
    const dot = inkPoint(seg.point, index === 0 ? 6 : 5, zoom, { filled: index !== 0, square: true });
    dot.data = { isHelper: true };
    traceNodeGroup!.addChild(dot);
  });

  const topLayer = getTopVisibleLayer();
  if (topLayer) {
    topLayer.addChild(traceNodeGroup);
  }
  traceNodeGroup.bringToFront();
}

export function clearTraceNodeMarkers() {
  if (traceNodeGroup) {
    traceNodeGroup.remove();
    traceNodeGroup = null;
  }
}

export let pathHandlesGroup: paper.Group | null = null;
export let selectedPathForHandles: paper.Path | null = null;
let selectedSegmentsForHandles: paper.Segment[] = [];
export let layoutSelectionGroup: paper.Group | null = null;

export function setSelectedSegmentForHandles(segment: paper.Segment | null) {
  selectedSegmentsForHandles = segment ? [segment] : [];
}

export function getSelectedSegmentForHandles(): paper.Segment | null {
  return selectedSegmentsForHandles[0] || null;
}

export function setSelectedSegmentsForHandles(segments: paper.Segment[]) {
  selectedSegmentsForHandles = [...segments];
}

export function getSelectedSegmentsForHandles(): paper.Segment[] {
  return selectedSegmentsForHandles;
}

export function clearSelectedSegmentsForHandles() {
  selectedSegmentsForHandles = [];
}

export function evaluateMathExpression(expr: string): number | null {
  const trimmed = expr.trim();
  if (!trimmed) return null;
  if (!/^[\d\s+\-*/().%]+$/.test(trimmed)) {
    return null;
  }
  try {
    // eslint-disable-next-line no-new-func
    const result = Function(`"use strict"; return (${trimmed})`)();
    if (typeof result === "number" && Number.isFinite(result)) {
      return result;
    }
  } catch {
    return null;
  }
  return null;
}

export function projectToUnit(valPx: number, unit: "in" | "cm" | "px" | "pt"): number {
  switch (unit) {
    case "in":
      return valPx / 96;
    case "cm":
      return (valPx / 96) * 2.54;
    case "pt":
      return (valPx / 96) * 72;
    case "px":
    default:
      return valPx;
  }
}

export function unitToProject(valUnit: number, unit: "in" | "cm" | "px" | "pt"): number {
  switch (unit) {
    case "in":
      return valUnit * 96;
    case "cm":
      return (valUnit / 2.54) * 96;
    case "pt":
      return (valUnit / 72) * 96;
    case "px":
    default:
      return valUnit;
  }
}

export function deleteSelectedNodes(): boolean {
  if (!paperScope || !paperScope.project) return false;
  if (!selectedPathForHandles || selectedSegmentsForHandles.length === 0) return false;
  const path = selectedPathForHandles;
  // Only the points the user placed; at least two are left.
  const users = userSegments(path);
  const doomed = selectedSegmentsForHandles
    .filter((s) => users.includes(s))
    .sort((a, b) => b.index - a.index)
    .slice(0, Math.max(0, users.length - 2));
  if (doomed.length === 0) return false;

  if (handlesHooks.pushHistory) {
    handlesHooks.pushHistory(t("Edit.historyDeletePoints"));
  }
  selectedPathForHandles = path;
  deletePoints(path, doomed);
  selectedSegmentsForHandles = [];
  updatePathHandles(path);
  if (handlesHooks.saveSettings) {
    handlesHooks.saveSettings();
  }
  return true;
}

export function deleteSelectedNode(): boolean {
  return deleteSelectedNodes();
}

/**
 * Adds a point on a line, where it's nearest `global` (a double-click in Points), and picks it.
 * Not right on a point that's there. Returns the point.
 */
export function addPointAt(path: paper.Path, global: paper.Point): paper.Segment | null {
  const loc = path.getNearestLocation(path.globalToLocal(global));
  if (!loc?.curve) return null;
  const tooNear = 2 / (paperScope?.view.zoom || 1);
  // Near the line's ends (not the points made between its cubics, which aren't the user's).
  const line = lineCurves(path, loc.curve);
  if (loc.point.getDistance(line[0].point1) < tooNear || loc.point.getDistance(line[line.length - 1].point2) < tooNear) return null;
  handlesHooks.pushHistory?.(t("Edit.historyAddedPoint"));
  const seg = splitLineAt(path, loc.curve.index, loc.time);
  if (!seg) return null;
  selectedSegmentsForHandles = [seg];
  updatePathHandles(path);
  handlesHooks.saveSettings?.();
  return seg;
}

/** Makes a point of a waypoint (a double-click on it), and picks the point. Returns it. */
export function makePointOfWaypoint(ref: WaypointRef): paper.Segment | null {
  handlesHooks.pushHistory?.(t("Edit.historyAddedPoint"));
  const seg = waypointToPoint(ref);
  if (!seg) return null;
  setSelectedWaypoint(null);
  selectedSegmentsForHandles = [seg];
  updatePathHandles(ref.path);
  handlesHooks.saveSettings?.();
  return seg;
}

/** Whether a line can have its ends joined: open, and with three points or more (or two, with
 * its ends already on each other). Not a grainline or an arrow. */
function canCloseLine(path: paper.Path | null): path is paper.Path {
  if (!path || path.closed || path.segments.length < 2) return false;
  if (path.parent?.data?.isGrainline || path.parent?.data?.isArrowGroup) return false;
  return userSegments(path).length >= 3 || endsMeet(path);
}

const endsMeet = (path: paper.Path) => path.firstSegment.point.getDistance(path.lastSegment.point) < 1;

/**
 * Joins a line's ends, closing its shape: ends that are on each other become one point, others
 * get a straight line between them. `record` false when it's part of a step already (a drag).
 */
export function closeLine(path: paper.Path, record = true): boolean {
  if (!canCloseLine(path)) return false;
  if (record) handlesHooks.pushHistory?.(t("Edit.historyClosedLine"));
  if (endsMeet(path)) {
    const last = path.lastSegment;
    path.firstSegment.handleIn = last.handleIn.clone();
    selectedSegmentsForHandles = selectedSegmentsForHandles.filter((s) => s !== last);
    last.remove();
  }
  path.closed = true;
  updatePathHandles(path);
  handlesHooks.saveSettings?.();
  return true;
}

/** Where the points and waypoints picked are (in their line's coordinates). */
export function selectedNodePositions(): paper.Point[] {
  return [...selectedSegmentsForHandles.map((seg) => seg.point), ...selectedWaypointPoints()];
}

/** How many points and waypoints are picked. */
export function selectedNodeCount(): number {
  return selectedSegmentsForHandles.length + getSelectedWaypoints().length;
}

export function moveSelectedNodes(deltaX: number, deltaY: number): boolean {
  if (!paperScope || !paperScope.project) return false;
  if (!selectedPathForHandles || selectedNodeCount() === 0) return false;
  if (deltaX === 0 && deltaY === 0) return false;

  const path = selectedPathForHandles;
  const segmentsToMove = [...selectedSegmentsForHandles];

  if (handlesHooks.pushHistory) {
    handlesHooks.pushHistory(t("Edit.historyMovedPoints"));
  }
  selectedPathForHandles = path;
  selectedSegmentsForHandles = segmentsToMove;

  // The waypoints not picked stay where they are, and the lines bend through them from the
  // points' new places.
  const held = holdWaypoints(path);
  const delta = new paperScope.Point(deltaX, deltaY);
  for (const seg of selectedSegmentsForHandles) {
    seg.point = seg.point.add(delta);
  }
  held.refit((p) => p.add(delta));
  updatePathHandles(selectedPathForHandles);
  if (handlesHooks.saveSettings) {
    handlesHooks.saveSettings();
  }
  handlesHooks.commitHistory?.();
  return true;
}

/** Whether an item is drawn: not hidden itself, nor inside something hidden (a hidden size, say). */
export function isItemShown(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur; cur = cur.parent) {
    if (cur.visible === false) return false;
  }
  return true;
}

/**
 * Whether a point is inside a lasso: its box first, then its outline as straight lines. Much
 * quicker than paper's contains for a lasso with hundreds of points.
 */
export function lassoContains(lasso: paper.Path): (p: paper.Point) => boolean {
  const poly = lasso.segments.map((s) => s.point);
  const box = lasso.bounds;
  return (p) => poly.length >= 3 && box.contains(p) && pointInPolygon(p, poly);
}

export function selectNodesInPath(selectionPath: paper.Path, append = false): paper.Segment[] {
  if (!paperScope || !paperScope.project) return [];

  let candidatePaths: paper.Path[] = [];
  if (selectedPathForHandles) {
    candidatePaths = [selectedPathForHandles];
  } else {
    const selected = paperScope.project.selectedItems.filter(
      item => item.className === 'Path' && item.name !== 'fabricBoundary' && !item.data?.isHelper
    ) as paper.Path[];
    if (selected.length > 0) {
      candidatePaths = selected;
    } else {
      const eligibleLayers = paperScope.project.layers.filter((layer) =>
        handlesHooks.isLassoLayerEligible
          ? handlesHooks.isLassoLayerEligible(layer)
          : layer.name !== 'Background' && layer.visible !== false
      );
      candidatePaths = eligibleLayers.flatMap((layer) =>
        layer.getItems({
          match: (item: paper.Item) => item !== selectionPath && item.className === 'Path' && item.name !== 'fabricBoundary' && !item.data?.isHelper && isItemShown(item) && !isSetAside(item) && !isHeldLine(item)
        }) as paper.Path[]
      );
    }
  }

  const matchedSegments: paper.Segment[] = [];
  const matchedWaypoints: WaypointRef[] = [];
  let matchedPath: paper.Path | null = selectedPathForHandles;
  const isBox = !!selectionPath.data?.isBox;
  const boxBounds = selectionPath.bounds;
  const inLasso = lassoContains(selectionPath);
  // Points just outside the lasso's line count too.
  const nearBounds = boxBounds.expand(12);
  const isInside = (globalPt: paper.Point) =>
    isBox
      ? boxBounds.contains(globalPt)
      : inLasso(globalPt) || (nearBounds.contains(globalPt) && !!selectionPath.hitTest(globalPt, { stroke: true, tolerance: 6 }));

  for (const path of candidatePaths) {
    for (const seg of userSegments(path)) {
      if (isInside(path.localToGlobal(seg.point))) {
        matchedSegments.push(seg);
        if (!matchedPath) {
          matchedPath = path;
        }
      }
    }
    // The waypoints on the lines are picked the same way.
    for (const [curve, points] of waypointLines(path)) {
      points.forEach((p, index) => {
        if (!isInside(path.localToGlobal(p))) return;
        matchedWaypoints.push({ path, curve, index });
        if (!matchedPath) {
          matchedPath = path;
        }
      });
    }
    if ((matchedSegments.length > 0 || matchedWaypoints.length > 0) && !selectedPathForHandles) {
      break;
    }
  }

  if (matchedPath) {
    selectedPathForHandles = matchedPath;
    matchedPath.selected = false;
  }

  if (append) {
    for (const seg of matchedSegments) {
      if (!selectedSegmentsForHandles.includes(seg)) {
        selectedSegmentsForHandles.push(seg);
      }
    }
    const kept = getSelectedWaypoints();
    setSelectedWaypoints([...kept, ...matchedWaypoints.filter((ref) => !kept.some((r) => isSameWaypoint(r, ref)))]);
  } else {
    selectedSegmentsForHandles = matchedSegments;
    setSelectedWaypoints(matchedWaypoints);
  }

  updatePathHandles(selectedPathForHandles);
  return selectedSegmentsForHandles;
}

export function clearLayoutSelectionBoxes() {
  if (layoutSelectionGroup) {
    layoutSelectionGroup.remove();
    layoutSelectionGroup = null;
  }
}

/** Select tool: the one line picked, rather than the whole of its piece. */
let pickedPath: paper.Path | null = null;

/** Select tool: whether the whole of the active piece is picked (a double-click, or a press inside it). */
let piecePicked = false;

/** Select / Points tool: whether taps add to or remove from the selection (like Shift+click). */
let selectMore = false;

export function isSelectMore(): boolean {
  return selectMore;
}

export function setSelectMore(on: boolean) {
  selectMore = on;
}

export function setPiecePicked(picked: boolean) {
  piecePicked = picked;
}

/** Whether the whole of the active piece is picked, in the Select tool. */
export function isPiecePicked(): boolean {
  return piecePicked && settings.activeTool === "select" && !!paperScope?.project?.activeLayer;
}

export function setPickedPath(path: paper.Path | null) {
  pickedPath = path;
}

/**
 * The line picked on its own, while it still is: in the move tool, selected, and in the pattern.
 * Picking anything else (or undoing) unpicks it.
 */
export function getPickedPath(): paper.Path | null {
  if (!pickedPath || !pickedPath.parent || !pickedPath.selected || settings.activeTool !== "select") return null;
  return pickedPath;
}

/** Something drawn for the selection, in screen pixels however far in or out the view is. */
function selectionHelper<T extends paper.Item>(item: T): T {
  item.data = { ...(item.data || {}), isHelper: true };
  return item;
}

/**
 * A round button on the selection, in the key colour ringed with the cards' colour, to drag:
 * `data` says what it does. `radius` is in pattern units.
 */
function selectionButton(group: paper.Group, center: paper.Point, radius: number, data: Record<string, unknown>) {
  const scope = paperScope!;
  const button = new scope.Path.Circle({
    center,
    radius,
    fillColor: inkKey(),
    strokeColor: inkSurface(),
    strokeWidth: 2,
    strokeScaling: false,
  });
  button.data = { ...data, isHelper: true };
  group.addChild(button);
}

/** A mark drawn on a selection button, in the cards' colour. */
function buttonMark(group: paper.Group, path: paper.Path, filled = false) {
  selectionHelper(path);
  if (filled) {
    path.closed = true;
    path.fillColor = inkSurface();
  } else {
    path.strokeColor = inkSurface();
    path.strokeWidth = 1.75;
    path.strokeCap = "round";
    path.strokeJoin = "round";
    path.strokeScaling = false;
  }
  group.addChild(path);
}

/** An arrowhead at `tip`, pointing along `dir`, `size` long. */
function arrowHead(tip: paper.Point, dir: paper.Point, size: number): paper.Path {
  const scope = paperScope!;
  const back = dir.normalize(size);
  const side = back.rotate(90, new scope.Point(0, 0)).normalize(size * 0.8);
  const base = tip.subtract(back);
  return new scope.Path([tip, base.add(side), base.subtract(side)]);
}

/**
 * The box round what's picked: a soft rounded outline, with round buttons to drag: above it to
 * move, turn and flip it, and at its top-right corner to resize it (when it can be).
 */
function isCoarsePointer(): boolean {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    if (window.matchMedia("(pointer: coarse)").matches) return true;
  }
  return typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
}

/**
 * The row of round buttons above a box: how big they are (pattern units), the middle of the row
 * (y), and how far a pair's middles are from the box's middle.
 */
export function topButtonRow(bounds: paper.Rectangle, zoom: number): { r: number; y: number; spacing: number } {
  const r = buttonRadius(zoom);
  return { r, y: bounds.top - (20 / zoom + r), spacing: r + (isCoarsePointer() ? 6 : 4) / zoom };
}

/** How big a round button is, in pattern units: bigger for a finger. */
function buttonRadius(zoom: number): number {
  return (isCoarsePointer() ? 17 : 11) / zoom;
}

/** A round Move button, drawn with four-way arrows: `data` says what it moves. */
export function drawMoveButton(group: paper.Group, center: paper.Point, zoom: number, data: Record<string, unknown>) {
  const scope = paperScope!;
  const px = (n: number) => n / zoom;
  const r = buttonRadius(zoom);
  selectionButton(group, center, r, data);
  const arm = r * 0.55;
  for (const angle of [0, 90, 180, 270]) {
    const dir = new scope.Point({ length: 1, angle });
    const tip = center.add(dir.multiply(arm));
    buttonMark(group, new scope.Path.Line(center.subtract(dir.multiply(arm - px(3))), center.add(dir.multiply(arm - px(3)))));
    buttonMark(group, arrowHead(tip, dir, px(3)), true);
  }
}

/** A round Turn button, drawn with a curved arrow: `data` says what it turns. */
export function drawTurnButton(group: paper.Group, center: paper.Point, zoom: number, data: Record<string, unknown>) {
  const scope = paperScope!;
  const px = (n: number) => n / zoom;
  const r = buttonRadius(zoom);
  selectionButton(group, center, r, data);
  const arcR = r * 0.5;
  const from = center.add(new scope.Point({ length: arcR, angle: -150 }));
  const through = center.add(new scope.Point({ length: arcR, angle: 60 }));
  const to = center.add(new scope.Point({ length: arcR, angle: -30 }));
  buttonMark(group, new scope.Path.Arc(from, through, to));
  // The arrow's head, pointing on round the circle from where the arc ends.
  const tangent = to.subtract(center).rotate(-90, new scope.Point(0, 0)).normalize(px(3.5));
  const side = to.subtract(center).normalize(px(3));
  buttonMark(group, new scope.Path([to.add(tangent), to.add(side), to.subtract(side)]), true);
}

/**
 * A round Flip button, drawn as a shape and its mirror image either side of a line. `upAndDown`:
 * the mirror lines are across, for flipping top to bottom.
 */
export function drawFlipButton(group: paper.Group, center: paper.Point, zoom: number, data: Record<string, unknown>, upAndDown = false) {
  const scope = paperScope!;
  const r = buttonRadius(zoom);
  selectionButton(group, center, r, data);
  const h = r * 0.42;
  const gap = r * 0.12;
  const w = r * 0.5;
  // Points along the mirror line (a) and across it (b); turned a quarter for top to bottom.
  const at = (along: number, across: number) => center.add(upAndDown ? new scope.Point(along, across) : new scope.Point(across, along));
  buttonMark(group, new scope.Path.Line(at(-h - gap, 0), at(h + gap, 0)));
  buttonMark(group, new scope.Path([at(-h, -gap * 1.5), at(h, -gap * 1.5), at(h, -w)]), true);
  const mirror = new scope.Path([at(-h, gap * 1.5), at(h, gap * 1.5), at(h, w)]);
  mirror.closed = true;
  buttonMark(group, mirror);
}

function drawSelectionBox(
  group: paper.Group,
  bounds: paper.Rectangle,
  zoom: number,
  rotateData: Record<string, unknown>,
  /** What the move button does, or null for none (what it is is dragged itself). */
  moveData: Record<string, unknown> | null,
  /** What the resize button does, or null for none (what it is can't be resized). */
  scaleData: ((pt: paper.Point, origin: paper.Point) => Record<string, unknown>) | null,
) {
  if (!paperScope) return;
  const scope = paperScope;
  const px = (n: number) => n / zoom;
  const soft = (alpha: number) => inkKey(alpha);

  // A wide, faint glow under a thin line, with rounded corners.
  const radius = Math.min(px(8), bounds.width / 2, bounds.height / 2);
  const glow = selectionHelper(new scope.Path.Rectangle(bounds, new scope.Size(radius, radius)));
  glow.strokeColor = soft(0.15);
  glow.strokeWidth = 6;
  glow.strokeScaling = false;
  group.addChild(glow);
  const outline = selectionHelper(new scope.Path.Rectangle(bounds, new scope.Size(radius, radius)));
  outline.strokeColor = soft(0.9);
  outline.strokeWidth = 1.5;
  outline.strokeScaling = false;
  group.addChild(outline);

  const { y: topY, spacing: pairSpacing } = topButtonRow(bounds, zoom);

  // Move, Turn and the two Flips, side by side above the box and centred on it (no Move when it's dragged itself).
  const row: ((center: paper.Point) => void)[] = [
    ...(moveData ? [(c: paper.Point) => drawMoveButton(group, c, zoom, { ...moveData, isMoveHandle: true })] : []),
    (c: paper.Point) => drawTurnButton(group, c, zoom, { ...rotateData, isRotateHandle: true }),
    (c: paper.Point) => drawFlipButton(group, c, zoom, { isFlipHandle: true }),
    (c: paper.Point) => drawFlipButton(group, c, zoom, { isFlipHandle: true, flipUpAndDown: true }, true),
  ];
  row.forEach((draw, i) => draw(new scope.Point(bounds.center.x + (i - (row.length - 1) / 2) * 2 * pairSpacing, topY)));

  // Resize: on the top-right corner, with a two-way "/" arrow across it.
  if (!scaleData) return;
  const corner = bounds.topRight;
  const scaleSize = isCoarsePointer() ? 15 : 9;
  selectionButton(group, corner, scaleSize / zoom, scaleData(corner, bounds.bottomLeft));
  const diag = new scope.Point(1, -1).normalize();
  const reach = px(scaleSize) * 0.5;
  buttonMark(group, new scope.Path.Line(corner.subtract(diag.multiply(reach - px(2))), corner.add(diag.multiply(reach - px(2)))));
  buttonMark(group, arrowHead(corner.add(diag.multiply(reach)), diag, px(2.5)), true);
  buttonMark(group, arrowHead(corner.subtract(diag.multiply(reach)), diag.multiply(-1), px(2.5)), true);
}

/** Puts the selection's helpers over the pattern. */
function bringSelectionToFront(group: paper.Group) {
  const topLayer = getTopVisibleLayer();
  if (topLayer) topLayer.addChild(group);
  group.bringToFront();
}

/** The grainline that's picked, whether its line or its label was what was tapped. */
function selectedGrainlineGroup(): paper.Group | null {
  for (const item of paperScope!.project.selectedItems) {
    for (let curr: paper.Item | null = item; curr; curr = curr.parent) {
      if (curr.data?.isGrainline && curr.className === "Group") return curr as paper.Group;
    }
  }
  return null;
}

/** The lines, texts, stamps and grainlines picked, each once: a stamp or grainline whole. */
function selectedWholeItems(): paper.Item[] {
  const picked = paperScope!.project.selectedItems.filter((item) => item.name !== "fabricBoundary" && !item.data?.isHelper);
  return getTopLevelItems(picked.map((item) => {
    for (let curr: paper.Item | null = item; curr; curr = curr.parent) {
      if (curr.data?.isStamp || (curr.data?.isGrainline && curr.className === "Group")) return curr;
    }
    return item;
  }));
}

/** Highlights every visible line, shape, text and image in a selected piece or layout copy. */
function addPieceContentHighlights(group: paper.Group, root: paper.Item, zoom: number) {
  const scope = paperScope!;
  const addPathHighlight = (path: paper.Path, parentMatrix?: paper.Matrix | null) => {
    if (!path.segments.length) return;
    const make = (alpha: number, width: number) => {
      const h = path.clone({ insert: false }) as paper.Path;
      if (parentMatrix && !parentMatrix.isIdentity()) h.transform(parentMatrix);
      h.fillColor = null;
      h.dashArray = [];
      h.strokeColor = inkKey(alpha);
      h.strokeWidth = width;
      h.strokeCap = "round";
      h.strokeJoin = "round";
      h.strokeScaling = false;
      h.data = { isHelper: true, isPieceHighlight: true };
      group.addChild(h);
    };
    make(0.2, 6);
    make(0.85, 1.5);
  };
  const visit = (item: paper.Item) => {
    if (!item.visible || item.name === "fabricBoundary" || item.data?.isHelper) return;
    const parentMx = item.parent && item.parent.className !== "Layer" && item.parent.className !== "Project"
      ? item.parent.globalMatrix
      : null;
    if (item.className === "Path") {
      addPathHighlight(item as paper.Path, parentMx);
    } else if (item.className === "CompoundPath") {
      for (const child of (item as paper.CompoundPath).children) {
        if (child.className === "Path") addPathHighlight(child as paper.Path, parentMx);
      }
    } else if (item.className === "Shape") {
      const p = (item as paper.Shape).toPath(false);
      addPathHighlight(p, parentMx);
      p.remove();
    } else if (item.className === "PointText" || item.className === "Raster") {
      const b = item.bounds;
      if (!b || (b.width === 0 && b.height === 0)) return;
      const isText = item.className === "PointText";
      const box = isText ? b.expand(4 / zoom) : b;
      const rect = selectionHelper(new scope.Path.Rectangle(box, isText ? new scope.Size(3 / zoom, 3 / zoom) : undefined));
      rect.fillColor = inkKey(0.16);
      rect.strokeColor = inkKey(isText ? 0.75 : 0.85);
      rect.strokeWidth = isText ? 1.5 : 2;
      rect.strokeScaling = false;
      rect.data = { isHelper: true, isPieceHighlight: true };
      group.addChild(rect);
    } else if (item.children) {
      for (const child of item.children) visit(child);
    }
  };
  visit(root);
}

export function updateLayoutSelectionBoxes() {
  clearLayoutSelectionBoxes();
  if (!paperScope || !paperScope.project || (settings.activeTool !== "select" && settings.activeTool !== "stamp" && settings.activeTool !== "text")) return;

  const group = new paperScope.Group();
  group.data = { isHelper: true };
  layoutSelectionGroup = group;

  const zoom = paperScope.view.zoom || settings.zoom || 1;

  // Several things picked: one box round all of them, to move and turn them together.
  const several = settings.activeTool === "select" && !piecePicked && !getSelectedCopy() ? selectedWholeItems() : [];
  if (several.length > 1) {
    const bounds = several.slice(1).reduce((all, i) => all.unite(i.bounds), several[0].bounds);
    drawSelectionBox(
      group,
      bounds.expand(Math.max(6 / zoom, 3)),
      zoom,
      { isItemRotateHandle: true, targetItems: several, center: bounds.center },
      { moveItems: true },
      null,
    );
    bringSelectionToFront(group);
    return;
  }

  const selectedStamp = handlesHooks.getSelectedStampItem?.();
  const selectedText = handlesHooks.getSelectedTextItem?.();

  // A grainline picked: one box round the line, its arrows and its label, to turn them together
  // (its label is picked with it, but is not what's turned).
  const grain = selectedStamp ? null : selectedGrainlineGroup();
  if (grain) {
    const line = grain.children.find((c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper);
    drawSelectionBox(
      group,
      grain.bounds.expand(Math.max(6 / zoom, 3)),
      zoom,
      { isItemRotateHandle: true, targetItem: grain, center: (line ?? grain).bounds.center },
      { moveItems: true },
      null,
    );
    bringSelectionToFront(group);
    return;
  }

  // A line picked on its own: its own box, to turn it. No corners: resizing one line of a pattern
  // at its true size isn't wanted.
  const picked = getPickedPath();
  if (picked && !selectedStamp && !selectedText) {
    const bounds = picked.bounds;
    drawSelectionBox(
      group,
      bounds.expand(Math.max(6 / zoom, 3)),
      zoom,
      { isItemRotateHandle: true, targetItem: picked, center: bounds.center },
      { moveItems: true },
      null,
    );
    bringSelectionToFront(group);
    return;
  }

  // A stamp or a text: its own box, with handles to turn and resize it.
  const item = selectedStamp || selectedText;
  if (item) {
    const itemBounds = item.bounds;
    const fs = typeof (item as any).fontSize === "number" ? (item as any).fontSize : 20;
    const bounds = (itemBounds && itemBounds.width > 0 && itemBounds.height > 0)
      ? itemBounds
      : new paperScope.Rectangle(item.bounds.center.x - 25, item.bounds.center.y - fs / 2, 50, fs);
    const box = bounds.expand(Math.max(6 / zoom, 3));
    drawSelectionBox(
      group,
      box,
      zoom,
      { isItemRotateHandle: true, targetItem: item, center: bounds.center },
      { moveItems: true },
      (_pt, origin) => ({
        isScaleHandle: true,
        isItemScaleHandle: true,
        targetItem: item,
        scaleCorner: "tr",
        scaleOrigin: origin,
        center: bounds.center,
        startBounds: box.clone(),
      }),
    );
    bringSelectionToFront(group);
    return;
  }

  // A copy picked on its fabric: it, to move and turn. The pieces stay where they are.
  const copy = settings.activeTool === "select" ? getSelectedCopy() : null;
  if (copy) {
    const bounds = getLayerContentBounds(copy);
    if (!bounds) return;
    addPieceContentHighlights(group, copy, zoom);
    drawSelectionBox(group, bounds, zoom, { isItemRotateHandle: true, targetItem: copy, center: bounds.center }, { layer: copy }, null);
    bringSelectionToFront(group);
    return;
  }

  // Otherwise the piece that's picked: a box round all of it. (In Select, only once it's picked.)
  if (settings.activeTool === "select" && !piecePicked) return;
  const activeLayer = paperScope.project.activeLayer;
  if (!activeLayer || activeLayer.name === 'Background') return;

  const realChildren = activeLayer.children.filter(
    (c) => c.name !== 'fabricBoundary' && !c.data?.isHelper && c.visible !== false
  );
  if (realChildren.length === 0) return;
  let bounds = realChildren[0].bounds.clone();
  for (let i = 1; i < realChildren.length; i++) {
    bounds = bounds.unite(realChildren[i].bounds);
  }
  if (!bounds || bounds.width === 0 || bounds.height === 0) return;

  addPieceContentHighlights(group, activeLayer, zoom);
  drawSelectionBox(group, bounds, zoom, { layer: activeLayer, center: bounds.center }, { layer: activeLayer }, null);
  bringSelectionToFront(group);
}

/**
 * Draws the pattern without the point markers (a line's points, waypoints and handles, and the
 * pen's points), then calls `draw`: for a loupe, where the markers would hide the line under them.
 * They're shown again on the next frame.
 */
export function drawWithoutPointMarkers(draw: () => void): void {
  const markers = [traceNodeGroup, pathHandlesGroup].filter((g): g is paper.Group => !!g && g.visible);
  if (!paperScope || markers.length === 0) {
    draw();
    return;
  }
  for (const g of markers) g.visible = false;
  paperScope.view.update();
  draw();
  for (const g of markers) g.visible = true;
  paperScope.view.requestUpdate();
}

export function clearPathHandles(clearSegment: boolean = true) {
  if (pathHandlesGroup) {
    pathHandlesGroup.remove();
    pathHandlesGroup = null;
  }
  if (clearSegment) {
    selectedPathForHandles = null;
    selectedSegmentsForHandles = [];
    setSelectedWaypoints([]);
  }
}

export function updatePathHandles(targetPath?: paper.Path | null) {
  clearPathHandles(false);
  if (!paperScope || !paperScope.project || !isLinesTool(settings.activeTool)) {
    selectedSegmentsForHandles = [];
    return;
  }

  // While a clean-up's outline is edited, its points and its darts' are the only ones shown.
  const own = editedOutline()?.lines ?? [];
  let path = own.find((l) => l === targetPath) ?? own.find((l) => l === selectedPathForHandles) ?? own[0] ?? targetPath;
  if (!path) {
    const selected = paperScope.project.selectedItems.filter(
      item => item.className === 'Path' && item.name !== 'fabricBoundary' && !item.data?.isHelper
    );
    if (selected.length === 1) {
      path = selected[0] as paper.Path;
    }
  }

  if (!path || path.className !== 'Path' || path.segments.length === 0 || isHeldLine(path)) {
    selectedSegmentsForHandles = [];
    return;
  }
  selectedPathForHandles = path;
  if (handlesHooks.onUpdateHandles) {
    handlesHooks.onUpdateHandles(path);
  }
  selectedSegmentsForHandles = selectedSegmentsForHandles.filter(s => path.segments.includes(s));
  setSelectedWaypoints(getSelectedWaypoints().filter((ref) => ref.path === path));

  pathHandlesGroup = new paperScope.Group();
  pathHandlesGroup.data = { isHelper: true };

  const zoom = paperScope.view.zoom || settings.zoom || 1;

  // Lines are shaped by their waypoints, not handles: no handles are shown.
  // Waypoints, under the points.
  for (const marker of waypointMarkers(path, zoom)) pathHandlesGroup.addChild(marker);

  const touch = isCoarsePointer();
  // The points: squares, filled with the key colour when picked (waypoints are circles).
  // Not the points made between a line's cubics: they're not the user's.
  for (const line of own.length > 0 ? own : [path]) for (const seg of userSegments(line)) {
    const isSelected = selectedSegmentsForHandles.includes(seg);
    const radius = isSelected ? (touch ? 11 : 7) : (touch ? 10 : 6);
    const vertex = inkPoint(line.localToGlobal(seg.point), radius, zoom, { filled: isSelected, square: true });
    vertex.data = { isHandle: true, handleType: "vertex", segment: seg, segmentIndex: seg.index, path: line };
    pathHandlesGroup.addChild(vertex);
  }

  const topLayer = getTopVisibleLayer();
  if (topLayer) {
    topLayer.addChild(pathHandlesGroup);
  }
  pathHandlesGroup.bringToFront();
}
