import { state } from "@/state";
import type { MagnifierCallout } from "@/lib/magnifier";
import * as PrepEngine from "@/views/import/engine";
import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";
import * as Actions from "./actions";
import { setupKeyboard } from "./keyboard";
import { setupProjectGestures } from "./gestures";

const IDLE_TIMEOUT = 8000;

/**
 * A tool's toolbar is open (show/hide, guideline, drafting, scale): the menus stay up while
 * it's in use, however long that takes. (Not the nudge pad: it's open by default on touch
 * screens, so counting it would mean the menus never hide there.)
 */
function isToolbarOpen(s: Engine.ProjectSettings = Engine.settings): boolean {
  return Boolean(s.showLayers || s.showGuideline || s.showDraftingToolbar || s.showScaleMenu || s.showRotateMenu || s.showLineWeightMenu);
}

export function setupIdleTimer(ctx: ProjectInteractionContext) {
  let timeoutId: number | null = null;
  let isIdle = false;

  const getHeaderContainer = () => document.getElementById("header-container");
  const { container } = ctx.elements;

  const setIdleState = (idle: boolean) => {
    const s = Engine.settings;
    const isProjectView = state.view === "project";
    const hasPattern = !!(state.currentFileName || (PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 0));
    const isModalOpen = !!document.querySelector(".modal-backdrop, .sidebar-overlay");
    const isInputFocused = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    // In extended mode the pattern's on the other screen, so the menus here needn't get out of its way.
    const shouldHide = idle && isProjectView && !s.isCalibrating && !s.isZoomedOut && hasPattern && !isModalOpen && !isInputFocused && !isToolbarOpen(s) && !Extend.isExtended();

    const headerContainer = getHeaderContainer();

    if (shouldHide) {
      if (!isIdle) {
        isIdle = true;
        document.documentElement.classList.add("project-idle");
        container.classList.add("idle-hidden", "idle-cursor-none");
        if (headerContainer) headerContainer.classList.add("idle-hidden");
      }
    } else {
      isIdle = false;
      document.documentElement.classList.remove("project-idle");
      container.classList.remove("idle-hidden", "idle-cursor-none");
      if (headerContainer) headerContainer.classList.remove("idle-hidden");
    }
  };

  const resetIdle = () => {
    setIdleState(false);
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    timeoutId = window.setTimeout(() => {
      setIdleState(true);
    }, IDLE_TIMEOUT);
  };

  resetIdle();

  const onActivity = () => {
    resetIdle();
  };

  const activityEvents = [
    "pointermove",
    "pointerdown",
    "pointerup",
    "pointercancel",
    "touchstart",
    "touchmove",
    "touchend",
    "touchcancel",
    "keydown",
    "input",
    "focusin",
    "wheel"
  ] as const;

  const eventOptions: AddEventListenerOptions = { passive: true, capture: true };

  activityEvents.forEach((event) => {
    window.addEventListener(event, onActivity, eventOptions);
  });

  const unsubViewChange = state.onViewChange((v) => {
    if (v !== "project") {
      setIdleState(false);
    }
  });

  // Menus hidden when extended mode starts (the apps can start it with no tap here) come back.
  const unsubExtend = Extend.onExtendChange(() => {
    if (Extend.isExtended()) setIdleState(false);
  });

  return {
    resetIdle,
    cleanup: () => {
      unsubViewChange();
      unsubExtend();
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      document.documentElement.classList.remove("project-idle");
      container.classList.remove("idle-hidden", "idle-cursor-none");
      const headerContainer = getHeaderContainer();
      if (headerContainer) headerContainer.classList.remove("idle-hidden");
      activityEvents.forEach((event) => {
        window.removeEventListener(event, onActivity, eventOptions);
      });
    }
  };
}

export interface ProjectInteractionContext {
  elements: {
    container: HTMLElement;
    workspace: HTMLElement;
    magnifier: HTMLElement;
    magContent: HTMLElement;
    crosshair: HTMLElement;
    guidelinesSvg: SVGElement;
    draftingSvg: SVGElement;
    callout?: MagnifierCallout;
  };
  state: {
    isPanning: boolean;
    startPan: { x: number; y: number };
    invCal: Engine.Matrix3x3;
    lastObservedRect?: { w: number; h: number };
    workspaceOffset?: { left: number; top: number };
    panRequestRef: number | null;
    drawRequestRef: number | null;
    dragLineIndex: number;
    dragHandleIndex: number;
    dragRectIndex: number;
    dragRectHandleIndex: number;
    dragDraftingLineIndex?: number;
    dragDraftingLineHandleIndex?: number;
    dragDraftingTextIndex?: number;
    /** Turning or resizing a drafted text by its lollipop or corner handles. */
    textTransform?: {
      kind: "rotate" | "scale";
      index: number;
      center: { x: number; y: number };
      startAngle: number;
      startRotation: number;
      startDist: number;
      startFontSize: number;
    } | null;
    isShiftKey: boolean;
    isDrawingNewLine: boolean;
  };
  callbacks: {
    updateTransform: () => void;
    refreshView: () => void;
    getStitchedDimensions: () => { totalW: number; totalH: number; isSVG: boolean };
    save?: () => void;
    /** The straight line in the pattern at a tap (pattern units), for a guideline along it. */
    findPatternLineAt?: (clientX: number, clientY: number) => Promise<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>;
    /** Whether a tap with the guideline tool snaps to a line in the pattern. */
    snapToLines?: () => boolean;
    /** Start typing into a drafted text on the pattern. */
    editDraftingText?: (index: number) => void;
    /** Whether the pattern has layers (the Layers tab is hidden otherwise). */
    hasLayers?: () => boolean;
    /** Pieces have been moved, turned or flipped: show them where they are now. */
    piecesChanged?: (live?: boolean) => void;
    /** Another piece was picked on the pattern. */
    piecePicked?: (name: string) => void;
    /** Takes back the last piece move. False if there's nothing to take back. */
    undoPieces?: () => boolean;
  };
}

