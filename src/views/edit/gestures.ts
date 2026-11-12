import { findShortcut, type ShortcutId } from "@/lib/shortcuts";
import { getMagnifierPosition, LOUPE_SIZE, type MagnifierCallout } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { handleLayoutChoiceTap, isChoosingPieces } from "@/views/edit/layout-pieces";
import { deleteForTool } from "@/views/edit/delete";
import {
  handleFindPiecesCanvasPick,
  isFindPiecesWizardActive,
} from "@/views/edit/find-pieces";
import paper from "paper";
import { t } from "@/lib/i18n";
import { getRotateCursor } from "./rotate-cursor";

/** The size a text shows at: its font size times how much it's been resized. */
function textSizeOf(text: paper.PointText): number {
  const base = Number(text.fontSize) || 72;
  const m = text.matrix;
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  return Math.max(1, Math.round(base * scale));
}

export function setupEditGestures(
  wrapper: HTMLElement,
  deps: {
    canvas?: HTMLCanvasElement;
    magnifier?: HTMLElement;
    magCanvas?: HTMLCanvasElement;
    callout?: MagnifierCallout;
    updateTransform: () => void;
    renderDrawings: () => void;
    refreshUI?: () => void;
    onSave?: () => void;
    /** A shortcut from the registry (src/lib/shortcuts.ts) for the view to handle: true if it did. */
    onShortcut?: (id: ShortcutId) => boolean;
    updateCursor?: () => void;
  }
) {
  const pointers = new Map<number, PointerEvent>();
  const pointerStartPos = new Map<number, { clientX: number; clientY: number }>();
  let lastPointerPos = { clientX: 0, clientY: 0 };
  let isDragThresholdExceeded = false;
  let isSpacePressed = false;
  let touchStartTime = 0;
  let touchStartCount = 0;
  let hadMultiplePointers = false;

  let isRotatingSelection = false;
  let didPushRotateHistory = false;
  let rotateCenter: paper.Point | null = null;
  let rotateStartAngle = 0;
  let rotateTargetItem: paper.Item | null = null;
  let isScalingSelection = false;
  let didPushScaleHistory = false;
  let scaleCenter: paper.Point | null = null;
  let scaleStartDistance = 0;
  let scaleTargetItem: paper.Item | null = null;
  let lastTapTime = 0;
  let lastTapPos = { clientX: 0, clientY: 0 };
  let isHoveringRotate = false;

  const applyRotateCursor = () => {
    wrapper.dataset.cursor = "rotate";
    const rotateCursor = getRotateCursor();
    if (wrapper.style.cursor !== rotateCursor) {
      wrapper.style.cursor = rotateCursor;
    }
    if (deps.canvas && deps.canvas.style.cursor !== rotateCursor) {
      deps.canvas.style.cursor = rotateCursor;
    }
  };

  const restoreCursor = () => {
    delete wrapper.dataset.cursor;
    if (deps.updateCursor) {
      deps.updateCursor();
    } else {
      wrapper.style.cursor = "";
      if (deps.canvas) deps.canvas.style.cursor = "";
    }
  };

  const placeStampAt = (pt: paper.Point, iconName?: string): paper.Group | null => {
    if (!Engine.paperScope || !Engine.paperScope.project) return null;
    const s = Engine.settings;
    const activeLayer = Engine.getActiveLayer();
    if (Engine.isLayerLocked(activeLayer)) return null;

    const icon = iconName || s.currentStampIcon || "svg-buttonhole";
    Engine.pushHistory();

    const hit = Engine.paperScope.project.hitTest(pt, {
      fill: true,
      stroke: true,
      tolerance: 20,
      match: (h: paper.HitResult) => !h.item?.data?.isHelper && !h.item?.data?.isStamp,
    });
    let targetGroup: paper.Item | null = null;
    if (hit && hit.item) {
      let curr = hit.item;
      while (curr.parent && curr.parent.className === 'Group' && curr.parent.name !== 'Background') {
        targetGroup = curr.parent;
        curr = curr.parent;
      }
    }

    const stampGroup = new Engine.paperScope.Group();
    stampGroup.data = { isStamp: true, icon };

    const size = s.stampSize || 20;
    if (icon === "svg-buttonhole") {
      const halfLen = size * 0.4;
      const halfCap = halfLen * 0.5;
      const line = new Engine.paperScope.Path.Line(
        new Engine.paperScope.Point(pt.x - halfLen, pt.y),
        new Engine.paperScope.Point(pt.x + halfLen, pt.y)
      );
      const capLeft = new Engine.paperScope.Path.Line(
        new Engine.paperScope.Point(pt.x - halfLen, pt.y - halfCap),
        new Engine.paperScope.Point(pt.x - halfLen, pt.y + halfCap)
      );
      const capRight = new Engine.paperScope.Path.Line(
        new Engine.paperScope.Point(pt.x + halfLen, pt.y - halfCap),
        new Engine.paperScope.Point(pt.x + halfLen, pt.y + halfCap)
      );
      [line, capLeft, capRight].forEach(p => {
        p.strokeColor = new Engine.paperScope!.Color(Engine.EDIT_ANNOTATION_COLOR);
        p.strokeWidth = 1;
        p.strokeScaling = false;
        stampGroup.addChild(p);
      });
    } else {
      const txt = new Engine.paperScope.PointText({
        point: pt,
        content: icon,
        fillColor: new Engine.paperScope.Color(Engine.EDIT_ANNOTATION_COLOR),
        fontSize: size,
        fontFamily: 'Material Symbols Rounded',
        justification: 'center'
      });
      txt.position = pt;
      stampGroup.addChild(txt);
    }

    if (targetGroup) {
      targetGroup.addChild(stampGroup);
    }
    Engine.paperScope.project.deselectAll();
    stampGroup.selected = true;
    Engine.setActiveStampItem(stampGroup);
    Engine.saveSettings();
    Engine.updateLayoutSelectionBoxes();
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
    return stampGroup;
  };

  const findStampAtPoint = (pt: paper.Point, tolerance: number): paper.Item | null => {
    if (!Engine.paperScope || !Engine.paperScope.project) return null;

    // Check currently active stamp first
    const activeStamp = Engine.getSelectedStampItem();
    if (activeStamp && activeStamp.bounds && activeStamp.project === Engine.paperScope.project) {
      const hitArea = activeStamp.bounds.expand(Math.max(tolerance * 2, 16));
      if (hitArea.contains(pt)) {
        return activeStamp;
      }
    }

    const stamps = Engine.paperScope.project.getItems({
      match: (i: paper.Item) => !i.data?.isHelper && !!i.data?.isStamp && i.visible !== false,
    });
    if (stamps.length === 0) return null;

    let closestStamp: paper.Item | null = null;
    let minDist = Infinity;
    for (let i = stamps.length - 1; i >= 0; i--) {
      const stamp = stamps[i];
      if (!stamp.bounds) continue;
      const hitArea = stamp.bounds.expand(Math.max(tolerance * 2, 16));
      if (hitArea.contains(pt)) {
        const dist = pt.getDistance(stamp.bounds.center);
        if (dist < minDist) {
          minDist = dist;
          closestStamp = stamp;
        }
      }
    }
    return closestStamp;
  };

  let isDraggingCanvas = false;
  let isDraggingActiveGroup = false;
  let didPushDragGroupHistory = false;
  let alterSlashStart: paper.Point | null = null;
  let alterSlashPreview: paper.Path.Line | null = null;
  let alterSlashAngleLabel: paper.PointText | null = null;
  let isDraggingSlash = false;
  let activeSlashHandle: "start" | "end" | null = null;
  let activeBustHandle: string | null = null;
  let initialZoom = 1;
  let initialPan = { x: 0, y: 0 };
  let initialPinchDist = 0;
  let initialPinchCenter = { x: 0, y: 0 };


  const getPinchCenter = (p1: PointerEvent, p2: PointerEvent) => ({
    x: (p1.clientX + p2.clientX) / 2,
    y: (p1.clientY + p2.clientY) / 2
  });
  const getPinchDist = (p1: PointerEvent, p2: PointerEvent) =>
    Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);

  const updateMagnifier = (e: PointerEvent) => {
    if (!deps.magnifier || !deps.magCanvas || !deps.canvas) return;
    const { magnifier, magCanvas, canvas } = deps;
    const magSize = LOUPE_SIZE;
    magnifier.style.display = "block";
    magnifier.style.width = `${magSize}px`;
    magnifier.style.height = `${magSize}px`;

    const magPos = deps.callout
      ? deps.callout.place(e.clientX, e.clientY, magSize, { pointerType: e.pointerType })
      : getMagnifierPosition({ cursorX: e.clientX, cursorY: e.clientY, magWidth: magSize, magHeight: magSize });
    magnifier.style.left = `${magPos.left}px`;
    magnifier.style.top = `${magPos.top}px`;

    const dpr = window.devicePixelRatio || 1;
    if (magCanvas.width !== magSize * dpr || magCanvas.height !== magSize * dpr) {
      magCanvas.width = magSize * dpr;
      magCanvas.height = magSize * dpr;
    }
    const magCtx = magCanvas.getContext("2d");
    if (magCtx && canvas.width > 0 && canvas.height > 0) {
      magCtx.save();
      magCtx.fillStyle = "#ffffff";
      magCtx.fillRect(0, 0, magCanvas.width, magCanvas.height);

      const rect = canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const canvasX = localX * scaleX;
      const canvasY = localY * scaleY;

      const zoom = 2.5;
      const srcW = (magSize / zoom) * scaleX;
      const srcH = (magSize / zoom) * scaleY;
      let sx = canvasX - srcW / 2;
      let sy = canvasY - srcH / 2;
      let sw = srcW;
      let sh = srcH;
      let dx = 0;
      let dy = 0;
      let dw = magCanvas.width;
      let dh = magCanvas.height;

      if (sx < 0) {
        const diff = -sx;
        dx += (diff / sw) * dw;
        dw -= (diff / sw) * dw;
        sw -= diff;
        sx = 0;
      }
      if (sy < 0) {
        const diff = -sy;
        dy += (diff / sh) * dh;
        dh -= (diff / sh) * dh;
        sh -= diff;
        sy = 0;
      }
      if (sx + sw > canvas.width) {
        const diff = (sx + sw) - canvas.width;
        dw -= (diff / sw) * dw;
        sw -= diff;
      }
      if (sy + sh > canvas.height) {
        const diff = (sy + sh) - canvas.height;
        dh -= (diff / sh) * dh;
        sh -= diff;
      }
      if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
        magCtx.drawImage(canvas, sx, sy, sw, sh, dx, dy, dw, dh);
      }
      magCtx.restore();
    }

    if (deps.callout) {
      deps.callout.update(e.clientX, e.clientY, magPos.left, magPos.top, magSize, 2.5);
    }
  };

  const hideMagnifier = () => {
    if (deps.magnifier) {
      deps.magnifier.style.display = "none";
    }
    if (deps.callout) {
      deps.callout.hide();
    }
  };

  const viewToProject = (x: number, y: number) => {
    if (!Engine.paperScope) return new paper.Point(0, 0);
    const rect = wrapper.getBoundingClientRect();
    return Engine.paperScope.view.viewToProject(new paper.Point(x - rect.left, y - rect.top));
  };

  let selectionPath: paper.Path | null = null;
  let isDrawingSelection = false;
  let isDraggingItems = false;
  let tracePreviewLine: paper.Path.Line | null = null;
  let isDrawingGuideline = false;
  let guidelineStart: paper.Point | null = null;
  let isDrawingRectangle = false;
  let rectangleStart: paper.Point | null = null;
  let dragHandle: { handleType: string; segment: paper.Segment; path: paper.Path } | null = null;
  let dragCurve: { curve: paper.Curve; path: paper.Path } | null = null;
  let dragNodeStartPoints: Array<{ seg: paper.Segment; origPoint: paper.Point }> = [];
  let dragStartPt: paper.Point | null = null;

  // ---- Bending a line (Points and Pen): grab a line between its points and drag it into a curve ----
  type Bend = { curve: paper.Curve; path: paper.Path };
  /** The edit view's key colour, for feedback drawn on the canvas (not part of the pattern). */
  const UI_BLUE = "#2563eb";
  /** The line under the pointer, shown thicker so it's clear it can be grabbed. */
  let bendHighlight: paper.Path | null = null;
  let hoverBend: Bend | null = null;
  /** Pen: a press on a line, which bends it if the pointer moves and drops a point if it doesn't. */
  let pendingBend: (Bend & { pt: paper.Point }) | null = null;
  /** Pen: the ring round the first point when a select there would close the shape. */
  let closeRing: paper.Path | null = null;

  const lineTolerance = (e: PointerEvent) => (e.pointerType === "touch" ? 20 : 10) / Engine.settings.zoom;

  const isBendable = (item: paper.Item | null): boolean => {
    if (!item || item.className !== "Path" || item.name === "fabricBoundary") return false;
    const d = item.data || {};
    if (d.isHelper || d.isGrainline || d.isSeamAllowance || d.isArrowHead || d.isCenterLine || d.isMirrorLine) return false;
    if (item === Engine.activeTracePath || Engine.notchOf(item)) return false;
    const parent = item.parent;
    if (parent && (parent.data?.isGrainline || parent.data?.isArrowGroup || parent.data?.isStamp)) return false;
    return !Engine.isLayoutCopy(item.layer);
  };

  /** The line (between two points of a path) under pt, or null; near a point, the point is what's grabbed. */
  const bendableCurveAt = (pt: paper.Point, tolerance: number): Bend | null => {
    const project = Engine.paperScope?.project;
    if (!project) return null;
    const layers = project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l));
    for (let i = layers.length - 1; i >= 0; i--) {
      const hit = layers[i].hitTest(pt, { stroke: true, tolerance, match: (h: paper.HitResult) => isBendable(h.item) });
      const curve = hit?.location?.curve;
      if (!hit || !curve) continue;
      const path = hit.item as paper.Path;
      if (path.segments.some((seg) => path.localToGlobal(seg.point).getDistance(pt) <= tolerance * 1.5)) return null;
      return { curve, path };
    }
    return null;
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
    line.strokeColor = new scope.Color(UI_BLUE);
    line.strokeColor.alpha = 0.35;
    line.strokeWidth = 7;
    line.strokeCap = "round";
    line.strokeScaling = false;
    line.data = { isHelper: true };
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
    const canBend = !isSpacePressed && ((s.activeTool === "node" && !s.isAddingPoint) || (s.activeTool === "trace" && !Engine.activeTracePath));
    const onHandle = canBend && !!Engine.paperScope?.project.hitTest(pt, {
      fill: true,
      stroke: true,
      tolerance: 14 / s.zoom,
      match: (h: paper.HitResult) => !!h.item?.data?.isHandle,
    });
    if (canBend && !onHandle) {
      bend = bendableCurveAt(pt, lineTolerance(e));
      // With the lasso, only the line already picked can be bent: elsewhere a drag draws round things.
      if (bend && s.activeTool === "node" && s.nodeSelectTool === "lasso" && bend.path !== Engine.selectedPathForHandles) bend = null;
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

  /** Starts bending a line: one step in the history. */
  const startBend = (bend: Bend) => {
    Engine.pushHistory();
    dragCurve = bend;
    hoverBend = bend;
    setBendCursor("grabbing");
  };

  /** Pen: the dashed line to the pointer, ending on the first point (with a ring) when a select would close the shape. */
  const updateTracePreview = (pt: paper.Point): boolean => {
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
    const end = closes ? first : pt;
    if (!tracePreviewLine || !tracePreviewLine.parent) {
      tracePreviewLine = new scope.Path.Line(path.lastSegment.point, end);
      tracePreviewLine.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      tracePreviewLine.dashArray = [4, 4];
      tracePreviewLine.data = { isHelper: true, isTracePreview: true };
      tracePreviewLine.strokeWidth = 1;
      tracePreviewLine.strokeScaling = false;
    } else {
      tracePreviewLine.firstSegment.point = path.lastSegment.point;
      tracePreviewLine.lastSegment.point = end;
    }
    if (closes) {
      closeRing = new scope.Path.Circle(first, 7 / Engine.settings.zoom);
      closeRing.strokeColor = new scope.Color(UI_BLUE);
      closeRing.fillColor = new scope.Color(UI_BLUE);
      closeRing.fillColor.alpha = 0.2;
      closeRing.strokeWidth = 2;
      closeRing.strokeScaling = false;
      closeRing.data = { isHelper: true, isTracePreview: true };
    }
    if (closes) {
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


  /** Pen: drops a point, starting a line or closing the shape on its first point. */
  const dropTracePoint = (pt: paper.Point, e: PointerEvent) => {
    const s = Engine.settings;
    if (!Engine.paperScope) return;
    if (!Engine.activeTracePath) {
      Engine.pushHistory();
      const newPath = new Engine.paperScope.Path();
      newPath.strokeColor = new Engine.paperScope.Color(Engine.EDIT_ANNOTATION_COLOR);
      newPath.strokeWidth = 1;
      newPath.strokeScaling = false;
      newPath.add(pt);
      Engine.setActiveTracePath(newPath);
      s.currentTracePoints = [{ x: pt.x, y: pt.y }];
      Engine.updateTraceNodeMarkers();
    } else {
      // Check if clicking near the starting segment to close loop
      if (canCloseTrace(pt)) {
        Engine.activeTracePath.closed = true;
        const finished = Engine.finishActiveTrace();
        Engine.clearTraceNodeMarkers();
        updateTracePreview(pt);
        s.activeTool = "node";
        if (finished) {
          Engine.updatePathHandles(finished);
        }
        hideMagnifier();
      } else {
        Engine.activeTracePath.add(pt);
        s.currentTracePoints.push({ x: pt.x, y: pt.y });
        Engine.updateTraceNodeMarkers();
        // (The whole line is one step in the history, recorded when it's finished.)
      }
    }
    deps.renderDrawings();
    updateMagnifier(e);
    if (deps.refreshUI) deps.refreshUI();
  };

  const onPointerDown = (e: PointerEvent) => {
    pointers.set(e.pointerId, e);
    pointerStartPos.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    lastPointerPos = { clientX: e.clientX, clientY: e.clientY };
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
      isDraggingActiveGroup = false;
      isDraggingItems = false;
      dragHandle = null;
      dragCurve = null;
      pendingBend = null;
      isDrawingGuideline = false;
      isDrawingRectangle = false;
      rectangleStart = null;
      Engine.clearLiveRectanglePreview();
      isDraggingSlash = false;
      activeSlashHandle = null;
      activeBustHandle = null;
      isDrawingSelection = false;
      if (selectionPath) {
        selectionPath.remove();
        selectionPath = null;
      }
      isDraggingCanvas = true;
      const pts = Array.from(pointers.values());
      initialPinchDist = getPinchDist(pts[0], pts[1]);
      initialPinchCenter = getPinchCenter(pts[0], pts[1]);
      initialZoom = Engine.settings.zoom;
      initialPan = { x: Engine.settings.panX, y: Engine.settings.panY };
      return;
    }

    if (pointers.size > 2) {
      isDraggingCanvas = false;
      isDraggingActiveGroup = false;
      return;
    }

    if (pointers.size === 1) {
      if (isSpacePressed || e.button === 1 || e.button === 2 || (e.shiftKey && Engine.settings.activeTool !== "select" && Engine.settings.activeTool !== "node")) {
        isDraggingCanvas = true;
        return;
      }
      
      const s = Engine.settings;
      if (!Engine.paperScope) return;
      const pt = viewToProject(e.clientX, e.clientY);

      // --- FIND PIECES WIZARD / PICKER ---
      if (isFindPiecesWizardActive()) {
        isDraggingCanvas = true;
        return;
      }

      // Check if clicking rotation or scaling handle on selection bounding box
      if ((s.activeTool === "select" || s.activeTool === "layout" || s.activeTool === "stamp" || s.activeTool === "text") && Engine.layoutSelectionGroup) {
        const hitRotate = Engine.layoutSelectionGroup.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: (e.pointerType === "touch" ? 22 : 14) / s.zoom,
          match: (h: paper.HitResult) => !!h.item?.data?.isRotateHandle,
        });
        if (hitRotate && hitRotate.item?.data?.isRotateHandle) {
          isRotatingSelection = true;
          didPushRotateHistory = false;
          rotateCenter = hitRotate.item.data.center;
          rotateStartAngle = pt.subtract(rotateCenter!).angle;
          rotateTargetItem = hitRotate.item.data.targetItem || null;
          applyRotateCursor();
          return;
        }

        const hitScale = Engine.layoutSelectionGroup.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: (e.pointerType === "touch" ? 22 : 14) / s.zoom,
          match: (h: paper.HitResult) => !!h.item?.data?.isScaleHandle,
        });
        if (hitScale && hitScale.item?.data?.isScaleHandle) {
          isScalingSelection = true;
          didPushScaleHistory = false;
          scaleCenter = hitScale.item.data.center || hitScale.item.data.scaleOrigin || hitScale.item.data.targetItem?.bounds?.center;
          scaleStartDistance = Math.max(5, pt.getDistance(scaleCenter!));
          scaleTargetItem = hitScale.item.data.targetItem || null;
          return;
        }
      }

      // --- ALTER TOOL ---
      if (s.activeTool === "alter") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          isDraggingCanvas = true;
          return;
        }
        if (AlterEngine.alterState.mode === "slash_spread") {
          if (AlterEngine.alterState.slashSpreadStep === "slash") {
            alterSlashStart = pt;
            isDraggingSlash = true;
            return;
          } else if (AlterEngine.alterState.slashSpreadStep === "spread") {
            const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
              segments: true,
              fill: true,
              stroke: true,
              tolerance: 15 / s.zoom,
              match: (hit: paper.HitResult) => hit.item?.data?.isSlashHandle !== undefined,
            });

            if (hitHandle?.item?.data?.isSlashHandle) {
              activeSlashHandle = hitHandle.item.data.isSlashHandle;
              return;
            }

            // Also check proximity to p1 or p2 directly
            if (AlterEngine.alterState.slashStart && pt.getDistance(AlterEngine.alterState.slashStart) < 20 / s.zoom) {
              activeSlashHandle = "start";
              return;
            }
            if (AlterEngine.alterState.slashEnd && pt.getDistance(AlterEngine.alterState.slashEnd) < 20 / s.zoom) {
              activeSlashHandle = "end";
              return;
            }

            isDraggingCanvas = true;
            return;
          }
        } else if (AlterEngine.alterState.mode === "bust_adjustment") {
          const isAdjusted = Math.abs(AlterEngine.alterState.spreadAmount) > 1e-4;
          if (isAdjusted) {
            const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
              segments: true,
              fill: true,
              stroke: true,
              tolerance: 15 / s.zoom,
              match: (hit: paper.HitResult) => {
                const hName = hit.item?.data?.isBustHandle;
                return (
                  hName === "sideSeamControl" ||
                  hName === "sideSeamControlUpper" ||
                  hName === "sideSeamControlLower"
                );
              },
            });
            if (hitHandle?.item?.data?.isBustHandle) {
              activeBustHandle = hitHandle.item.data.isBustHandle;
              return;
            }
            const t = AlterEngine.alterState.bustTemplate;
            const armPt = t ? (t.armscyeSide || t.armholePoint1) : null;
            const ctrlPt = t?.sideSeamControl || (t && armPt && t.waistSide ? armPt.add(t.waistSide).multiply(0.5) : null);
            if (ctrlPt && pt.getDistance(ctrlPt) < 20 / s.zoom) {
              activeBustHandle = "sideSeamControl";
              return;
            }
            if (t?.sideSeamControlUpper && pt.getDistance(t.sideSeamControlUpper) < 20 / s.zoom) {
              activeBustHandle = "sideSeamControlUpper";
              return;
            }
            if (t?.sideSeamControlLower && pt.getDistance(t.sideSeamControlLower) < 20 / s.zoom) {
              activeBustHandle = "sideSeamControlLower";
              return;
            }
            isDraggingCanvas = true;
            return;
          }

          const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
            segments: true,
            fill: true,
            stroke: true,
            tolerance: 15 / s.zoom,
            match: (hit: paper.HitResult) => {
              const hName = hit.item?.data?.isBustHandle;
              return hName !== undefined && !hName.startsWith("sideSeamControl");
            },
          });
          if (hitHandle?.item?.data?.isBustHandle) {
            activeBustHandle = hitHandle.item.data.isBustHandle;
            return;
          }
          const t = AlterEngine.alterState.bustTemplate;
          if (t) {
            const handles: Array<[string, paper.Point | null | undefined]> = [
              ["apex", t.apex],
              ["waistSlashStart", t.waistSlashStart],
              ["waistSlashEnd", t.waistSlashEnd],
              ["waistCenter", t.waistCenter],
              ["waistSide", t.waistSide],
              ["shoulderPoint", t.shoulderPoint],
              ["neckPoint", t.neckPoint],
              ["armholePoint4", t.armholePoint4],
              ["armholePoint5", t.armholePoint5],
              ["armscyeSide", t.armscyeSide || t.armholePoint1],
            ];
            for (const [name, handlePt] of handles) {
              if (handlePt && pt.getDistance(handlePt) < 20 / s.zoom) {
                activeBustHandle = name;
                return;
              }
            }
          }
          isDraggingCanvas = true;
          return;
        }
        return;
      }

      // --- 1. PEN / TRACE TOOL ---
      if (s.activeTool === "trace") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          isDraggingCanvas = true;
          return;
        }
        // On a line, between lines: a drag bends it, a select (on pointer up) starts a line there.
        const bend = Engine.activeTracePath ? null : bendableCurveAt(pt, lineTolerance(e));
        if (bend) {
          pendingBend = { ...bend, pt };
          return;
        }
        dropTracePoint(pt, e);
        return;
      }

      // --- 2. NOTCH TOOL ---
      if (s.activeTool === "notch") {
        // A notch that's there already: pick it, so Delete can take it away.
        const notchHit = Engine.paperScope.project.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: (e.pointerType === "touch" ? 12 : 6) / s.zoom,
          match: (hit: paper.HitResult) => !!Engine.notchOf(hit.item) && !Engine.isLayerLocked(hit.item.layer),
        });
        const pickedNotch = notchHit ? Engine.notchOf(notchHit.item) : null;
        Engine.paperScope.project.deselectAll();
        Engine.setActiveNotch(pickedNotch);
        if (pickedNotch) {
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        }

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
              !item.data?.isHelper &&
              !Engine.isLayerLocked(item.layer);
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
              !item.data?.isHelper &&
              !item.data?.isGrainline &&
              !item.data?.isSeamAllowance &&
              !item.data?.isCenterLine &&
              !item.data?.isMirrorLine &&
              !Engine.isLayerLocked(item.layer)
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

        const maxTolerance = 60 / s.zoom;
        if (closestPath && closestLoc && minDist < maxTolerance) {
          Engine.pushHistory();
          // A notch is a long, narrow triangle: its base on the outline, its point going in.
          // More than one sit side by side.
          const length = 14;
          const width = 6;
          const notchGroup = new Engine.paperScope.Group();
          notchGroup.data = { isNotch: true, notchType: s.notchType };
          
          let normal = closestLoc.normal.multiply(-1); // Inward direction
          if (closestPath.closed) {
            const testPt = closestLoc.point.add(normal.multiply(4));
            if (!closestPath.contains(testPt)) {
              normal = normal.multiply(-1);
            }
          }
          const tangent = closestLoc.tangent;
          const p0 = closestLoc.point;
          const color = new Engine.paperScope.Color(Engine.EDIT_ANNOTATION_COLOR);
          
          const drawNotch = (offset: number) => {
            const base = p0.add(tangent.multiply(offset));
            const notch = new Engine.paperScope!.Path([
              base.add(tangent.multiply(-width / 2)),
              base.add(normal.multiply(length)),
              base.add(tangent.multiply(width / 2)),
            ]);
            notch.closed = true;
            notch.data = { isNotch: true };
            notch.fillColor = color;
            notch.strokeColor = color;
            notch.strokeWidth = 1;
            notch.strokeScaling = false;
            notchGroup.addChild(notch);
          };
          
          const nType = Math.max(1, Math.min(5, Math.round(s.notchType || 1)));
          for (let i = 0; i < nType; i++) {
            drawNotch((i - (nType - 1) / 2) * width);
          }
          
          const pathGroup = Engine.getOrCreateGroupForPath(closestPath);
          pathGroup.addChild(notchGroup);
          Engine.saveSettings();
          deps.renderDrawings();
        }
        if (deps.refreshUI) deps.refreshUI();
        return;
      }

      // --- 3. MEASURE / GUIDELINE TOOL ---
      if (s.activeTool === "guideline" || s.activeTool === "measure") {
        if (!Engine.paperScope || !Engine.paperScope.project) return;
        // Start drawing guideline / measure
        if (!guidelineStart) {
          guidelineStart = pt;
          isDrawingGuideline = true;
          Engine.renderLiveGuidelinePreview(guidelineStart, pt);
          updateMagnifier(e);
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        } else {
          // Second click locks in the measurement
          if (pt.getDistance(guidelineStart) > 4 / s.zoom) {
            Engine.addGuideline(guidelineStart, pt, s.fabricDimensions.unit || "in");
          }
          Engine.clearLiveGuidelinePreview();
          isDrawingGuideline = false;
          guidelineStart = null;
          hideMagnifier();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        }
      }

      // --- RECTANGLE TOOL ---
      if (s.activeTool === "rectangle") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          isDraggingCanvas = true;
          return;
        }

        // Check if clicking an existing rectangle to select and drag it
        const hit = Engine.paperScope.project.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: 16 / s.zoom,
          match: (h: paper.HitResult) => !!h.item?.data?.isRectangle && !h.item?.data?.isHelper
        });
        if (hit && hit.item) {
          Engine.paperScope.project.deselectAll();
          hit.item.selected = true;
          Engine.setActiveRectangleItem(hit.item as paper.Path);
          const u = s.rectangleUnit || "in";
          const ppi = u === "in" ? 96 : 96 / 2.54;
          s.rectangleWidth = (hit.item.bounds.width / ppi).toFixed(2);
          s.rectangleHeight = (hit.item.bounds.height / ppi).toFixed(2);
          isDraggingItems = true;
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        }

        // Start drawing rectangle
        isDrawingRectangle = true;
        rectangleStart = pt;
        Engine.paperScope.project.deselectAll();
        Engine.setActiveRectangleItem(null);
        Engine.clearLayoutSelectionBoxes();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        return;
      }

      // --- 4. TEXT TOOL ---
      if (s.activeTool === "text") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          isDraggingCanvas = true;
          return;
        }

        const hitText = Engine.paperScope.project.hitTest(pt, { fill: true, stroke: true, tolerance: 16 / s.zoom });
        let existingText: paper.PointText | null = null;
        if (hitText && hitText.item) {
          let curr: paper.Item | null = hitText.item;
          while (curr && curr.className !== 'PointText' && curr.parent && curr.parent.className !== 'Layer') {
            curr = curr.parent;
          }
          if (curr && curr.className === 'PointText') {
            existingText = curr as paper.PointText;
          }
        }

        if (existingText) {
          Engine.paperScope.project.deselectAll();
          existingText.selected = true;
          s.currentText = existingText.content;
          s.textSize = textSizeOf(existingText);
          isDraggingItems = true;
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          setTimeout(() => {
            const input = document.querySelector('.edit-text-input') as HTMLInputElement;
            if (input) {
              input.focus();
              input.select();
            }
          }, 30);
          return;
        }

        Engine.pushHistory();
        const hit = Engine.paperScope.project.hitTest(pt, { fill: true, stroke: true, tolerance: 20 });
        let targetGroup: paper.Item | null = null;
        if (hit && hit.item) {
          let curr = hit.item;
          while (curr.parent && curr.parent.className === 'Group' && curr.parent.name !== 'Background') {
            targetGroup = curr.parent;
            curr = curr.parent;
          }
        }

        const textItem = new Engine.paperScope.PointText({
          point: pt,
          content: s.currentText || t("Edit.defaultText"),
          fillColor: new Engine.paperScope.Color(Engine.EDIT_TEXT_COLOR),
          fontSize: s.textSize || 72,
          fontFamily: 'sans-serif',
          justification: 'center'
        });
        if (targetGroup) {
          targetGroup.addChild(textItem);
        }
        Engine.paperScope.project.deselectAll();
        textItem.selected = true;
        isDraggingItems = true;
        Engine.saveSettings();
        Engine.updateLayoutSelectionBoxes();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        setTimeout(() => {
          const input = document.querySelector('.edit-text-input') as HTMLInputElement;
          if (input) {
            input.focus();
            input.select();
          }
        }, 30);
        return;
      }

      // --- 5. STAMP TOOL ---
      if (s.activeTool === "stamp") {
        const activeLayer = Engine.getActiveLayer();
        if (Engine.isLayerLocked(activeLayer)) {
          isDraggingCanvas = true;
          return;
        }

        // First check if clicking an existing stamp to select and drag it
        const stampTolerance = (e.pointerType === "touch" ? 22 : 14) / s.zoom;
        const existingStamp = findStampAtPoint(pt, stampTolerance);
        if (existingStamp) {
          Engine.paperScope.project.deselectAll();
          existingStamp.selected = true;
          Engine.setActiveStampItem(existingStamp);
          isDraggingItems = true;
          didPushDragGroupHistory = false;
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        }

        // Clicked canvas: place stamp and allow immediate dragging
        const newStamp = placeStampAt(pt);
        if (newStamp) {
          isDraggingItems = true;
          didPushDragGroupHistory = false;
        }
        return;
      }

      // --- 6. SEAM ALLOWANCE TOOL ---
      if (s.activeTool === "seam_allowance") {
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
            // Already has a seam allowance: clicking a segment selects that segment for editing
            Engine.setActiveSeamAllowancePath(actualPath, clickedCurveIdx);
            Engine.paperScope.project.deselectAll();
            actualPath.selected = true;
            if (actualPath.curves[clickedCurveIdx]) {
              actualPath.curves[clickedCurveIdx].selected = true;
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
        return;
      }

      // --- 7.5 LAYOUT / FABRIC TOOL ---
      // A drag moves a piece; a tap (on release, below) opens its menu.
      if (s.activeTool === "layout") {
        Engine.paperScope.project.deselectAll();
        Engine.clearPathHandles();

        // Find which unlocked, visible group (layer) was tapped
        const layers = Engine.paperScope.project.layers.filter(
          l => l.name !== 'Background' && l.visible && !Engine.isLayerLocked(l)
        );
        let hitLayer: paper.Layer | null = null;

        // 1. Direct stroke/fill hit across all unlocked layers (topmost first)
        for (let i = layers.length - 1; i >= 0; i--) {
          const ly = layers[i];
          const hit = ly.hitTest(pt, {
            fill: true,
            stroke: true,
            segments: true,
            tolerance: (e.pointerType === "touch" ? 22 : 14) / s.zoom,
            match: (h: paper.HitResult) => h.item?.name !== 'fabricBoundary' && !h.item?.data?.isHelper
          });
          if (hit && hit.item) {
            hitLayer = ly;
            break;
          }
        }

        // 2. Fallback: check if tap is inside a closed path or tight content bounds of a layer
        if (!hitLayer) {
          for (let i = layers.length - 1; i >= 0; i--) {
            const ly = layers[i];
            const bounds = Engine.getLayerContentBounds(ly);
            if (bounds && bounds.contains(pt)) {
              hitLayer = ly;
              break;
            }
          }
        }

        if (hitLayer) {
          hitLayer.activate();
          s.activeLayerName = hitLayer.name;
          isDraggingActiveGroup = true;
          didPushDragGroupHistory = false;
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        } else {
          // Tapped empty space in Layout mode: pan the canvas smoothly on touch/mouse
          isDraggingCanvas = true;
        }
        return;
      }

      // --- 8. NODE TOOL (A) ---
      if (s.activeTool === "node") {
        const unlockedLayers = Engine.paperScope.project.layers.filter(
          l => l.name !== 'Background' && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l)
        );

        // 1. Check if adding point to line
        if (s.isAddingPoint) {
          for (let i = unlockedLayers.length - 1; i >= 0; i--) {
            const ly = unlockedLayers[i];
            const hitLine = ly.hitTest(pt, {
              stroke: true,
              tolerance: 15 / s.zoom,
              match: (h: paper.HitResult) => h.item?.className === 'Path' && h.item?.name !== 'fabricBoundary' && !h.item?.data?.isHelper
            });
            if (hitLine && hitLine.item) {
              const targetPath = hitLine.item as paper.Path;
              const loc = hitLine.location || targetPath.getNearestLocation(pt);
              if (loc) {
                Engine.pushHistory();
                ly.activate();
                s.activeLayerName = ly.name;
                targetPath.divideAt(loc);
                s.isAddingPoint = false;
                Engine.paperScope.project.deselectAll();
                targetPath.selected = true;
                Engine.updatePathHandles(targetPath);
                Engine.saveSettings();
                deps.renderDrawings();
                if (deps.refreshUI) deps.refreshUI();
                return;
              }
            }
          }
        }

        // 2. Check if clicking a control handle or vertex handle (moving nodes)
        const handleTolerance = (e.pointerType === "touch" ? 22 : 14) / s.zoom;
        let hitHandle = Engine.paperScope.project.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: handleTolerance,
          match: (h: paper.HitResult) => !!h.item?.data?.isHandle
        });

        if (!hitHandle) {
          const checkPaths = Engine.selectedPathForHandles
            ? [Engine.selectedPathForHandles]
            : unlockedLayers.flatMap(ly => ly.getItems({
                match: (i: paper.Item) => i.className === 'Path' && i.name !== 'fabricBoundary' && !i.data?.isHelper
              }) as paper.Path[]);

          for (const p of checkPaths) {
            for (let i = 0; i < p.segments.length; i++) {
              const seg = p.segments[i];
              const globalPt = p.localToGlobal(seg.point);
              if (pt.getDistance(globalPt) <= handleTolerance) {
                hitHandle = {
                  item: {
                    data: {
                      isHandle: true,
                      handleType: "vertex",
                      segment: seg,
                      segmentIndex: i,
                      path: p
                    }
                  }
                } as any;
                break;
              }
            }
            if (hitHandle) break;
          }
        }

        if (hitHandle && hitHandle.item?.data?.isHandle) {
          const handlePath = hitHandle.item.data.path as paper.Path;
          if (handlePath && Engine.isLayerLocked(handlePath.layer)) {
            return;
          }
          if (hitHandle.item.data.handleType === "vertex") {
            const seg = hitHandle.item.data.segment as paper.Segment;
            const currentSelected = Engine.getSelectedSegmentsForHandles();
            if (e.shiftKey) {
              if (currentSelected.includes(seg)) {
                Engine.setSelectedSegmentsForHandles(currentSelected.filter(s => s !== seg));
              } else {
                Engine.setSelectedSegmentsForHandles([...currentSelected, seg]);
              }
            } else {
              Engine.setSelectedSegmentsForHandles([seg]);
            }
            Engine.updatePathHandles(handlePath);
            if (deps.refreshUI) deps.refreshUI();
          }
          Engine.pushHistory();
          dragHandle = {
            handleType: hitHandle.item.data.handleType,
            segment: hitHandle.item.data.segment,
            path: hitHandle.item.data.path,
          };
          if (hitHandle.item.data.handleType === "vertex") {
            dragStartPt = pt.clone();
            dragNodeStartPoints = Engine.getSelectedSegmentsForHandles().map(s => ({
              seg: s,
              origPoint: s.point.clone()
            }));
          }
          if (e.pointerType === "touch") {
            updateMagnifier(e);
          }
          return;
        }

        // 3. A line between two points: grab it to bend it (picking its path, if it isn't yet)
        const strokeTolerance = lineTolerance(e);
        const bend = bendableCurveAt(pt, strokeTolerance);
        if (bend && (s.nodeSelectTool !== "lasso" || bend.path === Engine.selectedPathForHandles)) {
          if (bend.path !== Engine.selectedPathForHandles) {
            bend.path.layer.activate();
            s.activeLayerName = bend.path.layer.name;
            Engine.paperScope.project.deselectAll();
            Engine.clearSelectedSegmentsForHandles();
            Engine.updatePathHandles(bend.path);
          }
          startBend(bend);
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        }

        // 4. Lasso selection in Node tool
        if (s.nodeSelectTool === "lasso") {
          Engine.pushHistory();
          selectionPath = new Engine.paperScope.Path();
          selectionPath.strokeColor = new Engine.paperScope.Color('#2563eb');
          selectionPath.strokeWidth = 1;
          selectionPath.dashArray = [4, 4];
          selectionPath.strokeScaling = false;
          selectionPath.add(pt);
          isDrawingSelection = true;
          return;
        }

        // 5. Hit-test path to select it and show its nodes
        let hitPath: paper.Path | null = null;
        for (let i = unlockedLayers.length - 1; i >= 0; i--) {
          const ly = unlockedLayers[i];
          const hit = ly.hitTest(pt, {
            stroke: true,
            fill: true,
            tolerance: strokeTolerance,
            match: (h: paper.HitResult) =>
              (h.item?.className === 'Path' || h.item?.className === 'PointText') &&
              h.item?.name !== 'fabricBoundary' &&
              !h.item?.data?.isHelper
          });
          if (hit && hit.item) {
            const item = hit.item;
            if (item.parent && item.parent.className === "Group" && (item.parent.data?.isGrainline || item.parent.data?.isArrowGroup)) {
              const grp = item.parent as paper.Group;
              hitPath = (grp.children.find((c) => c.className === 'Path' && !c.data?.isArrowHead && !c.data?.isHelper) as paper.Path) || null;
            } else if (item.className === 'Path') {
              hitPath = item as paper.Path;
            }
            if (hitPath) {
              ly.activate();
              s.activeLayerName = ly.name;
              break;
            }
          }
        }

        if (hitPath) {
          Engine.paperScope.project.deselectAll();
          hitPath.selected = false;
          Engine.clearSelectedSegmentsForHandles();
          Engine.updatePathHandles(hitPath);
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        } else {
          // Tapped empty space in Node Tool
          if (Engine.getSelectedSegmentsForHandles().length > 0) {
            Engine.clearSelectedSegmentsForHandles();
            Engine.updatePathHandles(Engine.selectedPathForHandles);
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
            return;
          }
          s.activeTool = "select";
          Engine.paperScope.project.deselectAll();
          Engine.clearSelectedSegmentsForHandles();
          Engine.clearPathHandles();
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
          return;
        }
      }

      // --- 9. MOVE TOOL (V) ---
      if (s.activeTool === "select") {
        if (s.selectTool === "lasso") {
          Engine.pushHistory();
          selectionPath = new Engine.paperScope.Path();
          selectionPath.strokeColor = new Engine.paperScope.Color('#2563eb');
          selectionPath.strokeWidth = 1;
          selectionPath.dashArray = [4, 4];
          selectionPath.strokeScaling = false;
          selectionPath.add(pt);
          isDrawingSelection = true;
        } else {
          const unlockedLayers = Engine.paperScope.project.layers.filter(
            l => l.name !== 'Background' && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l)
          );

          let hitItem: paper.Item | null = null;
          let hitLayer: paper.Layer | null = null;
          const selectTolerance = (e.pointerType === "touch" ? 20 : 12) / s.zoom;

          const clickedStamp = findStampAtPoint(pt, selectTolerance);
          if (clickedStamp) {
            Engine.paperScope.project.deselectAll();
            clickedStamp.selected = true;
            Engine.setActiveStampItem(clickedStamp);
            isDraggingItems = true;
            didPushDragGroupHistory = false;
            Engine.clearPathHandles();
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
            return;
          }

          for (let i = unlockedLayers.length - 1; i >= 0; i--) {
            const ly = unlockedLayers[i];
            const hit = ly.hitTest(pt, {
              fill: true,
              stroke: true,
              segments: true,
              tolerance: selectTolerance,
              match: (h: paper.HitResult) => h.item?.name !== 'fabricBoundary' && !h.item?.data?.isHelper
            });
            if (hit && hit.item) {
              hitItem = hit.item;
              hitLayer = ly;
              break;
            }
          }

          // Fallback: check if tap is inside the content bounds of any visible, unlocked group
          if (!hitLayer) {
            for (let i = unlockedLayers.length - 1; i >= 0; i--) {
              const ly = unlockedLayers[i];
              const bounds = Engine.getLayerContentBounds(ly);
              if (bounds && bounds.contains(pt)) {
                hitLayer = ly;
                break;
              }
            }
          }

          if (hitLayer) {
            const now = Date.now();
            const isDoubleTap = (now - lastTapTime < 350) && (Math.hypot(e.clientX - lastTapPos.clientX, e.clientY - lastTapPos.clientY) < 15);
            lastTapTime = now;
            lastTapPos = { clientX: e.clientX, clientY: e.clientY };

            if (isDoubleTap) {
              // Double-click / double-tap piece in Move Tool -> switch to Node Tool for that piece
              s.activeTool = "node";
              hitLayer.activate();
              s.activeLayerName = hitLayer.name;
              Engine.clearLayoutSelectionBoxes();
              const paths = hitLayer.getItems({ match: (i: paper.Item) => i.className === 'Path' && !i.data?.isHelper }) as paper.Path[];
              if (paths.length > 0) {
                Engine.paperScope.project.deselectAll();
                paths[0].selected = true;
                Engine.updatePathHandles(paths[0]);
              }
              deps.renderDrawings();
              if (deps.refreshUI) deps.refreshUI();
              return;
            }

            hitLayer.activate();
            s.activeLayerName = hitLayer.name;

            isDraggingActiveGroup = true;
            didPushDragGroupHistory = false;

            if (hitItem) {
              let target = hitItem;
              let gl: paper.Item | null = hitItem;
              while (gl && !gl.data?.isGrainline && !gl.data?.isStamp && gl.parent && gl.parent.className !== 'Layer') {
                gl = gl.parent;
              }
              if (gl && gl.data?.isGrainline) {
                target = gl;
                Engine.setActiveGrainlineItem(gl as paper.Group);
                if (target.data.grainlineArrows) {
                  Engine.settings.grainlineArrows = target.data.grainlineArrows;
                }
                isDraggingActiveGroup = false;
                isDraggingItems = true;
              } else if (gl && gl.data?.isStamp) {
                target = gl;
                Engine.setActiveStampItem(gl);
                isDraggingActiveGroup = false;
                isDraggingItems = true;
              } else if (target.className === 'PointText') {
                isDraggingActiveGroup = false;
                isDraggingItems = true;
              }

              if (e.shiftKey) {
                target.selected = !target.selected;
              } else if (!target.selected) {
                Engine.paperScope.project.deselectAll();
                target.selected = true;
              }
            } else {
              Engine.paperScope.project.deselectAll();
              Engine.setActiveGrainlineItem(null);
              Engine.setActiveStampItem(null);
              Engine.setActiveSeamAllowancePath(null, -1);
            }

            Engine.clearPathHandles();
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          } else {
            // Clicked empty canvas: deselect and pan canvas
            isDraggingCanvas = true;
            Engine.paperScope.project.deselectAll();
            Engine.clearPathHandles();
            Engine.clearLayoutSelectionBoxes();
            Engine.setActiveGrainlineItem(null);
            Engine.setActiveStampItem(null);
            Engine.setActiveSeamAllowancePath(null, -1);
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          }
        }
      }
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) {
      if (!Engine.paperScope) return;
      const pt = viewToProject(e.clientX, e.clientY);
      const s = Engine.settings;

      updateBendHover(pt, e);

      if (s.activeTool === "trace") {
        updateMagnifier(e);
        if (updateTracePreview(pt)) {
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
          if (isDrawingGuideline && guidelineStart) {
            Engine.renderLiveGuidelinePreview(guidelineStart, pt);
            deps.renderDrawings();
            return;
          }
        } else {
          hideMagnifier();
        }
      }

      if (!isSpacePressed && (s.activeTool === "select" || s.activeTool === "layout" || s.activeTool === "stamp" || s.activeTool === "text") && Engine.layoutSelectionGroup) {
        const hitRotate = Engine.layoutSelectionGroup.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: 14 / s.zoom,
          match: (h: paper.HitResult) => !!h.item?.data?.isRotateHandle,
        });
        if (hitRotate && hitRotate.item?.data?.isRotateHandle) {
          isHoveringRotate = true;
          applyRotateCursor();
        } else if (isHoveringRotate) {
          isHoveringRotate = false;
          restoreCursor();
        }
      } else if (isHoveringRotate) {
        isHoveringRotate = false;
        restoreCursor();
      }

      return;
    }
    pointers.set(e.pointerId, e);

    if (pointers.size === 2) {
      isDragThresholdExceeded = true;
      const pts = Array.from(pointers.values());
      const dist = getPinchDist(pts[0], pts[1]);
      const center = getPinchCenter(pts[0], pts[1]);

      let newZoom = initialZoom * (dist / initialPinchDist);
      newZoom = Math.max(0.1, Math.min(newZoom, 10));

      const rect = wrapper.getBoundingClientRect();
      const halfW = rect.width / 2;
      const halfH = rect.height / 2;
      const initCx = (initialPinchCenter.x - rect.left) - halfW;
      const initCy = (initialPinchCenter.y - rect.top) - halfH;
      const cx = (center.x - rect.left) - halfW;
      const cy = (center.y - rect.top) - halfH;

      const scaleRatio = newZoom / initialZoom;
      const newPanX = cx - (initCx - initialPan.x) * scaleRatio;
      const newPanY = cy - (initCy - initialPan.y) * scaleRatio;

      Engine.settings.zoom = newZoom;
      Engine.settings.panX = newPanX;
      Engine.settings.panY = newPanY;

      deps.updateTransform();
      return;
    }

    if (pointers.size === 1) {
      const s = Engine.settings;
      const startPos = pointerStartPos.get(e.pointerId) || lastPointerPos;
      const distFromStart = Math.hypot(e.clientX - startPos.clientX, e.clientY - startPos.clientY);
      const threshold = e.pointerType === "touch" ? 8 : 4;

      if (!isDragThresholdExceeded) {
        if (distFromStart >= threshold) {
          isDragThresholdExceeded = true;
        } else {
          if (s.activeTool === "trace") {
            updateMagnifier(e);
          }
          return;
        }
      }

      const dxScreen = e.clientX - lastPointerPos.clientX;
      const dyScreen = e.clientY - lastPointerPos.clientY;
      lastPointerPos = { clientX: e.clientX, clientY: e.clientY };

      // Pen: a press on a line that moves bends it.
      if (pendingBend) {
        startBend(pendingBend);
        pendingBend = null;
      }

      if (isRotatingSelection && rotateCenter) {
        applyRotateCursor();
        const pt = viewToProject(e.clientX, e.clientY);
        const currentAngle = pt.subtract(rotateCenter).angle;
        let deltaAngle = currentAngle - rotateStartAngle;
        if (e.shiftKey) {
          deltaAngle = Math.round(deltaAngle / 15) * 15;
        }
        if (Math.abs(deltaAngle) >= 0.5) {
          if (!didPushRotateHistory) {
            Engine.pushHistory();
            didPushRotateHistory = true;
          }
          if (rotateTargetItem) {
            rotateTargetItem.rotate(deltaAngle, rotateCenter!);
          } else {
            const targetLayers = Engine.getSelectedLayers();
            targetLayers.forEach(layer => {
              Engine.rotateLayerItems(layer, deltaAngle, rotateCenter!);
            });
          }
          rotateStartAngle = currentAngle;
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
        }
        return;
      }

      if (isScalingSelection && scaleCenter) {
        const pt = viewToProject(e.clientX, e.clientY);
        const currentDist = pt.getDistance(scaleCenter);
        if (scaleStartDistance > 0) {
          const factor = currentDist / scaleStartDistance;
          if (factor > 0.05 && Math.abs(factor - 1) > 0.005) {
            if (!didPushScaleHistory) {
              Engine.pushHistory();
              didPushScaleHistory = true;
            }
            if (scaleTargetItem) {
              const curW = scaleTargetItem.bounds.width;
              const curH = scaleTargetItem.bounds.height;
              const newW = curW * factor;
              const newH = curH * factor;
              if ((curW === 0 || newW >= 6) && (curH === 0 || newH >= 6) && newW <= 600 && newH <= 600) {
                scaleTargetItem.scale(factor, scaleCenter);
                scaleStartDistance = currentDist;
                Engine.updateLayoutSelectionBoxes();
                deps.renderDrawings();
              }
            }
          }
        }
        return;
      }

      if (isDraggingCanvas) {
        Engine.settings.panX += dxScreen;
        Engine.settings.panY += dyScreen;
        deps.updateTransform();
        return;
      }

      if (isDraggingActiveGroup) {
        const targetLayers = Engine.getSelectedLayers();
        if (targetLayers.length > 0) {
          if (!didPushDragGroupHistory) {
            Engine.pushHistory();
            didPushDragGroupHistory = true;
          }
          const dx = dxScreen / Engine.settings.zoom;
          const dy = dyScreen / Engine.settings.zoom;
          const deltaPt = new Engine.paperScope!.Point(dx, dy);
          targetLayers.forEach(layer => {
            Engine.translateLayerItems(layer, deltaPt);
          });
          Engine.updatePathHandles();
          Engine.updateLayoutSelectionBoxes();
          deps.renderDrawings();
        }
        return;
      }

      if (isDraggingItems) {
        const activeSelectedItems = Engine.paperScope?.project?.selectedItems.filter(
          item => item.name !== 'fabricBoundary' && !item.data?.isHelper && (!item.layer || !Engine.isLayerLocked(item.layer))
        ) || [];
        if (activeSelectedItems.length > 0) {
          if (!didPushDragGroupHistory) {
            Engine.pushHistory();
            didPushDragGroupHistory = true;
          }
          const dx = dxScreen / s.zoom;
          const dy = dyScreen / s.zoom;
          const deltaPt = new Engine.paperScope!.Point(dx, dy);

          const topLevelItems = new Set<paper.Item>();
          activeSelectedItems.forEach(item => {
            let topSelected = item;
            let current = item.parent;
            while (current && current.className !== 'Layer' && current.className !== 'Project') {
              if (current.selected) {
                topSelected = current;
              }
              current = current.parent;
            }
            topLevelItems.add(topSelected);
          });

          topLevelItems.forEach(item => {
            item.position = item.position.add(deltaPt);
          });
          Engine.updateLayoutSelectionBoxes();
          Engine.updatePathHandles();
          deps.renderDrawings();
        }
        return;
      }

      if (!Engine.paperScope) return;
      const pt = viewToProject(e.clientX, e.clientY);

      if (dragHandle) {
        if (dragHandle.handleType === "control1") {
          dragHandle.segment.handleOut = pt.subtract(dragHandle.segment.point);
        } else if (dragHandle.handleType === "control2") {
          dragHandle.segment.handleIn = pt.subtract(dragHandle.segment.point);
        } else if (dragHandle.handleType === "vertex") {
          if (dragNodeStartPoints.length > 0 && dragStartPt) {
            const delta = pt.subtract(dragStartPt);
            for (const item of dragNodeStartPoints) {
              item.seg.point = item.origPoint.add(delta);
            }
          } else {
            dragHandle.segment.point = pt;
          }
        }
        Engine.updatePathHandles(dragHandle.path);
        deps.renderDrawings();
        return;
      }

      if (dragCurve) {
        // The curve goes through the pointer, halfway along it (in the path's own coordinates).
        const curve = dragCurve.curve;
        const local = dragCurve.path.globalToLocal(pt);
        const p1 = curve.segment1.point;
        const p2 = curve.segment2.point;
        const m = p1.add(p2).divide(2);
        const q = local.multiply(2).subtract(m);
        const c1 = p1.add(q.subtract(p1).multiply(2/3));
        const c2 = p2.add(q.subtract(p2).multiply(2/3));
        curve.segment1.handleOut = c1.subtract(p1);
        curve.segment2.handleIn = c2.subtract(p2);
        if (s.activeTool === "node") Engine.updatePathHandles(dragCurve.path);
        showBendHighlight(dragCurve);
        deps.renderDrawings();
        return;
      }

      // Trace line preview & magnifier
      if (s.activeTool === "trace") {
        updateMagnifier(e);
        if (updateTracePreview(pt)) {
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

      // Measure / Guideline dragging & preview
      if (s.activeTool === "guideline" || s.activeTool === "measure") {

        if (isDrawingGuideline && guidelineStart) {
          Engine.renderLiveGuidelinePreview(guidelineStart, pt);
          updateMagnifier(e);
          deps.renderDrawings();
          return;
        }
      }

      // Rectangle live preview
      if (s.activeTool === "rectangle" && isDrawingRectangle && rectangleStart) {
        Engine.renderLiveRectanglePreview(rectangleStart, pt);
        const u = s.rectangleUnit || "in";
        const ppi = u === "in" ? 96 : 96 / 2.54;
        const wPx = Math.abs(pt.x - rectangleStart.x);
        const hPx = Math.abs(pt.y - rectangleStart.y);
        s.rectangleWidth = (wPx / ppi).toFixed(2);
        s.rectangleHeight = (hPx / ppi).toFixed(2);
        deps.renderDrawings();
        return;
      }

      // Slash handle dragging during spread
      if (s.activeTool === "alter" && activeSlashHandle) {
        if (activeSlashHandle === "start" && AlterEngine.alterState.slashEnd) {
          AlterEngine.performSlash(pt, AlterEngine.alterState.slashEnd);
        } else if (activeSlashHandle === "end" && AlterEngine.alterState.slashStart) {
          AlterEngine.performSlash(AlterEngine.alterState.slashStart, pt);
        }
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        return;
      }

      // Slash preview
      if (s.activeTool === "alter" && isDraggingSlash && alterSlashStart) {
        if (!alterSlashPreview) {
          alterSlashPreview = new Engine.paperScope.Path.Line(alterSlashStart, pt);
          alterSlashPreview.strokeColor = new Engine.paperScope.Color("#ef4444");
          alterSlashPreview.dashArray = [3, 3];
          alterSlashPreview.strokeWidth = 1;
          alterSlashPreview.strokeScaling = false;
        } else {
          alterSlashPreview.firstSegment.point = alterSlashStart;
          alterSlashPreview.lastSegment.point = pt;
        }

        const delta = pt.subtract(alterSlashStart);
        let deg = delta.angle;
        if (deg < 0) deg += 360;
        const roundedDeg = Math.round(deg * 10) / 10;
        const mid = alterSlashStart.add(pt).divide(2);

        if (!alterSlashAngleLabel) {
          alterSlashAngleLabel = new Engine.paperScope.PointText({
            point: mid.add(new Engine.paperScope.Point(6 / s.zoom, -6 / s.zoom)),
            content: `${roundedDeg}°`,
            fillColor: new Engine.paperScope.Color("#ef4444"),
            fontSize: 11 / s.zoom,
            fontFamily: "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif",
            fontWeight: "bold",
          });
        } else {
          alterSlashAngleLabel.point = mid.add(new Engine.paperScope.Point(6 / s.zoom, -6 / s.zoom));
          alterSlashAngleLabel.content = `${roundedDeg}°`;
          alterSlashAngleLabel.fontSize = 11 / s.zoom;
        }

        deps.renderDrawings();
        return;
      }

      // Bust template landmark handle dragging
      if (s.activeTool === "alter" && activeBustHandle) {
        AlterEngine.updateBustHandle(activeBustHandle, pt);
        deps.renderDrawings();
        return;
      }

      if ((s.activeTool === "select" || s.activeTool === "node") && isDrawingSelection && selectionPath) {
        const toolMode = s.activeTool === "node" ? s.nodeSelectTool : s.selectTool;
        if (toolMode === "lasso") {
          selectionPath.add(pt);
        }
      }
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const pt = viewToProject(e.clientX, e.clientY);
    const s = Engine.settings;

    // Pen: a press on a line that didn't move drops a point there.
    if (pendingBend) {
      const at = pendingBend.pt;
      pendingBend = null;
      dropTracePoint(at, e);
    }

    if (dragHandle || dragCurve) {
      if (dragCurve) clearBendHover();
      dragHandle = null;
      dragCurve = null;
      dragNodeStartPoints = [];
      dragStartPt = null;
      hideMagnifier();
      Engine.saveSettings();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (isDraggingItems) {
      isDraggingItems = false;
      if (didPushDragGroupHistory) {
        Engine.saveSettings();
      }
    }

    if (isScalingSelection) {
      isScalingSelection = false;
      if (scaleTargetItem && scaleTargetItem.data?.isStamp) {
        const dim = Math.max(scaleTargetItem.bounds.width, scaleTargetItem.bounds.height);
        if (dim > 0) {
          Engine.settings.stampSize = Math.round(dim);
        }
      }
      // Resizing text sets the size for the next one.
      if (scaleTargetItem && scaleTargetItem.className === "PointText") {
        Engine.settings.textSize = textSizeOf(scaleTargetItem as paper.PointText);
      }
      scaleCenter = null;
      scaleTargetItem = null;
      if (didPushScaleHistory) {
        Engine.saveSettings();
      }
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (isRotatingSelection) {
      isRotatingSelection = false;
      rotateCenter = null;
      rotateTargetItem = null;
      if (didPushRotateHistory) {
        Engine.saveSettings();
      }
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      restoreCursor();
    }

    if (isHoveringRotate) {
      isHoveringRotate = false;
      restoreCursor();
    }

    if (isDraggingActiveGroup) {
      isDraggingActiveGroup = false;
      if (didPushDragGroupHistory) {
        Engine.saveSettings();
        // Laying out: the drawer's fabric used and left follows the piece moved.
        if (s.activeTool === "layout" && deps.refreshUI) deps.refreshUI();
      }
    }

    // Measure / Guideline drag-to-draw or handle drag completion
    if (s.activeTool === "guideline" || s.activeTool === "measure") {
      if (isDrawingGuideline && guidelineStart) {
        if (pt.getDistance(guidelineStart) > 12 / s.zoom) {
          Engine.addGuideline(guidelineStart, pt, s.fabricDimensions.unit || "in");
          Engine.clearLiveGuidelinePreview();
          isDrawingGuideline = false;
          guidelineStart = null;
          hideMagnifier();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        }
      }
    }

    // Rectangle drag-to-draw completion
    if (s.activeTool === "rectangle") {
      if (isDrawingRectangle && rectangleStart) {
        Engine.clearLiveRectanglePreview();
        isDrawingRectangle = false;
        const dist = pt.getDistance(rectangleStart);
        if (dist > 6 / s.zoom) {
          Engine.pushHistory();
          const from = new Engine.paperScope!.Point(Math.min(rectangleStart.x, pt.x), Math.min(rectangleStart.y, pt.y));
          const to = new Engine.paperScope!.Point(Math.max(rectangleStart.x, pt.x), Math.max(rectangleStart.y, pt.y));
          const rect = new Engine.paperScope!.Path.Rectangle(from, to);
          rect.strokeColor = new Engine.paperScope!.Color(0, 0, 0);
          rect.strokeWidth = 1;
          rect.strokeScaling = false;
          rect.data = { isRectangle: true };
          rect.name = "Rectangle";

          const activeLayer = Engine.getActiveLayer();
          if (activeLayer) {
            activeLayer.addChild(rect);
          }
          Engine.paperScope!.project.deselectAll();
          rect.selected = true;
          Engine.setActiveRectangleItem(rect);
          const u = s.rectangleUnit || "in";
          const ppi = u === "in" ? 96 : 96 / 2.54;
          s.rectangleWidth = (rect.bounds.width / ppi).toFixed(2);
          s.rectangleHeight = (rect.bounds.height / ppi).toFixed(2);
          Engine.saveSettings();
        } else {
          // A tap: one the size showing in the toolbar, centred there (as in the project view).
          Engine.createRectangle(undefined, undefined, undefined, rectangleStart);
          Engine.updateLayoutSelectionBoxes();
        }
        rectangleStart = null;
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }

    // Slash drag completion
    if (s.activeTool === "alter" && isDraggingSlash && alterSlashStart) {
      if (alterSlashPreview) {
        alterSlashPreview.remove();
        alterSlashPreview = null;
      }
      if (alterSlashAngleLabel) {
        alterSlashAngleLabel.remove();
        alterSlashAngleLabel = null;
      }
      if (pt.getDistance(alterSlashStart) > 10 / s.zoom) {
        AlterEngine.performSlash(alterSlashStart, pt);
      }
      alterSlashStart = null;
      isDraggingSlash = false;
      activeSlashHandle = null;
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (activeSlashHandle) {
      activeSlashHandle = null;
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (activeBustHandle) {
      activeBustHandle = null;
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    pointers.delete(e.pointerId);
    pointerStartPos.delete(e.pointerId);

    if (pointers.size === 1) {
      const remaining = Array.from(pointers.values())[0];
      lastPointerPos = { clientX: remaining.clientX, clientY: remaining.clientY };
    }

    if (pointers.size === 0) {
      isDraggingCanvas = false;
      isDraggingActiveGroup = false;
      isDraggingItems = false;

      if (isFindPiecesWizardActive() && !hadMultiplePointers && !isDragThresholdExceeded) {
        if (handleFindPiecesCanvasPick(pt, s.zoom)) {
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        }
      }

      if (isChoosingPieces() && !hadMultiplePointers && !isDragThresholdExceeded) {
        handleLayoutChoiceTap(pt, s.zoom, { x: e.clientX, y: e.clientY }, () => {
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        });
      }

      // Multi-touch quick tap: 2 fingers = Undo, 3 fingers = Redo
      if (hadMultiplePointers && !isDragThresholdExceeded && (Date.now() - touchStartTime < 350)) {
        if (touchStartCount === 2) {
          if (Engine.undo()) {
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          }
        } else if (touchStartCount === 3) {
          if (Engine.redo()) {
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          }
        }
      }
      hadMultiplePointers = false;
      touchStartCount = 0;
      
      if (isDrawingSelection && selectionPath) {
        selectionPath.closed = true;
        if (s.activeTool === "node") {
          Engine.selectNodesInPath(selectionPath, e.shiftKey);
        } else {
          Engine.selectItemsInPath(selectionPath);
        }
        selectionPath.remove();
        selectionPath = null;
        isDrawingSelection = false;
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }
  };

  const stopDragging = () => {
    hideMagnifier();
    pendingBend = null;

    if (dragHandle || dragCurve) {
      if (dragCurve) clearBendHover();
      dragHandle = null;
      dragCurve = null;
      dragNodeStartPoints = [];
      dragStartPt = null;
      Engine.saveSettings();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (isDraggingItems) {
      isDraggingItems = false;
      if (didPushDragGroupHistory) {
        Engine.saveSettings();
      }
    }

    if (isScalingSelection) {
      isScalingSelection = false;
      if (scaleTargetItem && scaleTargetItem.data?.isStamp) {
        const dim = Math.max(scaleTargetItem.bounds.width, scaleTargetItem.bounds.height);
        if (dim > 0) {
          Engine.settings.stampSize = Math.round(dim);
        }
      }
      scaleCenter = null;
      scaleTargetItem = null;
      if (didPushScaleHistory) {
        Engine.saveSettings();
      }
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (isRotatingSelection) {
      isRotatingSelection = false;
      rotateCenter = null;
      rotateTargetItem = null;
      if (didPushRotateHistory) {
        Engine.saveSettings();
      }
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      restoreCursor();
    }

    if (isHoveringRotate) {
      isHoveringRotate = false;
      restoreCursor();
    }

    if (isDraggingActiveGroup) {
      isDraggingActiveGroup = false;
      if (didPushDragGroupHistory) {
        Engine.saveSettings();
      }
    }

    if (isDrawingGuideline) {
      isDrawingGuideline = false;
      guidelineStart = null;
      Engine.clearLiveGuidelinePreview();
      deps.renderDrawings();
    }

    if (isDrawingRectangle) {
      isDrawingRectangle = false;
      rectangleStart = null;
      Engine.clearLiveRectanglePreview();
      deps.renderDrawings();
    }

    if (isDraggingSlash) {
      isDraggingSlash = false;
      if (alterSlashPreview) {
        alterSlashPreview.remove();
        alterSlashPreview = null;
      }
      if (alterSlashAngleLabel) {
        alterSlashAngleLabel.remove();
        alterSlashAngleLabel = null;
      }
      alterSlashStart = null;
      activeSlashHandle = null;
      deps.renderDrawings();
    }

    if (activeSlashHandle) {
      activeSlashHandle = null;
      deps.renderDrawings();
    }

    if (activeBustHandle) {
      activeBustHandle = null;
      deps.renderDrawings();
    }

    if (isDrawingSelection && selectionPath) {
      selectionPath.remove();
      selectionPath = null;
      isDrawingSelection = false;
      deps.renderDrawings();
    }

    isDraggingCanvas = false;
    isDraggingActiveGroup = false;
    isDraggingItems = false;
    isDragThresholdExceeded = false;
    pointers.clear();
    pointerStartPos.clear();
    hadMultiplePointers = false;
    touchStartCount = 0;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if (e.code === "Space") {
      if (!isSpacePressed) {
        isSpacePressed = true;
        wrapper.style.cursor = "grab";
        if (deps.canvas) deps.canvas.style.cursor = "grab";
      }
      e.preventDefault();
      return;
    }

    if (e.key === "Backspace" || e.key === "Delete") {
      if (deleteForTool()) {
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "C")) {
      e.preventDefault();
      Engine.copySelection();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === "v" || e.key === "V")) {
      e.preventDefault();
      Engine.pasteClipboard();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D")) {
      e.preventDefault();
      Engine.duplicateSelection();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return;
    }

    if (e.key === "Enter" || e.key === "Escape") {
      hideMagnifier();
      if (Engine.activeTracePath) {
        if (tracePreviewLine) { tracePreviewLine.remove(); tracePreviewLine = null; }
        if (e.key === "Enter") {
          const finished = Engine.finishActiveTrace();
          Engine.settings.activeTool = "node";
          if (finished) {
            Engine.updatePathHandles(finished);
          }
        } else {
          Engine.cancelActiveTrace();
        }
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        return;
      }
      if (isDrawingGuideline) {
        Engine.clearLiveGuidelinePreview();
        isDrawingGuideline = false;
        guidelineStart = null;
        deps.renderDrawings();
        return;
      }
      if (isDrawingRectangle) {
        Engine.clearLiveRectanglePreview();
        isDrawingRectangle = false;
        rectangleStart = null;
        deps.renderDrawings();
        return;
      }
      if (e.key === "Escape" && Engine.settings.activeTool === "node") {
        Engine.settings.activeTool = "select";
        Engine.clearPathHandles();
        Engine.updateLayoutSelectionBoxes();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        return;
      }
      if (Engine.settings.activeTool === "alter") {
        if (alterSlashPreview) { alterSlashPreview.remove(); alterSlashPreview = null; }
        if (alterSlashAngleLabel) { alterSlashAngleLabel.remove(); alterSlashAngleLabel = null; }
        alterSlashStart = null;
        isDraggingSlash = false;
        activeBustHandle = null;
        AlterEngine.cancelAlteration();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
      e.preventDefault();
      deps.onSave?.();
      return;
    }

    const isUndo = (e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z" || e.key === "u" || e.key === "U" || e.code === "KeyZ" || e.code === "KeyU");
    if (isUndo) {
      e.preventDefault();
      if (e.shiftKey) {
        if (Engine.redo()) {
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        }
      } else {
        if (AlterEngine.alterState.mode !== "none") {
          if (alterSlashPreview) { alterSlashPreview.remove(); alterSlashPreview = null; }
          if (alterSlashAngleLabel) { alterSlashAngleLabel.remove(); alterSlashAngleLabel = null; }
          alterSlashStart = null;
          isDraggingSlash = false;
          activeBustHandle = null;
          AlterEngine.cancelAlteration();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        } else if (Engine.undo()) {
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        }
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) {
      e.preventDefault();
      if (Engine.redo()) {
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
      return;
    }

    // The tools, turn and flip: from the shortcut registry, handled by the view.
    const id = findShortcut(e, "edit");
    if (id && deps.onShortcut?.(id)) {
      e.preventDefault();
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey) {
      const zoomFactor = Math.pow(1.01, -e.deltaY);
      let newZoom = Engine.settings.zoom * zoomFactor;
      newZoom = Math.max(0.1, Math.min(newZoom, 10));

      const rect = wrapper.getBoundingClientRect();
      const cx = (e.clientX - rect.left) - rect.width / 2;
      const cy = (e.clientY - rect.top) - rect.height / 2;

      const scaleRatio = newZoom / Engine.settings.zoom;
      Engine.settings.panX = cx - (cx - Engine.settings.panX) * scaleRatio;
      Engine.settings.panY = cy - (cy - Engine.settings.panY) * scaleRatio;
      Engine.settings.zoom = newZoom;
    } else {
      Engine.settings.panX -= e.deltaX;
      Engine.settings.panY -= e.deltaY;
    }
    
    deps.updateTransform();
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "Space") {
      isSpacePressed = false;
      restoreCursor();
    }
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
    const pt = viewToProject(e.clientX, e.clientY);
    placeStampAt(pt, icon);
  };

  wrapper.addEventListener("pointerdown", onPointerDown);
  wrapper.addEventListener("pointermove", onPointerMove);
  wrapper.addEventListener("pointerup", onPointerUp);
  wrapper.addEventListener("pointercancel", stopDragging);
  wrapper.addEventListener("pointerleave", stopDragging);
  window.addEventListener("pointerup", stopDragging);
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
    wrapper.removeEventListener("pointerleave", stopDragging);
    window.removeEventListener("pointerup", stopDragging);
    wrapper.removeEventListener("dragover", onDragOver);
    wrapper.removeEventListener("drop", onDrop);
    wrapper.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
