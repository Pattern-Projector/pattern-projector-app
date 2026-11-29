/** The Pen: a tap places a point, with a dashed line to the pointer showing where the next goes. */
import * as Engine from "@/views/edit/engine";
import { inkKey, styleGuideLine } from "../../engine/ink";
import { editTextOnPattern } from "../../text-editor";
import { getCutLabel, isTracedPiece, openCuttingAt, setCuttingFromTyped, syncCutLabels } from "../../cutting";
import type { BendHover } from "../bend-hover";
import type { Drag, Press, ToolContext } from "../drag";
import { bendableCurveAt, lineTolerance } from "../hit-test";
import { putOnTop } from "../on-top";
import { panDrag } from "./pan";
import { addPointOnDoubleClick, bendDrag, grabShownPoint, showPointsOf, shownPointAt } from "./points";

export function createPen(ctx: ToolContext, hover: BendHover) {
  const { deps } = ctx;
  let tracePreviewLine: paper.Path.Line | null = null;
  /** The ring round the first point when a select there would close the shape. */
  let closeRing: paper.Path | null = null;

  /** The dashed line to the pointer, ending on the first point (with a ring) when a select
   * would close the shape; on the last point (with a ring, and no line) when it would finish it. */
  const updateTracePreview = (pt: paper.Point, snapEnabled = false): boolean => {
    const path = Engine.activeTracePath;
    const hadRing = !!closeRing;
    closeRing?.remove();
    closeRing = null;
    if (!path || !path.lastSegment || !Engine.paperScope) {
      tracePreviewLine?.remove();
      tracePreviewLine = null;
      if (hadRing) ctx.cursor.restoreCursor();
      return false;
    }
    const scope = Engine.paperScope;
    const first = path.firstSegment.point;
    const closes = canCloseTrace(pt);
    const finishes = !closes && canFinishTrace(pt);
    const snap = !closes && !finishes
      ? Engine.snapTracePoint(path.lastSegment.point, pt, snapEnabled, Engine.settings.zoom)
      : { point: pt, snapped: false };
    const end = closes ? first : finishes ? path.lastSegment.point : snap.point;
    if (!tracePreviewLine || !tracePreviewLine.parent) {
      tracePreviewLine = styleGuideLine(new scope.Path.Line(path.lastSegment.point, end), {
        dashed: !snap.snapped,
        width: snap.snapped ? 2 : 1.5,
      });
      tracePreviewLine.data = { isHelper: true, isTracePreview: true };
      putOnTop(tracePreviewLine);
    } else {
      tracePreviewLine.firstSegment.point = path.lastSegment.point;
      tracePreviewLine.lastSegment.point = end;
      styleGuideLine(tracePreviewLine, {
        dashed: !snap.snapped,
        width: snap.snapped ? 2 : 1.5,
      });
    }
    if (closes || finishes) {
      // A ring round the point that closes or finishes it, as the project view's pen shows.
      closeRing = new scope.Path.Circle(closes ? first : path.lastSegment.point, 9 / Engine.settings.zoom);
      closeRing.strokeColor = inkKey();
      closeRing.fillColor = inkKey(0.15);
      closeRing.strokeWidth = 2;
      closeRing.strokeScaling = false;
      closeRing.data = { isHelper: true, isTracePreview: true };
      putOnTop(closeRing);
    }
    if (closes || finishes) {
      ctx.wrapper.style.cursor = "pointer";
      if (ctx.deps.canvas) ctx.deps.canvas.style.cursor = "pointer";
    } else if (hadRing) {
      ctx.cursor.restoreCursor();
    }
    return true;
  };

  /** Pen: whether a select at pt would close the shape (on the first point, with at least three). */
  const canCloseTrace = (pt: paper.Point): boolean => {
    const path = Engine.activeTracePath;
    return !!path && path.segments.length > 2 && pt.getDistance(path.firstSegment.point) < 20 / Engine.settings.zoom;
  };

  /** Pen: whether a select at pt would finish the line there (on the last point, with at least two). */
  const canFinishTrace = (pt: paper.Point): boolean => {
    const path = Engine.activeTracePath;
    return !!path && path.segments.length > 1 && pt.getDistance(path.lastSegment.point) < 20 / Engine.settings.zoom;
  };

  const textDeps = {
    renderDrawings: deps.renderDrawings,
    updateTransform: deps.updateTransform,
    onDone: () => deps.refreshUI?.(),
  };
  const redraw = { refresh: () => deps.refreshUI?.(), refreshCanvas: deps.renderDrawings };
  /** Writing a piece's name on it. On a traced piece, Enter or Tab goes on to how it's cut. */
  const editPieceName = (label: paper.PointText) => {
    const piece = label.layer;
    editTextOnPattern(label, ctx.wrapper, textDeps, piece && isTracedPiece(piece) ? { onNext: () => editCutLine(piece) } : {});
  };
  /** Typing how a traced piece is cut, on its cut line ("2 on fold"). */
  const editCutLine = (piece: paper.Layer) => {
    syncCutLabels();
    const cut = getCutLabel(piece);
    if (cut) editTextOnPattern(cut, ctx.wrapper, textDeps, { commit: (typed) => setCuttingFromTyped(piece, typed, redraw) });
  };

  /** Drops a point, starting a line, closing the shape on its first point, or finishing the
   * line on its last. */
  const dropTracePoint = (pt: paper.Point, e: PointerEvent) => {
    const s = Engine.settings;
    if (!Engine.paperScope) return;
    if (!Engine.activeTracePath) {
      Engine.pushHistory();
      // The last line's points give way to the new one's.
      Engine.clearPathHandles();
      const newPath = new Engine.paperScope.Path();
      newPath.strokeColor = new Engine.paperScope.Color(Engine.EDIT_ANNOTATION_COLOR);
      newPath.strokeScaling = false;
      Engine.markDrawnLine(newPath);
      newPath.add(pt);
      Engine.setActiveTracePath(newPath);
      s.currentTracePoints = [{ x: pt.x, y: pt.y }];
      Engine.updateTraceNodeMarkers();
    } else {
      // On the first point, the shape's closed; on the last, the line's finished there.
      const closes = canCloseTrace(pt);
      if (closes || canFinishTrace(pt)) {
        if (closes) Engine.activeTracePath.closed = true;
        const finished = Engine.finishActiveTrace();
        Engine.clearTraceNodeMarkers();
        updateTracePreview(pt);
        if (finished) {
          if (closes) {
            const prevLayer = finished.layer;
            const pieceName = Engine.nextPieceName();
            const pieceLayer = new Engine.paperScope.Layer({ name: pieceName });
            // Traced: its label says how to cut it too.
            pieceLayer.data = { ...pieceLayer.data, traced: true };
            pieceLayer.addChild(finished);
            if (
              prevLayer &&
              prevLayer !== pieceLayer &&
              prevLayer.name !== "Background" &&
              prevLayer.children.filter((c) => !c.data?.isHelper && c.name !== "fabricBoundary").length === 0
            ) {
              prevLayer.remove();
            }
            pieceLayer.activate();
            s.activeLayerName = pieceName;
            const label = Engine.ensurePieceLabel(pieceLayer, finished.bounds.center);
            Engine.updatePathHandles(finished);
            Engine.saveSettings();
            syncCutLabels();
            if (e.pointerType === "mouse" && label) editPieceName(label);
          } else {
            Engine.updatePathHandles(finished);
          }
        }
        ctx.magnifier.hideMagnifier();
      } else {
        const prev = Engine.activeTracePath.lastSegment?.point;
        const nextPt = prev ? Engine.snapTracePoint(prev, pt, e.shiftKey || Engine.isSnapAngle(), s.zoom).point : pt;
        Engine.activeTracePath.add(nextPt);
        s.currentTracePoints.push({ x: nextPt.x, y: nextPt.y });
        Engine.updateTraceNodeMarkers();
        // (The whole line is one step in the history, recorded when it's finished.)
      }
    }
    deps.renderDrawings();
    ctx.magnifier.updateMagnifier(e);
    if (deps.refreshUI) deps.refreshUI();
  };

  /** Takes away the dashed line to the pointer. */
  const clearPreview = () => {
    tracePreviewLine?.remove();
    tracePreviewLine = null;
  };

  /** Moves the loupe and the dashed line with the pointer. */
  const follow = (e: PointerEvent, pt: paper.Point) => {
    ctx.magnifier.updateMagnifier(e);
    if (updateTracePreview(pt, e.shiftKey || Engine.isSnapAngle())) deps.renderDrawings();
  };

  /** Places a point, with arrows round a loupe on a touch screen to move it a pixel at a time. */
  const placePoint = (pt: paper.Point, e: PointerEvent) => {
    dropTracePoint(pt, e);
    if (e.pointerType !== "mouse" && Engine.activeTracePath) {
      ctx.magnifier.hideMagnifier();
      deps.penNudge?.show();
    }
  };

  /** The point goes where the pointer's let go, so a finger can slide to the right spot watching the loupe. */
  const placeDrag = (e: PointerEvent, pt: paper.Point): Drag => {
    ctx.capture(e);
    follow(e, pt);
    return {
      move: follow,
      end: (up, at) => placePoint(at, up),
      cancel: () => {},
    };
  };

  const press = (e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press => {
    const s = Engine.settings;
    if (!Engine.paperScope) return null;
    if (Engine.isLayerLocked(Engine.getActiveLayer())) return panDrag(ctx, e);
    const isDoubleTap = isSecondTap();
    if (isDoubleTap && !shownPointAt(pt, e)) {
      // A double-click on a selected/active line adds a point there.
      // If the first click just started a 1-point trace on that spot, discard it first.
      const justStartedAtSpot =
        Engine.activeTracePath &&
        Engine.activeTracePath.segments.length === 1 &&
        pt.getDistance(Engine.activeTracePath.firstSegment.point) < 20 / Engine.settings.zoom;
      if (!Engine.activeTracePath || justStartedAtSpot) {
        if (justStartedAtSpot && Engine.activeTracePath) {
          Engine.activeTracePath.remove();
          Engine.setActiveTracePath(null);
          s.currentTracePoints = [];
          Engine.clearTraceNodeMarkers();
          Engine.paperScope?.project.getItems({ match: (i: paper.Item) => !!i.data?.isTracePreview }).forEach((i) => i.remove());
          ctx.magnifier.hideMagnifier();
        }
        if (addPointOnDoubleClick(ctx, e, pt)) return null;
      }
    }
    // Not drawing a line: the points and waypoints of the line shown can be moved.
    if (!Engine.activeTracePath) {
      const grabbed = grabShownPoint(ctx, hover, e, pt, false, isDoubleTap);
      if (grabbed !== undefined) return grabbed;
    }
    // Tapping a piece label renames it (and its piece) without starting a line. Tapping a traced
    // piece's cut line changes how it's cut: typed with a mouse; on touch, it opens under the
    // piece's row in the drawer.
    if (!Engine.activeTracePath) {
      const hitLabel = Engine.paperScope.project.hitTest(pt, {
        fill: true,
        tolerance: 12 / s.zoom,
        match: (h: paper.HitResult) =>
          h.item?.className === "PointText" && !!(h.item?.data?.isPieceLabel || h.item?.data?.isCutLabel) && !Engine.isLayerLocked(h.item?.layer),
      });
      if (hitLabel?.item) {
        const label = hitLabel.item as paper.PointText;
        const mouse = e.pointerType === "mouse";
        return panDrag(ctx, e, () => {
          if (!label.data?.isCutLabel) editPieceName(label);
          else if (mouse) editCutLine(label.layer);
          else openCuttingAt(label.layer.name);
        });
      }
    }
    // On a line, between lines: a drag bends it. A tap shows its points, if it isn't the line
    // shown, and starts a line there if it is.
    const bend = Engine.activeTracePath ? null : bendableCurveAt(pt, lineTolerance(e));
    if (!bend) return placeDrag(e, pt);
    const isShown = bend.path === Engine.selectedPathForHandles;
    return bendDrag(ctx, hover, bend, pt, (up) => {
      if (isShown) {
        placePoint(pt, up);
      } else {
        showPointsOf(ctx, bend.path);
        ctx.magnifier.hideMagnifier();
      }
    });
  };

  return { press, follow, updatePreview: updateTracePreview, clearPreview };
}
