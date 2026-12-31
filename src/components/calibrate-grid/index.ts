import { isUsingKeys } from "@/lib/focus";
import { pacePenMoves } from "@/lib/pen-moves";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { state } from "@/state";
import { renderWarningBanner } from "@/components/warning-banner";
import { updateSvgGrid } from "./render";
import { createGridLinesCanvas, resolveLineColors } from "./lines-canvas";
import { createSizeSteppers } from "./steppers";
import { isQuadConvexProjective, type Point, type ScreenLine } from "@/lib/canvas-utils";
import { INSET_INDEX, getInsetPoint, getHandlePoint, moveInsetPoint } from "./inset-point";
import type { CalibrateSettings } from "@/views/project/engine";
import "@/components/calibrate-grid/index.css";
import { nudgeCalibrationPoints, heldNudgePixels } from "@/components/movement-pad";
import { renderButton } from "@/components/button";
import { setSpinner } from "@/lib/icons";

const ARROW_DIRECTIONS: Record<string, "up" | "down" | "left" | "right"> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/**
 * Shared controls for calibration: Save & Project (top), then Reset (last). The nudge pad comes
 * out on its own when calibrating starts.
 */
export function renderCalibrateControls(
  onUpdate: () => void,
  onReset: () => void,
  onSaveAndProject?: () => void,
) {
  const controls: HTMLElement[] = [];

  if (onSaveAndProject) {
    controls.push(
      renderButton({
        variant: "done",
        labeled: true,
        className: "btn-save-project-calibrate",
        icon: "videocam",
        text: t("Core.saveAndProject"),
        ariaLabel: t("Core.saveAndProject"),
        label: t("Core.saveAndProject"),
        onclick: (e: MouseEvent) => {
          // Says right away that it's working: drawing a big pattern can take a few seconds.
          const btn = e.currentTarget as HTMLButtonElement;
          if (btn.classList.contains("is-busy")) return;
          btn.classList.add("is-busy");
          btn.setAttribute("aria-busy", "true");
          const glyph = btn.querySelector(".icon");
          if (glyph) {
            setSpinner(glyph);
          }
          onSaveAndProject();
        },
      }),
    );
  }

  controls.push(
    renderButton({
      variant: "ghost",
      labeled: true,
      className: "btn-reset-calibrate",
      icon: "undo",
      text: t("Common.reset"),
      ariaLabel: t("Common.reset"),
      label: t("Common.reset"),
      onclick: () => { onReset(); onUpdate(); },
    }),
  );

  return controls;
}

/**
 * The handles under a point: a corner, the inset point (when there's one), or anywhere else all
 * four corners: the whole grid.
 */
export function selectIndicesAt(x: number, y: number, pts: { x: number, y: number }[], inset: Point | null = null): number[] {
  if (pts.length === 0) return [];
  const cornerIdx = pts.findIndex(p => Math.hypot(p.x - x, p.y - y) < 24);
  if (cornerIdx !== -1) return [cornerIdx];
  if (inset && Math.hypot(inset.x - x, inset.y - y) < 24) return [INSET_INDEX];
  return pts.length >= 4 ? [0, 1, 2, 3] : [];
}

/** How the pointer looks over the grid: what a press there would do. */
function gridCursor(dragging: number[], hovering: number[], focused: number[]): string {
  if (dragging.length > 0) return "grabbing";
  if (hovering.length === 4) {
    // The whole grid moves only once it's selected: until then, a press selects it.
    return focused.length === 4 ? "grab" : "pointer";
  }
  return hovering.length === 1 ? "move" : "";
}

/** The handle Tab (or Shift+Tab) goes to: the next one round, or the first (or last) after the whole grid. */
function nextHandle(focused: number[], count: number, back: boolean): number {
  if (focused.length !== 1) return back ? count - 1 : 0;
  return (focused[0] + (back ? -1 : 1) + count) % count;
}

/** What the grid's element can be asked, for the views that hold it. */
export interface CalibrateGridApi {
  updateUI(): void;
  updateHandlesVisibility(): void;
  getFocusIdx(): number;
  setFocusIdx(idx: number): void;
  getFocusIndices(): number[];
  setFocusIndices(indices: number[]): void;
  isDragging(): boolean;
}
export type CalibrateGridElement = HTMLElement & CalibrateGridApi;

