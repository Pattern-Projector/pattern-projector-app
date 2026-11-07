import paper from "paper";
import { t } from "@/lib/i18n";
import { paperScope, settings, activeTracePath, setActiveTracePath, EDIT_ANNOTATION_COLOR, type GrainlineArrowMode } from "../state";
import { pushHistory } from "../history";
import { renderGrainlineContent, setActiveGrainlineItem, updateSelectedGrainlineArrows } from "./grainline";
import { clearTraceNodeMarkers, updateTraceNodeMarkers } from "./handles";

export interface TraceHooks {
  saveSettings?: () => void;
}

let traceHooks: TraceHooks = {};

export function setTraceHooks(hooks: TraceHooks) {
  traceHooks = { ...traceHooks, ...hooks };
}

export function attachArrowsToPath(path: paper.Path, arrowMode: "end" | "both") {
  if (!paperScope || path.segments.length < 2) return;
  const parent = path.parent;
  const group = new paperScope.Group();
  if (parent) {
    parent.addChild(group);
  }
  group.addChild(path);
  group.data = { isArrowGroup: true, arrowMode };

  const arrowLen = 14;
  const arrowAngle = 25;
  const drawHead = (pos: paper.Point, vector: paper.Point) => {
    const dir = vector.normalize();
    const left = dir.rotate(180 - arrowAngle).multiply(arrowLen);
    const right = dir.rotate(180 + arrowAngle).multiply(arrowLen);
    const head = new paperScope!.Path([pos.add(left), pos, pos.add(right)]);
    head.strokeColor = path.strokeColor || new paperScope!.Color(EDIT_ANNOTATION_COLOR);
    head.strokeWidth = path.strokeWidth || 1;
    head.strokeScaling = false;
    group.addChild(head);
  };

  const lastPt = path.lastSegment.point;
  const secondLastPt = path.segments[path.segments.length - 2].point;
  drawHead(lastPt, lastPt.subtract(secondLastPt));

  if (arrowMode === "both") {
    const startPt = path.firstSegment.point;
    const secondPt = path.segments[1].point;
    drawHead(startPt, startPt.subtract(secondPt));
  }
}

export function finishActiveTrace() {
  clearTraceNodeMarkers();
  if (activeTracePath) {
    if (activeTracePath.segments.length < 2) {
      activeTracePath.remove();
    } else {
      if (settings.traceIsGrainline) {
        const startPt = activeTracePath.firstSegment.point.clone();
        const endPt = activeTracePath.lastSegment.point.clone();
        const mid = startPt.add(endPt).divide(2);
        const hit = paperScope!.project.hitTest(mid, { fill: true, stroke: true, tolerance: 30 });
        let targetGroup: paper.Item | null = null;
        if (hit && hit.item) {
          let curr = hit.item;
          while (curr.parent && curr.parent.className === 'Group' && curr.parent.name !== 'Background') {
            targetGroup = curr.parent;
            curr = curr.parent;
          }
        }
        const glGroup = new paperScope!.Group();
        const arrowMode: GrainlineArrowMode = settings.traceArrowMode === "none" ? "both" : (settings.traceArrowMode === "end" ? "end" : "both");
        const grainlineLabel = t("Core.grainline") || "GRAINLINE";
        renderGrainlineContent(glGroup, startPt, endPt, arrowMode, grainlineLabel);
        if (targetGroup && targetGroup !== glGroup) {
          targetGroup.addChild(glGroup);
        }
        activeTracePath.remove();
        setActiveGrainlineItem(glGroup);
        paperScope!.project.deselectAll();
        glGroup.selected = true;
      } else if (settings.traceArrowMode !== "none") {
        attachArrowsToPath(activeTracePath, settings.traceArrowMode);
      }
    }
    setActiveTracePath(null);
    settings.currentTracePoints = [];
    pushHistory();
  }
}

export function setTraceArrowMode(mode: "none" | "end" | "both") {
  settings.traceArrowMode = mode;
  const gl = paperScope?.project?.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline })?.[0] as paper.Group | undefined;
  if (gl) {
    const arrowMode: GrainlineArrowMode = mode === "none" ? "none" : (mode === "end" ? "end" : "both");
    updateSelectedGrainlineArrows(arrowMode);
  }
  traceHooks.saveSettings?.();
}

export function setTraceIsGrainline(isGl: boolean) {
  settings.traceIsGrainline = isGl;
  traceHooks.saveSettings?.();
}

export function cancelActiveTrace() {
  clearTraceNodeMarkers();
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
