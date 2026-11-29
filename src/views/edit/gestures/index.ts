import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { handleJoinPiecesTap, isJoiningPieces } from "@/views/edit/join-pieces";
import { t } from "@/lib/i18n";
import { handleFindPiecesCanvasPick, isFindPiecesWizardActive } from "@/views/edit/find-pieces";
import { inkKey, styleGuideLine } from "../engine/ink";
import { editTextOnPattern, finishTextEditing } from "../text-editor";
import {
  getCutLabel,
  getOpenCuttingPiece,
  handleCuttingLinePickTap,
  hitCuttingPill,
  isPickingLine,
  isTracedPiece,
  openCuttingAt,
  setCuttingFromTyped,
  setPickingLine,
  syncCutLabels,
} from "../cutting";
import { viewToProject, type EditGestureDeps } from "./context";
import { createGestureCursor } from "./cursor";
import { bendableCurveAt, lineTolerance, pathAt, type Bend } from "./hit-test";
import { createGestureKeyboard } from "./keyboard";
import { createGestureMagnifier } from "./magnifier";
import { putOnTop } from "./on-top";
import { scrollOrZoom, startPinch } from "./viewport";
import type { Drag, Press, ToolContext } from "./drag";
import { pressAlter } from "./tools/alter";
import { createMeasureTool } from "./tools/measure";
import { pressNotch } from "./tools/notch";
import { panDrag } from "./tools/pan";
import { pressRectangle } from "./tools/rectangle";
import { pressSeamAllowance } from "./tools/seam-allowance";
import { pressSelect } from "./tools/select";
import { boxDrag, lassoDrag } from "./tools/selection-shape";
import { placeStampAt, pressStamp } from "./tools/stamp";
import { pressText } from "./tools/text";
import { pressSelectionHandle, startTwist } from "./tools/transform";