export function setupProjectInteractions(ctx: ProjectInteractionContext) {
  const cleanupKeyboard = setupKeyboard(ctx);
  const cleanupGestures = setupProjectGestures(ctx);
  const idleTimer = setupIdleTimer(ctx);

  return {
    rotate: () => Actions.rotate(ctx),
    setRotation: (targetAngle: number) => Actions.setRotation(ctx, targetAngle),
    flipH: () => Actions.flipH(ctx),
    flipV: () => Actions.flipV(ctx),
    recenter: () => Actions.recenter(ctx),
    toggleGuideline: () => Actions.toggleGuideline(ctx),
    deleteLine: () => Actions.deleteLine(ctx),
    alignToCenter: () => Actions.alignToCenter(ctx),
    toggleMirror: (side?: "left" | "right") => Actions.toggleMirror(ctx, side),
    turnOffMirror: () => Actions.turnOffMirror(ctx),
    finishPen: (close = false) => Actions.finishPen(ctx, { close }),
    penUndoPoint: () => Actions.penUndoPoint(ctx),
    translatePatternByLine: () => Actions.translatePatternByLine(ctx),
    updateLineDistance: (val: string) => Actions.updateLineDistance(ctx, val),
    updateLineAngle: (val: string) => Actions.updateLineAngle(ctx, val),
    toggleLineUnit: () => Actions.toggleLineUnit(ctx),
    toggleDraftingToolbar: () => Actions.toggleDraftingToolbar(ctx),
    setDraftingMode: (mode: "none" | "rectangle" | "line" | "text") => Actions.setDraftingMode(ctx, mode),
    deleteSelected: () => Actions.deleteSelected(ctx),
    duplicateSelected: () => Actions.duplicateSelected(ctx),
    addRectangleAtCenter: (w: string, h: string, unit?: "in" | "cm") => Actions.addRectangleAtCenter(ctx, w, h, unit),
    updateRectangleDimensions: (w: string, h: string) => Actions.updateRectangleDimensions(ctx, w, h),
    updateRectangleUnit: (unit: "in" | "cm") => Actions.updateRectangleUnit(ctx, unit),
    updateDraftingTextFontSize: (size: string) => Actions.updateDraftingTextFontSize(ctx, size),
    addDraftingTextAt: (x: number, y: number, text?: string) => Actions.addDraftingTextAt(ctx, x, y, text),
    updateDraftingTextContent: (text: string) => Actions.updateDraftingTextContent(ctx, text),
    setDraftingTextContent: (index: number, text: string) => Actions.setDraftingTextContent(ctx, index, text),
    finishDraftingTextEdit: (index: number) => Actions.finishDraftingTextEdit(ctx, index),
    addDraftingTextAtCenter: (text: string) => Actions.addDraftingTextAtCenter(ctx, text),
    editSelectedDraftingText: () => {
      const i = Engine.settings.selectedDraftingTextIndex;
      if (i >= 0) ctx.callbacks.editDraftingText?.(i);
    },
    toggleLayers: () => Actions.toggleLayers(ctx),
    toggleRotateMenu: () => Actions.toggleValueToolbar(ctx, "rotate"),
    toggleScaleMenu: () => Actions.toggleValueToolbar(ctx, "scale"),
    toggleLineWeightMenu: () => Actions.toggleValueToolbar(ctx, "lineWeight"),
    cancelOrDeselect: () => Actions.cancelOrDeselect(ctx),
    toggleMagnify: () => Actions.toggleMagnify(ctx),
    toggleZoomOut: () => Actions.toggleZoomOut(ctx),
    resetIdle: () => idleTimer.resetIdle(),
    destroy: () => {
      idleTimer.cleanup();
      cleanupKeyboard();
      cleanupGestures();
    }
  };
}
