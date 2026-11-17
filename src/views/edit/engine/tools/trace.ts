import { paperScope, settings, activeTracePath, setActiveTracePath } from "../state";
import { pushHistory } from "../history";
import { clearTraceNodeMarkers, updateTraceNodeMarkers } from "./handles";
import { setPathArrowMode } from "./grainline";

interface TraceHooks {
  saveSettings?: () => void;
}

let traceHooks: TraceHooks = {};

let pendingGrainlineLayerName: string | null = null;

export function getPendingGrainlineLayerName(): string | null {
  return pendingGrainlineLayerName;
}

export function setPendingGrainlineLayerName(name: string | null) {
  pendingGrainlineLayerName = name;
}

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
      if (result.strokeColor) result.strokeColor.alpha = 1;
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
