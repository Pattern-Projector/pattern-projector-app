/** Notch: a press on one picks it; anywhere else places one on the nearest line when let go. */
import { lineWaitsForCleanUp } from "@/views/edit/clean-up-wait";
import * as Engine from "@/views/edit/engine";
import type { Drag, Press, ToolContext } from "../drag";
import { reach } from "../hit-test";

const isHelperItem = (item: paper.Item | null | undefined): boolean => {
  let curr: paper.Item | null | undefined = item;
  while (curr && curr.className !== "Layer") {
    if (curr.data?.isHelper || curr.data?.isHandle || Engine.isSetAside(curr)) return true;
    curr = curr.parent;
  }
  return false;
};

/** Notch: the nearest line to the pointer, and the place on it, if one's close enough. */
const findNotchSpot = (pt: paper.Point): { path: paper.Path; loc: paper.CurveLocation } | null => {
  if (!Engine.paperScope) return null;
  const s = Engine.settings;
  let closestPath: paper.Path | null = null;
  let closestLoc: paper.CurveLocation | null = null;
  let minDist = Infinity;

  // 1. Direct stroke hit with generous tolerance
  const strokeHit = Engine.paperScope.project.hitTest(pt, {
    stroke: true,
    tolerance: 40 / s.zoom,
    match: (hit: paper.HitResult) => {
      const item = hit.item;
      return item &&
        item.name !== 'fabricBoundary' &&
        !item.data?.isNotch &&
        !item.data?.isGrainline &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        !isHelperItem(item);
    }
  });

  if (strokeHit && strokeHit.item) {
    let item = strokeHit.item;
    if (item.data?.isSeamAllowance && item.className === 'Path') {
      item = Engine.resolveSeamSourcePath(item as paper.Path);
    }
    if (item.className === 'Path' && !item.data?.isSeamAllowance) {
      closestPath = item as paper.Path;
      const localPt = closestPath.parent ? closestPath.parent.globalToLocal(pt) : pt;
      closestLoc = closestPath.getNearestLocation(localPt);
      minDist = 0;
    }
  }

  // 2. Nearest path search with expanded 60px tolerance
  if (!closestPath || !closestLoc) {
    const paths = Engine.paperScope.project.getItems({
      match: (item: paper.Item) =>
        item.className === 'Path' &&
        item.name !== 'fabricBoundary' &&
        !item.data?.isNotch &&
        !isHelperItem(item) &&
        !item.data?.isGrainline &&
        !item.data?.isSeamAllowance &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine
    }) as paper.Path[];

    for (const p of paths) {
      const localCheckPt = p.parent ? p.parent.globalToLocal(pt) : pt;
      const loc = p.getNearestLocation(localCheckPt);
      if (loc) {
        const worldPt = p.localToGlobal(loc.point);
        const dist = worldPt.getDistance(pt);
        if (dist < minDist) {
          minDist = dist;
          closestPath = p;
          closestLoc = loc;
        }
      }
    }
  }

  if (closestPath && closestLoc && minDist < 60 / s.zoom) return { path: closestPath, loc: closestLoc };
  return null;
};

/** Notch: one or more notches at a place on a line, pointing in. */
const makeNotch = (path: paper.Path, loc: paper.CurveLocation): paper.Group => {
  const notchGroup = new Engine.paperScope!.Group();
  let inward = loc.normal.multiply(-1);
  if (path.closed) {
    const posIn = path.contains(loc.point.add(inward.multiply(4)));
    const negIn = path.contains(loc.point.add(inward.multiply(-4)));
    if (negIn && !posIn) {
      inward = inward.multiply(-1);
    } else if (!posIn && !negIn && path.length > 0) {
      const eps = Math.min(2, path.length / 4);
      const nearOffset = loc.offset + eps <= path.length ? loc.offset + eps : Math.max(0, loc.offset - eps);
      const nearPt = path.getPointAt(nearOffset);
      if (nearPt && !path.contains(nearPt.add(inward.multiply(4)))) {
        inward = inward.multiply(-1);
      }
    }
  }
  // With a seam allowance, the notch goes on the cut line.
  const cutLine = Engine.cutLineOf(path);
  const seat = cutLine
    ? Engine.seatNotch(cutLine, loc.point, loc.tangent, inward)
    : { at: loc.point, tangent: loc.tangent, inward };
  Engine.drawNotchMarks(notchGroup, seat.at, seat.tangent, seat.inward, Engine.settings.notchType);
  return notchGroup;
};

export function pressNotch(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Press {
  // A notch that's there already: pick it, so Delete can take it away.
  const notchHit = Engine.paperScope!.project.hitTest(pt, {
    fill: true,
    stroke: true,
    tolerance: reach(e, 12, 6),
    match: (hit: paper.HitResult) => !!Engine.notchOf(hit.item),
  });
  const pickedNotch = notchHit ? Engine.notchOf(notchHit.item) : null;
  Engine.paperScope!.project.deselectAll();
  Engine.setActiveNotch(pickedNotch);
  if (pickedNotch) {
    ctx.redraw();
    return null;
  }

  return placeNotch(ctx, e, pt);
}

/** Placed when it's let go, so the pointer can be moved along the line to find the spot. */
function placeNotch(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Drag {
  const { deps, magnifier } = ctx;
  /** Where it would go, shown while the pointer's down. */
  let notchPreview: paper.Group | null = null;

  /** Notch: shows where it would go, under the pointer. */
  const updateNotchPreview = (pt: paper.Point) => {
    notchPreview?.remove();
    notchPreview = null;
    const spot = findNotchSpot(pt);
    if (!spot) return;
    const { path } = spot;
    notchPreview = makeNotch(path, spot.loc);
    notchPreview.data = { ...notchPreview.data, isHelper: true };
    notchPreview.opacity = 0.6;
    const target = path.parent?.className === "CompoundPath" ? path.parent : path;
    notchPreview.insertAbove(target);
  };

  const clearNotchPreview = () => {
    notchPreview?.remove();
    notchPreview = null;
  };

  /** Notch: places it where the pointer's let go, and picks it. */
  const dropNotch = (pt: paper.Point) => {
    clearNotchPreview();
    const spot = findNotchSpot(pt);
    if (!spot || lineWaitsForCleanUp(spot.path)) return;
    Engine.pushHistory();
    const notchGroup = makeNotch(spot.path, spot.loc);
    Engine.getOrCreateGroupForPath(spot.path).addChild(notchGroup);
    // Picked, so it can be deleted or given more marks straight away.
    Engine.paperScope?.project.deselectAll();
    Engine.setActiveNotch(notchGroup);
    Engine.saveSettings();
  };

  const follow = (e: PointerEvent, pt: paper.Point) => {
    updateNotchPreview(pt);
    deps.renderDrawings();
    magnifier.updateMagnifier(e);
  };

  ctx.capture(e);
  follow(e, pt);

  return {
    immediate: true,
    move: follow,
    end: (_e, at) => {
      dropNotch(at);
      magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => {
      clearNotchPreview();
      deps.renderDrawings();
    },
  };
}
