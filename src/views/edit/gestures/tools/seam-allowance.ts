/** The seam allowance tool: a tap on a line adds one, or picks a side of the one it has. */
import { lineWaitsForCleanUp } from "@/views/edit/clean-up-wait";
import * as Engine from "@/views/edit/engine";
import type { ToolContext } from "../drag";

/** Picks the side of the piece a curve is on, to change its allowance on its own. */
function pickSide(ctx: ToolContext, path: paper.Path, curveIdx: number) {
  Engine.setActiveSeamAllowancePath(path, curveIdx);
  Engine.paperScope!.project.deselectAll();
  // A hidden line isn't picked: paper.js would still draw it.
  if (path.visible) {
    path.selected = true;
    for (const idx of Engine.getSeamSideCurveIndices(path, curveIdx)) {
      if (path.curves[idx]) {
        path.curves[idx].selected = true;
      }
    }
  }
  ctx.redraw();
}

export function pressSeamAllowance(ctx: ToolContext, pt: paper.Point) {
  const s = Engine.settings;
  if (!Engine.paperScope) return;
  // A side's letter picks the side, like pressing the side itself.
  const letter = Engine.paperScope.project.hitTest(pt, {
    fill: true,
    tolerance: 10 / s.zoom,
    match: (h: paper.HitResult) => h.item?.data?.seamSideCurve !== undefined,
  });
  const active = Engine.activeSeamAllowancePath;
  if (letter && active) {
    pickSide(ctx, active, letter.item.data.seamSideCurve);
    return;
  }
  let targetPath: paper.Path | null = null;
  let clickedCurveIdx: number = -1;

  const hit = Engine.paperScope.project.hitTest(pt, {
    stroke: true,
    fill: true,
    tolerance: 20 / s.zoom,
    match: (h: paper.HitResult) =>
      h.item &&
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
          i.name !== 'fabricBoundary' &&
          !i.data?.isGrainline &&
          !i.data?.isNotch &&
          !i.data?.isCenterLine &&
          !i.data?.isMirrorLine &&
          !i.data?.isHelper &&
          !Engine.isSetAside(i) &&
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
        item.name !== 'fabricBoundary' &&
        !item.data?.isGrainline &&
        !item.data?.isNotch &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        !item.data?.isHelper &&
        !Engine.isSetAside(item) &&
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

    if (lineWaitsForCleanUp(actualPath)) return;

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
      pickSide(ctx, actualPath, clickedCurveIdx);
    } else if (!actualPath.data?.isSeamAllowance) {
      // First click: apply seam allowance to the whole path
      Engine.pushHistory();
      const sa = Engine.applySeamAllowanceToPath(actualPath);
      if (sa) {
        // The line given allowance: the whole outline, if the line tapped was one part of it.
        const source = Engine.resolveSeamSourcePath(sa);
        Engine.setActiveSeamAllowancePath(source, -1);
        Engine.paperScope.project.deselectAll();
        source.selected = true;
        Engine.saveSettings();
        ctx.redraw();
      }
    }
  }
}
