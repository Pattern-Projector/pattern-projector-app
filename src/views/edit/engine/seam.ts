import { paperScope, settings, activeFabric, EDIT_ANNOTATION_COLOR, drawnLineWidth, type EditLine } from "./state";
import { parseDistanceToPixels, offsetPath } from "@/lib/math/geometry";
import { pushHistory } from "./history";
import { keepLayer } from "./layers";
import { inkKey } from "./ink";

interface SeamHooks {
  saveSettings?: () => void;
  getActiveLayer?: () => paper.Layer | null;
}

let seamHooks: SeamHooks = {};

export function setSeamHooks(hooks: SeamHooks) {
  seamHooks = { ...seamHooks, ...hooks };
}

export let activeSeamAllowancePath: paper.Path | null = null;
export let selectedSeamSegmentIndex: number = -1;
let seamSegmentHighlightPath: paper.Path | null = null;

export function clearSeamSegmentHighlight() {
  if (seamSegmentHighlightPath) {
    seamSegmentHighlightPath.remove();
    seamSegmentHighlightPath = null;
  }
}

function highlightSeamSegment(path: paper.Path | null, segIdx: number) {
  clearSeamSegmentHighlight();
  if (!paperScope || !path || segIdx < 0 || !path.curves[segIdx]) return;

  const curve = path.curves[segIdx];
  const p1 = curve.point1;
  const p2 = curve.point2;

  seamSegmentHighlightPath = new paperScope.Path();
  seamSegmentHighlightPath.name = "seamSegmentHighlight";
  seamSegmentHighlightPath.strokeColor = inkKey(0.6);
  seamSegmentHighlightPath.strokeWidth = 5;
  seamSegmentHighlightPath.strokeScaling = false;
  seamSegmentHighlightPath.strokeCap = "round";
  seamSegmentHighlightPath.data = { isHelper: true };

  const seg1 = seamSegmentHighlightPath.add(p1) as paper.Segment;
  if (curve.handle1 && !curve.handle1.isZero()) {
    seg1.handleOut = curve.handle1;
  }
  const seg2 = seamSegmentHighlightPath.add(p2) as paper.Segment;
  if (curve.handle2 && !curve.handle2.isZero()) {
    seg2.handleIn = curve.handle2;
  }

  if (path.parent && path.parent.className === "Group") {
    path.parent.addChild(seamSegmentHighlightPath);
  } else {
    paperScope.project.activeLayer.addChild(seamSegmentHighlightPath);
  }
}

export function setActiveSeamAllowancePath(p: paper.Path | null, segIdx: number = -1) {
  activeSeamAllowancePath = p;
  selectedSeamSegmentIndex = segIdx;
  if (p && segIdx >= 0) {
    highlightSeamSegment(p, segIdx);
  } else {
    clearSeamSegmentHighlight();
  }
}

export function getOrCreateGroupForPath(path: paper.Path): paper.Group {
  let target: paper.Item = path;
  if (target.parent && target.parent.className === "CompoundPath") {
    target = target.parent;
  }
  if (target.parent && target.parent.className === "Group" && target.parent.name !== "Background" && !target.parent.data?.isGrainline && !target.parent.data?.isStamp) {
    return target.parent as paper.Group;
  }
  const group = new paperScope!.Group();
  if (target.parent) {
    target.parent.addChild(group);
  }
  group.addChild(target);
  return group;
}

export function resolveSeamSourcePath(item: paper.Path): paper.Path {
  if (!paperScope || !item.data?.isSeamAllowance) return item;
  const linkId = item.data.seamLinkId;
  const srcId = item.data.sourcePathId;
  if (linkId) {
    const byLink = paperScope.project.getItem({
      match: (i: paper.Item) => i.className === 'Path' && !i.data?.isSeamAllowance && i.data?.seamLinkId === linkId
    });
    if (byLink) return byLink as paper.Path;
  }
  if (srcId !== undefined) {
    const byId = paperScope.project.getItem({
      match: (i: paper.Item) => i.className === 'Path' && !i.data?.isSeamAllowance && i.id === srcId
    });
    if (byId) return byId as paper.Path;
  }
  // Fallback: look for sibling non-SA path in the same Group
  if (item.parent && item.parent.className === 'Group') {
    const sibling = item.parent.children.find(
      c => c !== item && c.className === 'Path' && !c.data?.isSeamAllowance && !c.data?.isNotch && !c.data?.isHelper
    );
    if (sibling) return sibling as paper.Path;
  }
  return item;
}

