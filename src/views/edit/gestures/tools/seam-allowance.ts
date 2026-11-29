/** The seam allowance tool: a tap on a line adds one, or picks a side of the one it has. */
import * as Engine from "@/views/edit/engine";
import type { ToolContext } from "../drag";

export function pressSeamAllowance(ctx: ToolContext, pt: paper.Point) {
  const { deps } = ctx;
  const s = Engine.settings;
  if (!Engine.paperScope) return;
  let targetPath: paper.Path | null = null;
  let clickedCurveIdx: number = -1;

  const hit = Engine.paperScope.project.hitTest(pt, {
    stroke: true,
    fill: true,
    tolerance: 20 / s.zoom,
    match: (h: paper.HitResult) =>
      h.item &&
      !Engine.isLayerLocked(h.item.layer) &&
      h.item.name !== 'fabricBoundary' &&
      !h.item.data?.isGrainline &&
      !h.item.data?.isNotch &&
      !h.item.data?.isHelper
  });
  if (hit && hit.item) {
    let item = hit.item;
    // If clicked the center/mirror line, redirect to the actual pattern piece
    if (item.data?.isCenterLine || item.data?.isMirrorLine) {
      const targetLayer = item.layer || Engine.getActiveLayer();
      const piece = targetLayer?.getItems({
        match: (i: paper.Item) =>
          (i.className === 'Path' || i.className === 'CompoundPath') &&
          !Engine.isLayerLocked(i.layer) &&
          i.name !== 'fabricBoundary' &&
          !i.data?.isGrainline &&
          !i.data?.isNotch &&
          !i.data?.isCenterLine &&
          !i.data?.isMirrorLine &&
          !i.data?.isHelper &&
          !i.data?.isSeamAllowance
      })[0];
      if (piece) {
        item = piece;
      }
    }
    if (item.className === 'Path' && !item.data?.isCenterLine && !item.data?.isMirrorLine) {
      targetPath = item as paper.Path;
    } else if (item.className === 'CompoundPath' && (item as paper.CompoundPath).children.length > 0) {
      targetPath = (item as paper.CompoundPath).children[0] as paper.Path;
    }
    if (hit.location) {
      clickedCurveIdx = hit.location.index;
    }
  }

  if (!targetPath) {
    const paths = Engine.paperScope.project.getItems({
      match: (item: paper.Item) =>
        item.className === 'Path' &&
        item.layer?.visible !== false &&
        !Engine.isLayerLocked(item.layer) &&
        item.name !== 'fabricBoundary' &&
        !item.data?.isGrainline &&
        !item.data?.isNotch &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        !item.data?.isHelper &&
        !item.data?.isSeamAllowance
    }) as paper.Path[];
    let minDist = Infinity;
    for (const p of paths) {
      const localCheckPt = p.parent ? p.parent.globalToLocal(pt) : pt;
      const loc = p.getNearestLocation(localCheckPt);
      if (loc) {
        const worldPt = p.localToGlobal(loc.point);
        const d = worldPt.getDistance(pt);
        if (d < minDist) {
          minDist = d;
          targetPath = p;
          clickedCurveIdx = loc.index;
        }
      }
    }
    if (minDist > 150 / s.zoom) {
      targetPath = null;
      clickedCurveIdx = -1;
    }
  }

  if (targetPath && targetPath.layer && targetPath.layer.name !== 'Background') {
    targetPath.layer.activate();
    s.activeLayerName = targetPath.layer.name;
  }

  if (targetPath) {
    // If user clicked an existing seam allowance path, get its source path
    let actualPath = targetPath;
    if (targetPath.data?.isSeamAllowance) {
      actualPath = Engine.resolveSeamSourcePath(targetPath);
    }

    // Recompute clickedCurveIdx on actualPath using nearest location to click point
    const localPt = actualPath.parent ? actualPath.parent.globalToLocal(pt) : pt;
    const nearestLoc = actualPath.getNearestLocation(localPt);
    if (nearestLoc) {
      clickedCurveIdx = nearestLoc.index;
    }

    const hasSiblingSA = actualPath.parent && actualPath.parent.className === 'Group' &&
      actualPath.parent.children.some(c => !!c.data?.isSeamAllowance);
    const hasExistingSA = !!(
      actualPath.data?.seamAllowancePathId ||
      actualPath.data?.seamLinkId ||
      actualPath.data?.segmentOverrides ||
      hasSiblingSA
    );

    if (hasExistingSA && !actualPath.data?.isSeamAllowance) {
      // Already has a seam allowance: clicking a segment selects its logical side for editing
      Engine.setActiveSeamAllowancePath(actualPath, clickedCurveIdx);
      Engine.paperScope.project.deselectAll();
      actualPath.selected = true;
      for (const idx of Engine.getSeamSideCurveIndices(actualPath, clickedCurveIdx)) {
        if (actualPath.curves[idx]) {
          actualPath.curves[idx].selected = true;
        }
      }
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    } else if (!actualPath.data?.isSeamAllowance) {
      // First click: apply seam allowance to the whole path
      Engine.pushHistory();
      const sa = Engine.applySeamAllowanceToPath(actualPath);
      if (sa) {
        Engine.setActiveSeamAllowancePath(actualPath, -1);
        Engine.paperScope.project.deselectAll();
        actualPath.selected = true;
        Engine.saveSettings();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }
  }
}
