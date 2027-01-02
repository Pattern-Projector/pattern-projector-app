/**
 * Points, and what Pen shares with it: dragging points and waypoints, and bending a line by
 * dragging it between its points.
 */
import { handleCleanUpTap } from "@/views/edit/clean-up-panel";
import { lineWaitsForCleanUp } from "@/views/edit/clean-up-wait";
import * as Engine from "@/views/edit/engine";
import type { BendHover } from "../bend-hover";
import type { Drag, Press, ToolContext } from "../drag";
import { bendableCurveAt, handleTolerance, lineTolerance, pathAt, waypointTolerance, type Bend } from "../hit-test";
import { panDrag } from "./pan";
import { boxDrag, lassoDrag } from "./selection-shape";

type ShownPoint = { segment: paper.Segment; path: paper.Path };

/** The point of the line whose points are shown, under pt, or null (any line's, with `anyPath`
 * and no line's shown). */
export function shownPointAt(pt: paper.Point, e: PointerEvent, anyPath = false): ShownPoint | null {
  const tolerance = handleTolerance(e);
  const hit = Engine.pathHandlesGroup?.hitTest(pt, {
    fill: true,
    stroke: true,
    tolerance,
    match: (h: paper.HitResult) => h.item?.data?.handleType === "vertex",
  });
  if (hit) return { segment: hit.item.data.segment, path: hit.item.data.path };
  const shown = Engine.selectedPathForHandles;
  const paths = shown
    ? [shown]
    : anyPath
      ? (Engine.paperScope?.project.layers ?? [])
          .filter((l) => l.name !== "Background" && Engine.isLayerVisible(l))
          .flatMap((l) => l.getItems({ match: (i: paper.Item) => i.className === "Path" && i.name !== "fabricBoundary" && !i.data?.isHelper && !Engine.isSetAside(i) && !Engine.isHeldLine(i) }) as paper.Path[])
      : [];
  for (const path of paths) {
    const segment = Engine.userSegments(path).find((seg) => pt.getDistance(path.localToGlobal(seg.point)) <= tolerance);
    if (segment) return { segment, path };
  }
  return null;
}

/** Drags the point pressed, and the others picked with it. Its step's already in the history. */
function pointDrag(ctx: ToolContext, hit: ShownPoint, pressed: paper.Point): Drag {
  /** The line's waypoints, kept where they are. */
  const heldWaypoints = Engine.holdWaypoints(hit.path);
  const startPoints = Engine.getSelectedSegmentsForHandles().map((seg) => ({ seg, origPoint: seg.point.clone() }));
  return {
    move: (e, pt) => {
      /** How the waypoints picked move, when the points do as a group. */
      let shift: ((p: paper.Point) => paper.Point) | undefined;
      if (startPoints.length > 0) {
        const delta = pt.subtract(pressed);
        const users = Engine.userSegments(hit.path);
        if (startPoints.length === 1 && users.length === 2 && !hit.path.closed) {
          const other = users[0] === hit.segment ? users[1] : users[0];
          hit.segment.point = Engine.snapTracePoint(
            other.point,
            startPoints[0].origPoint.add(delta),
            e.shiftKey || Engine.isSnapAngle(),
            Engine.settings.zoom,
          ).point;
        } else {
          for (const item of startPoints) {
            item.seg.point = item.origPoint.add(delta);
          }
          shift = (p) => p.add(delta);
        }
      } else {
        hit.segment.point = pt;
      }
      heldWaypoints.refit(shift);
      Engine.updatePathHandles(hit.path);
      ctx.deps.renderDrawings();
      // The loupe shows where the point's going.
      ctx.magnifier.updateMagnifier(e);
    },
    end: (e, _pt, wasTap) => {
      if (Engine.getSelectedSegmentsForHandles().length === 1) ctx.showNudge(e);
      // An end of an open line let go on its other end: the ends are joined.
      const { path, segment } = hit;
      const other = segment === path.firstSegment ? path.lastSegment : segment === path.lastSegment ? path.firstSegment : null;
      if (!path.closed && other && other !== segment && !wasTap && segment.point.getDistance(other.point) <= lineTolerance(e)) {
        segment.point = other.point.clone();
        heldWaypoints.refit();
        Engine.closeLine(path, false);
      } else if (!wasTap && other) {
        // Let go on another line's end: they're one line.
        const end = Engine.endToJoin(segment, lineTolerance(e));
        if (end) {
          segment.point = path.globalToLocal(end.path.localToGlobal(end.point));
          heldWaypoints.refit();
          Engine.joinToEnd(segment, end);
        }
      }
      ctx.magnifier.hideMagnifier();
      Engine.saveSettings();
      if (path.isInserted()) Engine.updatePathHandles(path);
      ctx.redraw();
    },
    cancel: () => {
      Engine.saveSettings();
      ctx.redraw();
    },
  };
}