export function setupEditGestures(
  wrapper: HTMLElement,
  deps: EditGestureDeps
) {
  const pointers = new Map<number, PointerEvent>();
  const pointerStartPos = new Map<number, { clientX: number; clientY: number }>();
  let isDragThresholdExceeded = false;
  let touchStartTime = 0;
  let touchStartCount = 0;
  let hadMultiplePointers = false;

  let lastTapTime = -Infinity;
  let lastTapPos = { clientX: 0, clientY: 0 };
  let hoveringHandleCursor: "move" | "rotate" | "resize" | null = null;
  const { updateMagnifier, refreshMagnifier, hideMagnifier } = createGestureMagnifier(deps);
  const cursor = createGestureCursor(wrapper, deps);
  const { applyHandleCursor, restoreCursor } = cursor;
  const toPattern = (x: number, y: number) => viewToProject(wrapper, x, y);
  /** Two fingers zooming and panning, or turning the piece picked: one or the other. */
  let pinch: ReturnType<typeof startPinch> | null = null;
  let twist: ReturnType<typeof startTwist> | null = null;

  const ctx: ToolContext = {
    wrapper,
    deps,
    redraw: () => {
      deps.renderDrawings();
      deps.refreshUI?.();
    },
    magnifier: { updateMagnifier, refreshMagnifier, hideMagnifier },
    cursor,
    capture: (e) => {
      try {
        wrapper.setPointerCapture(e.pointerId);
      } catch {}
    },
  };
  const measure = createMeasureTool(ctx);

  /** The drag under way, and the tool it started in. */
  let drag: Drag | null = null;
  let dragTool = Engine.settings.activeTool;

  const switchedTools = (d: Drag) => !d.anyTool && Engine.settings.activeTool !== dragTool;

  /** Stops hearing about the drag under way, and returns it to be ended or cancelled. */
  const takeDrag = (): Drag | null => {
    const taken = drag;
    drag = null;
    // Switching tools (by key) part way through cancels it.
    if (taken && switchedTools(taken)) {
      taken.cancel();
      return null;
    }
    return taken;
  };

  /** A second finger: the fingers are zooming now. */
  const interruptDrag = () => {
    const taken = takeDrag();
    if (taken) (taken.interrupt ?? taken.cancel)();
  };

  const endTwist = () => {
    twist?.end();
    twist = null;
  };

  let tracePreviewLine: paper.Path.Line | null = null;
  /** A point being dragged (with the others picked). */
  let dragHandle: { segment: paper.Segment; path: paper.Path } | null = null;
  let dragNodeStartPoints: Array<{ seg: paper.Segment; origPoint: paper.Point }> = [];
  let dragStartPt: paper.Point | null = null;

  // ---- Bending a line (Pen): grab a line between its points and drag it into a curve. The points
  // tool highlights the line the same way, and adds a waypoint to it. ----
  /** The line under the pointer, shown thicker so it's clear it can be grabbed. */
  let bendHighlight: paper.Path | null = null;
  let hoverBend: Bend | null = null;
  /**
   * Pen: a press on a line, which bends it if the pointer moves, and if it doesn't, does `tap`:
   * starts a line there, or shows the line's points (a line that isn't the one shown yet), or
   * nothing (with the lasso, where a tap isn't for starting lines).
   */
  let pendingBend: (Bend & { pt: paper.Point; tap: "line" | "select" | "none" }) | null = null;
  /**
   * Points, on a line: a press that adds a waypoint where it's let go (so a finger can slide it
   * along the line watching the loupe), if it moves; or one on a waypoint, which moves it.
   */
  let pendingWaypoint: { path: paper.Path; curve: number; ref: Engine.WaypointRef | null; grabbed?: paper.Point; seed?: boolean } | null = null;
  /** The waypoint being dragged has its step in the history already. */
  let didPushWaypointHistory = false;
  /** Points: the waypoints of the path whose points are being dragged, kept where they are. */
  let heldWaypoints: { refit: () => void } | null = null;
  /** Pen: pressed, not on a line: a point's dropped where the pointer's let go. */
  let pendingTraceDrop = false;
  /** Pen: the ring round the first point when a select there would close the shape. */
  let closeRing: paper.Path | null = null;

  /**
   * Whether this press is the second of a double-click (or double-tap). Timed by when the press
   * was, not when it's handled: on a big pattern the first can take a while, and the second waits
   * behind it. A third press starts afresh.
   */
  const isSecondTap = (e: PointerEvent): boolean => {
    const now = e.timeStamp;
    const second = now - lastTapTime < 350 && Math.hypot(e.clientX - lastTapPos.clientX, e.clientY - lastTapPos.clientY) < 15;
    lastTapTime = second ? -Infinity : now;
    lastTapPos = { clientX: e.clientX, clientY: e.clientY };
    return second;
  };

  const showBendHighlight = (bend: Bend | null) => {
    bendHighlight?.remove();
    bendHighlight = null;
    if (!bend || !Engine.paperScope) return;
    const c = bend.curve;
    const scope = Engine.paperScope;
    const line = new scope.Path([
      new scope.Segment(c.point1, undefined, c.handle1),
      new scope.Segment(c.point2, c.handle2, undefined),
    ]);
    line.transform(bend.path.globalMatrix);
    line.strokeColor = inkKey(0.3);
    line.strokeWidth = 7;
    line.strokeCap = "round";
    line.strokeScaling = false;
    line.data = { isHelper: true };
    putOnTop(line);
    bendHighlight = line;
  };

  const setBendCursor = (cursor: "grab" | "grabbing" | null) => {
    if (!cursor) {
      if (wrapper.dataset.cursor === "bend") restoreCursor();
      return;
    }
    wrapper.dataset.cursor = "bend";
    wrapper.style.cursor = cursor;
    if (deps.canvas) deps.canvas.style.cursor = cursor;
  };

  /** Hovering: highlights the line the pointer would bend, with a grab cursor. */
  const updateBendHover = (pt: paper.Point, e: PointerEvent) => {
    const s = Engine.settings;
    let bend: Bend | null = null;
    const canBend = !keyboard.isSpacePressed() && (s.activeTool === "node" || (s.activeTool === "trace" && !Engine.activeTracePath));
    const boxOrLasso = s.activeTool === "node" && (s.nodeSelectTool === "lasso" || s.nodeSelectTool === "rect");
    const onHandle = canBend && !!Engine.pathHandlesGroup?.hitTest(pt, {
      fill: true,
      stroke: true,
      tolerance: 14 / s.zoom,
      match: (h: paper.HitResult) => !!h.item?.data?.isHandle,
    });
    if (canBend && !onHandle && !(boxOrLasso && !Engine.selectedPathForHandles)) {
      bend = bendableCurveAt(pt, lineTolerance(e));
      // With the lasso or rectangle, only the line already picked can be bent: elsewhere a drag selects.
      if (bend && boxOrLasso && bend.path !== Engine.selectedPathForHandles) bend = null;
    }
    if (bend?.curve === hoverBend?.curve && bend?.path === hoverBend?.path) return;
    hoverBend = bend;
    showBendHighlight(bend);
    setBendCursor(bend ? "grab" : null);
    deps.renderDrawings();
  };

  const clearBendHover = () => {
    hoverBend = null;
    showBendHighlight(null);
    setBendCursor(null);
  };

  /** Pen: the dashed line to the pointer, ending on the first point (with a ring) when a select
   * would close the shape; on the last point (with a ring, and no line) when it would finish it. */
  const updateTracePreview = (pt: paper.Point, snapEnabled = false): boolean => {
    const path = Engine.activeTracePath;
    const hadRing = !!closeRing;
    closeRing?.remove();
    closeRing = null;
    if (!path || !path.lastSegment || !Engine.paperScope) {
      tracePreviewLine?.remove();
      tracePreviewLine = null;
      if (hadRing) restoreCursor();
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
      wrapper.style.cursor = "pointer";
      if (deps.canvas) deps.canvas.style.cursor = "pointer";
    } else if (hadRing) {
      restoreCursor();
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

  /** Pen: drops a point, starting a line, closing the shape on its first point, or finishing the
   * line on its last. */
  /** Pen: a line picked with a tap: its points are shown, none of them picked. */
  const showPointsOf = (path: paper.Path) => {
    Engine.paperScope?.project.deselectAll();
    path.layer?.activate();
    if (path.layer) Engine.settings.activeLayerName = path.layer.name;
    path.selected = false;
    Engine.setSelectedWaypoint(null);
    Engine.clearSelectedSegmentsForHandles();
    Engine.updatePathHandles(path);
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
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
    editTextOnPattern(label, wrapper, textDeps, piece && isTracedPiece(piece) ? { onNext: () => editCutLine(piece) } : {});
  };
  /** Typing how a traced piece is cut, on its cut line ("2 on fold"). */
  const editCutLine = (piece: paper.Layer) => {
    syncCutLabels();
    const cut = getCutLabel(piece);
    if (cut) editTextOnPattern(cut, wrapper, textDeps, { commit: (typed) => setCuttingFromTyped(piece, typed, redraw) });
  };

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
        hideMagnifier();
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
    updateMagnifier(e);
    if (deps.refreshUI) deps.refreshUI();
  };

  /** The point of the line whose points are shown, under pt, or null (any line's, with `anyPath`
   * and no line's shown). */
  const shownPointAt = (pt: paper.Point, e: PointerEvent, anyPath = false): { segment: paper.Segment; path: paper.Path } | null => {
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
  };

  /**
   * Lines, in every mode: a press on a waypoint of the line whose points are shown picks it (and
   * a drag moves it); on one of its points, picks the point (Shift: adds it) and a drag moves it.
   * `anyPath`: with no line's points shown, any line's point (Points). Returns whether it did.
   */
  const grabShownPoint = (pt: paper.Point, e: PointerEvent, anyPath: boolean, isDoubleTap = false): boolean => {
    // A double-click on a waypoint makes it a point, if it's close enough to it.
    const near = Engine.waypointAt(pt, lineTolerance(e));
    if (isDoubleTap && near && !near.ghost && !Engine.isLayerLocked(near.path.layer) && Engine.makePointOfWaypoint(near)) {
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return true;
    }
    const waypoint = Engine.waypointAt(pt, lineTolerance(e) / 2);
    if (waypoint) {
      // A faint one (a curved line with none yet): made real once it's dragged.
      Engine.setSelectedWaypoint(waypoint.ghost ? null : waypoint);
      Engine.clearSelectedSegmentsForHandles();
      const ref = { path: waypoint.path, curve: waypoint.curve, index: waypoint.index };
      pendingWaypoint = { path: waypoint.path, curve: waypoint.curve, ref, seed: !!waypoint.ghost };
      deps.penNudge?.hide();
      try {
        wrapper.setPointerCapture(e.pointerId);
      } catch {}
      Engine.updatePathHandles(waypoint.path);
      updateMagnifier(e);
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return true;
    }

    const hit = shownPointAt(pt, e, anyPath);
    if (!hit) return false;
    if (Engine.isLayerLocked(hit.path.layer)) return true;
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
    dragHandle = { segment: hit.segment, path: hit.path };
    heldWaypoints = Engine.holdWaypoints(hit.path);
    dragStartPt = pt.clone();
    dragNodeStartPoints = Engine.getSelectedSegmentsForHandles().map((s) => ({ seg: s, origPoint: s.point.clone() }));
    return true;
  };

  /** Takes up the drag a press started, if it did. */
  const startDrag = (press: Press) => {
    drag = press;
    dragTool = Engine.settings.activeTool;
  };

  const followDrag = (e: PointerEvent) => {
    if (drag && switchedTools(drag)) takeDrag();
    drag?.move(e, toPattern(e.clientX, e.clientY));
  };

  const onPointerDown = (e: PointerEvent) => {
    pointers.set(e.pointerId, e);
    pointerStartPos.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    isDragThresholdExceeded = false;

    if (pointers.size > 1) {
      hadMultiplePointers = true;
      touchStartCount = Math.max(touchStartCount, pointers.size);
    } else {
      touchStartTime = Date.now();
      touchStartCount = 1;
      hadMultiplePointers = false;
    }

    if (pointers.size === 2) {
      hideMagnifier();
      dragHandle = null;
      pendingBend = null;
      pendingWaypoint = null;
      pendingTraceDrop = false;
      interruptDrag();
      const pts = Array.from(pointers.values());
      const s = Engine.settings;
      const activeLayer = Engine.paperScope?.project?.activeLayer ?? null;
      if (s.activeTool === "select" && Engine.isPiecePicked() && activeLayer && !Engine.isLayerLocked(activeLayer)) {
        const bounds = Engine.getLayerContentBounds(activeLayer)?.expand(24 / s.zoom);
        const p1 = toPattern(pts[0].clientX, pts[0].clientY);
        const p2 = toPattern(pts[1].clientX, pts[1].clientY);
        if (bounds && bounds.contains(p1) && bounds.contains(p2)) {
          pinch = null;
          twist = startTwist(ctx, activeLayer, p1, p2);
          return;
        }
      }
      pinch = startPinch(wrapper, pts[0], pts[1]);
      return;
    }

    if (pointers.size > 2) {
      pinch = null;
      endTwist();
      return;
    }

    if (pointers.size === 1) {
      deps.penNudge?.hide();
      finishTextEditing();
      if (keyboard.isSpacePressed() || e.button === 1 || e.button === 2 || (e.shiftKey && Engine.settings.activeTool !== "select" && Engine.settings.activeTool !== "trace" && Engine.settings.activeTool !== "node")) {
        startDrag(panDrag(ctx, e));
        return;
      }
      
      const s = Engine.settings;
      if (!Engine.paperScope) return;
      const pt = toPattern(e.clientX, e.clientY);

      // Choosing a piece's grainline or fold side: a tap on a matching line chooses it, anywhere else exits pick mode. A drag pans.
      if (isPickingLine()) {
        startDrag(panDrag(ctx, e, () => handleCuttingLinePickTap(pt, s.zoom, () => {
          deps.renderDrawings();
          deps.refreshUI?.();
        })));
        return;
      }

      // Tapping the "Grainline" or "Fold" badge on the open piece enters pick mode for that line.
      if (getOpenCuttingPiece()) {
        const pill = hitCuttingPill(pt, s.zoom);
        if (pill) {
          startDrag(panDrag(ctx, e, () => {
            setPickingLine(pill);
            deps.renderDrawings();
            deps.refreshUI?.();
          }));
          return;
        }
      }

      // Picking pieces to join: a tap picks a piece or lets it go. A drag pans.
      if (isJoiningPieces()) {
        startDrag(panDrag(ctx, e, () => {
          handleJoinPiecesTap(pt, s.zoom);
          deps.renderDrawings();
          deps.refreshUI?.();
        }));
        return;
      }

      // --- FIND PIECES WIZARD / PICKER: a tap picks. A drag pans. ---
      if (isFindPiecesWizardActive()) {
        startDrag(panDrag(ctx, e, (at) => {
          if (handleFindPiecesCanvasPick(at, Engine.settings.zoom)) ctx.redraw();
        }));
        return;
      }

      // The buttons of the box round what's picked: move, turn and resize.
      const handleDrag = pressSelectionHandle(ctx, e, pt);
      if (handleDrag) {
        startDrag(handleDrag);
        return;
      }

      // --- ALTER TOOL ---
      if (s.activeTool === "alter") {
        startDrag(pressAlter(ctx, e, pt, () => isSecondTap(e)));
        return;
      }

      // --- 1. PEN / TRACE TOOL ---
      if (s.activeTool === "trace") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          startDrag(panDrag(ctx, e));
          return;
        }
        const isDoubleTap = isSecondTap(e);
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
              hideMagnifier();
            }
            const path = pathAt(pt, lineTolerance(e));
            if (path && !Engine.isLayerLocked(path.layer)) {
              Engine.paperScope.project.deselectAll();
              Engine.setSelectedWaypoint(null);
              if (Engine.addPointAt(path, pt)) {
                deps.renderDrawings();
                if (deps.refreshUI) deps.refreshUI();
                return;
              }
            }
          }
        }
        // Not drawing a line: the points and waypoints of the line shown can be moved.
        if (!Engine.activeTracePath && grabShownPoint(pt, e, false, isDoubleTap)) return;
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
            startDrag(panDrag(ctx, e, () => {
              if (!label.data?.isCutLabel) editPieceName(label);
              else if (mouse) editCutLine(label.layer);
              else openCuttingAt(label.layer.name);
            }));
            return;
          }
        }
        // On a line, between lines: a drag bends it. A select (on pointer up) shows its points,
        // if it isn't the line shown, and starts a line there if it is.
        const bend = Engine.activeTracePath ? null : bendableCurveAt(pt, lineTolerance(e));
        const shown = Engine.selectedPathForHandles;
        if (bend) {
          pendingBend = { ...bend, pt, tap: bend.path === shown ? "line" : "select" };
          return;
        }
        // The point goes where the pointer's let go, so a finger can slide to the right spot
        // watching the loupe.
        pendingTraceDrop = true;
        try {
          wrapper.setPointerCapture(e.pointerId);
        } catch {}
        updateMagnifier(e);
        if (updateTracePreview(pt, e.shiftKey || Engine.isSnapAngle())) deps.renderDrawings();
        return;
      }

      // --- 1b. POINTS / NODE TOOL ---
      if (s.activeTool === "node") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          startDrag(panDrag(ctx, e));
          return;
        }
        const isDoubleTap = isSecondTap(e);
        if (isDoubleTap && !shownPointAt(pt, e, true)) {
          const path = pathAt(pt, lineTolerance(e));
          if (path && !Engine.isLayerLocked(path.layer)) {
            Engine.paperScope.project.deselectAll();
            Engine.setSelectedWaypoint(null);
            if (Engine.addPointAt(path, pt)) {
              deps.renderDrawings();
              if (deps.refreshUI) deps.refreshUI();
              return;
            }
          }
        }
        if (grabShownPoint(pt, e, true, isDoubleTap)) return;
        const boxOrLasso = s.nodeSelectTool === "lasso" || s.nodeSelectTool === "rect";
        const bend = bendableCurveAt(pt, lineTolerance(e));
        const shown = Engine.selectedPathForHandles;
        if (bend && (!boxOrLasso || bend.path === shown)) {
          pendingBend = { ...bend, pt, tap: boxOrLasso ? "none" : "select" };
          return;
        }
        if (s.nodeSelectTool === "lasso") {
          startDrag(lassoDrag(ctx, e, pt));
          return;
        }
        if (s.nodeSelectTool === "rect") {
          startDrag(boxDrag(ctx, e, pt));
          return;
        }
        startDrag(panDrag(ctx, e, () => {
          Engine.setSelectedWaypoint(null);
          Engine.clearSelectedSegmentsForHandles();
          Engine.setSelectMore(false);
          Engine.clearPathHandles();
          Engine.paperScope?.project.deselectAll();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        }));
        return;
      }

      // --- 2. NOTCH TOOL ---
      if (s.activeTool === "notch") {
        startDrag(pressNotch(ctx, e, pt));
        return;
      }

      // --- 3. MEASURE / GUIDELINE TOOL ---
      if (s.activeTool === "guideline" || s.activeTool === "measure") {
        startDrag(measure.press(e, pt));
        return;
      }

      // Rectangle, Text and Stamp add to the active layer: if it's locked, a drag only pans.
      if (["rectangle", "text", "stamp"].includes(s.activeTool) && Engine.isLayerLocked(Engine.getActiveLayer())) {
        startDrag(panDrag(ctx, e));
        return;
      }

      // --- RECTANGLE TOOL ---
      if (s.activeTool === "rectangle") {
        startDrag(pressRectangle(ctx, e, pt));
        return;
      }

      // --- 4. TEXT TOOL ---
      if (s.activeTool === "text") {
        startDrag(pressText(ctx, e, pt));
        return;
      }

      // --- 5. STAMP TOOL ---
      if (s.activeTool === "stamp") {
        startDrag(pressStamp(ctx, e, pt));
        return;
      }

      // --- 6. SEAM ALLOWANCE TOOL ---
      if (s.activeTool === "seam_allowance") {
        pressSeamAllowance(ctx, pt);
        return;
      }

      // --- 9. SELECT TOOL (V) ---
      if (s.activeTool === "select") {
        startDrag(pressSelect(ctx, e, pt, () => isSecondTap(e)));
      }
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) {
      if (!Engine.paperScope) return;
      const pt = toPattern(e.clientX, e.clientY);
      const s = Engine.settings;

      updateBendHover(pt, e);

      if (s.activeTool === "trace") {
        updateMagnifier(e);
        if (updateTracePreview(pt, e.shiftKey || Engine.isSnapAngle())) {
          deps.renderDrawings();
          return;
        }
      } else {
        if (tracePreviewLine) {
          tracePreviewLine.remove();
          tracePreviewLine = null;
        }
        if (s.activeTool === "guideline" || s.activeTool === "measure") {
          updateMagnifier(e);
          if (measure.follow(e, pt)) return;
        } else {
          hideMagnifier();
        }
      }

      if (!keyboard.isSpacePressed() && (s.activeTool === "select" || s.activeTool === "stamp" || s.activeTool === "text") && Engine.layoutSelectionGroup) {
        const tol = 14 / s.zoom;
        const hitHandle = Engine.layoutSelectionGroup.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: tol,
          match: (h: paper.HitResult) => !!(h.item?.data?.isMoveHandle || h.item?.data?.isRotateHandle || h.item?.data?.isScaleHandle),
        });
        const d = hitHandle?.item?.data;
        const nextKind: "move" | "rotate" | "resize" | null = d?.isMoveHandle
          ? "move"
          : d?.isRotateHandle
          ? "rotate"
          : d?.isScaleHandle
          ? "resize"
          : null;
        if (nextKind) {
          hoveringHandleCursor = nextKind;
          applyHandleCursor(nextKind);
        } else if (hoveringHandleCursor) {
          hoveringHandleCursor = null;
          restoreCursor();
        }
      } else if (!keyboard.isSpacePressed() && s.activeTool === "alter" && AlterEngine.alterState.mode === "bust_adjustment") {
        // The bust template's Move and Turn buttons show they move or turn it.
        const onButton = AlterEngine.alterState.helperGroup?.hitTest(pt, {
          fill: true,
          tolerance: 4 / s.zoom,
          match: (h: paper.HitResult) => !!(h.item?.data?.isBustMove || h.item?.data?.isBustTurn),
        });
        if (onButton) {
          const kind = onButton.item?.data?.isBustMove ? "move" : "rotate";
          hoveringHandleCursor = kind;
          applyHandleCursor(kind);
        } else if (hoveringHandleCursor) {
          hoveringHandleCursor = null;
          restoreCursor();
        }
      } else if (hoveringHandleCursor) {
        hoveringHandleCursor = null;
        restoreCursor();
      }

      return;
    }
    pointers.set(e.pointerId, e);

    if (pointers.size >= 2) {
      // Fingers always shift a little: a tap with two or three stays a tap (undo, redo) until one moves.
      const start = pointerStartPos.get(e.pointerId);
      if (!start || Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= 12) {
        isDragThresholdExceeded = true;
        lastTapTime = -Infinity;
      }
    }

    if (pointers.size === 2) {
      const [first, second] = Array.from(pointers.values());
      if (twist) {
        if (isDragThresholdExceeded) twist.move(toPattern(first.clientX, first.clientY), toPattern(second.clientX, second.clientY));
        return;
      }
      pinch?.(first, second);

      deps.updateTransform();
      refreshMagnifier();
      return;
    }

    if (pointers.size === 1) {
      const s = Engine.settings;
      if (drag?.immediate) {
        followDrag(e);
        return;
      }
      const startPos = pointerStartPos.get(e.pointerId)!;
      const distFromStart = Math.hypot(e.clientX - startPos.clientX, e.clientY - startPos.clientY);
      const threshold = e.pointerType === "touch" ? 8 : 4;

      if (!isDragThresholdExceeded) {
        if (distFromStart >= threshold) {
          isDragThresholdExceeded = true;
          lastTapTime = -Infinity;
        } else {
          if (s.activeTool === "trace" && !hadMultiplePointers && !drag?.isPan) {
            updateMagnifier(e);
          }
          return;
        }
      }

      if (drag) {
        followDrag(e);
        return;
      }

      // Pen: a press on a line that moves bends it.
      // Pen: a drag from a line bends it through a waypoint.
      if (pendingBend) {
        const { path, curve, pt: grabbed } = pendingBend;
        pendingBend = null;
        Engine.updatePathHandles(path);
        pendingWaypoint = { path, curve: path.curves.indexOf(curve), ref: null, grabbed: path.globalToLocal(grabbed) };
      }

      // Points: the waypoint follows the pointer, and the line bends through it.
      if (pendingWaypoint) {
        const local = pendingWaypoint.path.globalToLocal(toPattern(e.clientX, e.clientY));
        if (pendingWaypoint.ref) {
          if (!didPushWaypointHistory) Engine.pushHistory(t("Edit.historyMovedWaypoint"));
          if (pendingWaypoint.seed) {
            Engine.seedWaypoints(pendingWaypoint.path, pendingWaypoint.curve);
            pendingWaypoint.seed = false;
            Engine.setSelectedWaypoint(pendingWaypoint.ref);
          }
          Engine.moveWaypoint(pendingWaypoint.ref, local);
        } else {
          Engine.pushHistory(t("Edit.historyAddedWaypoint"));
          pendingWaypoint.ref = Engine.addWaypoint(pendingWaypoint.path, pendingWaypoint.curve, local, pendingWaypoint.grabbed);
          Engine.setSelectedWaypoint(pendingWaypoint.ref);
        }
        didPushWaypointHistory = true;
        Engine.updatePathHandles(pendingWaypoint.path);
        updateMagnifier(e);
        deps.renderDrawings();
        return;
      }

      if (!Engine.paperScope) return;
      const pt = toPattern(e.clientX, e.clientY);

      if (dragHandle) {
        if (dragNodeStartPoints.length > 0 && dragStartPt) {
          const delta = pt.subtract(dragStartPt);
          if (dragNodeStartPoints.length === 1 && dragHandle.path.segments.length === 2 && !dragHandle.path.closed) {
            const other = dragHandle.path.segments[0] === dragHandle.segment ? dragHandle.path.segments[1] : dragHandle.path.segments[0];
            dragHandle.segment.point = Engine.snapTracePoint(
              other.point,
              dragNodeStartPoints[0].origPoint.add(delta),
              e.shiftKey || Engine.isSnapAngle(),
              s.zoom,
            ).point;
          } else {
            for (const item of dragNodeStartPoints) {
              item.seg.point = item.origPoint.add(delta);
            }
          }
        } else {
          dragHandle.segment.point = pt;
        }
        heldWaypoints?.refit();
        Engine.updatePathHandles(dragHandle.path);
        deps.renderDrawings();
        // The loupe shows where the point's going.
        updateMagnifier(e);
        return;
      }

      // Trace line preview & magnifier
      if (s.activeTool === "trace") {
        updateMagnifier(e);
        if (updateTracePreview(pt, e.shiftKey || Engine.isSnapAngle())) {
          deps.renderDrawings();
          return;
        }
      } else {
        if (tracePreviewLine) {
          tracePreviewLine.remove();
          tracePreviewLine = null;
        }
        hideMagnifier();
      }
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const pt = toPattern(e.clientX, e.clientY);

    // Points: a waypoint dropped where it's let go, or moved; then the arrows round a loupe on it,
    // on a touch screen. A press on a line that didn't move just picks its path.
    if (pendingWaypoint) {
      const { path, ref, seed } = pendingWaypoint;
      pendingWaypoint = null;
      didPushWaypointHistory = false;
      hideMagnifier();
      clearBendHover();
      // (A faint one that wasn't dragged is still just faint.)
      if (ref && !seed) {
        Engine.setSelectedWaypoint(ref);
        Engine.saveSettings();
        if (e.pointerType !== "mouse") deps.penNudge?.show();
      }
      Engine.updatePathHandles(path);
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    // Pen: a press on a line that didn't move drops a point there; elsewhere, where it's let go.
    if (pendingBend || pendingTraceDrop) {
      const bend = pendingBend;
      pendingBend = null;
      pendingTraceDrop = false;
      if (bend?.tap === "select") {
        showPointsOf(bend.path);
        hideMagnifier();
      } else if (bend?.tap === "none") {
        hideMagnifier();
      } else {
        dropTracePoint(bend ? bend.pt : pt, e);
        // On a touch screen, arrows round a loupe to move it a pixel at a time.
        if (e.pointerType !== "mouse" && Engine.activeTracePath) {
          hideMagnifier();
          deps.penNudge?.show();
        }
      }
    }

    const ending = takeDrag();
    ending?.end(e, pt, !isDragThresholdExceeded);

    if (dragHandle) {
      // On a touch screen, arrows round a loupe on the point picked move it a pixel at a time.
      if (e.pointerType !== "mouse" && Engine.getSelectedSegmentsForHandles().length === 1) deps.penNudge?.show();
      // An end of an open line let go on its other end: the ends are joined.
      const { path, segment } = dragHandle;
      const other = segment === path.firstSegment ? path.lastSegment : segment === path.lastSegment ? path.firstSegment : null;
      if (!path.closed && other && other !== segment && isDragThresholdExceeded && segment.point.getDistance(other.point) <= lineTolerance(e)) {
        segment.point = other.point.clone();
        heldWaypoints?.refit();
        Engine.closeLine(path, false);
      }
      dragHandle = null;
      dragNodeStartPoints = [];
      heldWaypoints = null;
      dragStartPt = null;
      hideMagnifier();
      Engine.saveSettings();
      if (path.isInserted()) Engine.updatePathHandles(path);
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (hoveringHandleCursor) {
      hoveringHandleCursor = null;
      restoreCursor();
    }

    pointers.delete(e.pointerId);
    pointerStartPos.delete(e.pointerId);

    if (pointers.size < 2) {
      endTwist();
      // After zooming with two fingers, the one still down carries on panning.
      if (pinch && pointers.size === 1) startDrag(panDrag(ctx, Array.from(pointers.values())[0]));
      pinch = null;
    }

    if (pointers.size === 0) {
      // A quick tap with two fingers undoes, with three redoes.
      if (hadMultiplePointers && !isDragThresholdExceeded && (Date.now() - touchStartTime < 400)) {
        if (touchStartCount === 2) keyboard.undo();
        else if (touchStartCount === 3) keyboard.redo();
      }
      hadMultiplePointers = false;
      touchStartCount = 0;
    }
  };

  /** A pointer let go anywhere: the gesture ends with the last finger (so a two- or three-finger tap is seen whole). */
  const onWindowPointerUp = (e: PointerEvent) => {
    if (pointers.size > 0 && e.target instanceof Node && wrapper.contains(e.target)) return;
    stopDragging();
  };

  // A finger lifted off a touch screen leaves too, after it's let go: that mustn't end a gesture
  // the other fingers are still making (a two-finger tap to undo). A mouse leaving ends it.
  const onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || pointers.has(e.pointerId)) stopDragging();
  };

  const stopDragging = () => {
    hideMagnifier();
    takeDrag()?.cancel();
    // A measurement's first point can be waiting with no drag.
    measure.cancelDrawing();
    pendingBend = null;
    if (pendingWaypoint) {
      pendingWaypoint = null;
      didPushWaypointHistory = false;
      Engine.saveSettings();
    }
    pendingTraceDrop = false;

    if (dragHandle) {
      dragHandle = null;
      dragNodeStartPoints = [];
      heldWaypoints = null;
      dragStartPt = null;
      Engine.saveSettings();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    endTwist();
    pinch = null;

    if (hoveringHandleCursor) {
      hoveringHandleCursor = null;
      restoreCursor();
    }

    isDragThresholdExceeded = false;
    pointers.clear();
    pointerStartPos.clear();
    hadMultiplePointers = false;
    touchStartCount = 0;
  };

  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const icon = e.dataTransfer?.getData("text/plain");
    if (!icon || !Engine.paperScope) return;
    const pt = toPattern(e.clientX, e.clientY);
    placeStampAt(ctx, pt, icon);
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    scrollOrZoom(wrapper, e);
    deps.updateTransform();
    refreshMagnifier();
  };

  const keyboard = createGestureKeyboard(deps, cursor, {
    hideMagnifier,
    clearTracePreview: () => {
      tracePreviewLine?.remove();
      tracePreviewLine = null;
    },
    cancelShape: () => {
      if (measure.cancelDrawing()) return true;
      if (!drag?.cancelsOnKey) return false;
      takeDrag()?.cancel();
      return true;
    },
    dropBustHandle: () => {
      if (drag?.isBustMark) takeDrag();
    },
  });
  const { onKeyDown, onKeyUp } = keyboard;

  wrapper.addEventListener("pointerdown", onPointerDown);
  wrapper.addEventListener("pointermove", onPointerMove);
  wrapper.addEventListener("pointerup", onPointerUp);
  wrapper.addEventListener("pointercancel", stopDragging);
  wrapper.addEventListener("pointerleave", onPointerLeave);
  window.addEventListener("pointerup", onWindowPointerUp);
  wrapper.addEventListener("dragover", onDragOver);
  wrapper.addEventListener("drop", onDrop);
  wrapper.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return () => {
    stopDragging();
    wrapper.removeEventListener("pointerdown", onPointerDown);
    wrapper.removeEventListener("pointermove", onPointerMove);
    wrapper.removeEventListener("pointerup", onPointerUp);
    wrapper.removeEventListener("pointercancel", stopDragging);
    wrapper.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("pointerup", onWindowPointerUp);
    wrapper.removeEventListener("dragover", onDragOver);
    wrapper.removeEventListener("drop", onDrop);
    wrapper.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
