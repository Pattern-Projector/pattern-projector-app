import { paperScope, settings, EDIT_ANNOTATION_COLOR, activeTracePath } from "../state";
import { t } from "@/lib/i18n";
import { pointInPolygon } from "@/lib/pattern-geometry/polygon";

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

  const delta = new paperScope.Point(deltaX, deltaY);
  for (const seg of selectedSegmentsForHandles) {
    seg.point = seg.point.add(delta);
  }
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

export function updateLayoutSelectionBoxes() {
  clearLayoutSelectionBoxes();
  if (!paperScope || !paperScope.project || (settings.activeTool !== "layout" && settings.activeTool !== "select" && settings.activeTool !== "stamp" && settings.activeTool !== "text")) return;

  layoutSelectionGroup = new paperScope.Group();
  layoutSelectionGroup.data = { isHelper: true };

  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const selectedStamp = handlesHooks.getSelectedStampItem?.();
  const selectedText = handlesHooks.getSelectedTextItem?.();

  if (selectedStamp || selectedText) {
    const item = (selectedStamp || selectedText)!;
    const itemBounds = item.bounds;
    const fs = typeof (item as any).fontSize === "number" ? (item as any).fontSize : 20;
    const bounds = (itemBounds && itemBounds.width > 0 && itemBounds.height > 0)
      ? itemBounds
      : new paperScope.Rectangle(item.bounds.center.x - 25, item.bounds.center.y - fs / 2, 50, fs);
    if (bounds) {
      const strokeCol = '#2563eb';
      const expandedBounds = bounds.expand(Math.max(6 / zoom, 3));
      const box = new paperScope.Path.Rectangle(expandedBounds);
      box.strokeColor = new paperScope.Color(strokeCol);
      box.strokeWidth = 1.5;
      box.dashArray = [5, 4];
      box.strokeScaling = false;
      box.data = { isHelper: true };
      layoutSelectionGroup.addChild(box);

      const stemLength = 24 / zoom;
      const rotateHandlePos = expandedBounds.topCenter.subtract(new paperScope.Point(0, stemLength));
      const stem = new paperScope.Path.Line(expandedBounds.topCenter, rotateHandlePos);
      stem.strokeColor = new paperScope.Color(strokeCol);
      stem.strokeWidth = 1.5;
      stem.strokeScaling = false;
      stem.data = { isHelper: true };
      layoutSelectionGroup.addChild(stem);

      const handleRadius = 5 / zoom;
      const rotateHandle = new paperScope.Path.Circle({
        center: rotateHandlePos,
        radius: handleRadius,
        fillColor: new paperScope.Color('#ffffff'),
        strokeColor: new paperScope.Color(strokeCol),
        strokeWidth: 1.5,
        strokeScaling: false,
      });
      rotateHandle.data = {
        isRotateHandle: true,
        isItemRotateHandle: true,
        targetItem: item,
        center: bounds.center,
        isHelper: true,
      };
      layoutSelectionGroup.addChild(rotateHandle);

      const cornerRadius = 4 / zoom;
      const corners = [
        { pt: expandedBounds.topLeft, origin: expandedBounds.bottomRight, type: "tl" },
        { pt: expandedBounds.topRight, origin: expandedBounds.bottomLeft, type: "tr" },
        { pt: expandedBounds.bottomLeft, origin: expandedBounds.topRight, type: "bl" },
        { pt: expandedBounds.bottomRight, origin: expandedBounds.topLeft, type: "br" },
      ];
      corners.forEach(({ pt, origin, type }) => {
        const cornerBox = new paperScope!.Path.Rectangle({
          center: pt,
          size: new paperScope!.Size(cornerRadius * 2, cornerRadius * 2),
          fillColor: new paperScope!.Color('#ffffff'),
          strokeColor: new paperScope!.Color(strokeCol),
          strokeWidth: 1.5,
          strokeScaling: false,
        });
        cornerBox.data = {
          isScaleHandle: true,
          isItemScaleHandle: true,
          targetItem: item,
          scaleCorner: type,
          scaleOrigin: origin,
          center: bounds.center,
          startBounds: expandedBounds.clone(),
          isHelper: true,
        };
        layoutSelectionGroup!.addChild(cornerBox);
      });

      const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
      if (topLayer) {
        topLayer.addChild(layoutSelectionGroup);
      }
      layoutSelectionGroup.bringToFront();
      return;
    }
  }

  // Draw selection bounds for active/selected layer
  const activeLayer = paperScope.project.activeLayer;
  if (!activeLayer || activeLayer.name === 'Background' || (handlesHooks.isLayerLocked && handlesHooks.isLayerLocked(activeLayer))) return;

  const targetLayers = [activeLayer];
  targetLayers.forEach((layer) => {
    const realChildren = layer.children.filter(
      (c) => c.name !== 'fabricBoundary' && !c.data?.isHelper && c.visible !== false
    );
    if (realChildren.length === 0) return;

    let bounds = realChildren[0].bounds.clone();
    for (let i = 1; i < realChildren.length; i++) {
      bounds = bounds.unite(realChildren[i].bounds);
    }
    if (!bounds || bounds.width === 0 || bounds.height === 0) return;

    const strokeCol = '#2563eb';
    const box = new paperScope!.Path.Rectangle(bounds);
    box.strokeColor = new paperScope!.Color(strokeCol);
    box.strokeWidth = 1.5;
    box.dashArray = [5, 4];
    box.strokeScaling = false;
    box.data = { isHelper: true };
    layoutSelectionGroup!.addChild(box);

    const stemLength = 24 / zoom;
    const rotateHandlePos = bounds.topCenter.subtract(new paperScope!.Point(0, stemLength));
    const stem = new paperScope!.Path.Line(bounds.topCenter, rotateHandlePos);
    stem.strokeColor = new paperScope!.Color(strokeCol);
    stem.strokeWidth = 1.5;
    stem.strokeScaling = false;
    stem.data = { isHelper: true };
    layoutSelectionGroup!.addChild(stem);

    const handleRadius = 5 / zoom;
    const rotateHandle = new paperScope!.Path.Circle({
      center: rotateHandlePos,
      radius: handleRadius,
      fillColor: new paperScope!.Color('#ffffff'),
      strokeColor: new paperScope!.Color(strokeCol),
      strokeWidth: 1.5,
      strokeScaling: false,
    });
    rotateHandle.data = {
      isRotateHandle: true,
      layer,
      center: bounds.center,
      isHelper: true,
    };
    layoutSelectionGroup!.addChild(rotateHandle);

    const cornerRadius = 3 / zoom;
    const corners = [bounds.topLeft, bounds.topRight, bounds.bottomLeft, bounds.bottomRight];
    corners.forEach(cornerPt => {
      const cornerBox = new paperScope!.Path.Rectangle({
        center: cornerPt,
        size: new paperScope!.Size(cornerRadius * 2, cornerRadius * 2),
        fillColor: new paperScope!.Color('#ffffff'),
        strokeColor: new paperScope!.Color(strokeCol),
        strokeWidth: 1.5,
        strokeScaling: false,
      });
      cornerBox.data = { isHelper: true };
      layoutSelectionGroup!.addChild(cornerBox);
    });
  });

  const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
  if (topLayer) {
    topLayer.addChild(layoutSelectionGroup);
  }
  layoutSelectionGroup.bringToFront();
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
