import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { state } from "@/state";
import { renderStepper } from "@/components/stepper";
import { renderWarningBanner } from "@/components/warning-banner";
import { updateSvgGrid } from "./render";
import { createGridLinesCanvas } from "./lines-canvas";
import { getPointInQuad, isQuadConvexProjective, type Point, type ScreenLine } from "@/lib/canvas-utils";
import { INSET_INDEX, getInsetPoint, getHandlePoint, moveInsetPoint } from "./inset-point";
import type { CalibrateSettings } from "@/views/project/engine";
import "@/components/calibrate-grid/index.css";
import { nudgeCalibrationPoints, heldNudgePixels } from "@/components/movement-pad";
import { icon, setSpinner } from "@/lib/icons";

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
      el("button", {
        class: "rail-btn-labeled btn-primary btn-done btn-save-project-calibrate",
        title: t("Core.saveAndProject"),
        "aria-label": t("Core.saveAndProject"),
        "data-label": t("Core.saveAndProject"),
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
      }, [
        icon("videocam"),
        el("span", { class: "rail-btn-label" }, [t("Core.saveAndProject")]),
      ]),
    );
  }

  controls.push(
    el("button", { 
      class: "rail-btn-labeled btn-reset-calibrate", 
      title: t("Common.reset"),
      "aria-label": t("Common.reset"),
      "data-label": t("Common.reset"),
      onclick: () => { onReset(); onUpdate(); },
    }, [
      icon("undo"),
      el("span", { class: "rail-btn-label" }, [t("Common.reset")]),
    ]),
  );

  return controls;
}

function distToSegment(p: { x: number, y: number }, p1: { x: number, y: number }, p2: { x: number, y: number }): number {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - p1.x, p.y - p1.y);
  let t = ((p.x - p1.x) * dx + (p.y - p1.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (p1.x + t * dx), p.y - (p1.y + t * dy));
}

export function isPointInQuad(p: { x: number, y: number }, pts: { x: number, y: number }[]): boolean {
  if (pts.length < 4) return false;
  let positive = false;
  let negative = false;
  for (let i = 0; i < 4; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % 4];
    const cross = (p2.x - p1.x) * (p.y - p1.y) - (p2.y - p1.y) * (p.x - p1.x);
    if (cross > 0) positive = true;
    if (cross < 0) negative = true;
    if (positive && negative) return false;
  }
  return true;
}

export function isNearCenter(p: { x: number, y: number }, pts: { x: number, y: number }[], cornerMargin = 96): boolean {
  if (pts.length < 4) return false;
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  return Math.hypot(p.x - cx, p.y - cy) < 2 * cornerMargin;
}

/**
 * The handles under a point: a corner, the inset point (when there's one), an edge's two
 * corners, or all four inside the grid.
 */
export function selectIndicesAt(x: number, y: number, pts: { x: number, y: number }[], inset: Point | null = null): number[] {
  if (pts.length === 0) return [];
  const cornerIdx = pts.findIndex(p => Math.hypot(p.x - x, p.y - y) < 24);
  if (cornerIdx !== -1) return [cornerIdx];
  if (inset && Math.hypot(inset.x - x, inset.y - y) < 24) return [INSET_INDEX];

  let edgeIdx = -1;
  let minEdgeDist = 24;
  if (pts.length >= 4) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const d = distToSegment({ x, y }, pts[i], pts[j]);
      if (d < minEdgeDist) {
        minEdgeDist = d;
        edgeIdx = i;
      }
    }
  }
  if (edgeIdx !== -1) {
    return [edgeIdx, (edgeIdx + 1) % 4];
  }

  if (pts.length >= 4 && (isPointInQuad({ x, y }, pts) || isNearCenter({ x, y }, pts))) {
    return [0, 1, 2, 3];
  }

  return [];
}

