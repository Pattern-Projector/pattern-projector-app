import { paperScope, settings, EDIT_ANNOTATION_COLOR, activeTracePath } from "../state";
import { t } from "@/lib/i18n";
import { pointInPolygon } from "@/lib/pattern-geometry/polygon";
import { holdWaypoints } from "./waypoints";

interface HandlesHooks {
  isLayerLocked?: (layer: paper.Layer | null | undefined) => boolean;
  getSelectedStampItem?: () => paper.Item | null;
  getSelectedTextItem?: () => paper.PointText | null;
  syncGrainlineDataInItem?: (item: paper.Item) => void;
  saveSettings?: () => void;
  pushHistory?: (label?: string) => void;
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
  activeTracePath.segments.forEach((seg, index) => {
    const isFirst = index === 0;
    const r = (isFirst ? 2 : 1.5) / zoom;
    const circle = new paperScope!.Path.Circle({
      center: seg.point,
      radius: r,
      fillColor: isFirst ? new paperScope!.Color(EDIT_ANNOTATION_COLOR) : new paperScope!.Color('#ffffff'),
      strokeColor: new paperScope!.Color(EDIT_ANNOTATION_COLOR),
      strokeWidth: 1,
      strokeScaling: false,
    });
    circle.data = { isHelper: true };
    traceNodeGroup!.addChild(circle);
  });

  const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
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

let pathHandlesGroup: paper.Group | null = null;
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
  const segmentsToDelete = [...selectedSegmentsForHandles];
  const indicesToDelete = segmentsToDelete
    .map(s => path.segments.indexOf(s))
    .filter(idx => idx !== -1)
    .sort((a, b) => b - a);

  if (indicesToDelete.length === 0) return false;
  if (path.segments.length - indicesToDelete.length < 2) {
    indicesToDelete.splice(path.segments.length - 2);
  }
  if (indicesToDelete.length === 0) return false;

  if (handlesHooks.pushHistory) {
    handlesHooks.pushHistory(t("Edit.historyDeletePoints"));
  }
  selectedPathForHandles = path;
  for (const idx of indicesToDelete) {
    path.removeSegment(idx);
  }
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

export function moveSelectedNodes(deltaX: number, deltaY: number): boolean {
  if (!paperScope || !paperScope.project) return false;
  if (!selectedPathForHandles || selectedSegmentsForHandles.length === 0) return false;
  if (deltaX === 0 && deltaY === 0) return false;

  const path = selectedPathForHandles;
  const segmentsToMove = [...selectedSegmentsForHandles];

  if (handlesHooks.pushHistory) {
    handlesHooks.pushHistory(t("Edit.historyMovedPoints"));
  }
  selectedPathForHandles = path;
  selectedSegmentsForHandles = segmentsToMove;

  // Waypoints stay where they are, and the lines bend through them from the points' new places.
  const held = holdWaypoints(path);
  const delta = new paperScope.Point(deltaX, deltaY);
  for (const seg of selectedSegmentsForHandles) {
    seg.point = seg.point.add(delta);
  }
  held.refit();
  updatePathHandles(selectedPathForHandles);
  if (handlesHooks.saveSettings) {
    handlesHooks.saveSettings();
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
      const activeLayer = paperScope.project.activeLayer;
      if (activeLayer && activeLayer.name !== 'Background' && (!handlesHooks.isLayerLocked || !handlesHooks.isLayerLocked(activeLayer))) {
        candidatePaths = activeLayer.getItems({
          match: (item: paper.Item) => item.className === 'Path' && item.name !== 'fabricBoundary' && !item.data?.isHelper
        }) as paper.Path[];
      }
    }
  }

  const matchedSegments: paper.Segment[] = [];
  let matchedPath: paper.Path | null = selectedPathForHandles;
  const isBox = !!selectionPath.data?.isBox;
  const boxBounds = selectionPath.bounds;
  const inLasso = lassoContains(selectionPath);
  // Points just outside the lasso's line count too.
  const nearBounds = boxBounds.expand(12);

