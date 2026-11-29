import { findShortcut, type ShortcutId } from "@/lib/shortcuts";
import { drawMagnified, getMagnifierPosition, loupeSize, type MagnifierCallout } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { layoutLayerAt } from "@/views/edit/layout-pieces";
import { cancelJoiningPieces, handleJoinPiecesTap, isJoiningPieces } from "@/views/edit/join-pieces";
import { deleteForTool } from "@/views/edit/delete";
import { t } from "@/lib/i18n";
import {
  closeFindPiecesWizard,
  handleFindPiecesCanvasPick,
  isFindPiecesWizardActive,
  stopJoiningPieces,
} from "@/views/edit/find-pieces";
import paper from "paper";
import { getMoveCursor, getResizeCursor, getRotateCursor } from "./rotate-cursor";
import { inkKey, styleGuideLine } from "./engine/ink";
import { nudgeTarget, type PenNudge } from "./pen-nudge";
import { editTextOnPattern, finishTextEditing } from "./text-editor";
import {
  cancelPickingLine,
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
} from "./cutting";

/** Screen pixels between the lasso's points. */
const LASSO_STEP_PX = 3;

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
    /** Pen: the loupe with arrows for moving the point just dropped (touch). */
    penNudge?: PenNudge | null;
    updateTransform: () => void;
    renderDrawings: () => void;
    refreshUI?: () => void;
    onSave?: () => void;
    /** A shortcut from the registry (src/lib/shortcuts.ts) for the view to handle: true if it did. */
    onShortcut?: (id: ShortcutId) => boolean;
    onFabricPicked?: () => void;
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
  let rotateRawAngle = 0;
  let rotateTargetItem: paper.Item | null = null;
  let isScalingSelection = false;
  let didPushScaleHistory = false;
  let scaleCenter: paper.Point | null = null;
  let scaleStartDistance = 0;
  let scaleTargetItem: paper.Item | null = null;
  let lastTapTime = -Infinity;
  let lastTapPos = { clientX: 0, clientY: 0 };
  let hoveringHandleCursor: "move" | "rotate" | "resize" | null = null;
  /**
   * Turning the bust template by its Turn button: what it turns about, the pointer's last angle
   * round it, how far it's been dragged round, and how far the template's turned (snapped).
   */
  let bustMove: { last: paper.Point; moved: boolean } | null = null;
  let bustTurn: { centre: paper.Point; lastAngle: number; raw: number; applied: number } | null = null;
  /** The bust template's Flip button is pressed: it flips when let go, unless dragged. */
  let pendingBustFlip = false;
  let isTwisting = false;
  let twistLayer: paper.Layer | null = null;
  let twistAngle = 0;
  let twistRawTurn = 0;
  let twistAppliedTurn = 0;
  let twistMid: paper.Point | null = null;
  let didPushTwistHistory = false;

  const normalizeAngleDelta = (deg: number) => ((deg + 540) % 360) - 180;
  const finishTransform = (didPushHistory: boolean) => {
    if (didPushHistory) Engine.saveSettings();
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
  };

  const applyHandleCursor = (kind: "move" | "rotate" | "resize") => {
    wrapper.dataset.cursor = kind;
    const cursor = kind === "move" ? getMoveCursor() : kind === "resize" ? getResizeCursor() : getRotateCursor();
    if (wrapper.style.cursor !== cursor) {
      wrapper.style.cursor = cursor;
    }
    if (deps.canvas && deps.canvas.style.cursor !== cursor) {
      deps.canvas.style.cursor = cursor;
    }
  };
  const applyRotateCursor = () => applyHandleCursor("rotate");

  const restoreCursor = () => {
    delete wrapper.dataset.cursor;
    if (deps.updateCursor) {
      deps.updateCursor();
    } else {
      wrapper.style.cursor = "";
      if (deps.canvas) deps.canvas.style.cursor = "";
    }
  };

  /** Lets go of the bust template's Move button: the piece is cut again where the template is now. */
  const endBustMove = () => {
    if (!bustMove) return;
    const moved = bustMove.moved;
    bustMove = null;
    restoreCursor();
    if (!moved) return;
    AlterEngine.refreshBustWorkflow();
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
  };

  /** Lets go of the bust template's Turn button: the piece is cut again where the template is now. */
  const endBustTurn = () => {
    if (!bustTurn) return;
    const turned = bustTurn.applied !== 0;
    bustTurn = null;
    restoreCursor();
    if (!turned) return;
    AlterEngine.refreshBustWorkflow();
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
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
    // The same size and way round as the last stamp that was resized or turned.
    const size = s.stampSize || 20;
    const rotation = s.stampRotation || 0;
    stampGroup.data = { isStamp: true, icon, size, rotation };

    Engine.drawStampMarks(stampGroup, icon, pt, size);
    if (rotation) stampGroup.rotate(rotation, pt);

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
  /** Pressed on an unselected item: a drag pans; a tap (on release) selects it. */
  let pendingTapAction: (() => void) | null = null;
  let isDraggingActiveGroup = false;
  /** Select tool: clicked an already-picked piece, so a release without dragging deselects it. */
  let pendingDeselectPiece = false;
  /** The copy on a fabric being dragged. */
  let layoutDragLayer: paper.Group | null = null;
  let didPushDragGroupHistory = false;
  let activeSlashHandle: "start" | "end" | null = null;
  /** Adding a seam: the point of it pressed (moved if dragged, picked if not), and whether it was a double tap (which deletes it). */
  let activeSeamPoint: number | null = null;
  let seamPointDoubleTap = false;
  /** Adding a seam: the stretch of its line pressed, which bends if dragged and gets a point if not. */
  let pendingSeamLine: { curve: number; pt: paper.Point } | null = null;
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

  /** Where the loupe last looked, to draw it again when the view pans under a still pointer. */
  let loupeAt: Pick<PointerEvent, "clientX" | "clientY" | "pointerType"> | null = null;

  const updateMagnifier = (e: Pick<PointerEvent, "clientX" | "clientY" | "pointerType">) => {
    if (!deps.magnifier || !deps.magCanvas || !deps.canvas) return;
    loupeAt = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
    const { magnifier, magCanvas, canvas } = deps;
    const magSize = loupeSize(e.pointerType);
    magnifier.style.display = "block";
    magnifier.style.width = `${magSize}px`;
    magnifier.style.height = `${magSize}px`;

    const magPos = deps.callout
      ? deps.callout.place(e.clientX, e.clientY, magSize, { pointerType: e.pointerType, zoom: 2.5 })
      : getMagnifierPosition({ cursorX: e.clientX, cursorY: e.clientY, magWidth: magSize, magHeight: magSize });
    magnifier.style.left = `${magPos.left}px`;
    magnifier.style.top = `${magPos.top}px`;

    Engine.drawWithoutPointMarkers(() => drawMagnified(canvas, magCanvas, magSize, e.clientX, e.clientY, 2.5));

    if (deps.callout) {
      deps.callout.update(e.clientX, e.clientY, magPos.left, magPos.top, magSize, 2.5);
    }
  };

  /** The view panned or zoomed: what the loupe shows moved with it. */
  const refreshMagnifier = () => {
    if (!loupeAt || deps.magnifier?.style.display !== "block") return;
    Engine.paperScope?.view.update();
    updateMagnifier(loupeAt);
  };

  const hideMagnifier = () => {
    loupeAt = null;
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
  let rectSelectStart: paper.Point | null = null;
  let isDrawingSelection = false;

  /**
   * Puts a helper that follows the pointer at the very top, with the pen's points. There it's
   * drawn apart from the pattern, which isn't drawn again each time it moves (see pan-snapshot).
   */
  const putOnTop = <T extends paper.Item>(item: T): T => {
    const top = Engine.getTopVisibleLayer();
    if (top && top.visible && item !== top.lastChild) {
      if (item.parent !== top) top.addChild(item);
      else item.bringToFront();
    }
    return item;
  };

  /**
   * Starts drawing round or across things to choose them. Choosing isn't a change, so there's
   * nothing for the history. The pointer is captured so letting go over a toolbar still finishes.
   */
  const startSelectionShape = (path: paper.Path, e: PointerEvent) => {
    styleGuideLine(path);
    path.fillColor = inkKey(0.06);
    putOnTop(path);
    selectionPath = path;
    isDrawingSelection = true;
    try {
      wrapper.setPointerCapture(e.pointerId);
    } catch {}
  };

  const startLasso = (pt: paper.Point, e: PointerEvent) => {
    if (!Engine.paperScope) return;
    const path = new Engine.paperScope.Path();
    path.add(pt);
    rectSelectStart = null;
    startSelectionShape(path, e);
  };

  const startRectSelect = (pt: paper.Point, e: PointerEvent) => {
    if (!Engine.paperScope) return;
    const path = new Engine.paperScope.Path.Rectangle(pt, pt);
    path.data = { isBox: true };
    rectSelectStart = pt.clone();
    startSelectionShape(path, e);
  };
  /** Lets go of everything picked, on the canvas and in the toolbar. */
  const letGoOfEverything = () => {
    if (!Engine.paperScope) return;
    Engine.setPiecePicked(false);
    Engine.setSelectMore(false);
    Engine.paperScope.project.deselectAll();
    Engine.clearPathHandles();
    Engine.clearLayoutSelectionBoxes();
    Engine.setActiveGrainlineItem(null);
    Engine.setActiveStampItem(null);
    Engine.setActiveSeamAllowancePath(null, -1);
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
  };

  /**
   * Style: a tap on a line or text picks all the lines or texts drawn like it, in every piece
   * (Select more or Shift adds another style). A drag pans, and a press on what's picked moves it.
   */
  const pickStyleAt = (pt: paper.Point, e: PointerEvent) => {
    if (!Engine.paperScope) return;
    const layers = Engine.paperScope.project.layers.filter(
      (l) => l.name !== "Background" && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l),
    );
    const tolerance = (e.pointerType === "touch" ? 20 : 12) / Engine.settings.zoom;
    let hit: paper.Item | null = null;
    for (let i = layers.length - 1; i >= 0 && !hit; i--) {
      hit = layers[i].hitTest(pt, {
        fill: true,
        stroke: true,
        tolerance,
        match: (h: paper.HitResult) => h.item?.name !== "fabricBoundary" && Engine.styleKeyOf(h.item) !== null,
      })?.item ?? null;
    }
    isDraggingCanvas = true;
    if (!hit) {
      letGoOfEverything();
      return;
    }
    const picked = hit;
    const additive = e.shiftKey || Engine.isSelectMore();
    if (picked.selected && !additive) {
      isDraggingCanvas = false;
      isDraggingItems = true;
      didPushDragGroupHistory = false;
      return;
    }
    pendingTapAction = () => {
      Engine.setPiecePicked(false);
      Engine.setActiveGrainlineItem(null);
      Engine.setActiveStampItem(null);
      Engine.pickStyleOf(layers, picked, additive);
      if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
      Engine.setPickedPath(null);
      Engine.clearPathHandles();
      Engine.updateLayoutSelectionBoxes();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    };
  };

  let isDraggingItems = false;
  let tracePreviewLine: paper.Path.Line | null = null;
  let isDrawingGuideline = false;
  /** Measure: the end of the measurement being dragged, and whether its step's been recorded. */
  let draggingMeasureEnd: { end: 0 | 1; recorded: boolean } | null = null;
  let guidelineStart: paper.Point | null = null;
  let isDrawingRectangle = false;
  let rectangleStart: paper.Point | null = null;
  /** A point being dragged (with the others picked). */
  let dragHandle: { segment: paper.Segment; path: paper.Path } | null = null;
  let dragNodeStartPoints: Array<{ seg: paper.Segment; origPoint: paper.Point }> = [];
  let dragStartPt: paper.Point | null = null;

  // ---- Bending a line (Pen): grab a line between its points and drag it into a curve. The points
  // tool highlights the line the same way, and adds a waypoint to it. ----
  type Bend = { curve: paper.Curve; path: paper.Path };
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
  /** Notch: pressed, not on a notch: it's placed on the nearest line where the pointer's let go. */
  let pendingNotch = false;
  /** Notch: where it would go, shown while the pointer's down. */
  let notchPreview: paper.Group | null = null;

  const isHelperItem = (item: paper.Item | null | undefined): boolean => {
    let curr: paper.Item | null | undefined = item;
    while (curr && curr.className !== "Layer") {
      if (curr.data?.isHelper || curr.data?.isHandle) return true;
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
          !isHelperItem(item) &&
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
          !isHelperItem(item) &&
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
    Engine.drawNotchMarks(notchGroup, loc.point, loc.tangent, inward, Engine.settings.notchType);
    return notchGroup;
  };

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
    if (!spot) return;
    Engine.pushHistory();
    const notchGroup = makeNotch(spot.path, spot.loc);
    Engine.getOrCreateGroupForPath(spot.path).addChild(notchGroup);
    // Picked, so it can be deleted or given more marks straight away.
    Engine.paperScope?.project.deselectAll();
    Engine.setActiveNotch(notchGroup);
    Engine.saveSettings();
  };

  /** A text pressed to write in: opened on the pattern when it's let go, unless it was dragged. */
  let pendingTextEdit: paper.PointText | null = null;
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

  /**
   * The path under pt, in any piece that's shown and not locked, with its piece made the active
   * one. Of the lines near enough, the nearest: zoomed out, a big pattern has several lines within
   * reach of the pointer, and the one drawn on top isn't always the one meant. A grainline or
   * arrow gives its line. Null when there's none.
   */
  const pathAt = (pt: paper.Point, tolerance: number): paper.Path | null => {
    const project = Engine.paperScope?.project;
    if (!project) return null;
    const layers = project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l));
    let best: { path: paper.Path; layer: paper.Layer; dist: number } | null = null;
    for (let i = layers.length - 1; i >= 0; i--) {
      const ly = layers[i];
      const hits = ly.hitTestAll(pt, {
        stroke: true,
        fill: true,
        tolerance,
        match: (h: paper.HitResult) =>
          (h.item?.className === "Path" || h.item?.className === "PointText") &&
          h.item?.name !== "fabricBoundary" &&
          // Not what's drawn over the pattern: the points shown, the box.
          !h.item?.data?.isHelper &&
          !h.item?.data?.isHandle &&
          !h.item?.parent?.data?.isHelper,
      });
      for (const hit of hits) {
        const item = hit.item;
        let path: paper.Path | null = null;
        if (item.parent && item.parent.className === "Group" && (item.parent.data?.isGrainline || item.parent.data?.isArrowGroup)) {
          path = (item.parent.children.find((c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper) as paper.Path) || null;
        } else if (item.className === "Path") {
          path = item as paper.Path;
        }
        if (!path) continue;
        // How far the line is from the pointer (inside a filled shape counts as on it).
        const local = path.globalToLocal(pt);
        const dist = hit.type === "fill" ? tolerance : path.localToGlobal(path.getNearestPoint(local)).getDistance(pt);
        if (!best || dist < best.dist) best = { path, layer: ly, dist };
      }
    }
    if (!best) return null;
    best.layer.activate();
    Engine.settings.activeLayerName = best.layer.name;
    return best.path;
  };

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



  /** How far a line is from pt (inside a filled shape isn't on its line). */
  const distanceTo = (path: paper.Path, pt: paper.Point) => path.localToGlobal(path.getNearestPoint(path.globalToLocal(pt))).getDistance(pt);

  /** Select: a whole piece picked, to move or turn (rather than lines of it). */
  const pickPiece = (layer: paper.Layer) => {
    Engine.paperScope?.project.deselectAll();
    Engine.setActiveGrainlineItem(null);
    Engine.setActiveStampItem(null);
    Engine.setActiveSeamAllowancePath(null, -1);
    Engine.setPickedPath(null);
    layer.activate();
    Engine.settings.activeLayerName = layer.name;
    Engine.setPiecePicked(true);
    Engine.clearPathHandles();
    Engine.updateLayoutSelectionBoxes();
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
  };

  /** Collects bendable paths whose cached bounds come within `pad` of `pt`, recursing into
   * visible unlocked containers whose bounds also pass so transformed groups work too. */
  const collectBendablePaths = (
    container: paper.Item,
    localPt: paper.Point,
    localTol: number,
    localPad: number,
    out: { path: paper.Path; hitPt: paper.Point; hitTol: number; parent: paper.Item }[],
  ) => {
    const children = container.children;
    if (!children) return;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (!child.visible || child.locked) continue;
      if (child.name === "fabricBoundary" || child.data?.isHelper) continue;
      if (child.data?.isGrainline || child.data?.isArrowGroup || child.data?.isStamp) continue;
      const b = child.bounds;
      if (
        !b ||
        localPt.x < b.left - localPad ||
        localPt.x > b.right + localPad ||
        localPt.y < b.top - localPad ||
        localPt.y > b.bottom + localPad
      ) {
        continue;
      }
      if (child.className === "Group" || child.className === "CompoundPath") {
        const m = child.matrix;
        let childPt = localPt;
        let childTol = localTol;
        let childPad = localPad;
        if (!m.isIdentity()) {
          childPt = m.inverseTransform(localPt);
          const det = Math.abs(m.a * m.d - m.b * m.c);
          if (det > 1e-9) {
            const invScale = Math.max(Math.hypot(m.d, -m.b), Math.hypot(-m.c, m.a)) / det;
            childTol *= invScale;
            childPad *= invScale;
          }
        }
        collectBendablePaths(child, childPt, childTol, childPad, out);
      } else if (child.className === "Path" && isBendable(child)) {
        out.push({ path: child as paper.Path, hitPt: localPt, hitTol: localTol, parent: container });
      }
    }
  };

  /** The line (between two points of a path) under pt, or null; near a point, the point is what's grabbed. */
  const bendableCurveAt = (pt: paper.Point, tolerance: number): Bend | null => {
    const project = Engine.paperScope?.project;
    if (!project) return null;
    const layers = project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l));
    const pad = tolerance * 1.5 + 4;
    const candidates: { path: paper.Path; hitPt: paper.Point; hitTol: number; parent: paper.Item }[] = [];
    for (let i = layers.length - 1; i >= 0; i--) {
      const ly = layers[i];
      const lyM = ly.matrix;
      if (lyM.isIdentity()) {
        collectBendablePaths(ly, pt, tolerance, pad, candidates);
      } else {
        const det = Math.abs(lyM.a * lyM.d - lyM.b * lyM.c);
        const invScale = det > 1e-9 ? Math.max(Math.hypot(lyM.d, -lyM.b), Math.hypot(-lyM.c, lyM.a)) / det : 1;
        collectBendablePaths(ly, lyM.inverseTransform(pt), tolerance * invScale, pad * invScale, candidates);
      }
    }
    // The nearest line within reach, not the one drawn on top (see pathAt).
    let best: { bend: Bend; dist: number } | null = null;
    for (const c of candidates) {
      const parentIdentity = c.parent.className === "Layer" && c.parent.matrix.isIdentity();
      for (const hit of c.path.hitTestAll(c.hitPt, { stroke: true, tolerance: c.hitTol })) {
        const curve = hit.location?.curve;
        if (!curve) continue;
        const globalPt = parentIdentity ? hit.point : c.parent.localToGlobal(hit.point);
        const dist = globalPt.getDistance(pt);
        if (dist <= tolerance && (!best || dist < best.dist)) best = { bend: { curve, path: c.path }, dist };
      }
    }
    if (!best) return null;
    const path = best.bend.path;
    if (path.segments.some((seg) => path.localToGlobal(seg.point).getDistance(pt) <= tolerance * 1.5)) return null;
    return best.bend;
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
    const canBend = !isSpacePressed && (s.activeTool === "node" || (s.activeTool === "trace" && !Engine.activeTracePath));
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

  const onPointerDown = (e: PointerEvent) => {
    layoutDragLayer = null;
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
      hideMagnifier();
      isDraggingActiveGroup = false;
      pendingDeselectPiece = false;
      isDraggingItems = false;
      dragHandle = null;
      pendingBend = null;
      pendingWaypoint = null;
      pendingTraceDrop = false;
      pendingNotch = false;
      clearNotchPreview();
      pendingTextEdit = null;
      isDrawingGuideline = false;
      isDrawingRectangle = false;
      rectangleStart = null;
      Engine.clearLiveRectanglePreview();
      activeSlashHandle = null;
      activeBustHandle = null;
      activeSeamPoint = null;
      pendingSeamLine = null;
      isDrawingSelection = false;
      rectSelectStart = null;
      if (selectionPath) {
        selectionPath.remove();
        selectionPath = null;
      }
      endBustMove();
      endBustTurn();
      pendingBustFlip = false;
      const pts = Array.from(pointers.values());
      const s = Engine.settings;
      const activeLayer = Engine.paperScope?.project?.activeLayer ?? null;
      if (s.activeTool === "select" && Engine.isPiecePicked() && activeLayer && !Engine.isLayerLocked(activeLayer)) {
        const bounds = Engine.getLayerContentBounds(activeLayer)?.expand(24 / s.zoom);
        const p1 = viewToProject(pts[0].clientX, pts[0].clientY);
        const p2 = viewToProject(pts[1].clientX, pts[1].clientY);
        if (bounds && bounds.contains(p1) && bounds.contains(p2)) {
          isTwisting = true;
          twistLayer = activeLayer;
          twistAngle = p2.subtract(p1).angle;
          twistRawTurn = 0;
          twistAppliedTurn = 0;
          twistMid = p1.add(p2).divide(2);
          didPushTwistHistory = false;
          return;
        }
      }
      isDraggingCanvas = true;
      initialPinchDist = getPinchDist(pts[0], pts[1]);
      initialPinchCenter = getPinchCenter(pts[0], pts[1]);
      initialZoom = Engine.settings.zoom;
      initialPan = { x: Engine.settings.panX, y: Engine.settings.panY };
      return;
    }

    if (pointers.size > 2) {
      isDraggingCanvas = false;
      isDraggingActiveGroup = false;
      if (isTwisting) {
        isTwisting = false;
        twistLayer = null;
        twistMid = null;
        finishTransform(didPushTwistHistory);
        didPushTwistHistory = false;
      }
      return;
    }

    if (pointers.size === 1) {
      deps.penNudge?.hide();
      finishTextEditing();
      pendingTextEdit = null;
      if (isSpacePressed || e.button === 1 || e.button === 2 || (e.shiftKey && Engine.settings.activeTool !== "select" && Engine.settings.activeTool !== "trace" && Engine.settings.activeTool !== "node")) {
        isDraggingCanvas = true;
        return;
      }
      
      const s = Engine.settings;
      if (!Engine.paperScope) return;
      pendingTapAction = null;
      const pt = viewToProject(e.clientX, e.clientY);

      // Choosing a piece's grainline or fold side: a tap on a matching line chooses it, anywhere else exits pick mode. A drag pans.
      if (isPickingLine()) {
        isDraggingCanvas = true;
        pendingTapAction = () => handleCuttingLinePickTap(pt, s.zoom, () => {
          deps.renderDrawings();
          deps.refreshUI?.();
        });
        return;
      }

      // Tapping the "Grainline" or "Fold" badge on the open piece enters pick mode for that line.
      if (getOpenCuttingPiece()) {
        const pill = hitCuttingPill(pt, s.zoom);
        if (pill) {
          isDraggingCanvas = true;
          pendingTapAction = () => {
            setPickingLine(pill);
            deps.renderDrawings();
            deps.refreshUI?.();
          };
          return;
        }
      }

      // Picking pieces to join: a tap picks a piece or lets it go. A drag pans.
      if (isJoiningPieces()) {
        isDraggingCanvas = true;
        pendingTapAction = () => {
          handleJoinPiecesTap(pt, s.zoom);
          deps.renderDrawings();
          deps.refreshUI?.();
        };
        return;
      }

      // --- FIND PIECES WIZARD / PICKER ---
      if (isFindPiecesWizardActive()) {
        isDraggingCanvas = true;
        return;
      }

      // Check if clicking rotation or scaling handle on selection bounding box
      if ((s.activeTool === "select" || s.activeTool === "stamp" || s.activeTool === "text") && Engine.layoutSelectionGroup) {
        // The move button: drags what's picked, the piece or the items in it.
        const hitMove = Engine.layoutSelectionGroup.hitTest(pt, {
          fill: true,
          stroke: true,
          tolerance: (e.pointerType === "touch" ? 22 : 14) / s.zoom,
          match: (h: paper.HitResult) => !!h.item?.data?.isMoveHandle,
        });
        if (hitMove && hitMove.item?.data?.isMoveHandle) {
          didPushDragGroupHistory = false;
          if (hitMove.item.data.moveItems) isDraggingItems = true;
          else isDraggingActiveGroup = true;
          // A copy on a fabric: the button moves it, as dragging it does.
          if (hitMove.item.data.layer?.data?.isLayoutCopy) layoutDragLayer = hitMove.item.data.layer;
          applyHandleCursor("move");
          return;
        }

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
          rotateRawAngle = rotateTargetItem?.className === "PointText" ? (rotateTargetItem.rotation || 0) : 0;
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
          applyHandleCursor("resize");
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
        } else if (AlterEngine.alterState.mode === "add_seam") {
          const hit = AlterEngine.seamHitAt(pt, (e.pointerType === "touch" ? 22 : 14) / s.zoom);
          if (hit?.kind === "point") {
            activeSeamPoint = hit.index;
            seamPointDoubleTap = isSecondTap(e);
            updateMagnifier(e);
            return;
          }
          if (hit?.kind === "line") {
            pendingSeamLine = { curve: hit.curve, pt: pt.clone() };
            return;
          }
          isDraggingCanvas = true;
          return;
        } else if (AlterEngine.alterState.mode === "bust_adjustment") {
          const isAdjusted = Math.abs(AlterEngine.alterState.spreadAmount) > 1e-4;
          const princess = AlterEngine.isPrincess(AlterEngine.alterState.bustPatternType);
          if (isAdjusted) {
            const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
              segments: true,
              fill: true,
              stroke: true,
              tolerance: 15 / s.zoom,
              match: (hit: paper.HitResult) => {
                const hName = hit.item?.data?.isBustHandle;
                // A princess seam's marks can still be moved once it's adjusted.
                if (princess) return typeof hName === "string" && AlterEngine.isPrincessMark(hName);
                return hName === "sideSeamControl" || hName === "sideSeamControlUpper" || hName === "sideSeamControlLower";
              },
            });
            if (hitHandle?.item?.data?.isBustHandle) {
              activeBustHandle = hitHandle.item.data.isBustHandle;
              return;
            }
            if (princess) {
              isDraggingCanvas = true;
              return;
            }
            const t = AlterEngine.alterState.bustTemplate;
            const armPt = t ? (t.armscyeSide || t.armholePoint1) : null;
            const ctrlPt = t?.sideSeamControl || (t && armPt && t.waistSide ? armPt.add(t.waistSide).multiply(0.5) : null);
            // A side seam that turns as one piece has no curve to bend.
            const rigidSide = AlterEngine.getBustVariant(AlterEngine.alterState.bustPatternType).rigidSide;
            if (ctrlPt && !rigidSide && pt.getDistance(ctrlPt) < 20 / s.zoom) {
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

          // Move, Turn and Flip, above the template.
          const hitButton = AlterEngine.alterState.helperGroup?.hitTest(pt, {
            fill: true,
            tolerance: (e.pointerType === "touch" ? 8 : 4) / s.zoom,
            match: (hit: paper.HitResult) => !!(hit.item?.data?.isBustMove || hit.item?.data?.isBustTurn || hit.item?.data?.isBustFlip),
          });
          if (hitButton?.item?.data?.isBustMove) {
            bustMove = { last: pt.clone(), moved: false };
            applyHandleCursor("move");
            return;
          }
          const area = hitButton?.item?.data?.isBustTurn ? AlterEngine.bustTemplateArea() : null;
          if (area) {
            const centre = area.bounds.center.clone();
            bustTurn = { centre, lastAngle: pt.subtract(centre).angle, raw: 0, applied: 0 };
            applyRotateCursor();
            return;
          }
          if (hitButton?.item?.data?.isBustFlip) {
            pendingBustFlip = true;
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
          // A princess seam's marks are only those drawn.
          if (t && !princess) {
            const handles: Array<[string, paper.Point | null | undefined]> = [
              ["apex", t.apex],
              ["cfNeck", t.cfNeck],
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
            isDraggingCanvas = true;
            pendingTapAction = () => {
              if (!label.data?.isCutLabel) editPieceName(label);
              else if (mouse) editCutLine(label.layer);
              else openCuttingAt(label.layer.name);
            };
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
          isDraggingCanvas = true;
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
          startLasso(pt, e);
          return;
        }
        if (s.nodeSelectTool === "rect") {
          startRectSelect(pt, e);
          return;
        }
        isDraggingCanvas = true;
        pendingTapAction = () => {
          Engine.setSelectedWaypoint(null);
          Engine.clearSelectedSegmentsForHandles();
          Engine.setSelectMore(false);
          Engine.clearPathHandles();
          Engine.paperScope?.project.deselectAll();
          deps.renderDrawings();
          if (deps.refreshUI) deps.refreshUI();
        };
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

        // Placed when it's let go, so the pointer can be moved along the line to find the spot.
        pendingNotch = true;
        try {
          wrapper.setPointerCapture(e.pointerId);
        } catch {}
        updateNotchPreview(pt);
        deps.renderDrawings();
        updateMagnifier(e);
        return;
      }

      // --- 3. MEASURE / GUIDELINE TOOL ---
      if (s.activeTool === "guideline" || s.activeTool === "measure") {
        if (!Engine.paperScope || !Engine.paperScope.project) return;
        // An end of the measurement: picked, and moved if dragged (on a touch screen, then arrows
        // round a loupe move it a pixel at a time).
        const end = guidelineStart ? null : Engine.measureEndAt(pt, lineTolerance(e));
        if (end !== null) {
          Engine.setSelectedMeasureEnd(end);
          draggingMeasureEnd = { end, recorded: false };
          updateMagnifier(e);
          return;
        }
        Engine.setSelectedMeasureEnd(null);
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
            Engine.addGuideline(guidelineStart, pt, Engine.activeFabric().unit || "in");
            Engine.setSelectedMeasureEnd(1);
            if (e.pointerType !== "mouse") deps.penNudge?.show();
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
          const selectRect = () => {
            Engine.paperScope!.project.deselectAll();
            hit.item.selected = true;
            Engine.setActiveRectangleItem(hit.item as paper.Path);
            const u = s.rectangleUnit || "in";
            const ppi = u === "in" ? 96 : 96 / 2.54;
            s.rectangleWidth = (hit.item.bounds.width / ppi).toFixed(2);
            s.rectangleHeight = (hit.item.bounds.height / ppi).toFixed(2);
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          };
          if (hit.item.selected) {
            selectRect();
            isDraggingItems = true;
          } else {
            isDraggingCanvas = true;
            pendingTapAction = selectRect;
          }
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

        // A text there already: the one picked (anywhere in its box), then one under the pointer.
        // The box and its handles aren't text: a press on them mustn't add one.
        const selectedText = Engine.getSelectedTextItem();
        let existingText: paper.PointText | null =
          selectedText && selectedText.bounds.expand(Math.max(6 / s.zoom, 3)).contains(pt) ? selectedText : null;
        if (!existingText) {
          const hitText = Engine.paperScope.project.hitTest(pt, {
            fill: true,
            stroke: true,
            tolerance: 16 / s.zoom,
            match: (h: paper.HitResult) => !h.item?.data?.isHelper && !Engine.isLayerLocked(h.item?.layer),
          });
          let curr: paper.Item | null = hitText?.item ?? null;
          while (curr && curr.className !== 'PointText' && curr.parent && curr.parent.className !== 'Layer') {
            curr = curr.parent;
          }
          if (curr && curr.className === 'PointText') {
            existingText = curr as paper.PointText;
          }
        }

        // Picked to move, or (let go where it was) to write in on the pattern.
        if (existingText) {
          const selectText = () => {
            Engine.paperScope!.project.deselectAll();
            existingText!.selected = true;
            s.currentText = existingText!.content;
            s.textSize = textSizeOf(existingText!);
            pendingTextEdit = existingText;
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          };
          if (existingText.selected) {
            selectText();
            isDraggingItems = true;
          } else {
            isDraggingCanvas = true;
            pendingTapAction = selectText;
          }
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

        // An empty text, written in where it's dropped (emptied, it goes when it's finished).
        const textItem = new Engine.paperScope.PointText({
          point: pt,
          content: "",
          fillColor: new Engine.paperScope.Color(Engine.EDIT_ANNOTATION_COLOR),
          fontSize: s.textSize || 72,
          fontFamily: 'sans-serif',
          justification: 'center'
        });
        if (targetGroup) {
          targetGroup.addChild(textItem);
        }
        Engine.paperScope.project.deselectAll();
        textItem.selected = true;
        pendingTextEdit = textItem;
        // Not saved yet: it's a step in the history once something's written in it.
        Engine.updateLayoutSelectionBoxes();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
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
          const selectStamp = () => {
            Engine.paperScope!.project.deselectAll();
            existingStamp.selected = true;
            Engine.setActiveStampItem(existingStamp);
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
            if (deps.refreshUI) deps.refreshUI();
          };
          if (existingStamp.selected) {
            selectStamp();
            isDraggingItems = true;
            didPushDragGroupHistory = false;
          } else {
            isDraggingCanvas = true;
            pendingTapAction = selectStamp;
          }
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
        return;
      }

      // --- 9. SELECT TOOL (V) ---
      if (s.activeTool === "select") {
        if (s.selectTool === "lasso") {
          startLasso(pt, e);
        } else if (s.selectTool === "rect") {
          startRectSelect(pt, e);
        } else if (s.selectTool === "style") {
          pickStyleAt(pt, e);
        } else {
          const unlockedLayers = Engine.paperScope.project.layers.filter(
            l => l.name !== 'Background' && Engine.isLayerVisible(l) && !Engine.isLayerLocked(l)
          );

          let hitItem: paper.Item | null = null;
          let hitLayer: paper.Layer | null = null;
          const selectTolerance = (e.pointerType === "touch" ? 20 : 12) / s.zoom;

          const isDoubleTap = isSecondTap(e);

          // On a fabric: a tap on a copy picks it (a press on the picked one moves it), and a tap
          // anywhere else on the fabric's page or its tab picks the fabric. A drag pans.
          const copy = layoutLayerAt(pt, selectTolerance, true);
          const fabricHit = copy ? null : Engine.fabricPageAt(pt, s.zoom);
          if (copy || fabricHit) {
            Engine.paperScope.project.deselectAll();
            Engine.setPiecePicked(false);
            Engine.clearPathHandles();
            if (copy && copy === Engine.getSelectedCopy()) {
              layoutDragLayer = copy;
              isDraggingActiveGroup = true;
              didPushDragGroupHistory = false;
              return;
            }
            isDraggingCanvas = true;
            pendingTapAction = () => {
              Engine.setPickedPath(null);
              Engine.setActiveStampItem(null);
              Engine.setActiveGrainlineItem(null);
              Engine.setSelectedCopy(copy);
              Engine.setSelectedFabric(copy ? (copy.data.layoutFabric as string) : fabricHit!.id);
              Engine.updateLayoutSelectionBoxes();
              if (!copy && fabricHit) deps.onFabricPicked?.();
              deps.renderDrawings();
              deps.refreshUI?.();
            };
            return;
          }
          // Off the fabrics: what was picked on them is let go.
          if (Engine.getSelectedCopy() || Engine.getSelectedFabric()) {
            Engine.setSelectedCopy(null);
            Engine.setSelectedFabric(null);
            Engine.updateLayoutSelectionBoxes();
            deps.refreshUI?.();
          }

          // A line picked on its own: a press on it again moves just it, even where another's nearer.
          const picked = Engine.getPickedPath();
          if (picked && !isDoubleTap && pathAt(pt, lineTolerance(e)) === picked) {
            Engine.paperScope.project.deselectAll();
            picked.selected = true;
            isDraggingItems = true;
            didPushDragGroupHistory = false;
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
            return;
          }

          const clickedStamp = findStampAtPoint(pt, selectTolerance);
          if (clickedStamp) {
            const selectStamp = () => {
              Engine.paperScope!.project.deselectAll();
              clickedStamp.selected = true;
              Engine.setActiveStampItem(clickedStamp);
              Engine.clearPathHandles();
              Engine.updateLayoutSelectionBoxes();
              deps.renderDrawings();
              if (deps.refreshUI) deps.refreshUI();
            };
            if (clickedStamp.selected) {
              selectStamp();
              isDraggingItems = true;
              didPushDragGroupHistory = false;
            } else {
              isDraggingCanvas = true;
              pendingTapAction = selectStamp;
            }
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
            // Double-click on a text: write in it, on the pattern. Only right on it: a small
            // label next to a line mustn't get in the way of picking the line.
            if (isDoubleTap && hitItem?.className === 'PointText' && hitItem.bounds.contains(pt)) {
              Engine.paperScope.project.deselectAll();
              hitItem.selected = true;
              pendingTextEdit = hitItem as paper.PointText;
              Engine.updateLayoutSelectionBoxes();
              deps.renderDrawings();
              return;
            }

            // Double-click (or double-tap) on a piece: all of it, to move or turn.
            if (isDoubleTap) {
              const layer = pathAt(pt, lineTolerance(e))?.layer || hitLayer;
              const alreadyPicked = Engine.isPiecePicked() && layer === Engine.paperScope.project.activeLayer;
              pickPiece(layer as paper.Layer);
              if (alreadyPicked) {
                isDraggingActiveGroup = true;
                didPushDragGroupHistory = false;
              }
              return;
            }

            // A press on a line: that line on its own, to move or turn (the nearest line, in
            // whichever piece it's in). With Shift, it's added to what's picked, or taken out.
            const line = pathAt(pt, lineTolerance(e));
            if (line && isBendable(line) && distanceTo(line, pt) <= lineTolerance(e)) {
              const additive = e.shiftKey || Engine.isSelectMore();
              const selectLine = () => {
                hitLayer!.activate();
                s.activeLayerName = hitLayer!.name;
                Engine.setPiecePicked(false);
                Engine.setActiveGrainlineItem(null);
                Engine.setActiveStampItem(null);
                if (additive) {
                  line.selected = !line.selected;
                } else if (!line.selected) {
                  Engine.paperScope!.project.deselectAll();
                  line.selected = true;
                }
                const lines = Engine.paperScope!.project.selectedItems.filter((i) => i.className === "Path" && !i.data?.isHelper);
                if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
                Engine.setPickedPath(lines.length === 1 && line.selected ? line : null);
                Engine.clearPathHandles();
                Engine.updateLayoutSelectionBoxes();
                deps.renderDrawings();
                if (deps.refreshUI) deps.refreshUI();
              };
              if (line.selected && !additive) {
                selectLine();
                isDraggingItems = true;
                didPushDragGroupHistory = false;
              } else {
                isDraggingCanvas = true;
                pendingTapAction = selectLine;
              }
              return;
            }

            const wasPiecePicked = Engine.isPiecePicked() && hitLayer === Engine.paperScope.project.activeLayer;
            didPushDragGroupHistory = false;
            pendingDeselectPiece = false;

            if (hitItem) {
              let target = hitItem;
              let gl: paper.Item | null = hitItem;
              while (gl && !gl.data?.isGrainline && !gl.data?.isStamp && gl.parent && gl.parent.className !== 'Layer') {
                gl = gl.parent;
              }
              let pickSingleItem = false;
              if (gl && gl.data?.isGrainline) {
                target = gl;
                pickSingleItem = true;
              } else if (gl && gl.data?.isStamp) {
                target = gl;
                pickSingleItem = true;
              } else if (target.className === 'PointText') {
                pickSingleItem = true;
              }

              if (pickSingleItem) {
                const additive = e.shiftKey || Engine.isSelectMore();
                const selectTarget = () => {
                  hitLayer!.activate();
                  s.activeLayerName = hitLayer!.name;
                  if (target.data?.isGrainline) {
                    Engine.setActiveGrainlineItem(target as paper.Group);
                    if (target.data.grainlineArrows) {
                      Engine.settings.grainlineArrows = target.data.grainlineArrows;
                    }
                  } else if (target.data?.isStamp) {
                    Engine.setActiveStampItem(target);
                  }
                  Engine.setPiecePicked(false);
                  if (additive) {
                    target.selected = !target.selected;
                  } else if (!target.selected) {
                    Engine.paperScope!.project.deselectAll();
                    target.selected = true;
                  }
                  if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
                  Engine.clearPathHandles();
                  Engine.updateLayoutSelectionBoxes();
                  deps.renderDrawings();
                  if (deps.refreshUI) deps.refreshUI();
                };
                if (target.selected && !additive) {
                  selectTarget();
                  isDraggingItems = true;
                } else {
                  isDraggingCanvas = true;
                  pendingTapAction = selectTarget;
                }
                return;
              } else {
                // Anything else of the piece's (its seam allowance, a notch): the piece.
                if (wasPiecePicked) {
                  isDraggingActiveGroup = true;
                  pendingDeselectPiece = !isDoubleTap;
                } else {
                  isDraggingCanvas = true;
                  pendingTapAction = () => {
                    hitLayer!.activate();
                    s.activeLayerName = hitLayer!.name;
                    pickPiece(hitLayer!);
                  };
                }
                return;
              }
            } else {
              // Inside a piece, off its lines: the piece.
              if (wasPiecePicked) {
                isDraggingActiveGroup = true;
                pendingDeselectPiece = !isDoubleTap;
              } else {
                isDraggingCanvas = true;
                pendingTapAction = () => {
                  hitLayer!.activate();
                  s.activeLayerName = hitLayer!.name;
                  pickPiece(hitLayer!);
                };
              }
              return;
            }
          } else {
            // Clicked empty canvas: deselect and pan canvas
            isDraggingCanvas = true;
            letGoOfEverything();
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
          if (isDrawingGuideline && guidelineStart) {
            Engine.renderLiveGuidelinePreview(guidelineStart, pt);
            deps.renderDrawings();
            return;
          }
        } else {
          hideMagnifier();
        }
      }

      if (!isSpacePressed && (s.activeTool === "select" || s.activeTool === "stamp" || s.activeTool === "text") && Engine.layoutSelectionGroup) {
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
      } else if (!isSpacePressed && s.activeTool === "alter" && AlterEngine.alterState.mode === "bust_adjustment") {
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
      const pts = Array.from(pointers.values());
      if (isTwisting && twistLayer && twistMid) {
        if (!isDragThresholdExceeded) return;
        const p1 = viewToProject(pts[0].clientX, pts[0].clientY);
        const p2 = viewToProject(pts[1].clientX, pts[1].clientY);
        const newAngle = p2.subtract(p1).angle;
        const newMid = p1.add(p2).divide(2);
        if (!didPushTwistHistory) {
          Engine.pushHistory();
          didPushTwistHistory = true;
        }
        twistRawTurn += normalizeAngleDelta(newAngle - twistAngle);
        const nearest90 = Math.round(twistRawTurn / 90) * 90;
        const targetTurn = Math.abs(twistRawTurn - nearest90) <= 3 ? nearest90 : twistRawTurn;
        const delta = targetTurn - twistAppliedTurn;
        if (Math.abs(delta) > 1e-6) {
          Engine.rotateLayerItems(twistLayer, delta, newMid);
          twistAppliedTurn = targetTurn;
        }
        const move = newMid.subtract(twistMid);
        if (move.length > 1e-6) Engine.translateLayerItems(twistLayer, move);
        twistAngle = newAngle;
        twistMid = newMid;
        Engine.updateLayoutSelectionBoxes();
        deps.renderDrawings();
        return;
      }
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
      refreshMagnifier();
      return;
    }

    if (pointers.size === 1) {
      const s = Engine.settings;
      if (pendingNotch) {
        updateNotchPreview(viewToProject(e.clientX, e.clientY));
        deps.renderDrawings();
        updateMagnifier(e);
        return;
      }
      const startPos = pointerStartPos.get(e.pointerId) || lastPointerPos;
      const distFromStart = Math.hypot(e.clientX - startPos.clientX, e.clientY - startPos.clientY);
      const threshold = e.pointerType === "touch" ? 8 : 4;

      if (!isDragThresholdExceeded) {
        if (distFromStart >= threshold) {
          isDragThresholdExceeded = true;
          lastTapTime = -Infinity;
        } else {
          if (s.activeTool === "trace" && !hadMultiplePointers && !isDraggingCanvas) {
            updateMagnifier(e);
          }
          return;
        }
      }

      const dxScreen = e.clientX - lastPointerPos.clientX;
      const dyScreen = e.clientY - lastPointerPos.clientY;
      lastPointerPos = { clientX: e.clientX, clientY: e.clientY };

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
        const local = pendingWaypoint.path.globalToLocal(viewToProject(e.clientX, e.clientY));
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

      if (isRotatingSelection && rotateCenter) {
        applyRotateCursor();
        const pt = viewToProject(e.clientX, e.clientY);
        const currentAngle = pt.subtract(rotateCenter).angle;
        let deltaAngle = currentAngle - rotateStartAngle;
        while (deltaAngle > 180) deltaAngle -= 360;
        while (deltaAngle < -180) deltaAngle += 360;

        if (rotateTargetItem?.className === "PointText") {
          rotateRawAngle += deltaAngle;
          rotateStartAngle = currentAngle;
          let targetAngle = rotateRawAngle;
          if (e.shiftKey) {
            targetAngle = Math.round(rotateRawAngle / 15) * 15;
          } else {
            const nearest45 = Math.round(rotateRawAngle / 45) * 45;
            if (Math.abs(rotateRawAngle - nearest45) <= 5) {
              targetAngle = nearest45;
            }
          }
          const applyDelta = targetAngle - (rotateTargetItem.rotation || 0);
          if (Math.abs(applyDelta) >= 0.05) {
            if (!didPushRotateHistory) {
              Engine.pushHistory();
              didPushRotateHistory = true;
            }
            rotateTargetItem.rotate(applyDelta, rotateCenter!);
            Engine.updateLayoutSelectionBoxes();
            deps.renderDrawings();
          }
          return;
        }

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
            if (rotateTargetItem.data?.isStamp) Engine.noteStampTurned(rotateTargetItem, deltaAngle);
            // A grainline remembers where its ends are: turned with it.
            Engine.syncGrainlineDataInItem(rotateTargetItem);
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
                if (scaleTargetItem.data?.isStamp) Engine.noteStampScaled(scaleTargetItem, factor);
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
        refreshMagnifier();
        return;
      }

      if (isDraggingActiveGroup) {
        const targetLayers = layoutDragLayer?.isInserted() ? [layoutDragLayer] : Engine.getSelectedLayers();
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
        const topLevelItems = topPickedItems();
        if (topLevelItems.length > 0) {
          if (!didPushDragGroupHistory) {
            Engine.pushHistory();
            didPushDragGroupHistory = true;
          }
          const dx = dxScreen / s.zoom;
          const dy = dyScreen / s.zoom;
          const deltaPt = new Engine.paperScope!.Point(dx, dy);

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

      // Measure / Guideline dragging & preview
      if (draggingMeasureEnd) {
        if (!draggingMeasureEnd.recorded) Engine.pushHistory();
        draggingMeasureEnd.recorded = true;
        Engine.moveMeasureEnd(draggingMeasureEnd.end, pt);
        updateMagnifier(e);
        deps.renderDrawings();
        return;
      }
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
        updateMagnifier(e);
        if (deps.refreshUI) deps.refreshUI();
        return;
      }

      // Adding a seam: a point follows the pointer, or the line bends through it.
      if (s.activeTool === "alter" && (activeSeamPoint !== null || pendingSeamLine)) {
        if (activeSeamPoint !== null) AlterEngine.moveSeamPoint(activeSeamPoint, pt);
        else if (pendingSeamLine) AlterEngine.bendSeamThrough(pendingSeamLine.curve, pt);
        deps.renderDrawings();
        updateMagnifier(e);
        if (deps.refreshUI) deps.refreshUI();
        return;
      }

      // Moving the bust template by its Move button.
      if (s.activeTool === "alter" && bustMove) {
        const delta = pt.subtract(bustMove.last);
        if (delta.length > 1e-6) {
          bustMove.last = pt.clone();
          bustMove.moved = true;
          AlterEngine.translateBustTemplate(delta, false);
          deps.renderDrawings();
        }
        return;
      }

      // Turning the bust template round by its Turn button.
      if (s.activeTool === "alter" && bustTurn) {
        const angle = pt.subtract(bustTurn.centre).angle;
        let delta = angle - bustTurn.lastAngle;
        while (delta > 180) delta -= 360;
        while (delta < -180) delta += 360;
        bustTurn.lastAngle = angle;
        bustTurn.raw += delta;
        // Shift turns in 15° steps; otherwise it settles on a quarter or eighth turn when near one.
        const near45 = Math.round(bustTurn.raw / 45) * 45;
        const target = e.shiftKey
          ? Math.round(bustTurn.raw / 15) * 15
          : Math.abs(bustTurn.raw - near45) <= 5 ? near45 : bustTurn.raw;
        if (Math.abs(target - bustTurn.applied) >= 0.05) {
          AlterEngine.rotateBustTemplate(target - bustTurn.applied, bustTurn.centre, false);
          bustTurn.applied = target;
          deps.renderDrawings();
        }
        return;
      }

      // Bust template landmark handle dragging
      if (s.activeTool === "alter" && activeBustHandle) {
        AlterEngine.updateBustHandle(activeBustHandle, pt);
        deps.renderDrawings();
        updateMagnifier(e);
        return;
      }

      if ((s.activeTool === "select" || s.activeTool === "node") && isDrawingSelection && selectionPath) {
        const toolMode = s.activeTool === "node" ? s.nodeSelectTool : s.selectTool;
        if (toolMode === "lasso") {
          // A point every few pixels is enough to follow the finger, and keeps choosing what's
          // inside quick on slower devices.
          const last = selectionPath.lastSegment?.point;
          if (!last || last.getDistance(pt) * s.zoom >= LASSO_STEP_PX) selectionPath.add(pt);
        } else if (toolMode === "rect" && rectSelectStart) {
          const x1 = Math.min(rectSelectStart.x, pt.x);
          const y1 = Math.min(rectSelectStart.y, pt.y);
          const x2 = Math.max(rectSelectStart.x, pt.x);
          const y2 = Math.max(rectSelectStart.y, pt.y);
          selectionPath.segments[0].point.set(x1, y1);
          selectionPath.segments[1].point.set(x2, y1);
          selectionPath.segments[2].point.set(x2, y2);
          selectionPath.segments[3].point.set(x1, y2);
          deps.renderDrawings();
        }
      }
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const pt = viewToProject(e.clientX, e.clientY);
    const s = Engine.settings;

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

    if (pendingNotch) {
      pendingNotch = false;
      dropNotch(pt);
      hideMagnifier();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (pendingTapAction) {
      const act = pendingTapAction;
      pendingTapAction = null;
      if (!hadMultiplePointers && !isDragThresholdExceeded) {
        act();
      }
    }

    if (pendingTextEdit) {
      const text = pendingTextEdit;
      pendingTextEdit = null;
      // A new (empty) text is always written in; one that's there, unless it was dragged.
      if ((!isDragThresholdExceeded || !text.content) && text.parent) {
        editTextOnPattern(text, wrapper, {
          renderDrawings: deps.renderDrawings,
          updateTransform: deps.updateTransform,
          onDone: () => deps.refreshUI?.(),
        }, { isNew: !text.content });
      }
    }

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

    if (isDraggingItems) {
      isDraggingItems = false;
      if (didPushDragGroupHistory) {
        Engine.saveSettings();
      }
    }

    if (isScalingSelection) {
      isScalingSelection = false;
      // Resizing a stamp sets the size for the next one.
      if (scaleTargetItem && scaleTargetItem.data?.isStamp) {
        Engine.settings.stampSize = Math.round(Engine.stampSizeOf(scaleTargetItem));
      }
      // Resizing text sets the size for the next one.
      if (scaleTargetItem && scaleTargetItem.className === "PointText") {
        Engine.settings.textSize = textSizeOf(scaleTargetItem as paper.PointText);
      }
      scaleCenter = null;
      scaleTargetItem = null;
      finishTransform(didPushScaleHistory);
    }

    if (isRotatingSelection) {
      isRotatingSelection = false;
      // Turning a stamp sets which way round the next one goes.
      if (rotateTargetItem && rotateTargetItem.data?.isStamp) {
        Engine.settings.stampRotation = rotateTargetItem.data.rotation || 0;
      }
      rotateCenter = null;
      rotateTargetItem = null;
      finishTransform(didPushRotateHistory);
      restoreCursor();
    }

    if (hoveringHandleCursor) {
      hoveringHandleCursor = null;
      restoreCursor();
    }

    if (isDraggingActiveGroup) {
      isDraggingActiveGroup = false;
      if (didPushDragGroupHistory) {
        pendingDeselectPiece = false;
        Engine.saveSettings();
        // A copy moved on a fabric: what the fabric's tab says follows it.
        if (layoutDragLayer && deps.refreshUI) deps.refreshUI();
      } else if (pendingDeselectPiece) {
        pendingDeselectPiece = false;
        Engine.setPiecePicked(false);
        Engine.paperScope?.project.deselectAll();
        Engine.clearPathHandles();
        Engine.clearLayoutSelectionBoxes();
        Engine.setActiveGrainlineItem(null);
        Engine.setActiveStampItem(null);
        Engine.setActiveSeamAllowancePath(null, -1);
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }
    pendingDeselectPiece = false;

    // Measure / Guideline drag-to-draw or handle drag completion
    if (draggingMeasureEnd) {
      if (draggingMeasureEnd.recorded) Engine.saveSettings();
      draggingMeasureEnd = null;
      hideMagnifier();
      if (e.pointerType !== "mouse") deps.penNudge?.show();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }
    if (s.activeTool === "guideline" || s.activeTool === "measure") {
      if (isDrawingGuideline && guidelineStart) {
        if (pt.getDistance(guidelineStart) > 12 / s.zoom) {
          Engine.addGuideline(guidelineStart, pt, Engine.activeFabric().unit || "in");
          Engine.setSelectedMeasureEnd(1);
          if (e.pointerType !== "mouse") deps.penNudge?.show();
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
          rect.strokeColor = new Engine.paperScope!.Color(Engine.EDIT_ANNOTATION_COLOR);
          rect.strokeScaling = false;
          rect.data = { isRectangle: true, drawn: true };
          rect.strokeWidth = Engine.drawnLineWidth(s.zoom);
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

    if (activeSlashHandle) {
      activeSlashHandle = null;
      hideMagnifier();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    // Adding a seam: a point tapped is picked (or let go), and a double tap deletes it; the line
    // tapped gets a point there.
    if (activeSeamPoint !== null || pendingSeamLine) {
      if (!isDragThresholdExceeded) {
        if (activeSeamPoint !== null) {
          const picked = AlterEngine.alterState.selectedSeamPoint === activeSeamPoint;
          AlterEngine.selectSeamPoint(seamPointDoubleTap || !picked ? activeSeamPoint : null);
          if (seamPointDoubleTap) AlterEngine.removeSeamPoint();
        } else if (pendingSeamLine) {
          AlterEngine.addSeamPoint(pendingSeamLine.pt);
        }
      }
      activeSeamPoint = null;
      pendingSeamLine = null;
      hideMagnifier();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    if (activeBustHandle) {
      activeBustHandle = null;
      hideMagnifier();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }

    endBustMove();
    endBustTurn();
    if (pendingBustFlip) {
      pendingBustFlip = false;
      if (!hadMultiplePointers && !isDragThresholdExceeded) {
        AlterEngine.flipBustTemplate();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }

    pointers.delete(e.pointerId);
    pointerStartPos.delete(e.pointerId);

    if (isTwisting && pointers.size < 2) {
      isTwisting = false;
      twistLayer = null;
      twistMid = null;
      finishTransform(didPushTwistHistory);
      didPushTwistHistory = false;
    }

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

      // A quick tap with two fingers undoes, with three redoes.
      if (hadMultiplePointers && !isDragThresholdExceeded && (Date.now() - touchStartTime < 400)) {
        if (touchStartCount === 2) undo();
        else if (touchStartCount === 3) redo();
      }
      hadMultiplePointers = false;
      touchStartCount = 0;
      
      if (isDrawingSelection && selectionPath) {
        selectionPath.closed = true;
        const additive = e.shiftKey || Engine.isSelectMore();
        if (s.activeTool === "node") {
          Engine.selectNodesInPath(selectionPath, additive);
        } else {
          Engine.setPiecePicked(false);
          if (!additive) {
            Engine.setPickedPath(null);
            Engine.setActiveGrainlineItem(null);
            Engine.setActiveStampItem(null);
          }
          Engine.selectItemsInPath(selectionPath, additive);
          Engine.updateLayoutSelectionBoxes();
        }
        selectionPath.remove();
        selectionPath = null;
        rectSelectStart = null;
        isDrawingSelection = false;
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }
  };

  /** The lines and texts picked in unlocked pieces, each once: a group that's picked, not its lines too. */
  const topPickedItems = (): paper.Item[] => {
    const picked = Engine.paperScope?.project?.selectedItems.filter(
      (item) => item.name !== "fabricBoundary" && !item.data?.isHelper && (!item.layer || !Engine.isLayerLocked(item.layer)),
    ) ?? [];
    const tops = new Set<paper.Item>();
    for (const item of picked) {
      let top = item;
      for (let p = item.parent; p && p.className !== "Layer" && p.className !== "Project"; p = p.parent) if (p.selected) top = p;
      tops.add(top);
    }
    return [...tops];
  };

  /**
   * The arrow keys: what's picked moves a step that way, the same in any tool. A point (the one
   * the loupe's on, or the points picked on a line), the piece picked, or the lines and texts
   * picked. A step is a pixel on screen, as with the loupe's arrows, and 10 with Shift, so it's
   * finer the further in it's zoomed. Holding a key down is one step in the history.
   */
  const nudgeSelection = (id: "nudgeSelection" | "nudgeSelectionLarge", key: string, held: boolean): boolean => {
    const scope = Engine.paperScope;
    if (!scope?.project) return false;
    const step = (id === "nudgeSelectionLarge" ? 10 : 1) / (Engine.settings.zoom || 1);
    const dir = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, number[]>)[key];
    if (!dir) return false;
    const d = new scope.Point(dir[0] * step, dir[1] * step);
    const done = () => {
      Engine.updatePathHandles();
      Engine.updateLayoutSelectionBoxes();
      Engine.saveSettings();
      return true;
    };

    const target = nudgeTarget();
    if (target) {
      target.move(d, !held);
      return done();
    }
    // Several points picked on the line whose points are shown.
    const path = Engine.selectedPathForHandles;
    const points = Engine.getSelectedSegmentsForHandles();
    if (path && points.length > 0 && !Engine.isLayerLocked(path.layer)) {
      if (!held) Engine.pushHistory(t("Edit.historyMovedPoints"));
      const kept = Engine.holdWaypoints(path);
      for (const seg of points) seg.point = path.globalToLocal(path.localToGlobal(seg.point).add(d));
      kept.refit();
      return done();
    }
    // The piece picked, whole.
    if (Engine.isPiecePicked()) {
      const layers = Engine.getSelectedLayers().filter((l) => !Engine.isLayerLocked(l));
      if (layers.length === 0) return false;
      if (!held) Engine.pushHistory();
      layers.forEach((layer) => Engine.translateLayerItems(layer, d));
      return done();
    }
    // The lines and texts picked.
    const tops = topPickedItems();
    if (tops.length === 0) return false;
    if (!held) Engine.pushHistory();
    tops.forEach((item) => {
      item.position = item.position.add(d);
      Engine.syncGrainlineDataInItem(item);
    });
    return done();
  };

  /** Undo: an alteration being set up is cancelled first. */
  const undo = () => {
    if (AlterEngine.alterState.mode !== "none") {
      activeBustHandle = null;
      AlterEngine.cancelAlteration();
    } else if (!Engine.undo()) {
      return;
    }
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
  };

  const redo = () => {
    if (!Engine.redo()) return;
    deps.renderDrawings();
    if (deps.refreshUI) deps.refreshUI();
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
    if (pendingNotch) {
      pendingNotch = false;
      clearNotchPreview();
      deps.renderDrawings();
    }
    pendingBend = null;
    if (pendingWaypoint) {
      pendingWaypoint = null;
      didPushWaypointHistory = false;
      Engine.saveSettings();
    }
    pendingTraceDrop = false;
    pendingTextEdit = null;

    if (dragHandle) {
      dragHandle = null;
      dragNodeStartPoints = [];
      heldWaypoints = null;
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
      // Resizing a stamp sets the size for the next one.
      if (scaleTargetItem && scaleTargetItem.data?.isStamp) {
        Engine.settings.stampSize = Math.round(Engine.stampSizeOf(scaleTargetItem));
      }
      scaleCenter = null;
      scaleTargetItem = null;
      finishTransform(didPushScaleHistory);
    }

    if (isRotatingSelection) {
      isRotatingSelection = false;
      // Turning a stamp sets which way round the next one goes.
      if (rotateTargetItem && rotateTargetItem.data?.isStamp) {
        Engine.settings.stampRotation = rotateTargetItem.data.rotation || 0;
      }
      rotateCenter = null;
      rotateTargetItem = null;
      finishTransform(didPushRotateHistory);
      restoreCursor();
    }

    if (hoveringHandleCursor) {
      hoveringHandleCursor = null;
      restoreCursor();
    }

    if (isDraggingActiveGroup) {
      isDraggingActiveGroup = false;
      if (didPushDragGroupHistory) {
        Engine.saveSettings();
      }
    }

    draggingMeasureEnd = null;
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

    if (activeSlashHandle) {
      activeSlashHandle = null;
      deps.renderDrawings();
    }

    if (activeBustHandle) {
      activeBustHandle = null;
      deps.renderDrawings();
    }
    endBustMove();
    endBustTurn();
    pendingBustFlip = false;

    if (isDrawingSelection && selectionPath) {
      selectionPath.remove();
      selectionPath = null;
      rectSelectStart = null;
      isDrawingSelection = false;
      deps.renderDrawings();
    }

    isDraggingCanvas = false;
    isDraggingActiveGroup = false;
    pendingDeselectPiece = false;
    isDraggingItems = false;
    isDragThresholdExceeded = false;
    pointers.clear();
    pointerStartPos.clear();
    hadMultiplePointers = false;
    touchStartCount = 0;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      if (e.key === "Escape" && e.target.closest(".edit-fabric-controls") && Engine.getSelectedFabric()) {
        e.target.blur();
        Engine.setSelectedCopy(null);
        Engine.setSelectedFabric(null);
        Engine.updateLayoutSelectionBoxes();
        deps.renderDrawings();
        deps.refreshUI?.();
      }
      return;
    }

    if (e.code === "Space") {
      if (!isSpacePressed) {
        isSpacePressed = true;
        wrapper.style.cursor = "grab";
        if (deps.canvas) deps.canvas.style.cursor = "grab";
      }
      e.preventDefault();
      return;
    }

    const id = findShortcut(e, "edit");

    if (id === "nudgeSelection" || id === "nudgeSelectionLarge") {
      if (nudgeSelection(id, e.key, e.repeat)) {
        e.preventDefault();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
      return;
    }

    if (id === "delete") {
      if (deleteForTool()) {
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
      return;
    }

    if (id === "copy") {
      e.preventDefault();
      Engine.copySelection();
      return;
    }

    if (id === "paste" || id === "duplicate") {
      e.preventDefault();
      if (id === "paste") Engine.pasteClipboard();
      else Engine.duplicateSelection();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return;
    }

    if (e.key === "Enter" || e.key === "Escape") {
      hideMagnifier();
      if (Engine.activeTracePath) {
        if (tracePreviewLine) { tracePreviewLine.remove(); tracePreviewLine = null; }
        if (e.key === "Enter") {
          // Still the pen; the line finished shows its points.
          const finished = Engine.finishActiveTrace();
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
      // Lines: lets go of the points picked, then of the line. It stays in the mode it's in.
      if (e.key === "Escape" && Engine.isLinesTool(Engine.settings.activeTool) && (Engine.selectedPathForHandles || Engine.getSelectedWaypoint())) {
        Engine.setSelectedWaypoint(null);
        if (Engine.getSelectedSegmentsForHandles().length > 0) {
          Engine.clearSelectedSegmentsForHandles();
          Engine.updatePathHandles(Engine.selectedPathForHandles);
        } else {
          Engine.paperScope?.project.deselectAll();
          Engine.clearPathHandles();
          Engine.setSelectMore(false);
        }
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        return;
      }
      if (cancelPickingLine()) {
        deps.renderDrawings();
        deps.refreshUI?.();
        return;
      }
      if (cancelJoiningPieces()) {
        deps.renderDrawings();
        deps.refreshUI?.();
        return;
      }
      if (isFindPiecesWizardActive()) {
        if (!stopJoiningPieces()) closeFindPiecesWizard({ refresh: () => deps.refreshUI?.(), refreshCanvas: deps.renderDrawings });
        return;
      }
      // A copy or a fabric picked: let go.
      if (Engine.getSelectedCopy() || Engine.getSelectedFabric()) {
        Engine.setSelectedCopy(null);
        Engine.setSelectedFabric(null);
        Engine.updateLayoutSelectionBoxes();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
        return;
      }
      if (Engine.settings.activeTool === "alter") {
        activeBustHandle = null;
        AlterEngine.cancelAlteration();
        deps.renderDrawings();
        if (deps.refreshUI) deps.refreshUI();
      }
    }

    if (id === "save") {
      e.preventDefault();
      deps.onSave?.();
      return;
    }

    if (id === "undo") {
      e.preventDefault();
      undo();
      return;
    }

    if (id === "redo") {
      e.preventDefault();
      redo();
      return;
    }

    // The tools, turn, flip and zoom: handled by the view.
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
    refreshMagnifier();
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