export function renderCalibrateGrid(s: CalibrateSettings, options: { 
  onUpdate: () => void, 
  onSave?: () => void,
  onResetPoints?: (width: number, height: number, s: CalibrateSettings) => void,
  isLoaded?: () => boolean,
  content?: Node[], 
  theme?: "light" | "dark" | "green",
  /** The theme, asked for on each redraw (it can change while the grid is up, like the line colour). Over `theme`. */
  getTheme?: () => "light" | "dark" | "green",
  isOverlay?: () => boolean, 
  hideGrid?: boolean,
  hideWarning?: boolean,
  onDragHandle?: (x: number, y: number, isDragging: boolean) => void,
  onSaveAndProject?: () => void,
  /** Draws the grid's lines somewhere else (a canvas) instead of in the SVG. */
  onGridLines?: (lines: ScreenLine[]) => void,
  /** False: only corners move, and a drag away from them is left to whoever holds it (to pan). */
  moveWholeGrid?: boolean,
  /** Shows the inset point (see inset-point.ts), which sets the width and height. */
  insetPoint?: boolean,
  /** Optional stroke color for inactive corner handles (e.g. purple in image import). */
  cornerColor?: string
}): CalibrateGridElement {
  let dragIndices: number[] = [];
  let focusIndices: number[] = [];
  let hoverIndices: number[] = [];
  let startDragPos = { x: 0, y: 0 };
  let startPoints: { x: number, y: number }[] = [];
  let startInset: Point | null = null;

  /** The inset point on screen, while calibrating with one. */
  const insetPoint = () =>
    options.insetPoint && ((s as any).isCalibrating ?? true) && !options.isOverlay?.() ? getInsetPoint(s) : null;
  /** A handle on screen: a corner or the inset point. */
  const handlePoint = (index: number | undefined) => (index === undefined ? null : getHandlePoint(s, index));
  /** Says where a handle is (in window pixels), for the loupe. False when there's no such handle. */
  const showHandleAt = (index: number): boolean => {
    const p = handlePoint(index);
    if (!p) return false;
    const r = container.getBoundingClientRect();
    options.onDragHandle?.(r.left + p.x, r.top + p.y, true);
    return true;
  };

  /** The corners under a point: one, or (when it can move) the whole grid's four. */
  const indicesAt = (x: number, y: number) => {
    const found = selectIndicesAt(x, y, s.points, insetPoint());
    return options.moveWholeGrid === false && found.length === 4 ? [] : found;
  };

  const steppers = createSizeSteppers(s, {
    container: () => container,
    refresh: () => updateUI(),
    onUpdate: options.onUpdate,
    onSave: options.onSave,
  });
  const { wOverlay, hOverlay } = steppers;

  const svgOverlay = el("svg", { class: "calibrate-grid-svg", style: "position: absolute; inset: 0; pointer-events: none; overflow: visible; color: currentColor; width: 100%; height: 100%;" }) as SVGSVGElement;
  const warningBanner = renderWarningBanner(t("Core.warningCornersConvex"), false);

  // The grid's lines go to a WebGL canvas (unless whoever made the grid draws them itself, or
  // there's no WebGL: then they're in the SVG). The corners stay in the SVG.
  const linesCanvas = options.onGridLines ? null : createGridLinesCanvas();
  const onGridLines = options.onGridLines ?? (linesCanvas
    ? (lines: ScreenLine[]) => linesCanvas.draw(resolveLineColors(lines, svgOverlay), container.clientWidth, container.clientHeight)
    : undefined);

  /**
   * Opening calibration starts with the top-left corner selected, so the nudge pad and arrow keys
   * work straight away: the corner nearest the top left of the screen (with the projector turned
   * or flipped, that needn't be the first corner).
   */
  let topLeftPending = false;
  const selectTopLeftCorner = () => {
    // No corners yet (a fresh pattern): select one once they're placed.
    if (s.points.length < 4) {
      topLeftPending = true;
      focusIndices = [];
      return;
    }
    topLeftPending = false;
    let best = 0;
    s.points.forEach((p, i) => {
      if (p.x + p.y < s.points[best].x + s.points[best].y) best = i;
    });
    focusIndices = [best];
  };
  let wasCalibrating = false;

  const updateUI = () => {
    const isLoaded = options.isLoaded ? options.isLoaded() : true;
    if (isLoaded && s.points.length === 0) {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width > 0 && height > 0) {
        options.onResetPoints?.(width, height, s);
        options.onSave?.(); // Ensure we save the generated points!
      }
    }
    if (topLeftPending && s.points.length >= 4 && ((s as any).isCalibrating ?? true)) selectTopLeftCorner();

    const isOverlayVal = options.isOverlay ? options.isOverlay() : false;
    const isImage = !!state.currentFileName.toLowerCase().match(/\.(png|jpe?g|gif|webp)$/i);
    
    if (isImage && !isOverlayVal) {
      container.style.backgroundColor = "var(--color-white, #ffffff)";
    } else {
      container.style.backgroundColor = "";
    }
    
    const currentTheme = options.getTheme?.() || options.theme || ((isImage && !isOverlayVal) ? "light" : (document.documentElement.dataset.theme || "light"));
    svgOverlay.style.color = currentTheme === "green" ? "#00ff00" : (currentTheme === "light" ? "#000000" : "#ffffff");
    
    updateSvgGrid(svgOverlay, s, currentTheme, isOverlayVal, focusIndices, dragIndices, hoverIndices, onGridLines, options.insetPoint, options.cornerColor);

    container.style.cursor = gridCursor(dragIndices, hoverIndices, focusIndices);

    const pts = s.points;
    const isConvex = isQuadConvexProjective(pts, s.width, s.height);
    const isCal = (s as any).isCalibrating ?? true;
    warningBanner.style.display = (!options.hideWarning && !isConvex && isCal && !isOverlayVal && pts.length >= 4) ? "block" : "none";

    const isGrid = !isOverlayVal && isConvex;
    wOverlay.style.display = isGrid && pts.length >= 4 ? "flex" : "none";
    hOverlay.style.display = isGrid && pts.length >= 4 ? "flex" : "none";

    if (isGrid && pts.length >= 4) {
      steppers.place(pts, dragIndices.length === 1 && dragIndices[0] < 4);

      steppers.showValues();
    }

    if (focusIndices.length === 1 && handlePoint(focusIndices[0]) && isCal) {
      const r = container.getBoundingClientRect();
      const pt = handlePoint(focusIndices[0]);
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        options.onDragHandle?.(r.left + pt.x, r.top + pt.y, true);
      } else {
        options.onDragHandle?.(0, 0, false);
      }
    } else if (dragIndices.length === 0) {
      options.onDragHandle?.(0, 0, false);
    }
  };

  /** The handles Tab goes through: the corners, and the inset point (when there's one). */
  const handleCount = () => Math.min(4, s.points.length) + (s.points.length >= 4 && insetPoint() ? 1 : 0);

  const container = el("div", { 
    class: `calibrate-workspace`,
    tabindex: "0",
    // Coming to it with Tab starts from the first corner, or with Shift+Tab from the last. Not
    // from a box on it: that's the way out of the boxes.
    onfocus: (e: FocusEvent) => {
      const from = e.relatedTarget;
      if (!isUsingKeys() || !(from instanceof Element) || container.contains(from) || handleCount() === 0) return;
      const isBack = !!(container.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);
      focusIndices = [isBack ? handleCount() - 1 : 0];
      updateUI();
      options.onUpdate?.();
    },
    // Tab stays with what's selected: round the corners, or between the width and height. Escape or
    // Enter lets go of it (in full screen, Escape goes to the browser), and then Tab goes on.
    onkeydown: (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) {
        if (e.key === "Tab" && steppers.switchBox(e.target)) e.preventDefault();
        if (e.key === "Escape" || e.key === "Enter") {
          steppers.passByTab();
          container.focus({ preventScroll: true });
        }
        return;
      }
      if ((e.key === "Escape" || e.key === "Enter") && focusIndices.length > 0) {
        focusIndices = [];
        updateUI();
        options.onDragHandle?.(0, 0, false);
      }
      // Only while it's on the grid itself, not a box or button on it.
      if (e.key === "Tab" && e.target === container) handleTab(e);
      if (ARROW_DIRECTIONS[e.key]) handleArrowKey(e);
    }
  }, [
    ...(options.content || []),
    ...(linesCanvas ? [linesCanvas.canvas] : []),
    svgOverlay,
    wOverlay,
    hOverlay,
    warningBanner
  ]) as HTMLElement;

  if (options.theme) {
    container.dataset.theme = options.theme;
  }

  // Redraws the grid as the window changes size. The corners stay where the user put them.
  const ro = new ResizeObserver(() => {
    // Taken off the page (its view was drawn again): nothing left to redraw.
    if (!container.isConnected) return;
    steppers.forgetSpots();
    updateUI();
    options.onUpdate?.();
  });


  const updateHandlesVisibility = () => {
    const isLoaded = options.isLoaded ? options.isLoaded() : true;
    const isCal = (s as any).isCalibrating ?? true;
    const opening = isCal && !wasCalibrating;
    wasCalibrating = isCal;
    if (!isCal) topLeftPending = false;
    if (opening) selectTopLeftCorner();
    if (isCal && isLoaded && s.points.length === 0) {
      requestAnimationFrame(() => {
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width > 0 && height > 0 && s.points.length === 0) {
          options.onResetPoints?.(width, height, s);
          updateUI();
        }
      });
    } else {
      updateUI();
    }

    const isOverlayVal = options.isOverlay ? options.isOverlay() : false;
    container.classList.toggle("is-overlay", isOverlayVal);
    // Only to look at while projecting, so Tab passes it by.
    container.tabIndex = isOverlayVal ? -1 : 0;
  };

  ro.observe(container); // Start observing immediately

  const onDocPointerDown = (e: PointerEvent) => {
    // A press elsewhere deselects. Not the nudge pad (it moves the selection), nor a dialog or the
    // menu on top (dismissing the one that opens with calibration would drop the top-left corner).
    if (
      !container.contains(e.target as Node) &&
      !(e.target as HTMLElement)?.closest?.(
        ".movement-pad, .dropdown-menu, .modal-overlay, .sidebar-overlay, .rail-toolbar, .app-rail, .import-rail-actions, .loupe-container, .loupe-nudge-btn, .loupe-nudge-open, .magnifier"
      )
    ) {
      if (focusIndices.length > 0) {
        focusIndices = [];
        updateUI();
        options.onDragHandle?.(0, 0, false);
      }
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown);

  /** With a corner (or the whole grid) selected, Tab goes to the next corner, round and round. */
  function handleTab(e: KeyboardEvent) {
    if (options.isOverlay?.() || focusIndices.length === 0 || handleCount() === 0) return;
    e.preventDefault();
    const next = nextHandle(focusIndices, handleCount(), e.shiftKey);
    container.focus({ preventScroll: true });
    focusIndices = [next];
    updateUI();
    showHandleAt(next);
    options.onUpdate?.();
  }

  // Arrow keys nudge the selected corner (corner 1 if none) exactly like the nudge pad: 1px per
  // press, speeding up to 16px when held; Shift moves 10px. They work whenever the grid is showing,
  // not only after clicking it, unless you're typing in a box.
  let arrowRepeatCount = 0;
  function handleArrowKey(e: KeyboardEvent) {
    const direction = ARROW_DIRECTIONS[e.key];
    if (!direction) return;
    e.preventDefault();
    arrowRepeatCount = e.repeat ? arrowRepeatCount + 1 : 0;
    const px = e.shiftKey ? 10 : heldNudgePixels(arrowRepeatCount);
    if (focusIndices.length === 0) focusIndices = [0];
    const moved = nudgeCalibrationPoints(s, focusIndices, direction, px);
    updateUI();
    if (moved.length === 1) showHandleAt(moved[0]);
    options.onUpdate?.();
    options.onSave?.();
  }

  const onDocKeyDown = (e: KeyboardEvent) => {
    const isTab = e.key === "Tab";
    if ((!ARROW_DIRECTIONS[e.key] && !isTab) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!container.isConnected || container.offsetParent === null) return;
    if (options.isOverlay?.()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)) return;
    // Keys pressed with the grid focused are handled by its own listener.
    if (target && container.contains(target)) return;
    if (isTab) {
      // Calibration opens with a corner selected and the focus on the view round the grid, not on a control.
      if (document.activeElement?.contains(container)) handleTab(e);
      return;
    }
    handleArrowKey(e);
  };
  document.addEventListener("keydown", onDocKeyDown);
  
  const unsub = state.onViewChange(() => {
    if (!document.body.contains(container)) {
      document.removeEventListener("pointerdown", onDocPointerDown);
      document.removeEventListener("keydown", onDocKeyDown);
      unsub();
      ro.disconnect();
      linesCanvas?.destroy();
      return;
    }
    updateUI();
    updateHandlesVisibility();
  });

  state.onViewChange(() => {
    if (state.view === "project") updateHandlesVisibility();
  });

  const api: CalibrateGridApi = {
    updateHandlesVisibility,
    updateUI,
    getFocusIdx: () => focusIndices[0] ?? -1,
    setFocusIdx: (idx) => { focusIndices = idx >= 0 ? [idx] : []; updateUI(); },
    getFocusIndices: () => focusIndices,
    isDragging: () => dragIndices.length > 0,
    setFocusIndices: (indices) => { focusIndices = indices; updateUI(); },
  };
  const grid = Object.assign(container, api);
  
  updateUI(); updateHandlesVisibility();

  container.onpointerdown = (e) => {
    // A second finger leaves the first one's drag alone.
    if (dragIndices.length > 0 && e.isPrimary === false) return;
    penMoves.flush();
    const isOverlayVal = options.isOverlay ? options.isOverlay() : false;
    if (isOverlayVal) return;
    const targetEl = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement;
    if (targetEl?.closest?.(".movement-pad")) return;
    if (targetEl?.closest?.(".calibrate-stepper")) return;
    // If a text input has focus (soft keyboard is open), the tap that dismisses
    // the keyboard should not start a pan/drag.
    if (document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement) return;

    container.focus();
    const r = container.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const selected = indicesAt(x, y);
    // Away from the corners, the first tap selects the whole grid and the next press moves it, so
    // a stray touch doesn't move it. These presses aren't stopped: they close an open menu.
    if (selected.length === 4 && focusIndices.length !== 4) {
      focusIndices = [...selected];
      dragIndices = [];
      hoverIndices = [];
      updateUI();
      options.onDragHandle?.(0, 0, false);
      return;
    }
    dragIndices = [...selected];
    focusIndices = [...selected];
    hoverIndices = [];

    if (dragIndices.length > 0) {
      startDragPos = { x, y };
      startPoints = s.points.map(p => ({ ...p }));
      startInset = insetPoint();
      if (dragIndices.length === 1) e.stopPropagation();
      container.setPointerCapture(e.pointerId);
      updateUI();
      if (dragIndices.length === 1) showHandleAt(dragIndices[0]);
    } else {
      updateUI();
      options.onDragHandle?.(0, 0, false);
    }
  };

  // Each move draws the grid again: too much to do for every one a stylus sends.
  const penMoves = pacePenMoves((e) => {
    // Dragging a corner onto the floating rail or out of the window lets go of it, leaving the
    // corner at its last position on the grid.
    if (dragIndices.length > 0 && isOutsideDragArea(e.clientX, e.clientY)) {
      if (container.hasPointerCapture?.(e.pointerId)) container.releasePointerCapture(e.pointerId);
      endDrag();
      return;
    }
    const r = container.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;

    if (dragIndices.length === 0) {
      const isOverlayVal = options.isOverlay ? options.isOverlay() : false;
      if (isOverlayVal) return;
      const newHover = indicesAt(x, y);
      const changed = newHover.length !== hoverIndices.length || newHover.some((v, i) => v !== hoverIndices[i]);
      if (changed) {
        hoverIndices = newHover;
        updateUI();
      }
      return;
    }

    const dx = x - startDragPos.x;
    const dy = y - startDragPos.y;

    container.classList.add("is-dragging-grid");
    document.body.classList.add("is-calibrating-drag");

    if (dragIndices.length === 1 && dragIndices[0] === INSET_INDEX && startInset) {
      // The corners stay put; the size changes so the point lands where it's dragged.
      moveInsetPoint(s, { x: startInset.x + dx, y: startInset.y + dy });
    }
    for (const idx of dragIndices) {
      if (idx < 4 && startPoints[idx]) {
        s.points[idx] = { x: startPoints[idx].x + dx, y: startPoints[idx].y + dy };
      }
    }
    if (dragIndices.length === 1) showHandleAt(dragIndices[0]);
    updateUI();
    options.onUpdate?.();
  });
  container.onpointermove = (e) => {
    if (dragIndices.length > 0 && e.isPrimary === false) return;
    penMoves.move(e);
  };

  container.onpointerleave = () => {
    penMoves.flush();
    if (dragIndices.length === 0 && hoverIndices.length > 0) {
      hoverIndices = [];
      updateUI();
    }
  };

  // Pointer-up always settles (as before); cancel and leaving the drag area only end a drag.
  container.onpointerup = () => {
    penMoves.flush();
    endDrag(true);
  };
  container.onpointercancel = () => {
    penMoves.flush();
    container.classList.remove("is-dragging-grid");
    document.body.classList.remove("is-calibrating-drag");
    endDrag();
  };

  function endDrag(always = false) {
    if (!always && dragIndices.length === 0) return;
    container.classList.remove("is-dragging-grid");
    document.body.classList.remove("is-calibrating-drag");
    dragIndices = [];
    updateUI();
    if (!(focusIndices.length === 1 && showHandleAt(focusIndices[0]))) {
      options.onDragHandle?.(0, 0, false);
    }
    options.onSave?.(); 
  }

  return grid;
}

/** True when a point is off the window or over the app rail, where a corner drag should stop. */
export function isOutsideDragArea(clientX: number, clientY: number): boolean {
  if (clientX < 0 || clientY < 0 || clientX >= window.innerWidth || clientY >= window.innerHeight) return true;
  const rail = document.querySelector(".app-rail");
  if (!rail) return false;
  const r = rail.getBoundingClientRect();
  return clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom;
}