import { t } from "@/lib/i18n";
import { paperScope, settings, EDIT_ANNOTATION_COLOR, type GrainlineArrowMode } from "../state";
import { pushHistory } from "../history";
import { savedPoint } from "../layout";
import { selectedPathForHandles, updatePathHandles, setHandlesHooks } from "./handles";
import { isSetAside } from "../original-lines";
import { keepLayer } from "../layers";

interface GrainlineHooks {
  saveSettings?: () => void;
}

let grainlineHooks: GrainlineHooks = {};

export function setGrainlineHooks(hooks: GrainlineHooks) {
  grainlineHooks = { ...grainlineHooks, ...hooks };
}

const ARROW_ANGLE_DEG = 28;

/** Proportional arrowhead length for grainlines and open-path arrows. */
function computeArrowLength(lineLen: number, zoom: number): number {
  const minVisibleLen = 12 / zoom;
  const baseLen = Math.max(16, Math.min(lineLen * 0.08, 36));
  let arrowLen = Math.max(baseLen, minVisibleLen);
  if (lineLen > 0) arrowLen = Math.min(arrowLen, lineLen * 0.25);
  return arrowLen;
}

export function renderGrainlineContent(
  glGroup: paper.Group,
  startPt: paper.Point,
  endPt: paper.Point,
  arrows: GrainlineArrowMode,
  labelStr: string = t("Core.grainline")
) {
  if (!paperScope) return;
  glGroup.data = {
    // The layer it's hidden with.
    ...(typeof glGroup.data?.layer === "string" ? { layer: glGroup.data.layer } : {}),
    isGrainline: true,
    grainlineArrows: arrows,
    grainlineLabel: labelStr,
    startPt,
    endPt
  };

  let mainLine = glGroup.children.find(
    (c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper
  ) as paper.Path | undefined;

  glGroup.children.filter((c) => c !== mainLine).forEach((c) => c.remove());

  if (!mainLine) {
    mainLine = new paperScope.Path.Line(startPt, endPt);
    mainLine.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
    mainLine.strokeWidth = 1;
    mainLine.strokeScaling = false;
    glGroup.addChild(mainLine);
  } else {
    if (mainLine.firstSegment && mainLine.lastSegment) {
      mainLine.firstSegment.point = startPt;
      mainLine.lastSegment.point = endPt;
    }
  }

  const lineLen = endPt.getDistance(startPt);
  const dir = lineLen > 0 ? endPt.subtract(startPt).normalize() : new paperScope.Point(1, 0);
  const angle = dir.angle;
  const zoom = paperScope.view?.zoom || settings.zoom || 1;
  const arrowLen = computeArrowLength(lineLen, zoom);

  const drawArrowAt = (pos: paper.Point, vector: paper.Point) => {
    const d = vector.normalize();
    const left = d.rotate(180 - ARROW_ANGLE_DEG).multiply(arrowLen);
    const right = d.rotate(180 + ARROW_ANGLE_DEG).multiply(arrowLen);
    const head = new paperScope!.Path([pos.add(left), pos, pos.add(right)]);
    head.strokeColor = new paperScope!.Color(EDIT_ANNOTATION_COLOR);
    head.strokeWidth = Math.max(mainLine!.strokeWidth || 1, 2);
    head.strokeScaling = false;
    head.strokeCap = "round";
    head.strokeJoin = "round";
    head.data = { isHelper: false, isArrowHead: true };
    glGroup.addChild(head);
  };

  if (arrows === "end" || arrows === "both") {
    drawArrowAt(endPt, dir);
  }
  if (arrows === "start" || arrows === "both") {
    drawArrowAt(startPt, dir.multiply(-1));
  }

  if (labelStr) {
    const mid = startPt.add(endPt).divide(2);
    const minScreenFontSize = 16;
    const minProjectFontSize = minScreenFontSize / zoom;
    const targetFontSize = Math.max(settings.textSize || 72, minProjectFontSize);
    const maxFontForLine = lineLen > 0 ? Math.max(16, lineLen * 0.15) : 72;
    let fontSize = Math.max(12, Math.min(targetFontSize, maxFontForLine));

    const arrowCount = arrows === "both" ? 2 : arrows === "start" || arrows === "end" ? 1 : 0;
    const arrowProjection = arrowLen * Math.cos((ARROW_ANGLE_DEG * Math.PI) / 180);
    const arrowGap = Math.max(8, arrowLen * 0.4);
    const availableWidth =
      lineLen > 0
        ? arrowCount > 0
          ? Math.max(0, lineLen - arrowCount * (arrowProjection + arrowGap))
          : lineLen * 0.85
        : 0;

    const label = new paperScope.PointText({
      point: mid,
      content: labelStr,
      fillColor: new paperScope.Color(EDIT_ANNOTATION_COLOR),
      fontSize,
      fontFamily: 'sans-serif',
      justification: 'center'
    });

    if (availableWidth > 0) {
      const measuredWidth = label.bounds.width > 0 ? label.bounds.width : labelStr.length * fontSize * 0.58;
      if (measuredWidth > availableWidth) {
        fontSize = Math.max(8, fontSize * (availableWidth / measuredWidth));
        label.fontSize = fontSize;
      }
    }

    const offset = -(fontSize * 0.4 + Math.max(4, fontSize * 0.12));
    label.point = mid.add(dir.rotate(90).multiply(offset));
    label.rotate(angle, mid);
    glGroup.addChild(label);
  }
}

let activeGrainlineItem: paper.Group | null = null;

export function setActiveGrainlineItem(gl: paper.Group | null) {
  activeGrainlineItem = gl;
}




function updateSelectedGrainlineArrows(arrows: GrainlineArrowMode) {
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
    const startPt = savedPoint(target.data.startPt) || (target.children[0] as paper.Path)?.firstSegment?.point;
    const endPt = savedPoint(target.data.endPt) || (target.children[0] as paper.Path)?.lastSegment?.point;
    if (startPt && endPt) {
      renderGrainlineContent(target, startPt, endPt, arrows, target.data.grainlineLabel ?? t("Core.grainline"));
    }
    grainlineHooks.saveSettings?.();
  }
}


