import paper from "paper";
import { t } from "@/lib/i18n";
import { paperScope, settings, EDIT_ANNOTATION_COLOR, type GrainlineArrowMode } from "../state";
import { pushHistory } from "../history";

export interface GrainlineHooks {
  saveSettings?: () => void;
}

let grainlineHooks: GrainlineHooks = {};

export function setGrainlineHooks(hooks: GrainlineHooks) {
  grainlineHooks = { ...grainlineHooks, ...hooks };
}

export function renderGrainlineContent(
  glGroup: paper.Group,
  startPt: paper.Point,
  endPt: paper.Point,
  arrows: GrainlineArrowMode,
  labelStr: string = t("Core.grainline") || "Grainline"
) {
  if (!paperScope) return;
  glGroup.removeChildren();
  glGroup.data = {
    isGrainline: true,
    grainlineArrows: arrows,
    grainlineLabel: labelStr,
    startPt,
    endPt
  };

  const mainLine = new paperScope.Path.Line(startPt, endPt);
  mainLine.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
  mainLine.strokeWidth = 1;
  mainLine.strokeScaling = false;
  glGroup.addChild(mainLine);

  const dir = endPt.subtract(startPt).normalize();
  const angle = dir.angle;
  const arrowLen = 14;
  const arrowAngle = 25;

  const drawArrowAt = (pos: paper.Point, vector: paper.Point) => {
    const left = vector.rotate(180 - arrowAngle).multiply(arrowLen);
    const right = vector.rotate(180 + arrowAngle).multiply(arrowLen);
    const head = new paperScope!.Path([pos.add(left), pos, pos.add(right)]);
    head.strokeColor = new paperScope!.Color(EDIT_ANNOTATION_COLOR);
    head.strokeWidth = 1;
    head.strokeScaling = false;
    glGroup.addChild(head);
  };

  if (arrows === "end" || arrows === "both") {
    drawArrowAt(endPt, dir);
  }
  if (arrows === "start" || arrows === "both") {
    drawArrowAt(startPt, dir.multiply(-1));
  }

  const mid = startPt.add(endPt).divide(2);
  const label = new paperScope.PointText({
    point: mid.add(dir.rotate(90).multiply(-8)),
    content: labelStr,
    fillColor: new paperScope.Color(EDIT_ANNOTATION_COLOR),
    fontSize: 14,
    fontFamily: 'sans-serif',
    justification: 'center'
  });
  label.rotate(angle, mid);
  glGroup.addChild(label);
}

export let activeGrainlineItem: paper.Group | null = null;

export function setActiveGrainlineItem(gl: paper.Group | null) {
  activeGrainlineItem = gl;
}

export function getSelectedGrainlineInfo(): { length: number; angle: number; unit: string } | null {
  if (!activeGrainlineItem) return null;
  const startPt = activeGrainlineItem.data?.startPt as paper.Point;
  const endPt = activeGrainlineItem.data?.endPt as paper.Point;
  if (!startPt || !endPt) return null;

  const unit = settings.fabricDimensions.unit;
  const ppi = 96;
  const distPx = endPt.getDistance(startPt);
  const length = unit === "cm" ? (distPx / ppi) * 2.54 : distPx / ppi;
  const dir = endPt.subtract(startPt);
  let angle = Math.round(-dir.angle);
  if (angle === -180) angle = 180;
  if (Object.is(angle, -0)) angle = 0;
  return {
    length: Math.round(length * 100) / 100,
    angle,
    unit
  };
}

export function updateSelectedGrainlineLength(lengthVal: number) {
  if (!paperScope || !activeGrainlineItem) return;
  const unit = settings.fabricDimensions.unit;
  const ppi = 96;
  const lengthPx = unit === "cm" ? (lengthVal / 2.54) * ppi : lengthVal * ppi;
  if (lengthPx <= 0) return;

  const startPt = activeGrainlineItem.data.startPt as paper.Point;
  const endPt = activeGrainlineItem.data.endPt as paper.Point;
  if (!startPt || !endPt) return;

  const dir = endPt.subtract(startPt).normalize();
  const newEndPt = startPt.add(dir.multiply(lengthPx));

  pushHistory();
  renderGrainlineContent(
    activeGrainlineItem,
    startPt,
    newEndPt,
    activeGrainlineItem.data.grainlineArrows || "none",
    activeGrainlineItem.data.grainlineLabel || t("Core.grainline") || "Grainline"
  );
  grainlineHooks.saveSettings?.();
}

export function updateSelectedGrainlineAngle(angleDeg: number) {
  if (!paperScope || !activeGrainlineItem) return;
  const startPt = activeGrainlineItem.data.startPt as paper.Point;
  const endPt = activeGrainlineItem.data.endPt as paper.Point;
  if (!startPt || !endPt) return;

  const dist = endPt.getDistance(startPt);
  const rad = (-angleDeg * Math.PI) / 180;
  const newEndPt = new paperScope.Point(
    startPt.x + dist * Math.cos(rad),
    startPt.y + dist * Math.sin(rad)
  );

  pushHistory();
  renderGrainlineContent(
    activeGrainlineItem,
    startPt,
    newEndPt,
    activeGrainlineItem.data.grainlineArrows || "none",
    activeGrainlineItem.data.grainlineLabel || t("Core.grainline") || "Grainline"
  );
  grainlineHooks.saveSettings?.();
}