  for (const path of candidatePaths) {
    for (const seg of path.segments) {
      const globalPt = path.localToGlobal(seg.point);
      const isInside = isBox
        ? boxBounds.contains(globalPt)
        : inLasso(globalPt) || (nearBounds.contains(globalPt) && !!selectionPath.hitTest(globalPt, { stroke: true, tolerance: 6 }));
      if (isInside) {
        matchedSegments.push(seg);
        if (!matchedPath) {
          matchedPath = path;
        }
      }
    }
    if (matchedSegments.length > 0 && !selectedPathForHandles) {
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
  } else {
    selectedSegmentsForHandles = matchedSegments;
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

/** Move tool: the one line picked with a double-click, rather than the whole of its piece. */
let pickedPath: paper.Path | null = null;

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

/** The edit view's key colour, for the selection box and its handles. */
const SELECTION_BLUE = '#2563eb';

/** Something drawn for the selection, in screen pixels however far in or out the view is. */
function selectionHelper<T extends paper.Item>(item: T): T {
  item.data = { ...(item.data || {}), isHelper: true };
  return item;
}

/**
 * The box round what's picked: a soft rounded outline, round handles at its corners to resize,
 * and a round button with a turning arrow above it to turn it.
 */
function drawSelectionBox(
  group: paper.Group,
  bounds: paper.Rectangle,
  zoom: number,
  rotateData: Record<string, unknown>,
  /** Each corner's handle, or null for none (what it is can't be resized). */
  cornerData: ((corner: "tl" | "tr" | "bl" | "br", pt: paper.Point, origin: paper.Point) => Record<string, unknown>) | null,
) {
  if (!paperScope) return;
  const scope = paperScope;
  const px = (n: number) => n / zoom;
  const blue = () => new scope.Color(SELECTION_BLUE);
  const soft = (alpha: number) => {
    const c = blue();
    c.alpha = alpha;
    return c;
  };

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

  // Turn: a round button floating above the box, with a curved arrow in it.
  const r = px(11);
  const center = bounds.topCenter.subtract(new scope.Point(0, px(20) + r));
  const button = new scope.Path.Circle({
    center,
    radius: r,
    fillColor: blue(),
    strokeColor: new scope.Color('#ffffff'),
    strokeWidth: 2,
    strokeScaling: false,
    shadowColor: new scope.Color(0, 0, 0, 0.25),
    shadowBlur: 4,
    shadowOffset: new scope.Point(0, 1),
  });
  button.data = { ...rotateData, isRotateHandle: true, isHelper: true };
  group.addChild(button);
  const arcR = r * 0.5;
  const from = center.add(new scope.Point({ length: arcR, angle: -150 }));
  const through = center.add(new scope.Point({ length: arcR, angle: 60 }));
  const to = center.add(new scope.Point({ length: arcR, angle: -30 }));
  const arc = selectionHelper(new scope.Path.Arc(from, through, to));
  arc.strokeColor = new scope.Color('#ffffff');
  arc.strokeWidth = 1.75;
  arc.strokeCap = 'round';
  arc.strokeScaling = false;
  group.addChild(arc);
  // The arrow's head, pointing on round the circle from where the arc ends.
  const tangent = to.subtract(center).rotate(-90, new scope.Point(0, 0)).normalize(px(3.5));
  const side = to.subtract(center).normalize(px(3));
  const head = selectionHelper(new scope.Path([to.add(tangent), to.add(side), to.subtract(side)]));
  head.closed = true;
  head.fillColor = new scope.Color('#ffffff');
  group.addChild(head);

  // Resize: a white dot with a blue ring at each corner.
  if (!cornerData) return;
  const corners: Array<["tl" | "tr" | "bl" | "br", paper.Point, paper.Point]> = [
    ["tl", bounds.topLeft, bounds.bottomRight],
    ["tr", bounds.topRight, bounds.bottomLeft],
    ["bl", bounds.bottomLeft, bounds.topRight],
    ["br", bounds.bottomRight, bounds.topLeft],
  ];
  for (const [corner, pt, origin] of corners) {
    const dot = new scope.Path.Circle({
      center: pt,
      radius: px(5),
      fillColor: new scope.Color('#ffffff'),
      strokeColor: blue(),
      strokeWidth: 2,
      strokeScaling: false,
      shadowColor: new scope.Color(0, 0, 0, 0.2),
      shadowBlur: 3,
      shadowOffset: new scope.Point(0, 1),
    });
    dot.data = { ...cornerData(corner, pt, origin), isHelper: true };
    group.addChild(dot);
  }
}

/** Puts the selection's helpers over the pattern. */
function bringSelectionToFront(group: paper.Group) {
  if (!paperScope) return;
  const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
  if (topLayer) topLayer.addChild(group);
  group.bringToFront();
}

export function updateLayoutSelectionBoxes() {
  clearLayoutSelectionBoxes();
  if (!paperScope || !paperScope.project || (settings.activeTool !== "layout" && settings.activeTool !== "select" && settings.activeTool !== "stamp" && settings.activeTool !== "text")) return;

  const group = new paperScope.Group();
  group.data = { isHelper: true };
  layoutSelectionGroup = group;

  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const selectedStamp = handlesHooks.getSelectedStampItem?.();
  const selectedText = handlesHooks.getSelectedTextItem?.();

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
      (corner, _pt, origin) => ({
        isScaleHandle: true,
        isItemScaleHandle: true,
        targetItem: item,
        scaleCorner: corner,
        scaleOrigin: origin,
        center: bounds.center,
        startBounds: box.clone(),
      }),
    );
    bringSelectionToFront(group);
    return;
  }

  // Otherwise the piece that's picked: a box round all of it.
  const activeLayer = paperScope.project.activeLayer;
  if (!activeLayer || activeLayer.name === 'Background' || (handlesHooks.isLayerLocked && handlesHooks.isLayerLocked(activeLayer))) return;

  const realChildren = activeLayer.children.filter(
    (c) => c.name !== 'fabricBoundary' && !c.data?.isHelper && c.visible !== false
  );
  if (realChildren.length === 0) return;
  let bounds = realChildren[0].bounds.clone();
  for (let i = 1; i < realChildren.length; i++) {
    bounds = bounds.unite(realChildren[i].bounds);
  }
  if (!bounds || bounds.width === 0 || bounds.height === 0) return;

  drawSelectionBox(group, bounds, zoom, { layer: activeLayer, center: bounds.center }, () => ({}));
  bringSelectionToFront(group);
}

export function clearPathHandles(clearSegment: boolean = true) {
  if (pathHandlesGroup) {
    pathHandlesGroup.remove();
    pathHandlesGroup = null;
  }
  if (clearSegment) {
    selectedPathForHandles = null;
    selectedSegmentsForHandles = [];
  }
}

export function updatePathHandles(targetPath?: paper.Path | null) {
  clearPathHandles(false);
  if (!paperScope || !paperScope.project || settings.activeTool !== "node") {
    selectedSegmentsForHandles = [];
    return;
  }

  let path = targetPath;
  if (!path) {
    const selected = paperScope.project.selectedItems.filter(
      item => item.className === 'Path' && item.name !== 'fabricBoundary' && !item.data?.isHelper
    );
    if (selected.length === 1) {
      path = selected[0] as paper.Path;
    }
  }

  if (!path || path.className !== 'Path' || path.segments.length === 0 || (handlesHooks.isLayerLocked && handlesHooks.isLayerLocked(path.layer))) {
    selectedSegmentsForHandles = [];
    return;
  }
  selectedPathForHandles = path;
  if (handlesHooks.onUpdateHandles) {
    handlesHooks.onUpdateHandles(path);
  }
  selectedSegmentsForHandles = selectedSegmentsForHandles.filter(s => path.segments.includes(s));

  pathHandlesGroup = new paperScope.Group();
  pathHandlesGroup.data = { isHelper: true };

  const zoom = paperScope.view.zoom || settings.zoom || 1;

  // 1. Control handles and dashed lines for curved segments
  path.curves.forEach((curve) => {
    const seg1 = curve.segment1;
    const seg2 = curve.segment2;

    if (!seg1.handleOut.isZero()) {
      const c1 = seg1.point.add(seg1.handleOut);
      const line1 = new paperScope!.Path.Line(seg1.point, c1);
      line1.strokeColor = new paperScope!.Color('#2563eb');
      line1.strokeWidth = 1;
      line1.dashArray = [3, 3];
      line1.strokeScaling = false;
      line1.data = { isHelper: true };
      pathHandlesGroup!.addChild(line1);

      const h1Circle = new paperScope!.Path.Circle({
        center: c1,
        radius: 6 / zoom,
        fillColor: new paperScope!.Color('#ffffff'),
        strokeColor: new paperScope!.Color('#2563eb'),
        strokeWidth: 1.5,
        strokeScaling: false,
      });
      h1Circle.data = { isHandle: true, handleType: "control1", segment: seg1, curve, path };
      pathHandlesGroup!.addChild(h1Circle);
    }

    if (!seg2.handleIn.isZero()) {
      const c2 = seg2.point.add(seg2.handleIn);
      const line2 = new paperScope!.Path.Line(seg2.point, c2);
      line2.strokeColor = new paperScope!.Color('#2563eb');
      line2.strokeWidth = 1;
      line2.dashArray = [3, 3];
      line2.strokeScaling = false;
      line2.data = { isHelper: true };
      pathHandlesGroup!.addChild(line2);

      const h2Circle = new paperScope!.Path.Circle({
        center: c2,
        radius: 6 / zoom,
        fillColor: new paperScope!.Color('#ffffff'),
        strokeColor: new paperScope!.Color('#2563eb'),
        strokeWidth: 1.5,
        strokeScaling: false,
      });
      h2Circle.data = { isHandle: true, handleType: "control2", segment: seg2, curve, path };
      pathHandlesGroup!.addChild(h2Circle);
    }
  });

  // 2. Vertex markers (segments)
  path.segments.forEach((seg, index) => {
    const isSelected = selectedSegmentsForHandles.includes(seg);
    const size = (isSelected ? 10 : 8) / zoom;
    const vertex = new paperScope!.Path.Rectangle({
      center: seg.point,
      size: new paperScope!.Size(size, size),
      fillColor: isSelected ? new paperScope!.Color('#2563eb') : new paperScope!.Color('#ffffff'),
      strokeColor: isSelected ? new paperScope!.Color('#ffffff') : new paperScope!.Color('#2563eb'),
      strokeWidth: 1.5,
      strokeScaling: false,
    });
    vertex.data = { isHandle: true, handleType: "vertex", segment: seg, segmentIndex: index, path };
    pathHandlesGroup!.addChild(vertex);
  });

  const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
  if (topLayer) {
    topLayer.addChild(pathHandlesGroup);
  }
  pathHandlesGroup.bringToFront();
}