export function getActiveOrSelectedGrainline(): paper.Group | null {
  if (!paperScope?.project) return null;
  if (activeGrainlineItem && activeGrainlineItem.project === paperScope.project && (activeGrainlineItem.selected || selectedPathForHandles?.parent === activeGrainlineItem)) {
    return activeGrainlineItem;
  }
  const selected = paperScope.project.getItems({
    match: (i: paper.Item) => !!i.data?.isGrainline && (i.selected || (i.parent && i.parent.selected) || selectedPathForHandles?.parent === i)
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

export function setGrainlineArrowMode(glGroup: paper.Group, arrows: GrainlineArrowMode) {
  if (!paperScope) return;
  pushHistory();
  const startPt = savedPoint(glGroup.data.startPt) || (glGroup.children[0] as paper.Path)?.firstSegment?.point;
  const endPt = savedPoint(glGroup.data.endPt) || (glGroup.children[0] as paper.Path)?.lastSegment?.point;
  if (startPt && endPt) {
    renderGrainlineContent(glGroup, startPt, endPt, arrows, glGroup.data.grainlineLabel ?? t("Core.grainline"));
    const mainLine = (glGroup.children.find((c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper) as paper.Path) || null;
    if (mainLine) updatePathHandles(mainLine);
  }
  grainlineHooks.saveSettings?.();
}

export function setPathArrowMode(path: paper.Path, arrowMode: "none" | "start" | "end" | "both"): paper.Path | paper.Group {
  if (!paperScope || path.segments.length !== 2) return path;
  pushHistory();

  let targetPath = path;
  let group: paper.Group | null = null;

  if (path.parent && path.parent.className === "Group" && path.parent.data?.isArrowGroup) {
    group = path.parent as paper.Group;
    group.children.filter((c) => c !== targetPath).forEach((c) => c.remove());
  }

  if (arrowMode === "none") {
    if (group) {
      const parent = group.parent;
      if (parent) parent.addChild(targetPath);
      group.remove();
    }
    targetPath.data = { ...(targetPath.data || {}), arrowMode: "none" };
    updatePathHandles(targetPath);
    grainlineHooks.saveSettings?.();
    return targetPath;
  }

  if (!group) {
    const parent = targetPath.parent;
    group = new paperScope.Group();
    if (parent) parent.addChild(group);
    group.addChild(targetPath);
  }

  group.data = { isArrowGroup: true, arrowMode };
  targetPath.data = { ...(targetPath.data || {}), arrowMode };

  const zoom = paperScope.view?.zoom || settings.zoom || 1;
  const lineLen = targetPath.length || targetPath.firstSegment.point.getDistance(targetPath.lastSegment.point);
  const arrowLen = computeArrowLength(lineLen, zoom);
  const drawHead = (pos: paper.Point, vector: paper.Point) => {
    const dir = vector.normalize();
    const left = dir.rotate(180 - ARROW_ANGLE_DEG).multiply(arrowLen);
    const right = dir.rotate(180 + ARROW_ANGLE_DEG).multiply(arrowLen);
    const head = new paperScope!.Path([pos.add(left), pos, pos.add(right)]);
    head.strokeColor = targetPath.strokeColor || new paperScope!.Color(EDIT_ANNOTATION_COLOR);
    head.strokeWidth = Math.max(targetPath.strokeWidth || 1, 2);
    head.strokeScaling = false;
    head.strokeCap = "round";
    head.strokeJoin = "round";
    head.data = { isHelper: false, isArrowHead: true };
    group!.addChild(head);
  };

  if (arrowMode === "end" || arrowMode === "both") {
    const lastPt = targetPath.lastSegment.point;
    const secondLastPt = targetPath.segments[targetPath.segments.length - 2].point;
    drawHead(lastPt, lastPt.subtract(secondLastPt));
  }

  if (arrowMode === "start" || arrowMode === "both") {
    const startPt = targetPath.firstSegment.point;
    const secondPt = targetPath.segments[1].point;
    drawHead(startPt, startPt.subtract(secondPt));
  }

  updatePathHandles(targetPath);
  grainlineHooks.saveSettings?.();
  return group;
}

interface ActiveNodeOpenPathInfo {
  path: paper.Path;
  grainlineGroup: paper.Group | null;
  arrowGroup: paper.Group | null;
  isGrainline: boolean;
  arrowMode: "none" | "start" | "end" | "both";
}

export function getActiveNodeOpenPath(): ActiveNodeOpenPathInfo | null {
  if (!paperScope?.project) return null;
  let path: paper.Path | null = null;
  let grainlineGroup: paper.Group | null = null;
  let arrowGroup: paper.Group | null = null;

  if (selectedPathForHandles && !selectedPathForHandles.isDestroyed) {
    path = selectedPathForHandles;
    if (path.parent && path.parent.className === "Group" && path.parent.data?.isGrainline) {
      grainlineGroup = path.parent as paper.Group;
    }
  }

  if (!path) {
    const glCandidate = getActiveOrSelectedGrainline();
    if (glCandidate) {
      grainlineGroup = glCandidate;
      path = (glCandidate.children.find((c) => c.className === "Path" && !c.data?.isHelper && !c.data?.isArrowHead) as paper.Path) || null;
    }
  }

  if (!path) {
    const selected = paperScope.project.selectedItems.filter((i) => i.name !== "fabricBoundary" && !i.data?.isHelper);
    if (selected.length === 1) {
      if (selected[0].className === "Path") {
        path = selected[0] as paper.Path;
      } else if (selected[0].className === "Group") {
        const grp = selected[0] as paper.Group;
        if (grp.data?.isGrainline) {
          grainlineGroup = grp;
          path = (grp.children.find((c) => c.className === "Path" && !c.data?.isArrowHead) as paper.Path) || null;
        } else if (grp.data?.isArrowGroup) {
          arrowGroup = grp;
          path = (grp.children.find((c) => c.className === "Path" && !c.data?.isArrowHead) as paper.Path) || null;
        }
      }
    }
  }

  if (!path) {
    const checkPaths = paperScope.project.getItems({
      match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.data?.isArrowHead && i.parent?.data?.isHelper !== true && !isSetAside(i),
    }) as paper.Path[];
    // Fall back to target with handles if present
    const handlesGroup = paperScope.project.getItem({
      match: (i: paper.Item) => !!i.data?.isHelper && i.className === "Group",
    });
    if (handlesGroup) {
      // Find the path whose segments match handles
      for (const p of checkPaths) {
        if (!p.closed && p.segments.length >= 2 && p.segments.some((s) => s.selected)) {
          path = p;
          break;
        }
      }
    }
  }

  if (!path || path.closed || path.segments.length !== 2) return null;

  if (!grainlineGroup && path.parent && path.parent.className === "Group" && path.parent.data?.isGrainline) {
    grainlineGroup = path.parent as paper.Group;
  }
  if (!arrowGroup && path.parent && path.parent.className === "Group" && path.parent.data?.isArrowGroup) {
    arrowGroup = path.parent as paper.Group;
  }

  const isGrainline = !!grainlineGroup;
  const arrowMode: "none" | "start" | "end" | "both" =
    isGrainline
      ? (grainlineGroup?.data?.grainlineArrows || "none")
      : arrowGroup
      ? (arrowGroup.data?.arrowMode || "none")
      : (path.data?.arrowMode || "none");

  return {
    path,
    grainlineGroup,
    arrowGroup,
    isGrainline,
    arrowMode,
  };
}

export function setPathAsGrainline(item: paper.Item, isGl: boolean): paper.Item | null {
  if (!paperScope?.project) return null;
  pushHistory();

  if (isGl) {
    if (item.data?.isGrainline) return item;
    let path: paper.Path | null = null;
    let arrowGroup: paper.Group | null = null;
    let arrowMode: GrainlineArrowMode = "none";

    if (item.className === "Path") {
      path = item as paper.Path;
      if (item.parent && item.parent.className === "Group" && item.parent.data?.isArrowGroup) {
        arrowGroup = item.parent as paper.Group;
      }
    } else if (item.className === "Group") {
      const grp = item as paper.Group;
      if (grp.data?.isArrowGroup) {
        arrowGroup = grp;
        path = grp.children.find((c) => c.className === "Path" && !c.data?.isArrowHead) as paper.Path | null;
      } else {
        path = grp.children.find((c) => c.className === "Path") as paper.Path | null;
      }
    }
    if (!path || path.segments.length !== 2) return null;

    if (arrowGroup && arrowGroup.data?.arrowMode && arrowGroup.data.arrowMode !== "none") {
      arrowMode = arrowGroup.data.arrowMode;
    } else if (path.data?.arrowMode && path.data.arrowMode !== "none") {
      arrowMode = path.data.arrowMode;
    } else {
      arrowMode = "both";
    }

    const startPt = path.firstSegment.point.clone();
    const endPt = path.lastSegment.point.clone();
    const parent = arrowGroup ? arrowGroup.parent : item.parent;

    const glGroup = new paperScope.Group();
    const label = t("Core.grainline");
    renderGrainlineContent(glGroup, startPt, endPt, arrowMode, label);
    if (arrowGroup) keepLayer(arrowGroup, glGroup);
    keepLayer(path, glGroup);

    if (parent && parent.className === "Group" && parent.name !== "Background") {
      parent.addChild(glGroup);
    }
    if (arrowGroup) {
      arrowGroup.remove();
    } else {
      item.remove();
    }
    paperScope.project.deselectAll();
    glGroup.selected = true;
    setActiveGrainlineItem(glGroup);
    const mainLine = (glGroup.children.find((c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper) as paper.Path) || null;
    if (mainLine) updatePathHandles(mainLine);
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

    const startPt = savedPoint(glGroup.data.startPt) || (glGroup.children[0] as paper.Path)?.firstSegment?.point;
    const endPt = savedPoint(glGroup.data.endPt) || (glGroup.children[0] as paper.Path)?.lastSegment?.point;
    const parent = glGroup.parent;
    const arrows: GrainlineArrowMode = glGroup.data?.grainlineArrows || "none";

    const newLine = new paperScope.Path.Line(startPt, endPt);
    newLine.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
    newLine.strokeWidth = 1;
    newLine.strokeScaling = false;
    keepLayer(glGroup, newLine);

    if (parent && parent.className === "Group" && parent.name !== "Background") {
      parent.addChild(newLine);
    }
    glGroup.remove();
    setActiveGrainlineItem(null);
    paperScope.project.deselectAll();
    newLine.selected = true;

    if (arrows !== "none") {
      setPathArrowMode(newLine, arrows);
    } else {
      updatePathHandles(newLine);
    }

    grainlineHooks.saveSettings?.();
    return newLine;
  }
}

let isUpdatingDecorations = false;
function updateAttachedPathDecorations(path: paper.Path) {
  if (isUpdatingDecorations || !paperScope || !path || path.segments.length !== 2 || !path.parent || path.parent.className !== "Group") return;
  const grp = path.parent as paper.Group;
  if (grp.data?.isGrainline) {
    isUpdatingDecorations = true;
    try {
      const startPt = path.firstSegment.point;
      const endPt = path.lastSegment.point;
      const arrows: GrainlineArrowMode = grp.data.grainlineArrows || "both";
      const label = grp.data.grainlineLabel ?? t("Core.grainline");
      renderGrainlineContent(grp, startPt, endPt, arrows, label);
    } finally {
      isUpdatingDecorations = false;
    }
  } else if (grp.data?.isArrowGroup) {
    isUpdatingDecorations = true;
    try {
      const arrowMode = grp.data.arrowMode;
      if (arrowMode && arrowMode !== "none") {
        setPathArrowMode(path, arrowMode);
      }
    } finally {
      isUpdatingDecorations = false;
    }
  }
}

setHandlesHooks({
  onUpdateHandles: updateAttachedPathDecorations,
});