export function renderCalibrateGrid(s: CalibrateSettings, options: { 
  onUpdate: () => void, 
  onSave?: () => void,
  onResetPoints?: (width: number, height: number, s: CalibrateSettings) => void,
  /** True while the corners should follow the window's size (turning the screen), not stay where they were. */
  followsResize?: () => boolean,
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
  /** False: only corners and edges move, and a drag inside the grid is left to whoever holds it (to pan). */
  moveWholeGrid?: boolean,
  /** Shows the inset point (see inset-point.ts), which sets the width and height. */
  insetPoint?: boolean,
  /** Optional stroke color for inactive corner handles (e.g. purple in image import). */
  cornerColor?: string
}) {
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

  /** The corners under a point: one, an edge's two, or (when it can move) the whole grid's four. */
  const indicesAt = (x: number, y: number) => {
    const found = selectIndicesAt(x, y, s.points, insetPoint());
    return options.moveWholeGrid === false && found.length === 4 ? [] : found;
  };

  let isUpdatingWidth = false;
  let isUpdatingHeight = false;

  const toggleCalibrateUnit = () => {
    s.unit = s.unit === "cm" ? "in" : "cm";
    updateUI();
    options.onUpdate?.();
    options.onSave?.();
  };

  const widthStepper = renderStepper(s.width, 1, 1000, (val) => {
    s.width = val;
    isUpdatingWidth = true;
    updateUI();
    isUpdatingWidth = false;
    options.onUpdate?.();
    options.onSave?.();
  }, 1, false, undefined, {
    unit: s.unit,
    onToggleUnit: toggleCalibrateUnit,
  });
  const heightStepper = renderStepper(s.height, 1, 1000, (val) => {
    s.height = val;
    isUpdatingHeight = true;
    updateUI();
    isUpdatingHeight = false;
    options.onUpdate?.();
    options.onSave?.();
  }, 1, true, undefined, {
    unit: s.unit,
    onToggleUnit: toggleCalibrateUnit,
  });


  const wOverlay = el("div", { class: "calibrate-stepper width-stepper" }, [widthStepper]);
  const hOverlay = el("div", { class: "calibrate-stepper height-stepper" }, [heightStepper]);
  // Where the steppers sit. They follow the grid, except while a corner is dragged (then they stay
  // put, so they don't slide under the finger), and they're hidden rather than ever covering a corner.
  type StepperSpot = { x: number; y: number };
  let widthSpot: StepperSpot | null = null;
  let heightSpot: StepperSpot | null = null;
  const STEPPER_GAP = 25;
  const CORNER_CLEARANCE = 28;
  const coversCorner = (spot: StepperSpot, box: HTMLElement, turned: boolean, pts: Point[]) => {
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2 + CORNER_CLEARANCE;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2 + CORNER_CLEARANCE;
    return pts.some((p) => Math.abs(p.x - spot.x) < w && Math.abs(p.y - spot.y) < h);
  };
  /** The first spot along the edge that's clear of the corners, starting from the middle. */
  const clearSpot = (pts: Point[], box: HTMLElement, turned: boolean, at: (along: number) => StepperSpot): StepperSpot | null => {
    for (const along of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      const spot = at(along);
      if (!coversCorner(spot, box, turned, pts)) return spot;
    }
    return null;
  };
  /** Fits on screen, all of it. */
  const onScreen = (spot: StepperSpot, box: HTMLElement, turned: boolean) => {
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2;
    return spot.x - w >= 0 && spot.y - h >= 0 && spot.x + w <= container.clientWidth && spot.y + h <= container.clientHeight;
  };
  /**
   * When an edge is too short for its stepper, a spot just outside the grid, past that edge's
   * middle (or the opposite edge's, when that one's off screen).
   */
  const outsideSpot = (pts: Point[], box: HTMLElement, turned: boolean, at: (across: number) => Point): StepperSpot | null => {
    for (const [edge, other] of [[0, 1], [1, 0]]) {
      const p = at(edge), q = at(other);
      const len = Math.hypot(p.x - q.x, p.y - q.y) || 1;
      const out = { x: (p.x - q.x) / len, y: (p.y - q.y) / len };
      for (let d = STEPPER_GAP; d <= 240; d += 8) {
        const spot = { x: p.x + out.x * d, y: p.y + out.y * d };
        if (!coversCorner(spot, box, turned, pts)) {
          if (onScreen(spot, box, turned)) return spot;
          break;
        }
      }
    }
    return null;
  };
  const placeSteppers = (pts: Point[]) => {
    const draggingCorner = dragIndices.length === 1 && dragIndices[0] < 4;
    if (!(draggingCorner && widthSpot && heightSpot)) {
      widthSpot = clearSpot(pts, wOverlay, false, (u) => {
        const p = getPointInQuad(pts, u, 0);
        return { x: p.x, y: p.y + STEPPER_GAP };
      }) ?? outsideSpot(pts, wOverlay, false, (v) => getPointInQuad(pts, 0.5, v));
      heightSpot = clearSpot(pts, hOverlay, true, (v) => {
        const p = getPointInQuad(pts, 0, v);
        return { x: p.x + STEPPER_GAP, y: p.y };
      }) ?? outsideSpot(pts, hOverlay, true, (u) => getPointInQuad(pts, u, 0.5));
    }
    // Where a stepper would sit on a corner, it's hidden until the corner's moved on.
    const place = (box: HTMLElement, spot: StepperSpot | null, turned: boolean) => {
      const hidden = !spot || coversCorner(spot, box, turned, pts);
      box.style.visibility = hidden ? "hidden" : "";
      if (spot) {
        box.style.left = `${spot.x}px`;
        box.style.top = `${spot.y}px`;
      }
    };
    place(wOverlay, widthSpot, false);
    place(hOverlay, heightSpot, true);
  };

  const svgOverlay = el("svg", { class: "calibrate-grid-svg", style: "position: absolute; inset: 0; pointer-events: none; overflow: visible; color: currentColor; width: 100%; height: 100%;" }) as SVGSVGElement;
  const warningBanner = renderWarningBanner(t("Core.warningCornersConvex"), false);

  // The grid's lines go to a WebGL canvas (unless whoever made the grid draws them itself, or
  // there's no WebGL: then they're in the SVG). The corners and edges stay in the SVG.
  const linesCanvas = options.onGridLines ? null : createGridLinesCanvas();
  /** Colours the SVG gets from CSS (currentColor, var(--…)), as the canvas needs them. */
  const resolveColors = (lines: ScreenLine[]) => {
    const resolved = new Map<string, string>();
    const style = () => getComputedStyle(svgOverlay);
    const resolve = (c: string) => {
      if (c === "currentColor") return style().color;
      const v = c.match(/^var\((--[\w-]+)\)$/);
      return v ? style().getPropertyValue(v[1]).trim() || style().color : c;
    };
    return lines.map((l) => {
      if (!resolved.has(l.color)) resolved.set(l.color, resolve(l.color));
      return { ...l, color: resolved.get(l.color)! };
    });
  };
  const onGridLines = options.onGridLines ?? (linesCanvas
    ? (lines: ScreenLine[]) => linesCanvas.draw(resolveColors(lines), container.clientWidth, container.clientHeight)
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

    if (dragIndices.length > 0) {
      container.style.cursor = "grabbing";
    } else if (hoverIndices.length === 4) {
      // The whole grid moves only once it's selected: until then, a press selects it.
      container.style.cursor = focusIndices.length === 4 ? "grab" : "pointer";
    } else if (hoverIndices.length === 2) {
      const isTB = (hoverIndices.includes(0) && hoverIndices.includes(1)) || (hoverIndices.includes(2) && hoverIndices.includes(3));
      container.style.cursor = isTB ? "ns-resize" : "ew-resize";
    } else if (hoverIndices.length === 1) {
      container.style.cursor = "move";
    } else {
      container.style.cursor = "";
    }

    const pts = s.points;
    const isConvex = isQuadConvexProjective(pts, s.width, s.height);
    const isCal = (s as any).isCalibrating ?? true;
    warningBanner.style.display = (!options.hideWarning && !isConvex && isCal && !isOverlayVal && pts.length >= 4) ? "block" : "none";

    const isGrid = !isOverlayVal && isConvex;
    wOverlay.style.display = isGrid && pts.length >= 4 ? "flex" : "none";
    hOverlay.style.display = isGrid && pts.length >= 4 ? "flex" : "none";

    if (isGrid && pts.length >= 4) {
      placeSteppers(pts);

      (widthStepper as any).setUnit?.(s.unit);
      (heightStepper as any).setUnit?.(s.unit);
      const wInput = wOverlay.querySelector("input") as HTMLInputElement;
      const hInput = hOverlay.querySelector("input") as HTMLInputElement;
      if (wInput && !isUpdatingWidth && document.activeElement !== wInput) wInput.value = s.width.toString();
      if (hInput && !isUpdatingHeight && document.activeElement !== hInput) hInput.value = s.height.toString();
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

  const container = el("div", { 
    class: `calibrate-workspace`,
    tabindex: "0",
    onkeydown: (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") {
        if (focusIndices.length > 0) {
          focusIndices = [];
          updateUI();
          options.onDragHandle?.(0, 0, false);
        }
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const count = Math.min(4, s.points.length) + (s.points.length >= 4 && insetPoint() ? 1 : 0);
        if (count === 0) return;
        if (focusIndices.length <= 1) {
          const current = focusIndices[0] ?? -1;
          const next = e.shiftKey
            ? (current <= 0 ? count - 1 : current - 1)
            : (current >= count - 1 || current === -1 ? 0 : current + 1);
          focusIndices = [next];
        } else {
          const inc = e.shiftKey ? 3 : 1;
          focusIndices = focusIndices.map(c => (c + inc) % 4);
        }
        updateUI();
        if (focusIndices.length === 1) showHandleAt(focusIndices[0]);
        options.onUpdate?.();
      }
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

  // Observer to handle resizing correctly
  let lastSize = { w: 0, h: 0 };
  const ro = new ResizeObserver(() => {
    // Taken off the page (its view was drawn again): a last report from it would hand the view
    // the corners it had then, over newer ones (a photo's kept corners, read meanwhile).
    if (!container.isConnected) return;
    widthSpot = heightSpot = null;
    const w = container.clientWidth;
    const h = container.clientHeight;
    // Turning the screen changes its shape: the grid is scaled with it so it stays in view.
    if (lastSize.w > 0 && lastSize.h > 0 && w > 0 && h > 0 && (w !== lastSize.w || h !== lastSize.h)
      && dragIndices.length === 0 && s.points.length > 0 && options.followsResize?.()) {
      const fx = w / lastSize.w;
      const fy = h / lastSize.h;
      s.points = s.points.map((p) => ({ x: p.x * fx, y: p.y * fy }));
      options.onSave?.();
    }
    if (w > 0 && h > 0) lastSize = { w, h };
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
  };

  ro.observe(container); // Start observing immediately

  const onDocPointerDown = (e: PointerEvent) => {
    // A press elsewhere deselects. Not the nudge pad (it moves the selection), nor a dialog or the
    // menu on top (dismissing the one that opens with calibration would drop the top-left corner).
    if (
      !container.contains(e.target as Node) &&
      !(e.target as HTMLElement)?.closest?.(
        ".movement-pad, .modal-overlay, .sidebar-overlay, .rail-toolbar, .app-rail, .import-rail-actions, .loupe-container, .loupe-nudge-btn, .loupe-nudge-open, .magnifier"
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
    if (!ARROW_DIRECTIONS[e.key] || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!container.isConnected || container.offsetParent === null) return;
    if (options.isOverlay?.()) return;
    const target = e.target as HTMLElement | null;
    if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)) return;
    // Keys pressed with the grid focused are handled by its own listener.
    if (target && container.contains(target)) return;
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

  (container as any).updateHandlesVisibility = updateHandlesVisibility;
  (container as any).updateUI = updateUI;
  (container as any).getFocusIdx = () => focusIndices[0] ?? -1;
  (container as any).setFocusIdx = (idx: number) => { focusIndices = idx >= 0 ? [idx] : []; updateUI(); };
  (container as any).getFocusIndices = () => focusIndices;
  (container as any).isDragging = () => dragIndices.length > 0;
  (container as any).setFocusIndices = (indices: number[]) => { focusIndices = indices; updateUI(); };
  
  updateUI(); updateHandlesVisibility();

  container.onpointerdown = (e) => {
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
    // Inside the grid, the first tap selects the whole grid and the next press moves it, so a
    // stray touch doesn't move it.
    if (selected.length === 4 && focusIndices.length !== 4) {
      e.stopPropagation();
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
      e.stopPropagation();
      container.setPointerCapture(e.pointerId);
      updateUI();
      if (dragIndices.length === 1) showHandleAt(dragIndices[0]);
    } else {
      updateUI();
      options.onDragHandle?.(0, 0, false);
    }
  };

  container.onpointermove = (e) => {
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

    let dx = x - startDragPos.x;
    let dy = y - startDragPos.y;

    container.classList.add("is-dragging-grid");
    document.body.classList.add("is-calibrating-drag");

    if (dragIndices.length === 2) {
      const isTB = (dragIndices.includes(0) && dragIndices.includes(1)) || (dragIndices.includes(2) && dragIndices.includes(3));
      const isLR = (dragIndices.includes(0) && dragIndices.includes(3)) || (dragIndices.includes(1) && dragIndices.includes(2));
      if (isTB) dx = 0;
      else if (isLR) dy = 0;
    }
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
  };

  container.onpointerleave = () => {
    if (dragIndices.length === 0 && hoverIndices.length > 0) {
      hoverIndices = [];
      updateUI();
    }
  };

  // Pointer-up always settles (as before); cancel and leaving the drag area only end a drag.
  container.onpointerup = () => endDrag(true);
  container.onpointercancel = () => {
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

  return container;
}

/** True when a point is off the window or over the app rail, where a corner drag should stop. */
export function isOutsideDragArea(clientX: number, clientY: number): boolean {
  if (clientX < 0 || clientY < 0 || clientX >= window.innerWidth || clientY >= window.innerHeight) return true;
  const rail = document.querySelector(".app-rail");
  if (!rail) return false;
  const r = rail.getBoundingClientRect();
  return clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom;
}