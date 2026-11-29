import { paperScope, settings, activeTracePath, setActiveTracePath } from "../state";
import { pushHistory } from "../history";
import { clearTraceNodeMarkers, updateTraceNodeMarkers } from "./handles";
import { setPathArrowMode } from "./grainline";

interface TraceHooks {
  saveSettings?: () => void;
}

let traceHooks: TraceHooks = {};

export function setTraceHooks(hooks: TraceHooks) {
  traceHooks = { ...traceHooks, ...hooks };
}

function clearTracePreviewLine() {
  if (!paperScope || !paperScope.project) return;
  const previews = paperScope.project.getItems({
    match: (i: paper.Item) => !!i.data?.isTracePreview,
  });
  previews.forEach((p) => p.remove());
}

export function finishActiveTrace(): paper.Path | null {
  clearTraceNodeMarkers();
  clearTracePreviewLine();
  let result: paper.Path | null = null;
  if (activeTracePath) {
    if (activeTracePath.segments.length < 2) {
      activeTracePath.remove();
    } else {
      result = activeTracePath;
      if (settings.traceArrowMode && settings.traceArrowMode !== "none") {
        setPathArrowMode(activeTracePath, settings.traceArrowMode);
      }
    }
    setActiveTracePath(null);
    settings.currentTracePoints = [];
    pushHistory();
  }
  return result;
}

export function setTraceArrowMode(mode: "none" | "start" | "end" | "both") {
  settings.traceArrowMode = mode;
  traceHooks.saveSettings?.();
}

export function cancelActiveTrace() {
  clearTraceNodeMarkers();
  clearTracePreviewLine();
  if (activeTracePath) {
    activeTracePath.remove();
    setActiveTracePath(null);
    settings.currentTracePoints = [];
    pushHistory();
  }
}

let snapAngle = false;

/** Pen: whether drawn lines snap to 45° angles (toggled from the Pen toolbar for touch). */
export function isSnapAngle(): boolean {
  return snapAngle;
}

export function setSnapAngle(on: boolean): void {
  snapAngle = on;
}

/**
 * Snaps `to` from `from` to the nearest 45° step when `enabled` is true (via the Pen toolbar's
 * Snap button or holding Shift), so grainlines and straight cut lines stay level, plumb, or 45°.
 */
export function snapTracePoint(
  from: paper.Point,
  to: paper.Point,
  enabled: boolean,
  zoom: number,
): { point: paper.Point; snapped: boolean } {
  if (!enabled) return { point: to, snapped: false };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 12 / Math.max(0.01, zoom)) return { point: to, snapped: false };
  const make = (x: number, y: number) => (paperScope ? new paperScope.Point(x, y) : from.add([x - from.x, y - from.y]));
  const rad = Math.atan2(dy, dx);
  const step = Math.round(rad / (Math.PI / 4));
  if (step % 2 === 0) {
    return { point: Math.abs(step) === 2 ? make(from.x, to.y) : make(to.x, from.y), snapped: true };
  }
  const snappedRad = step * (Math.PI / 4);
  return { point: make(from.x + Math.cos(snappedRad) * len, from.y + Math.sin(snappedRad) * len), snapped: true };
}

export function deleteLastTracePoint() {
  if (activeTracePath && activeTracePath.segments.length > 0) {
    activeTracePath.removeSegment(activeTracePath.segments.length - 1);
    settings.currentTracePoints.pop();
    if (activeTracePath.segments.length === 0) {
      activeTracePath.remove();
      setActiveTracePath(null);
      clearTraceNodeMarkers();
    } else {
      updateTraceNodeMarkers();
    }
  }
}