/** A path's curves as lines (with their control points), in pattern coordinates, for offsetting. */
export function pathToEditLines(path: paper.Path): EditLine[] {
  const lines: EditLine[] = [];
  for (const c of path.curves) {
    if (c.length < 1e-3) continue;
    const p1 = path.localToGlobal(c.point1);
    const p2 = path.localToGlobal(c.point2);
    const l: EditLine = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    const hasHandle1 = c.handle1 && !c.handle1.isZero() && c.handle1.length > 0.5;
    const hasHandle2 = c.handle2 && !c.handle2.isZero() && c.handle2.length > 0.5;
    if (hasHandle1 || hasHandle2) {
      const h1 = path.localToGlobal(c.point1.add(c.handle1));
      const h2 = path.localToGlobal(c.point2.add(c.handle2));
      l.cx1 = h1.x;
      l.cy1 = h1.y;
      l.cx2 = h2.x;
      l.cy2 = h2.y;
    }
    lines.push(l);
  }
  return lines;
}

/** Lines (from offsetting) back into a path, through `toLocal` (pattern coordinates by default). */
export function editLinesToPath(
  lines: EditLine[],
  isClosed: boolean,
  toLocal: (x: number, y: number) => paper.Point = (x, y) => new paperScope!.Point(x, y),
): paper.Path {
  const path = new paperScope!.Path();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const p1 = toLocal(l.x1, l.y1);
    const p2 = toLocal(l.x2, l.y2);
    if (i === 0) path.add(p1);
    const curved = l.cx1 !== undefined && l.cx2 !== undefined;
    if (i === lines.length - 1 && isClosed) {
      if (curved) {
        path.lastSegment.handleOut = toLocal(l.cx1!, l.cy1!).subtract(p1);
        path.segments[0].handleIn = toLocal(l.cx2!, l.cy2!).subtract(path.segments[0].point);
      }
      path.closed = true;
    } else if (curved) {
      path.lastSegment.handleOut = toLocal(l.cx1!, l.cy1!).subtract(p1);
      const next = path.add(p2) as paper.Segment;
      next.handleIn = toLocal(l.cx2!, l.cy2!).subtract(p2);
    } else {
      path.add(p2);
    }
  }
  if (!isClosed) path.closed = false;
  return path;
}