interface DraggedWaypoint {
  path: paper.Path;
  curve: number;
  /** Null until it's added, which is once it's dragged. */
  ref: Engine.WaypointRef | null;
  /** Where the line was grabbed to add it. */
  grabbed?: paper.Point;
  /** A faint one (a curved line with none yet): made real once it's dragged. */
  seed?: boolean;
}

/**
 * The waypoint follows the pointer, and the line bends through it. Let go, it's picked, with the
 * arrows round a loupe on it on a touch screen.
 */
function waypointDrag(ctx: ToolContext, hover: BendHover, waypoint: DraggedWaypoint): Drag {
  /** Its step's in the history already. */
  let recorded = false;
  return {
    move: (e, pt) => {
      const local = waypoint.path.globalToLocal(pt);
      if (waypoint.ref) {
        if (!recorded) Engine.pushHistory();
        if (waypoint.seed) {
          Engine.seedWaypoints(waypoint.path, waypoint.curve);
          waypoint.seed = false;
          Engine.setSelectedWaypoint(waypoint.ref);
        }
        waypoint.ref = Engine.moveWaypoint(waypoint.ref, local);
      } else {
        Engine.pushHistory();
        waypoint.ref = Engine.addWaypoint(waypoint.path, waypoint.curve, local, waypoint.grabbed);
        Engine.setSelectedWaypoint(waypoint.ref);
      }
      recorded = true;
      Engine.updatePathHandles(waypoint.path);
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.renderDrawings();
    },
    end: (e) => {
      const { path, ref, seed } = waypoint;
      ctx.magnifier.hideMagnifier();
      hover.clear();
      // (A faint one that wasn't dragged is still just faint.)
      if (ref && !seed) {
        Engine.setSelectedWaypoint(ref);
        Engine.saveSettings();
        ctx.showNudge(e);
      }
      Engine.updatePathHandles(path);
      ctx.redraw();
    },
    cancel: () => Engine.saveSettings(),
  };
}

/** A press on a line between its points: a drag bends it through a new waypoint. A tap does `onTap`. */
export function bendDrag(ctx: ToolContext, hover: BendHover, bend: Bend, grabbed: paper.Point, onTap: (e: PointerEvent) => void): Drag {
  const { path, curve } = bend;
  let bending: Drag | null = null;
  return {
    move: (e, pt) => {
      if (!bending) {
        Engine.updatePathHandles(path);
        bending = waypointDrag(ctx, hover, { path, curve: path.curves.indexOf(curve), ref: null, grabbed: path.globalToLocal(grabbed) });
      }
      bending.move(e, pt);
    },
    end: (e, pt, wasTap) => {
      if (bending) bending.end(e, pt, wasTap);
      else onTap(e);
    },
    cancel: () => bending?.cancel(),
  };
}

/**
 * Lines, in every mode: a press on a waypoint of the line whose points are shown picks it (and
 * a drag moves it); on one of its points, picks the point (Shift: adds it) and a drag moves it.
 * `anyPath`: with no line's points shown, any line's point (Points). Returns undefined if the
 * press isn't on one, and otherwise the drag it started, if any.
 */
export function grabShownPoint(ctx: ToolContext, hover: BendHover, e: PointerEvent, pt: paper.Point, anyPath: boolean, isDoubleTap: boolean): Press | undefined {
  const { deps } = ctx;
  // A waypoint near the press is grabbed, unless one of the line's points is nearer: a drag near
  // a waypoint moves it, rather than adding another just beside it.
  const hit = shownPointAt(pt, e, anyPath);
  // The faint ones on a curved line keep a small reach, so a double-click on the line still adds a point.
  const inReach = Engine.waypointAt(pt, waypointTolerance(e));
  const near = inReach?.ghost ? Engine.waypointAt(pt, lineTolerance(e) / 2) : inReach;
  const pointNearer = !!hit && !!near && pt.getDistance(hit.path.localToGlobal(hit.segment.point)) <= pt.getDistance(near.at);
  const waypoint = near && !pointNearer ? { path: near.path, curve: near.curve, index: near.index, ghost: near.ghost } : null;
  // A double-click on a waypoint makes it a point.
  if (isDoubleTap && waypoint && !waypoint.ghost && Engine.makePointOfWaypoint(waypoint)) {
    ctx.redraw();
    return null;
  }
  const additive = e.shiftKey || Engine.isSelectMore();
  if (waypoint && !waypoint.ghost && additive && waypoint.path === Engine.selectedPathForHandles) {
    // Shift or Select more: picks it too, or lets go of it, with the points and waypoints picked.
    Engine.toggleSelectedWaypoint(waypoint);
    Engine.updatePathHandles(waypoint.path);
    deps.refreshUI?.();
    ctx.redraw();
    return null;
  }
  if (waypoint) {
    // A faint one (a curved line with none yet): made real once it's dragged.
    Engine.setSelectedWaypoint(waypoint.ghost ? null : waypoint);
    Engine.clearSelectedSegmentsForHandles();
    const ref = { path: waypoint.path, curve: waypoint.curve, index: waypoint.index };
    deps.penNudge?.hide();
    ctx.capture(e);
    Engine.updatePathHandles(waypoint.path);
    ctx.magnifier.updateMagnifier(e);
    ctx.redraw();
    return waypointDrag(ctx, hover, { path: waypoint.path, curve: waypoint.curve, ref, seed: !!waypoint.ghost });
  }

  if (!hit) return undefined;
  const current = Engine.getSelectedSegmentsForHandles();
  // The waypoints picked stay picked when the point's added to them, or is one of them.
  if (!(e.shiftKey || Engine.isSelectMore() || (current.includes(hit.segment) && hit.path === Engine.selectedPathForHandles))) {
    Engine.setSelectedWaypoint(null);
  }
  if (e.shiftKey || Engine.isSelectMore()) {
    const next = current.includes(hit.segment) ? current.filter((s) => s !== hit.segment) : [...current, hit.segment];
    Engine.setSelectedSegmentsForHandles(next);
    if (next.length === 0 && Engine.getSelectedWaypoints().length === 0) Engine.setSelectMore(false);
  } else if (!current.includes(hit.segment) || hit.path !== Engine.selectedPathForHandles) {
    Engine.setSelectedSegmentsForHandles([hit.segment]);
  }
  Engine.updatePathHandles(hit.path);
  deps.refreshUI?.();
  Engine.pushHistory();
  return pointDrag(ctx, hit, pt);
}