export function updateSelectedGrainlineArrows(arrows: GrainlineArrowMode) {
  if (!paperScope) return;
  let target = activeGrainlineItem && activeGrainlineItem.project ? activeGrainlineItem : null;
  if (!target) {
    const gls = paperScope.project.getItems({
      match: (i: paper.Item) => !!i.data?.isGrainline && (i.selected || (i.parent && i.parent.selected))
    }) as paper.Group[];
    target = gls.length > 0 ? gls[0] : (paperScope.project.getItems({
      match: (i: paper.Item) => !!i.data?.isGrainline
    })[0] as paper.Group);
  }

  if (target) {
    pushHistory();
    const startPt = target.data.startPt || (target.children[0] as paper.Path)?.firstSegment?.point;
    const endPt = target.data.endPt || (target.children[0] as paper.Path)?.lastSegment?.point;
    if (startPt && endPt) {
      renderGrainlineContent(target, startPt, endPt, arrows, target.data.grainlineLabel || t("Core.grainline") || "Grainline");
    }
    grainlineHooks.saveSettings?.();
  }
}

export function updateSelectedGrainlineLabel(labelText: string) {
  if (!paperScope) return;
  let target = activeGrainlineItem && activeGrainlineItem.project ? activeGrainlineItem : null;
  if (!target) {
    const gls = paperScope.project.getItems({
      match: (i: paper.Item) => !!i.data?.isGrainline && (i.selected || (i.parent && i.parent.selected))
    }) as paper.Group[];
    target = gls.length > 0 ? gls[0] : (paperScope.project.getItems({
      match: (i: paper.Item) => !!i.data?.isGrainline
    })[0] as paper.Group);
  }

  if (target) {
    const startPt = target.data.startPt || (target.children[0] as paper.Path)?.firstSegment?.point;
    const endPt = target.data.endPt || (target.children[0] as paper.Path)?.lastSegment?.point;
    if (startPt && endPt) {
      renderGrainlineContent(target, startPt, endPt, target.data.grainlineArrows || "none", labelText);
    }
    grainlineHooks.saveSettings?.();
  }
}

export function alignGroupToGrainline(groupId?: string | null) {
  if (!paperScope) return;
  let glGroup = activeGrainlineItem && activeGrainlineItem.project ? activeGrainlineItem : null;
  if (!glGroup) {
    const gls = paperScope.project.getItems({
      match: (i: paper.Item) => !!i.data?.isGrainline && (i.selected || (i.parent && i.parent.selected))
    }) as paper.Group[];
    glGroup = gls.length > 0 ? gls[0] : (paperScope.project.getItems({
      match: (i: paper.Item) => !!i.data?.isGrainline
    })[0] as paper.Group);
  }

  if (!glGroup) return;

  const line = glGroup.children.find(c => c.className === 'Path') as paper.Path;
  const startPt = glGroup.data.startPt || line?.firstSegment?.point;
  const endPt = glGroup.data.endPt || line?.lastSegment?.point;
  if (!startPt || !endPt) return;

  const dir = endPt.subtract(startPt);
  const currentAngle = dir.angle;
  const targetAngle = 0;
  let delta = targetAngle - currentAngle;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;

  pushHistory();
  const mid = startPt.add(endPt).divide(2);
  let targetPiece: paper.Item | null = null;

  let p = glGroup.parent;
  while (p && p.className !== 'Layer') {
    if (p.className === 'Group' && p !== glGroup) {
      targetPiece = p;
    }
    p = p.parent;
  }

  if (!targetPiece) {
    const layerItems = paperScope.project.activeLayer.children.filter(
      c => c !== glGroup && c.name !== 'fabricBoundary'
    );
    for (const item of layerItems) {
      if (item.bounds.contains(mid) || item.bounds.contains(startPt)) {
        targetPiece = item;
        break;
      }
    }
    if (!targetPiece && layerItems.length > 0) {
      let closestDist = Infinity;
      for (const item of layerItems) {
        const d = item.bounds.center.getDistance(mid);
        if (d < closestDist) {
          closestDist = d;
          targetPiece = item;
        }
      }
    }
  }

  if (targetPiece) {
    targetPiece.rotate(delta, mid);
    glGroup.rotate(delta, mid);
    if (targetPiece.className === 'Group' && glGroup.parent !== targetPiece) {
      targetPiece.addChild(glGroup);
    }
  } else {
    paperScope.project.activeLayer.children.forEach(c => {
      if (c.name !== 'Background') c.rotate(delta, mid);
    });
  }

  glGroup.data.startPt = startPt.rotate(delta, mid);
  glGroup.data.endPt = endPt.rotate(delta, mid);
  grainlineHooks.saveSettings?.();
}