export function applySeamAllowanceToPath(targetPath: paper.Path | paper.CompoundPath, segmentOverrides?: Record<number, number>): paper.Path | null {
  if (!paperScope || !targetPath) return null;
  if (targetPath.data?.isCenterLine || targetPath.data?.isMirrorLine) return null;

  let actualPath: paper.Path;
  if (targetPath instanceof paperScope.CompoundPath) {
    if (targetPath.children.length === 0) return null;
    actualPath = targetPath.children[0] as paper.Path;
  } else {
    actualPath = targetPath as paper.Path;
  }

  if (actualPath.data?.isCenterLine || actualPath.data?.isMirrorLine) return null;

  if (actualPath.data?.isSeamAllowance) {
    actualPath = resolveSeamSourcePath(actualPath);
    if (actualPath.data?.isSeamAllowance) return null;
  }

  const seamLinkId = actualPath.data?.seamLinkId || ('sa_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7));

  const existingOverrides: Record<number, number> = segmentOverrides || actualPath.data?.segmentOverrides || {};

  const existingSAs = paperScope.project.getItems({
    match: (i: paper.Item) =>
      !!i.data?.isSeamAllowance &&
      (
        (seamLinkId && i.data?.seamLinkId === seamLinkId) ||
        i.data?.sourcePathId === actualPath.id ||
        (actualPath.parent && actualPath.parent.className === 'Group' && i.parent === actualPath.parent)
      )
  });
  existingSAs.forEach(sa => sa.remove());

  let distStr = (settings.seamAllowanceDistance || "0.5").trim();
  if (!/[a-zA-Z]$/.test(distStr)) {
    distStr += (settings.seamAllowanceUnit || "in");
  }
  const defaultDistPx = parseDistanceToPixels(distStr, activeFabric());

  let isClosed = actualPath.closed;
  if (!isClosed && actualPath.segments.length > 2) {
    if (actualPath.firstSegment.point.getDistance(actualPath.lastSegment.point) < 2) {
      isClosed = true;
    }
  }

  const editLines = pathToEditLines(actualPath);
  if (editLines.length === 0) return null;

  const distancesPx: number[] = editLines.map((_, i) => {
    if (existingOverrides[i] !== undefined) {
      const segVal = existingOverrides[i];
      let sStr = String(segVal).trim();
      if (!/[a-zA-Z]$/.test(sStr)) {
        sStr += (settings.seamAllowanceUnit || "in");
      }
      return parseDistanceToPixels(sStr, activeFabric());
    }
    return defaultDistPx;
  });

  const newEditLines = offsetPath(editLines, distancesPx, isClosed);
  if (!newEditLines || newEditLines.length === 0) return null;

  let targetParent: paper.Item = actualPath.parent || paperScope.project.activeLayer;
  if (targetParent.className === 'CompoundPath' && targetParent.parent) {
    targetParent = targetParent.parent;
  }

  const localPt = (gx: number, gy: number) =>
    targetParent.globalToLocal ? targetParent.globalToLocal(new paperScope!.Point(gx, gy)) : new paperScope!.Point(gx, gy);

  const saPath = editLinesToPath(newEditLines, isClosed, localPt);

  saPath.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
  saPath.strokeScaling = false;
  saPath.data = { isSeamAllowance: true, sourcePathId: actualPath.id, seamLinkId, drawn: true };
  saPath.strokeWidth = drawnLineWidth(settings.zoom);
  keepLayer(actualPath, saPath);

  const pathGroup = getOrCreateGroupForPath(actualPath);
  pathGroup.addChild(saPath);

  actualPath.data = {
    ...(actualPath.data || {}),
    seamAllowancePathId: saPath.id,
    seamLinkId,
    segmentOverrides: existingOverrides
  };

  activeSeamAllowancePath = actualPath;
  return saPath;
}

export function updateSelectedSeamAllowanceSegment(distanceVal: number | string) {
  if (!activeSeamAllowancePath) return;
  const num = typeof distanceVal === "string" ? parseFloat(distanceVal) : distanceVal;
  if (isNaN(num)) return;

  pushHistory();
  const overrides = { ...(activeSeamAllowancePath.data?.segmentOverrides || {}) };
  if (selectedSeamSegmentIndex >= 0) {
    overrides[selectedSeamSegmentIndex] = num;
  } else {
    for (let i = 0; i < activeSeamAllowancePath.curves.length; i++) {
      delete overrides[i];
    }
  }
  const currentSeg = selectedSeamSegmentIndex;
  applySeamAllowanceToPath(activeSeamAllowancePath, overrides);
  if (currentSeg >= 0) {
    highlightSeamSegment(activeSeamAllowancePath, currentSeg);
  }
  seamHooks.saveSettings?.();
}

/** Whether every side of the piece picked has the same allowance, and they're changed together. */
export function seamSidesLinked(): boolean {
  if (!activeSeamAllowancePath || selectedSeamSegmentIndex >= 0) return false;
  return Object.keys(activeSeamAllowancePath.data?.segmentOverrides || {}).length === 0;
}

/** Gives every side of the piece picked the same allowance again, and changes them together. */
export function linkSeamSides() {
  const path = activeSeamAllowancePath;
  if (!path) return;
  pushHistory();
  applySeamAllowanceToPath(path, {});
  setActiveSeamAllowancePath(path, -1);
  seamHooks.saveSettings?.();
}

export function applySeamAllowanceToSelection(): boolean {
  if (!paperScope) return false;
  let targetPath: paper.Path | null = activeSeamAllowancePath;
  if (!targetPath) {
    for (const item of paperScope.project.selectedItems) {
      if (
        (item.className === 'Path' || item.className === 'CompoundPath') &&
        !item.data?.isGrainline &&
        !item.data?.isNotch &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        !item.data?.isHelper &&
        !item.data?.isSeamAllowance
      ) {
        if (item.className === 'CompoundPath' && (item as paper.CompoundPath).children.length > 0) {
          targetPath = (item as paper.CompoundPath).children[0] as paper.Path;
        } else if (item.className === 'Path') {
          targetPath = item as paper.Path;
        }
        break;
      }
    }
  }
  if (!targetPath && seamHooks.getActiveLayer) {
    const activeLayer = seamHooks.getActiveLayer();
    if (activeLayer) {
      const piece = activeLayer.getItems({
        match: (item: paper.Item) =>
          (item.className === 'Path' || item.className === 'CompoundPath') &&
          item.name !== 'fabricBoundary' &&
          !item.data?.isGrainline &&
          !item.data?.isNotch &&
          !item.data?.isCenterLine &&
          !item.data?.isMirrorLine &&
          !item.data?.isHelper &&
          !item.data?.isSeamAllowance
      })[0];
      if (piece) {
        targetPath = piece.className === 'CompoundPath' ? (piece as paper.CompoundPath).children[0] as paper.Path : piece as paper.Path;
      }
    }
  }
  if (targetPath) {
    pushHistory();
    applySeamAllowanceToPath(targetPath);
    seamHooks.saveSettings?.();
    return true;
  }
  return false;
}

export function deleteActiveSeamAllowance(): boolean {
  if (!paperScope || !activeSeamAllowancePath) return false;

  pushHistory();
  const linkId = activeSeamAllowancePath.data?.seamLinkId;
  if (activeSeamAllowancePath.data?.seamAllowancePathId) {
    const existing = paperScope.project.getItem({
      match: (item: paper.Item) => item.id === activeSeamAllowancePath!.data.seamAllowancePathId
    });
    if (existing) existing.remove();
  }

  const bySource = paperScope.project.getItems({
    match: (item: paper.Item) =>
      !!item.data?.isSeamAllowance &&
      (
        (linkId && item.data?.seamLinkId === linkId) ||
        item.data?.sourcePathId === activeSeamAllowancePath!.id ||
        (activeSeamAllowancePath!.parent && activeSeamAllowancePath!.parent.className === 'Group' && item.parent === activeSeamAllowancePath!.parent)
      )
  });
  bySource.forEach(item => item.remove());

  delete activeSeamAllowancePath.data.seamAllowancePathId;
  delete activeSeamAllowancePath.data.seamLinkId;
  delete activeSeamAllowancePath.data.segmentOverrides;

  clearSeamSegmentHighlight();
  activeSeamAllowancePath = null;
  selectedSeamSegmentIndex = -1;
  seamHooks.saveSettings?.();
  return true;
}

/**
 * How far along each side (by length) its gap to the cut line is measured: its middle, not its
 * ends, which are nearer the sides next to them (a side with no allowance, say) than the cut line.
 */
const GAP_SAMPLES = [0.25, 0.33, 0.42, 0.5, 0.58, 0.67, 0.75];

/**
 * How far each side of a stitching line is from the printed cut line, in pixels: 0 where they run
 * together (a fold, a dart), null where the gap isn't steady (a dart drawn only on the stitching
 * line). Sides as `pathToEditLines` gives them, which is how seam allowance numbers its sides.
 */
function measureSideGaps(stitch: paper.Path, cut: paper.Path): { gap: number | null; length: number }[] {
  const out: { gap: number | null; length: number }[] = [];
  for (const c of stitch.curves) {
    if (c.length < 1e-3) continue;
    const gaps = GAP_SAMPLES.map((t) => {
      const p = stitch.localToGlobal(c.getPointAt(c.length * t));
      return cut.localToGlobal(cut.getNearestPoint(cut.globalToLocal(p))).getDistance(p);
    }).sort((a, b) => a - b);
    const middle = gaps[Math.floor(gaps.length / 2)];
    const steady = gaps[gaps.length - 1] - gaps[0] <= Math.max(4, middle * 0.25);
    out.push({ gap: middle <= 2 ? 0 : steady ? middle : null, length: c.length });
  }
  return out;
}

/**
 * Makes a printed cut line the seam allowance of the stitching line inside it: each side gets the
 * gap measured to the cut line, rounded to 1/16 in (or 1 mm), and the cut line stays as printed
 * until the allowance is changed. With `setDefault`, the most common gap becomes the pattern's
 * seam allowance, so most sides don't need their own.
 */
export function adoptPrintedSeamAllowance(stitch: paper.Path, cut: paper.Path, setDefault: boolean): void {
  if (!paperScope) return;
  const unit = settings.seamAllowanceUnit === "cm" ? "cm" : "in";
  const pxPerUnit = parseDistanceToPixels(`1${unit}`, activeFabric());
  const step = unit === "cm" ? 10 : 16;
  const round = (px: number) => Math.round((px / pxPerUnit) * step) / step;
  const sides = measureSideGaps(stitch, cut).map((s) => ({ ...s, width: s.gap === null ? null : round(s.gap) }));

  // The width most of the outline has.
  const byWidth = new Map<number, number>();
  for (const s of sides) if (s.width) byWidth.set(s.width, (byWidth.get(s.width) ?? 0) + s.length);
  const common = [...byWidth].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (common === undefined) return;
  if (setDefault) settings.seamAllowanceDistance = String(common);
  const fallback = parseFloat(settings.seamAllowanceDistance) || common;

  const segmentOverrides: Record<number, number> = {};
  sides.forEach((s, i) => {
    const width = s.width ?? common;
    if (Math.abs(width - fallback) > 1e-6) segmentOverrides[i] = width;
  });

  const seamLinkId = "sa_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7);
  const group = getOrCreateGroupForPath(stitch);
  group.data = { ...group.data, madeBySplit: true };
  group.addChild(cut);
  stitch.data = { ...stitch.data, seamLinkId, segmentOverrides, seamAllowancePathId: cut.id, seamFromSplit: true };
  cut.data = { ...cut.data, isSeamAllowance: true, sourcePathId: stitch.id, seamLinkId, seamFromSplit: true };
}

/** Takes back `adoptPrintedSeamAllowance`: the two lines are plain lines again. */
export function forgetPrintedSeamAllowance(path: paper.Item): void {
  if (!path.data?.seamFromSplit) return;
  for (const key of ["seamFromSplit", "isSeamAllowance", "sourcePathId", "seamLinkId", "segmentOverrides", "seamAllowancePathId"]) {
    delete path.data[key];
  }
}
