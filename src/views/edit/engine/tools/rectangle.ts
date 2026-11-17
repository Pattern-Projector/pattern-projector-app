import { paperScope, settings, EDIT_ANNOTATION_COLOR, drawnLineWidth, getTopVisibleLayer } from "../state";
import { pushHistory } from "../history";
import { styleGuideLine } from "../ink";

interface RectangleHooks {
  getActiveLayer?: () => paper.Layer | null;
  getWorkspaceCenter?: () => paper.Point;
  updateLayoutSelectionBoxes?: () => void;
  saveSettings?: () => void;
}

let rectangleHooks: RectangleHooks = {};

export function setRectangleHooks(hooks: RectangleHooks) {
  rectangleHooks = { ...rectangleHooks, ...hooks };
}

let activeRectangleItem: paper.Path | null = null;

export function setActiveRectangleItem(item: paper.Path | null) {
  activeRectangleItem = item;
}

export function getSelectedRectangleItem(): paper.Path | null {
  if (activeRectangleItem && !activeRectangleItem.parent) {
    activeRectangleItem = null;
  }
  if (activeRectangleItem && activeRectangleItem.selected) {
    return activeRectangleItem;
  }
  if (paperScope?.project) {
    const selected = paperScope.project.selectedItems.find(
      (i) => (i.className === 'Path' || i.className === 'Shape') && i.data?.isRectangle && !i.data?.isHelper
    );
    if (selected) {
      activeRectangleItem = selected as paper.Path;
      return activeRectangleItem;
    }
  }
  return null;
}

let liveRectanglePreview: paper.Path.Rectangle | null = null;

export function renderLiveRectanglePreview(start: paper.Point, current: paper.Point) {
  clearLiveRectanglePreview();
  if (!paperScope || !paperScope.project) return;
  const from = new paperScope.Point(Math.min(start.x, current.x), Math.min(start.y, current.y));
  const to = new paperScope.Point(Math.max(start.x, current.x), Math.max(start.y, current.y));
  liveRectanglePreview = new paperScope.Path.Rectangle(from, to);
  styleGuideLine(liveRectanglePreview);
  const topLayer = getTopVisibleLayer();
  if (topLayer) {
    topLayer.addChild(liveRectanglePreview);
    liveRectanglePreview.bringToFront();
  }
}

export function clearLiveRectanglePreview() {
  if (liveRectanglePreview) {
    liveRectanglePreview.remove();
    liveRectanglePreview = null;
  }
}

export function createRectangle(
  width?: number,
  height?: number,
  unit?: "in" | "cm",
  pos?: paper.Point
): paper.Path | null {
  if (!paperScope || !paperScope.project) return null;

  pushHistory();
  const u = unit || settings.rectangleUnit || "in";
  const ppi = u === "in" ? 96 : 96 / 2.54;
  const w = width !== undefined ? width : parseFloat(settings.rectangleWidth) || 4;
  const h = height !== undefined ? height : parseFloat(settings.rectangleHeight) || 4;
  const wPx = Math.max(1, w * ppi);
  const hPx = Math.max(1, h * ppi);

  const center = pos || (rectangleHooks.getWorkspaceCenter ? rectangleHooks.getWorkspaceCenter() : new paperScope.Point(400, 300));
  const from = new paperScope.Point(center.x - wPx / 2, center.y - hPx / 2);
  const to = new paperScope.Point(center.x + wPx / 2, center.y + hPx / 2);

  const rect = new paperScope.Path.Rectangle(from, to);
  rect.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
  rect.strokeScaling = false;
  rect.data = { isRectangle: true, drawn: true };
  rect.strokeWidth = drawnLineWidth(settings.zoom);
  rect.name = "Rectangle";

  const activeLayer = rectangleHooks.getActiveLayer ? rectangleHooks.getActiveLayer() : paperScope.project.activeLayer;
  if (activeLayer) {
    activeLayer.addChild(rect);
  }

  paperScope.project.deselectAll();
  rect.selected = true;
  setActiveRectangleItem(rect);

  settings.rectangleWidth = w.toFixed(2);
  settings.rectangleHeight = h.toFixed(2);
  settings.rectangleUnit = u;
  rectangleHooks.saveSettings?.();
  return rect;
}

export function updateSelectedRectangleDimensions(widthVal?: number | string, heightVal?: number | string): paper.Path | null {
  if (widthVal !== undefined) {
    settings.rectangleWidth = typeof widthVal === "number" ? widthVal.toFixed(2) : widthVal;
  }
  if (heightVal !== undefined) {
    settings.rectangleHeight = typeof heightVal === "number" ? heightVal.toFixed(2) : heightVal;
  }

  const rect = getSelectedRectangleItem();
  if (rect && paperScope) {
    pushHistory();
    const u = settings.rectangleUnit || "in";
    const ppi = u === "in" ? 96 : 96 / 2.54;
    const w = Math.max(0.01, parseFloat(settings.rectangleWidth) || 0.01);
    const h = Math.max(0.01, parseFloat(settings.rectangleHeight) || 0.01);
    const wPx = w * ppi;
    const hPx = h * ppi;

    const topLeft = rect.bounds.topLeft;
    rect.removeSegments();
    rect.add(topLeft);
    rect.add(new paperScope.Point(topLeft.x + wPx, topLeft.y));
    rect.add(new paperScope.Point(topLeft.x + wPx, topLeft.y + hPx));
    rect.add(new paperScope.Point(topLeft.x, topLeft.y + hPx));
    rect.closed = true;

    rectangleHooks.updateLayoutSelectionBoxes?.();
    rectangleHooks.saveSettings?.();
    return rect;
  } else {
    return createRectangle();
  }
}

export function toggleRectangleUnit() {
  const oldUnit = settings.rectangleUnit || "in";
  const newUnit = oldUnit === "in" ? "cm" : "in";
  settings.rectangleUnit = newUnit;

  const rect = getSelectedRectangleItem();
  if (rect) {
    const ppi = newUnit === "in" ? 96 : 96 / 2.54;
    settings.rectangleWidth = (rect.bounds.width / ppi).toFixed(2);
    settings.rectangleHeight = (rect.bounds.height / ppi).toFixed(2);
  } else {
    const factor = newUnit === "cm" ? 2.54 : 1 / 2.54;
    const w = parseFloat(settings.rectangleWidth) || 4;
    const h = parseFloat(settings.rectangleHeight) || 4;
    settings.rectangleWidth = (w * factor).toFixed(2);
    settings.rectangleHeight = (h * factor).toFixed(2);
  }
  rectangleHooks.saveSettings?.();
}

export function deleteSelectedRectangle(): boolean {
  const rect = getSelectedRectangleItem();
  if (!rect) return false;
  pushHistory();
  rect.remove();
  activeRectangleItem = null;
  rectangleHooks.saveSettings?.();
  return true;
}