/** A double-click on a line adds a point there: true if it did. */
export function addPointOnDoubleClick(ctx: ToolContext, e: PointerEvent, pt: paper.Point): boolean {
  if (!Engine.paperScope) return false;
  const path = pathAt(pt, lineTolerance(e));
  if (path) {
    if (lineWaitsForCleanUp(path)) return true;
    Engine.paperScope.project.deselectAll();
    Engine.setSelectedWaypoint(null);
    if (Engine.addPointAt(path, pt)) {
      ctx.redraw();
      return true;
    }
  }
  return false;
}

/** A line picked with a tap: its points are shown, none of them picked. */
export function showPointsOf(ctx: ToolContext, path: paper.Path) {
  Engine.paperScope?.project.deselectAll();
  path.layer?.activate();
  if (path.layer) Engine.settings.activeLayerName = path.layer.name;
  path.selected = false;
  Engine.setSelectedWaypoint(null);
  Engine.clearSelectedSegmentsForHandles();
  Engine.updatePathHandles(path);
  ctx.redraw();
}

export function pressPoints(ctx: ToolContext, hover: BendHover, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press {
  const s = Engine.settings;
  if (!Engine.paperScope) return null;
  const isDoubleTap = isSecondTap();
  if (isDoubleTap && !shownPointAt(pt, e, true) && addPointOnDoubleClick(ctx, e, pt)) return null;
  const grabbed = grabShownPoint(ctx, hover, e, pt, true, isDoubleTap);
  if (grabbed !== undefined) return grabbed;
  const boxOrLasso = s.nodeSelectTool === "lasso" || s.nodeSelectTool === "rect";
  const bend = bendableCurveAt(pt, lineTolerance(e));
  const shown = Engine.selectedPathForHandles;
  if (bend && (!boxOrLasso || bend.path === shown)) {
    return bendDrag(ctx, hover, bend, pt, () => {
      // With the lasso or rectangle, it's the line shown already.
      if (!boxOrLasso) {
        // Another size's new line can be nearer than the one being edited.
        const edited = Engine.editedOutline();
        if (edited) handleCleanUpTap(pt, lineTolerance(e));
        if (edited?.id === Engine.editedOutline()?.id) showPointsOf(ctx, bend.path);
        else ctx.redraw();
      }
      ctx.magnifier.hideMagnifier();
    });
  }
  if (s.nodeSelectTool === "lasso") return lassoDrag(ctx, e, pt);
  if (s.nodeSelectTool === "rect") return boxDrag(ctx, e, pt);
  return panDrag(ctx, e, () => {
    // A clean-up's line: the points picked are let go of first, then the line, or for another one.
    if (Engine.editedOutline() && Engine.selectedNodeCount() === 0) {
      handleCleanUpTap(pt, lineTolerance(e));
      ctx.redraw();
      return;
    }
    lineWaitsForCleanUp(pathAt(pt, lineTolerance(e)));
    Engine.setSelectedWaypoint(null);
    Engine.clearSelectedSegmentsForHandles();
    Engine.setSelectMore(false);
    Engine.clearPathHandles();
    Engine.paperScope?.project.deselectAll();
    ctx.redraw();
  });
}
