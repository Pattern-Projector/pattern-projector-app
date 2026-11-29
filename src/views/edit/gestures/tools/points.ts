/**
 * Points, and what Pen shares with it: dragging points and waypoints, and bending a line by
 * dragging it between its points.
 */
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import type { BendHover } from "../bend-hover";
import type { Drag, Press, ToolContext } from "../drag";
import { bendableCurveAt, lineTolerance, pathAt, type Bend } from "../hit-test";
import { panDrag } from "./pan";
import { boxDrag, lassoDrag } from "./selection-shape";

type ShownPoint = { segment: paper.Segment; path: paper.Path };

/** The point of the line whose points are shown, under pt, or null (any line's, with `anyPath`
 * and no line's shown). */
export function shownPointAt(pt: paper.Point, e: PointerEvent, anyPath = false): ShownPoint | null {
  const tolerance = (e.pointerType === "touch" ? 22 : 14) / Engine.settings.zoom;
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
          .filter((l) => l.name !== "Background" && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l))
          .flatMap((l) => l.getItems({ match: (i: paper.Item) => i.className === "Path" && i.name !== "fabricBoundary" && !i.data?.isHelper }) as paper.Path[])
      : [];
  for (const path of paths) {
    const segment = path.segments.find((seg) => pt.getDistance(path.localToGlobal(seg.point)) <= tolerance);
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
      if (startPoints.length > 0) {
        const delta = pt.subtract(pressed);
        if (startPoints.length === 1 && hit.path.segments.length === 2 && !hit.path.closed) {
          const other = hit.path.segments[0] === hit.segment ? hit.path.segments[1] : hit.path.segments[0];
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
        }
      } else {
        hit.segment.point = pt;
      }
      heldWaypoints.refit();
      Engine.updatePathHandles(hit.path);
      ctx.deps.renderDrawings();
      // The loupe shows where the point's going.
      ctx.magnifier.updateMagnifier(e);
    },
    end: (e, _pt, wasTap) => {
      // On a touch screen, arrows round a loupe on the point picked move it a pixel at a time.
      if (e.pointerType !== "mouse" && Engine.getSelectedSegmentsForHandles().length === 1) ctx.deps.penNudge?.show();
      // An end of an open line let go on its other end: the ends are joined.
      const { path, segment } = hit;
      const other = segment === path.firstSegment ? path.lastSegment : segment === path.lastSegment ? path.firstSegment : null;
      if (!path.closed && other && other !== segment && !wasTap && segment.point.getDistance(other.point) <= lineTolerance(e)) {
        segment.point = other.point.clone();
        heldWaypoints.refit();
        Engine.closeLine(path, false);
      }
      ctx.magnifier.hideMagnifier();
      Engine.saveSettings();
      if (path.isInserted()) Engine.updatePathHandles(path);
      ctx.deps.renderDrawings();
      if (ctx.deps.refreshUI) ctx.deps.refreshUI();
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
        if (!recorded) Engine.pushHistory(t("Edit.historyMovedWaypoint"));
        if (waypoint.seed) {
          Engine.seedWaypoints(waypoint.path, waypoint.curve);
          waypoint.seed = false;
          Engine.setSelectedWaypoint(waypoint.ref);
        }
        Engine.moveWaypoint(waypoint.ref, local);
      } else {
        Engine.pushHistory(t("Edit.historyAddedWaypoint"));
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
        if (e.pointerType !== "mouse") ctx.deps.penNudge?.show();
      }
      Engine.updatePathHandles(path);
      ctx.deps.renderDrawings();
      if (ctx.deps.refreshUI) ctx.deps.refreshUI();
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
  // A double-click on a waypoint makes it a point, if it's close enough to it.
  const near = Engine.waypointAt(pt, lineTolerance(e));
  if (isDoubleTap && near && !near.ghost && !Engine.isLayerLocked(near.path.layer) && Engine.makePointOfWaypoint(near)) {
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
    return null;
  }
  const waypoint = Engine.waypointAt(pt, lineTolerance(e) / 2);
  if (waypoint) {
    // A faint one (a curved line with none yet): made real once it's dragged.
    Engine.setSelectedWaypoint(waypoint.ghost ? null : waypoint);
    Engine.clearSelectedSegmentsForHandles();
    const ref = { path: waypoint.path, curve: waypoint.curve, index: waypoint.index };
    deps.penNudge?.hide();
    ctx.capture(e);
    Engine.updatePathHandles(waypoint.path);
    ctx.magnifier.updateMagnifier(e);
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
    return waypointDrag(ctx, hover, { path: waypoint.path, curve: waypoint.curve, ref, seed: !!waypoint.ghost });
  }

  const hit = shownPointAt(pt, e, anyPath);
  if (!hit) return undefined;
  if (Engine.isLayerLocked(hit.path.layer)) return null;
  Engine.setSelectedWaypoint(null);
  const current = Engine.getSelectedSegmentsForHandles();
  if (e.shiftKey || Engine.isSelectMore()) {
    const next = current.includes(hit.segment) ? current.filter((s) => s !== hit.segment) : [...current, hit.segment];
    Engine.setSelectedSegmentsForHandles(next);
    if (next.length === 0) Engine.setSelectMore(false);
  } else if (!current.includes(hit.segment) || hit.path !== Engine.selectedPathForHandles) {
    Engine.setSelectedSegmentsForHandles([hit.segment]);
  }
  Engine.updatePathHandles(hit.path);
  if (deps.refreshUI) deps.refreshUI();
  Engine.pushHistory(t("Edit.historyMovedPoints"));
  return pointDrag(ctx, hit, pt);
}

/** A double-click on a line adds a point there: true if it did. */
export function addPointOnDoubleClick(ctx: ToolContext, e: PointerEvent, pt: paper.Point): boolean {
  const { deps } = ctx;
  if (!Engine.paperScope) return false;
  const path = pathAt(pt, lineTolerance(e));
  if (path && !Engine.isLayerLocked(path.layer)) {
    Engine.paperScope.project.deselectAll();
    Engine.setSelectedWaypoint(null);
    if (Engine.addPointAt(path, pt)) {
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return true;
    }
  }
  return false;
}

/** A line picked with a tap: its points are shown, none of them picked. */
export function showPointsOf(ctx: ToolContext, path: paper.Path) {
  const { deps } = ctx;
  Engine.paperScope?.project.deselectAll();
  path.layer?.activate();
  if (path.layer) Engine.settings.activeLayerName = path.layer.name;
  path.selected = false;
  Engine.setSelectedWaypoint(null);
  Engine.clearSelectedSegmentsForHandles();
  Engine.updatePathHandles(path);
  deps.renderDrawings();
  if (deps.refreshUI) deps.refreshUI();
}

export function pressPoints(ctx: ToolContext, hover: BendHover, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press {
  const { deps } = ctx;
  const s = Engine.settings;
  if (!Engine.paperScope) return null;
  if (Engine.isLayerLocked(Engine.getActiveLayer())) return panDrag(ctx, e);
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
      if (!boxOrLasso) showPointsOf(ctx, bend.path);
      ctx.magnifier.hideMagnifier();
    });
  }
  if (s.nodeSelectTool === "lasso") return lassoDrag(ctx, e, pt);
  if (s.nodeSelectTool === "rect") return boxDrag(ctx, e, pt);
  return panDrag(ctx, e, () => {
    Engine.setSelectedWaypoint(null);
    Engine.clearSelectedSegmentsForHandles();
    Engine.setSelectMore(false);
    Engine.clearPathHandles();
    Engine.paperScope?.project.deselectAll();
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
  });
}