export function getActiveOrSelectedGrainline(): paper.Group | null {
  if (activeGrainlineItem && activeGrainlineItem.project) return activeGrainlineItem;
  if (!paperScope?.project) return null;
  const selected = paperScope.project.getItems({
    match: (i: paper.Item) => !!i.data?.isGrainline && (i.selected || (i.parent && i.parent.selected))
  }) as paper.Group[];
  if (selected.length > 0) return selected[0];
  return null;
}

export function toggleGrainlineStartArrow(): GrainlineArrowMode {
  const target = getActiveOrSelectedGrainline();
  const current: GrainlineArrowMode = target?.data?.grainlineArrows ?? settings.grainlineArrows ?? "none";
  const hasStart = current === "start" || current === "both";
  const hasEnd = current === "end" || current === "both";
  const nextStart = !hasStart;
  const nextMode: GrainlineArrowMode = nextStart ? (hasEnd ? "both" : "start") : (hasEnd ? "end" : "none");
  settings.grainlineArrows = nextMode;
  if (target) {
    updateSelectedGrainlineArrows(nextMode);
  }
  grainlineHooks.saveSettings?.();
  return nextMode;
}

export function toggleGrainlineEndArrow(): GrainlineArrowMode {
  const target = getActiveOrSelectedGrainline();
  const current: GrainlineArrowMode = target?.data?.grainlineArrows ?? settings.grainlineArrows ?? "none";
  const hasStart = current === "start" || current === "both";
  const hasEnd = current === "end" || current === "both";
  const nextEnd = !hasEnd;
  const nextMode: GrainlineArrowMode = nextEnd ? (hasStart ? "both" : "end") : (hasStart ? "start" : "none");
  settings.grainlineArrows = nextMode;
  if (target) {
    updateSelectedGrainlineArrows(nextMode);
  }
  grainlineHooks.saveSettings?.();
  return nextMode;
}

export function getSelectedOpenPath(): paper.Path | null {
  if (!paperScope?.project) return null;
  const items = paperScope.project.selectedItems.filter(
    (i) => i.name !== "fabricBoundary" && !i.data?.isHelper && !i.data?.isGrainline
  );
  if (items.length === 1 && items[0].className === "Path") {
    const path = items[0] as paper.Path;
    if (!path.closed && path.segments.length >= 2) return path;
  }
  return null;
}

export function setPathAsGrainline(item: paper.Item, isGl: boolean): paper.Item | null {
  if (!paperScope?.project) return null;
  pushHistory();

  if (isGl) {
    if (item.data?.isGrainline) return item;
    let path: paper.Path | null = null;
    if (item.className === "Path") {
      path = item as paper.Path;
    } else if (item.className === "Group") {
      path = (item as paper.Group).children.find(c => c.className === "Path") as paper.Path | null;
    }
    if (!path || path.segments.length < 2) return null;

    const startPt = path.firstSegment.point.clone();
    const endPt = path.lastSegment.point.clone();
    const parent = item.parent;

    const glGroup = new paperScope.Group();
    const arrowMode: GrainlineArrowMode = settings.grainlineArrows || "none";
    const label = t("Core.grainline") || "Grainline";
    renderGrainlineContent(glGroup, startPt, endPt, arrowMode, label);

    if (parent && parent.className === "Group" && parent.name !== "Background") {
      parent.addChild(glGroup);
    }
    item.remove();
    paperScope.project.deselectAll();
    glGroup.selected = true;
    setActiveGrainlineItem(glGroup);
    settings.traceIsGrainline = true;
    grainlineHooks.saveSettings?.();
    return glGroup;
  } else {
    let glGroup: paper.Group | null = null;
    let curr: paper.Item | null = item;
    while (curr) {
      if (curr.data?.isGrainline) {
        glGroup = curr as paper.Group;
        break;
      }
      curr = curr.parent;
    }
    if (!glGroup) return null;

    const startPt = (glGroup.data.startPt as paper.Point) || (glGroup.children[0] as paper.Path)?.firstSegment?.point;
    const endPt = (glGroup.data.endPt as paper.Point) || (glGroup.children[0] as paper.Path)?.lastSegment?.point;
    const parent = glGroup.parent;

    const newLine = new paperScope.Path.Line(startPt, endPt);
    newLine.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
    newLine.strokeWidth = 1;
    newLine.strokeScaling = false;

    if (parent && parent.className === "Group" && parent.name !== "Background") {
      parent.addChild(newLine);
    }
    glGroup.remove();
    setActiveGrainlineItem(null);
    paperScope.project.deselectAll();
    newLine.selected = true;
    settings.traceIsGrainline = false;
    grainlineHooks.saveSettings?.();
    return newLine;
  }
}
