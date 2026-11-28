import * as Engine from "@/views/project/engine";
import { setupGestures } from "@/lib/gestures";
import { syncValueToolbars } from "./value-toolbars";
import * as Extend from "@/lib/extend/controller";
import { renderGuidelinesOverlay } from "@/components/guideline/overlay";
import { renderDraftingOverlay } from "@/components/drafting/overlay";
import type { ProjectInteractionContext } from "./interaction";
import { state } from "@/state";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Actions from "./actions";
import { fitLoupeSize, getLensPosition, getMagnifierPosition, loupeSize, TOUCH_LOUPE_SIZE, TOUCH_MAGNIFY_SIZE, type MagnifierCallout, type MagnifierKind } from "@/lib/magnifier";
import { setMagnifierView } from "./rendering";
import { draftingWaymarkState } from "@/components/drafting/overlay";
import { createLoupeNudgeButtons, type NudgeDirection } from "@/components/loupe-nudge";
import { el } from "@/lib/dom";
import { getLineColour } from "@/lib/theme";

/** Whether the magnifier marks its middle with a crosshair: with the guideline tool open. */
export function magnifierCrosshairWanted(s: Pick<Engine.ProjectSettings, "showGuideline">): boolean {
  return !!s.showGuideline;
}

/**
 * Which magnifier to show: the magnify tool looks through a lens over the pointer; the guideline
 * tool, and any touch (where a finger would hide a lens), use the loupe beside it.
 */
export function projectMagnifierKind(isMagnifying: boolean, isTouch: boolean): MagnifierKind {
  return isMagnifying && !isTouch ? "lens" : "loupe";
}

/** Where the loupe goes: trailing the pointer, or beside it without a callout to keep track. */
function placeLoupe(callout: MagnifierCallout | undefined, x: number, y: number, pointerType: string | undefined, size: number) {
  return callout
    ? callout.place(x, y, size, { pointerType })
    : getMagnifierPosition({ cursorX: x, cursorY: y, magWidth: size, magHeight: size });
}

export function updateProjectMagnifier(
  ctx: ProjectInteractionContext,
  clientX: number,
  clientY: number,
  pointerType?: string
) {
  const { elements, state: vs, callbacks } = ctx;
  const { workspace, magnifier, magContent, crosshair } = elements;
  const { getStitchedDimensions } = callbacks;
  const s = Engine.settings;

  const showGuidelineMagnifier = s.showGuideline && (s.isWaitingToDrawNewLine || vs.isDrawingNewLine || vs.dragLineIndex >= 0);
  const shouldShowMagnifier = (s.isMagnifying || showGuidelineMagnifier) && !s.isZoomedOut;
  if (shouldShowMagnifier) {
    const isTouch = (pointerType === "touch" || pointerType === "pen") || (pointerType !== "mouse" && Engine.isTouchScreenDevice());
    const kind = projectMagnifierKind(s.isMagnifying, isTouch);
    const magSize = kind === "lens" ? 400
      : s.isMagnifying ? fitLoupeSize(TOUCH_MAGNIFY_SIZE)
      : loupeSize(isTouch ? "touch" : "mouse");
    const magHalf = magSize / 2;

    magnifier.style.display = "block";
    magnifier.style.width = `${magSize}px`;
    magnifier.style.height = `${magSize}px`;
    magContent.style.display = "block";

    const patternLayer = workspace.querySelector(".pattern-layer") as HTMLElement | null;
    if (patternLayer) {
      if (!magContent.firstChild && patternLayer.firstChild) {
        magContent.innerHTML = patternLayer.innerHTML;
      }
      const themeFilter = patternLayer.style.getPropertyValue("--theme-filter");
      if (themeFilter && magContent.style.getPropertyValue("--theme-filter") !== themeFilter) {
        magContent.style.setProperty("--theme-filter", themeFilter);
      }
      const lineWeight = patternLayer.style.getPropertyValue("--line-weight");
      if (lineWeight && magContent.style.getPropertyValue("--line-weight") !== lineWeight) {
        magContent.style.setProperty("--line-weight", lineWeight);
      }
    }

    const { totalW, totalH } = getStitchedDimensions();
    const patternW_px = totalW * Engine.PDF_TO_CSS_UNITS;
    const patternH_px = totalH * Engine.PDF_TO_CSS_UNITS;
    magContent.style.width = `${patternW_px}px`;
    magContent.style.height = `${patternH_px}px`;
    const rect = workspace.getBoundingClientRect();
    setMagnifierView(magContent, s, totalW, totalH, { x: clientX - rect.left, y: clientY - rect.top }, magHalf);
    const magPos = kind === "lens"
      ? getLensPosition(clientX, clientY, magSize)
      : placeLoupe(elements.callout, clientX, clientY, isTouch ? "touch" : "mouse", magSize);
    magnifier.style.left = `${magPos.left}px`;
    magnifier.style.top = `${magPos.top}px`;
    magnifier.classList.toggle("magnifier-lens", kind === "lens");
    if (kind === "lens") {
      crosshair.style.display = "none";
      elements.callout?.hide();
    } else {
      // The magnify tool is for looking, not placing: no crosshair.
      crosshair.style.display = s.isMagnifying ? "none" : "block";
      elements.callout?.update(clientX, clientY, magPos.left, magPos.top, magSize, 4);
    }
  } else {
    magnifier.style.display = "none";
    magnifier.classList.remove("magnifier-lens");
    elements.callout?.hide();
  }
}

let lastTextTap: { index: number; time: number; x: number; y: number } | null = null;
/**
 * Dragging part of a selected drafted line: a node (moves it), or a waymark on segment `i`,
 * which the segment bends through. `k` is which waymark; -1 when the segment itself was
 * pressed, and one's added where it was grabbed once the pointer moves (as in the edit view).
 * `orig` is the line as the drag started.
 */
type LinePart =
  | { kind: "point"; i: number }
  | { kind: "waymark"; i: number; k: number; grabbed: { x: number; y: number } };
let lineDrag: { index: number; part: LinePart; orig: Engine.DraftingLine; start: { x: number; y: number }; client: { x: number; y: number }; moved: boolean } | null = null;
/**
 * The pen's node being placed: it goes down where the press starts and follows the pointer
 * (with the magnifier) until it's let go. `closes`: the press started on the first node of a
 * line of 3+.
 */
let penPress: { index: number; closes: boolean } | null = null;
/** The last tap on a selected line's segment, to spot a double tap (adds a point). */
let lastSegmentTap: { line: number; segment: number; time: number; x: number; y: number } | null = null;
/** Screen distance (px) that counts as "on" a point when placing one with the pen. */
const PEN_SNAP_PX = 20;
/** The pen's nudge loupe (on a touch screen): its size, with room for the arrows round it. */
const PEN_NUDGE_SIZE = TOUCH_LOUPE_SIZE;

/**
 * A press on a guideline or drafted shape that isn't being edited yet. Letting go without
 * dragging selects it; dragging pans the pattern (see beginMove).
 */
type MoveKind = "guideline" | "rect" | "draftingLine" | "draftingText";
let pendingMove: {
  kind: MoveKind;
  index: number;
  client: { x: number; y: number };
  start: { x: number; y: number };
  orig: any;
  moved: boolean;
  select: () => void;
  /** Not selected: a drag pans the whole pattern (the shape goes with it) instead of moving it. */
  panOnDrag: boolean;
} | null = null;
/** Where a new guideline was started, to tell a tap (snap to a line) from a drag (draw one). */
let guidelinePress: { x: number; y: number; line: Engine.Line } | null = null;
/** How far (screen px) a press has to travel before it counts as a drag rather than a tap. */
const MOVE_THRESHOLD_PX = 5;

export function setupProjectGestures(ctx: ProjectInteractionContext) {
  const { elements, state: vs, callbacks } = ctx;
  const { workspace, magnifier, magContent, guidelinesSvg, draftingSvg } = elements;
  const { updateTransform, refreshView, getStitchedDimensions } = callbacks;

  let isTwoFingerPanning = false;
  let hadTwoPointers = false;
  const activePointerIds = new Set<number>();
  let wheelSaveTimeout: ReturnType<typeof setTimeout> | null = null;

  const cancelSinglePointerActions = () => {
    const s = Engine.settings;
    if (penPress) {
      const pen = Actions.getPenLine(s);
      if (pen && pen.nodes.length > 0) {
        pen.nodes.pop();
        if (pen.nodes.length === 0) {
          const idx = s.draftingLines.indexOf(pen);
          if (idx >= 0) s.draftingLines.splice(idx, 1);
          s.selectedDraftingLineIndex = -1;
        }
      }
      penPress = null;
      lineDrag = null;
      s.isDrawing = false;
      vs.isDrawingNewLine = false;
      hideMagnifier();
      workspace.classList.remove("dragging-handle");
      document.documentElement.classList.remove("dragging-handle-active");
      updateDraftingView();
    } else if (guidelinePress) {
      const lineIdx = s.lines.indexOf(guidelinePress.line);
      if (lineIdx >= 0) {
        s.lines.splice(lineIdx, 1);
        s.selectedLineIndex = -1;
      }
      guidelinePress = null;
      s.isDrawing = false;
      vs.isDrawingNewLine = false;
      vs.dragLineIndex = -1;
      vs.dragHandleIndex = -1;
      s.isWaitingToDrawNewLine = s.showGuideline && !s.isMirroring;
      hideMagnifier();
      workspace.classList.remove("dragging-handle");
      document.documentElement.classList.remove("dragging-handle-active");
      refreshView();
    } else if (pendingMove) {
      pendingMove = null;
      workspace.classList.remove("dragging-handle");
      document.documentElement.classList.remove("dragging-handle-active");
    } else if (lineDrag) {
      lineDrag = null;
      s.isDrawing = false;
      hideMagnifier();
      workspace.classList.remove("dragging-handle");
      document.documentElement.classList.remove("dragging-handle-active");
      updateDraftingView();
    } else if (vs.dragRectIndex >= 0) {
      vs.dragRectIndex = -1;
      vs.dragRectHandleIndex = -1;
      s.isDrawing = false;
      vs.isDrawingNewLine = false;
      workspace.classList.remove("dragging-handle");
      document.documentElement.classList.remove("dragging-handle-active");
      updateDraftingView();
    } else if (vs.textTransform) {
      vs.textTransform = null;
      s.isDrawing = false;
      workspace.classList.remove("dragging-handle");
      document.documentElement.classList.remove("dragging-handle-active");
      updateDraftingView();
    }
    if (vs.isPanning) {
      vs.isPanning = false;
      workspace.classList.remove("is-panning");
    }
  };

  /** Where the pointer last was, so the magnifier can follow the pattern as it scrolls under it. */
  let lastPointer: { x: number; y: number; type?: string } | null = null;
  const updateMagnifierPosition = (clientX: number, clientY: number, pointerType?: string) => {
    lastPointer = { x: clientX, y: clientY, type: pointerType };
    updateProjectMagnifier(ctx, clientX, clientY, pointerType);
  };
  /** After a scroll moves the pattern, show what's now under the pointer. */
  const refreshMagnifierAfterScroll = () => {
    if (lastPointer && magnifier.style.display === "block") {
      updateProjectMagnifier(ctx, lastPointer.x, lastPointer.y, lastPointer.type);
    }
  };

  const updateDraftingView = () => {
    const ctx = {
      isPanning: vs.isPanning,
      workspaceRect: workspace.getBoundingClientRect(),
      totalW: getStitchedDimensions().totalW,
      totalH: getStitchedDimensions().totalH,
      isSVG: getStitchedDimensions().isSVG,
      themeFilter: Engine.getThemeFilter((() => {
        const colour = getLineColour();
        return colour === "green" ? "#00ff00" : (colour === "dark" ? "#ffffff" : undefined);
      })())
    };
    const overlayResult = renderDraftingOverlay(Engine.settings, ctx as any);
    const html = overlayResult.innerHTML + penPreviewLine(ctx.workspaceRect);
    if (draftingSvg.style.display !== overlayResult.display) draftingSvg.style.display = overlayResult.display;
    if (draftingSvg.innerHTML !== html) draftingSvg.innerHTML = html;
  };

  /** Pen, with a mouse: where the pointer is, for the dashed line from the last point to it. */
  let penHover: { x: number; y: number } | null = null;

  /** The dashed line from the pen's last point to the pointer: the next segment, before it's placed. */
  const penPreviewLine = (rect: DOMRect): string => {
    const s = Engine.settings;
    const line = Actions.getPenLine(s);
    if (!penHover || !line || line.nodes.length === 0 || s.draftingMode !== "line" || s.isDrawing) return "";
    const from = patternToClient(line.nodes[line.nodes.length - 1]);
    const x1 = from.x - rect.left, y1 = from.y - rect.top;
    const x2 = penHover.x - rect.left, y2 = penHover.y - rect.top;
    return `<line class="drafting-pen-preview" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--primary-contrast)" stroke-width="1.5" stroke-dasharray="6 4" style="pointer-events: none;"/>`;
  };

  const setPenHover = (at: { x: number; y: number } | null) => {
    if (!at && !penHover) return;
    penHover = at;
    if (vs.drawRequestRef === null) {
      vs.drawRequestRef = requestAnimationFrame(() => {
        updateDraftingView();
        vs.drawRequestRef = null;
      });
    }
  };

  const clientToPattern = (clientX: number, clientY: number) => {
    const r = workspace.getBoundingClientRect();
    const { totalW, totalH } = getStitchedDimensions();
    const matPt = Engine.transformPoint({ x: clientX - r.left, y: clientY - r.top }, vs.invCal);
    return Engine.transformPoint(matPt, Engine.getMatToPatternMatrix(Engine.settings, totalW, totalH));
  };

  const patternToClient = (p: { x: number; y: number }) => {
    const r = workspace.getBoundingClientRect();
    const { totalW, totalH } = getStitchedDimensions();
    const m = Engine.mmul(
      Engine.getPerspectiveMatrix(Engine.settings.points, Engine.settings.width, Engine.settings.height),
      Engine.getPatternToMatMatrix(Engine.settings, totalW, totalH),
    );
    const q = Engine.transformPoint(p, m);
    return { x: q.x + r.left, y: q.y + r.top };
  };

  /** A guideline along the straight line in the pattern at a tap, if there's one there. */
  const snapGuidelineAt = async (clientX: number, clientY: number) => {
    const s = Engine.settings;
    const found = await callbacks.findPatternLineAt!(clientX, clientY).catch(() => null);
    if (!found) {
      showToast(t("Guideline.noLine"));
      s.isWaitingToDrawNewLine = s.showGuideline && !s.isMirroring;
      refreshView();
      return;
    }
    const line = Engine.createLine(found.a, found.b, state.unit);
    s.lines.push(line);
    s.selectedLineIndex = s.lines.length - 1;
    s.isWaitingToDrawNewLine = s.showGuideline && !s.isMirroring;
    Engine.saveSettings();
    updateTransform();
    refreshView();
  };

  /** Starts dragging part of a drafted line (see lineDrag). */
  const startLineDrag = (e: PointerEvent, index: number, part: LinePart) => {
    const s = Engine.settings;
    const line = s.draftingLines[index];
    vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
    lineDrag = { index, part, orig: JSON.parse(JSON.stringify(line)), start: clientToPattern(e.clientX, e.clientY), client: { x: e.clientX, y: e.clientY }, moved: false };
    vs.dragDraftingLineIndex = index;
    vs.dragDraftingLineHandleIndex = 0;
    s.selectedDraftingLineIndex = index;
    s.isDrawing = true;
    s.showDraftingToolbar = true;
    s.showGuideline = false;
    vs.isDrawingNewLine = true; // "something is being dragged"
    workspace.classList.add("dragging-handle");
    document.documentElement.classList.add("dragging-handle-active");
    updateDraftingView();
  };

  const hideMagnifier = () => {
    magnifier.style.display = "none";
    magnifier.classList.remove("magnifier-lens");
    elements.callout?.hide();
  };

  /**
   * Pen, on a touch screen: after a point's put down, a loupe on it with arrows round it to move it
   * a pixel at a time, as in the edit view. It goes when anything else is pressed.
   */
  let penNudgePos: { left: number; top: number } | null = null;
  const penLastNode = () => {
    const line = Actions.getPenLine(Engine.settings);
    return line && line.nodes.length > 0 ? { line, i: line.nodes.length - 1 } : null;
  };
  const nudgePenPoint = (direction: NudgeDirection, px: number) => {
    const last = penLastNode();
    if (!last) return hidePenNudge();
    const s = Engine.settings;
    vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
    const at = patternToClient(last.line.nodes[last.i]);
    const [dx, dy] = { up: [0, -px], down: [0, px], left: [-px, 0], right: [px, 0] }[direction];
    Engine.moveDraftingNode(last.line, last.i, clientToPattern(at.x + dx, at.y + dy));
    updateDraftingView();
    showPenNudge();
  };
  const { buttons: penNudgeButtons, stop: stopPenNudge } = createLoupeNudgeButtons(nudgePenPoint, () => Engine.saveSettings());
  const penNudge = el("div", { class: "loupe-container project-pen-nudge", style: "display: none;" }, penNudgeButtons);
  document.body.appendChild(penNudge);

  /** Shows the loupe on the pen's last point. It stays put while the point's nudged. */
  const showPenNudge = () => {
    const last = penLastNode();
    if (!last) return hidePenNudge();
    const at = patternToClient(last.line.nodes[last.i]);
    const size = PEN_NUDGE_SIZE;
    if (!penNudgePos) {
      penNudgePos = elements.callout
        ? elements.callout.place(at.x, at.y, size, { pointerType: "touch", margin: 24 })
        : getMagnifierPosition({ cursorX: at.x, cursorY: at.y, magWidth: size, magHeight: size });
    }
    showLoupe(at.x, at.y, size, penNudgePos);
    penNudge.style.left = `${penNudgePos.left}px`;
    penNudge.style.top = `${penNudgePos.top}px`;
    penNudge.style.display = "block";
  };

  const hidePenNudge = () => {
    if (!penNudgePos) return;
    penNudgePos = null;
    stopPenNudge();
    penNudge.style.display = "none";
    hideMagnifier();
  };

  // Any other press (the pattern, Done, another tool) or key puts the loupe away.
  const onPressForPenNudge = (e: Event) => {
    if (!penNudge.contains(e.target as Node)) hidePenNudge();
  };
  document.addEventListener("pointerdown", onPressForPenNudge, true);
  document.addEventListener("keydown", onPressForPenNudge, true);

  /** The loupe, `size` across at `pos`, looking at (x, y) on screen. */
  const showLoupe = (x: number, y: number, size: number, pos: { left: number; top: number }) => {
    const { totalW, totalH } = getStitchedDimensions();
    magnifier.style.display = "block";
    magnifier.classList.remove("magnifier-lens");
    elements.crosshair.style.display = "block";
    magnifier.style.width = `${size}px`;
    magnifier.style.height = `${size}px`;
    magnifier.style.left = `${pos.left}px`;
    magnifier.style.top = `${pos.top}px`;
    magContent.style.width = `${totalW * Engine.PDF_TO_CSS_UNITS}px`;
    magContent.style.height = `${totalH * Engine.PDF_TO_CSS_UNITS}px`;
    const rect = workspace.getBoundingClientRect();
    setMagnifierView(magContent, Engine.settings, totalW, totalH, { x: x - rect.left, y: y - rect.top }, size / 2);
    elements.callout?.update(x, y, pos.left, pos.top, size, 4);
  };

  /** The small magnifier beside the pointer while placing or moving a point. */
  const updateMagnifierAt = (e: PointerEvent) => {
    const size = loupeSize(e.pointerType);
    showLoupe(e.clientX, e.clientY, size, placeLoupe(elements.callout, e.clientX, e.clientY, e.pointerType, size));
  };

  const renderGuidelinesNow = () => {
    const overlayResult = renderGuidelinesOverlay(Engine.settings, {
      isPanning: vs.isPanning,
      workspaceRect: workspace.getBoundingClientRect(),
      totalW: getStitchedDimensions().totalW,
      totalH: getStitchedDimensions().totalH,
      isSVG: getStitchedDimensions().isSVG,
    });
    if (guidelinesSvg.style.display !== overlayResult.display) guidelinesSvg.style.display = overlayResult.display;
    if (guidelinesSvg.innerHTML !== overlayResult.innerHTML) guidelinesSvg.innerHTML = overlayResult.innerHTML;
  };

  /**
   * A press on a guideline or drafted shape. Letting go without dragging selects it (selection
   * happens on release, so a press never selects by itself). Dragging pans the whole pattern
   * when it isn't selected, and moves just the shape when it is (guidelines; drafted shapes that
   * are selected have their own drags).
   */
  const beginMove = (e: PointerEvent, kind: MoveKind, index: number, select: () => void, panOnDrag = true) => {
    const s = Engine.settings;
    vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
    const source =
      kind === "guideline" ? s.lines[index]
      : kind === "rect" ? s.rectangles[index]
      : kind === "draftingLine" ? s.draftingLines[index]
      : s.draftingTexts[index];
    pendingMove = {
      kind,
      index,
      client: { x: e.clientX, y: e.clientY },
      start: clientToPattern(e.clientX, e.clientY),
      orig: JSON.parse(JSON.stringify(source)),
      moved: false,
      select,
      panOnDrag,
    };
  };

  /** Starts panning the pattern as if the press had been on empty space at (clientX, clientY). */
  const startPanAt = (clientX: number, clientY: number) => {
    const s = Engine.settings;
    vs.isPanning = true;
    workspace.classList.add("is-panning");
    vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
    const rect = workspace.getBoundingClientRect();
    vs.lastObservedRect = { w: rect.width, h: rect.height };
    vs.workspaceOffset = { left: rect.left, top: rect.top };
    const pt = Engine.transformPoint({ x: clientX - rect.left, y: clientY - rect.top }, vs.invCal);
    vs.startPan = { x: pt.x - s.panX, y: pt.y - s.panY };
  };

  const applyMove = (e: PointerEvent) => {
    const m = pendingMove;
    if (!m) return;
    const s = Engine.settings;
    if (!m.moved) {
      if (Math.hypot(e.clientX - m.client.x, e.clientY - m.client.y) < MOVE_THRESHOLD_PX) return;
      if (m.panOnDrag) {
        // Hand over to panning, from where the press started (onDrag carries on with it).
        pendingMove = null;
        startPanAt(m.client.x, m.client.y);
        return;
      }
      m.moved = true;
      workspace.classList.add("dragging-handle");
      document.documentElement.classList.add("dragging-handle-active");
    }
    const p = clientToPattern(e.clientX, e.clientY);
    const dx = p.x - m.start.x;
    const dy = p.y - m.start.y;
    const o = m.orig;
    if (m.kind === "guideline") {
      const line = s.lines[m.index];
      if (!line) return;
      // Moving doesn't change the length or angle, so the measurements stay as they are.
      line.points = [
        { x: o.points[0].x + dx, y: o.points[0].y + dy },
        { x: o.points[1].x + dx, y: o.points[1].y + dy },
      ];
    } else if (m.kind === "rect") {
      const r = s.rectangles[m.index];
      if (!r) return;
      r.x = o.x + dx;
      r.y = o.y + dy;
    } else if (m.kind === "draftingLine") {
      const l = s.draftingLines[m.index];
      if (!l) return;
      const moved: Engine.DraftingLine = JSON.parse(JSON.stringify(o));
      Engine.translateDraftingLine(moved, dx, dy);
      l.nodes = moved.nodes;
    } else {
      const t = s.draftingTexts[m.index];
      if (!t) return;
      t.x = o.x + dx;
      t.y = o.y + dy;
    }
    if (vs.drawRequestRef === null) {
      vs.drawRequestRef = requestAnimationFrame(() => {
        if (m.kind === "guideline") renderGuidelinesNow();
        else updateDraftingView();
        vs.drawRequestRef = null;
      });
    }
  };

  const cleanupGestures = setupGestures({
    element: workspace,
    onPan: (dx: number, dy: number) => {
      const s = Engine.settings;
      if (s.isZoomedOut) return false;
      vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
      const rect = workspace.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const p1 = Engine.transformPoint({ x: cx, y: cy }, vs.invCal);
      const p2 = Engine.transformPoint({ x: cx + dx, y: cy + dy }, vs.invCal);
      s.panX += p2.x - p1.x;
      s.panY += p2.y - p1.y;
      isTwoFingerPanning = true;
      if (vs.panRequestRef === null) {
        vs.panRequestRef = requestAnimationFrame(() => {
          updateTransform();
          refreshMagnifierAfterScroll();
          vs.panRequestRef = null;
        });
      }
      return true;
    },
    onWheel: (e: WheelEvent) => {
      if (e.ctrlKey) {
        return true;
      }
      const s = Engine.settings;
      if (s.isZoomedOut) return false;
      vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
      const rect = workspace.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const multiplier = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
      const dx = -e.deltaX * multiplier;
      const dy = -e.deltaY * multiplier;
      const p1 = Engine.transformPoint({ x: cx, y: cy }, vs.invCal);
      const p2 = Engine.transformPoint({ x: cx + dx, y: cy + dy }, vs.invCal);
      s.panX += p2.x - p1.x;
      s.panY += p2.y - p1.y;
      if (vs.panRequestRef === null) {
        vs.panRequestRef = requestAnimationFrame(() => {
          updateTransform();
          refreshMagnifierAfterScroll();
          vs.panRequestRef = null;
        });
      }
      if (wheelSaveTimeout) clearTimeout(wheelSaveTimeout);
      wheelSaveTimeout = setTimeout(() => {
        Engine.saveSettings();
      }, 300);
      return false;
    },
    onZoom: (zoomDelta: number, x: number, y: number) => {
      const s = Engine.settings;
      // Extended mode: a pinch zooms this screen only; the projector stays true to size.
      if (!s.showScaleMenu) return Extend.zoomView(zoomDelta, x, y);

      const currentScale = s.patternScale || 100;
      const nextScale = currentScale * zoomDelta;
      const clamped = Math.max(1, Math.min(1000, Math.round(nextScale * 10) / 10));
      if (clamped === s.patternScale) return true;

      if (!s.isCalibrating && !s.isZoomedOut && s.points.length >= 4 && Number.isFinite(x) && Number.isFinite(y)) {
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matPt = Engine.transformPoint({ x, y }, vs.invCal);
        const k = clamped / currentScale;
        s.panX += (1 - k) * (matPt.x - s.width / 2 - s.panX);
        s.panY += (1 - k) * (matPt.y - s.height / 2 - s.panY);
      }

      s.patternScale = clamped;
      Engine.session.isScaleWarningDismissed = false;

      updateTransform();

      syncValueToolbars();

      Engine.saveSettings();
      return true;
    },
    onPointerDown: (e: PointerEvent) => {
      const s = Engine.settings;

      if (s.isMagnifying) {
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return true;
      }

      // A primary pointer means nothing else is down. Clear any finger whose lift we never saw,
      // or every later one-finger drag would count as a second finger and do nothing.
      if (e.isPrimary && activePointerIds.size > 0) {
        activePointerIds.clear();
        hadTwoPointers = false;
        isTwoFingerPanning = false;
      }
      activePointerIds.add(e.pointerId);

      if (activePointerIds.size > 1 || !e.isPrimary) {
        hadTwoPointers = true;
        isTwoFingerPanning = true;
        cancelSinglePointerActions();
        return true;
      }

      const target = e.target as SVGElement;

      // "Mirror this side" buttons beside the selected guideline.
      const mirrorBtn = target.closest?.("[data-mirror-side]");
      if (mirrorBtn) {
        const side = mirrorBtn.getAttribute("data-mirror-side") === "right" ? "right" : "left";
        Actions.toggleMirror(ctx, side);
        return false;
      }
      
      if (target.classList && target.classList.contains("handle")) {
        vs.dragLineIndex = parseInt(target.getAttribute("data-line-index") || "-1");
        vs.dragHandleIndex = parseInt(target.getAttribute("data-handle-index") || "-1");
        s.selectedLineIndex = vs.dragLineIndex;
        s.lines[vs.dragLineIndex].arrowEndIndex = vs.dragHandleIndex;
        s.isDrawing = true;
        s.showGuideline = true;
        s.showDraftingToolbar = false;
        s.isWaitingToDrawNewLine = !s.isMirroring;
        workspace.classList.add("dragging-handle");
        document.documentElement.classList.add("dragging-handle-active");
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        
        const guidelineCtx = {
          isPanning: vs.isPanning,
          workspaceRect: workspace.getBoundingClientRect(),
          totalW: getStitchedDimensions().totalW,
          totalH: getStitchedDimensions().totalH,
          isSVG: getStitchedDimensions().isSVG
        };
        const overlayResult = renderGuidelinesOverlay(Engine.settings, guidelineCtx);
        guidelinesSvg.style.display = overlayResult.display;
        guidelinesSvg.innerHTML = overlayResult.innerHTML;
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return true;
      }

      const lineIndexAttr = target.getAttribute("data-line-index");
      if (lineIndexAttr !== null && target.classList && target.classList.contains("line-hit-target")) {
        const lineIndex = parseInt(lineIndexAttr);
        if (lineIndex >= 0) {
          // Tap to select it. Drag: moves it when it's selected, else pans the pattern.
          const isSelected = s.showGuideline && s.selectedLineIndex === lineIndex;
          beginMove(e, "guideline", lineIndex, () => {
            s.selectedLineIndex = lineIndex;
            s.showGuideline = true;
            s.showDraftingToolbar = false;
            s.isWaitingToDrawNewLine = !s.isMirroring;
            refreshView();
          }, !isSelected);
          return true;
        }
      }

      if (target.classList && target.classList.contains("rect-handle")) {
        vs.dragRectIndex = parseInt(target.getAttribute("data-rect-index") || "-1");
        vs.dragRectHandleIndex = parseInt(target.getAttribute("data-rect-handle-index") || "-1");
        s.selectedRectangleIndex = vs.dragRectIndex;
        s.isDrawing = true;
        s.showDraftingToolbar = true;
        s.showGuideline = false;
        s.isWaitingToDrawNewRectangle = false;
        workspace.classList.add("dragging-handle");
        document.documentElement.classList.add("dragging-handle-active");
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        
        const rectObj = s.rectangles[vs.dragRectIndex];
        if (vs.dragRectHandleIndex === 0) vs.startPan = { x: rectObj.x + rectObj.w, y: rectObj.y + rectObj.h }; // TL -> anchor BR
        else if (vs.dragRectHandleIndex === 1) vs.startPan = { x: rectObj.x, y: rectObj.y + rectObj.h }; // TR -> anchor BL
        else if (vs.dragRectHandleIndex === 2) vs.startPan = { x: rectObj.x, y: rectObj.y }; // BR -> anchor TL
        else if (vs.dragRectHandleIndex === 3) vs.startPan = { x: rectObj.x + rectObj.w, y: rectObj.y }; // BL -> anchor TR
        else if (vs.dragRectHandleIndex === 4) {
          const r = workspace.getBoundingClientRect();
          const client = { x: e.clientX - r.left, y: e.clientY - r.top };
          const { totalW, totalH } = getStitchedDimensions();
          const matPt = Engine.transformPoint(client, vs.invCal);
          const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
          const patternPt = Engine.transformPoint(matPt, matToPattern);
          vs.startPan = { x: patternPt.x - rectObj.x, y: patternPt.y - rectObj.y };
        }

        vs.isDrawingNewLine = true; // Flag indicating we are actively dragging

        updateDraftingView();
        return true;
      }

      const rectIndexAttr = target.getAttribute("data-rect-index");
      if (rectIndexAttr !== null && target.classList && target.classList.contains("rect-hit-target")) {
        const rectIndex = parseInt(rectIndexAttr);
        if (rectIndex >= 0) {
          if (s.showDraftingToolbar && s.selectedRectangleIndex === rectIndex) {
            vs.dragRectIndex = rectIndex;
            vs.dragRectHandleIndex = 4; // center handle moves it
            s.isDrawing = true;
            workspace.classList.add("dragging-handle");
            document.documentElement.classList.add("dragging-handle-active");
            vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
            
            const r = workspace.getBoundingClientRect();
            const client = { x: e.clientX - r.left, y: e.clientY - r.top };
            const { totalW, totalH } = getStitchedDimensions();
            const matPt = Engine.transformPoint(client, vs.invCal);
            const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
            const patternPt = Engine.transformPoint(matPt, matToPattern);
            const rectObj = s.rectangles[rectIndex];
            
            vs.startPan = { x: patternPt.x - rectObj.x, y: patternPt.y - rectObj.y };
            vs.isDrawingNewLine = true; // Flag indicating we are actively dragging
            
            updateDraftingView();
            return true;
          } else {
            // Not selected: tap to select it; a drag pans the pattern (it goes with it).
            beginMove(e, "rect", rectIndex, () => {
              s.selectedRectangleIndex = rectIndex;
              s.selectedDraftingLineIndex = -1;
              s.selectedDraftingTextIndex = -1;
              s.showDraftingToolbar = true;
              // Selecting opens the drafting tool on this shape (not a drawing mode).
              s.draftingMode = "none";
              s.isWaitingToDrawNewRectangle = false;
              s.showLayers = false;
              s.isWaitingToDrawNewLine = false;
              s.showGuideline = false;
              refreshView();
            });
            return true;
          }
        }
      }

      // A selected drafted line's move grip: drag to move the whole line.
      const moveGrip = target.closest?.(".drafting-line-move") as Element | null;
      if (moveGrip) {
        const index = parseInt(moveGrip.getAttribute("data-drafting-line-index") || "-1");
        if (s.draftingLines[index]) {
          beginMove(e, "draftingLine", index, () => {}, false);
          return true;
        }
      }

      // A selected drafted line's node (drag to move it) or waymark (tap to pick it, drag to move
      // it).
      const lineHandle = target.closest?.(".drafting-line-handle") as Element | null;
      if (lineHandle) {
        const index = parseInt(lineHandle.getAttribute("data-drafting-line-index") || "-1");
        const [kind, iStr, kStr] = (lineHandle.getAttribute("data-drafting-line-part") || "").split(":");
        const i = parseInt(iStr);
        if (s.draftingLines[index] && kind === "point") {
          startLineDrag(e, index, { kind, i });
          return true;
        }
        if (s.draftingLines[index] && kind === "waymark") {
          const k = parseInt(kStr);
          Object.assign(draftingWaymarkState, { line: index, segment: i, index: k });
          startLineDrag(e, index, { kind, i, k, grabbed: { x: 0, y: 0 } });
          return true;
        }
      }

      const dLineIndexAttr = target.getAttribute("data-drafting-line-index");
      if (dLineIndexAttr !== null && target.classList && target.classList.contains("drafting-line-hit-target")) {
        const lineIndex = parseInt(dLineIndexAttr);
        if (lineIndex >= 0) {
          if (s.showDraftingToolbar && s.selectedDraftingLineIndex === lineIndex) {
            // Selected: double-tap adds a point; drag bends the segment through a waymark there.
            vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
            const line = s.draftingLines[lineIndex];
            const near = Engine.nearestOnDraftingLine(line, clientToPattern(e.clientX, e.clientY));
            if (near) {
              const now = performance.now();
              const last = lastSegmentTap;
              lastSegmentTap = { line: lineIndex, segment: near.segment, time: now, x: e.clientX, y: e.clientY };
              if (last && last.line === lineIndex && last.segment === near.segment && now - last.time < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 24) {
                lastSegmentTap = null;
                Engine.addDraftingNodeAt(line, near.segment, near.t);
                Object.assign(draftingWaymarkState, { line: -1, segment: -1, index: -1 });
                Engine.saveSettings();
                refreshView();
                return false;
              }
              Object.assign(draftingWaymarkState, { line: -1, segment: -1, index: -1 });
              startLineDrag(e, lineIndex, { kind: "waymark", i: near.segment, k: -1, grabbed: near.point });
              return true;
            }
          } else {
            // Not selected: tap to select it; a drag pans the pattern (it goes with it).
            beginMove(e, "draftingLine", lineIndex, () => {
              s.selectedDraftingLineIndex = lineIndex;
              s.selectedRectangleIndex = -1;
              s.selectedDraftingTextIndex = -1;
              s.showDraftingToolbar = true;
              // Selecting opens the drafting tool on this shape (not a drawing mode).
              s.draftingMode = "none";
              s.isWaitingToDrawNewRectangle = false;
              s.showLayers = false;
              s.isWaitingToDrawNewLine = false;
              s.showGuideline = false;
              refreshView();
            });
            return true;
          }
        }
      }

      // A selected text's lollipop (turn) and corner (resize) handles.
      const textHandle = target.closest?.(".drafting-text-rotate, .drafting-text-scale") as Element | null;
      if (textHandle) {
        const index = parseInt(textHandle.getAttribute("data-drafting-text-index") || "-1");
        const textObj = s.draftingTexts[index];
        if (textObj) {
          vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
          const r = workspace.getBoundingClientRect();
          const { totalW, totalH } = getStitchedDimensions();
          const matPt = Engine.transformPoint({ x: e.clientX - r.left, y: e.clientY - r.top }, vs.invCal);
          const p = Engine.transformPoint(matPt, Engine.getMatToPatternMatrix(s, totalW, totalH));
          const center = Engine.draftingTextCenter(textObj);
          vs.textTransform = {
            kind: textHandle.classList.contains("drafting-text-rotate") ? "rotate" : "scale",
            index,
            center,
            startAngle: Math.atan2(p.y - center.y, p.x - center.x),
            startRotation: textObj.rotation || 0,
            startDist: Math.max(1e-6, Math.hypot(p.x - center.x, p.y - center.y)),
            startFontSize: textObj.fontSize,
          };
          s.isDrawing = true;
          workspace.classList.add("dragging-handle");
          document.documentElement.classList.add("dragging-handle-active");
          return true;
        }
      }

      const dTextTarget = target.closest?.(".drafting-text-hit-target") as Element | null;
      const dTextIndexAttr = dTextTarget?.getAttribute("data-drafting-text-index") ?? null;
      if (dTextIndexAttr !== null) {
        const textIndex = parseInt(dTextIndexAttr);
        if (textIndex >= 0) {
          if (s.showDraftingToolbar && s.selectedDraftingTextIndex === textIndex) {
            // A second tap soon after the first types into it. (Not dblclick: with the pointer
            // captured by the workspace, that event never names the text.)
            const now = performance.now();
            const last = lastTextTap;
            lastTextTap = { index: textIndex, time: now, x: e.clientX, y: e.clientY };
            if (last && last.index === textIndex && now - last.time < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 24) {
              lastTextTap = null;
              callbacks.editDraftingText?.(textIndex);
              return false;
            }
            vs.dragDraftingTextIndex = textIndex;
            s.isDrawing = true;
            workspace.classList.add("dragging-handle");
            document.documentElement.classList.add("dragging-handle-active");
            vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
            const r = workspace.getBoundingClientRect();
            const client = { x: e.clientX - r.left, y: e.clientY - r.top };
            const { totalW, totalH } = getStitchedDimensions();
            const matPt = Engine.transformPoint(client, vs.invCal);
            const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
            const patternPt = Engine.transformPoint(matPt, matToPattern);
            const textObj = s.draftingTexts[textIndex];
            vs.startPan = { x: patternPt.x - textObj.x, y: patternPt.y - textObj.y };
            vs.isDrawingNewLine = true;
            updateDraftingView();
            return true;
          } else {
            // Not selected: tap to select it; a drag pans the pattern (it goes with it).
            beginMove(e, "draftingText", textIndex, () => {
              s.selectedDraftingTextIndex = textIndex;
              s.selectedRectangleIndex = -1;
              s.selectedDraftingLineIndex = -1;
              s.showDraftingToolbar = true;
              // Selecting opens the drafting tool on this shape (not a drawing mode).
              s.draftingMode = "none";
              s.isWaitingToDrawNewRectangle = false;
              s.showLayers = false;
              s.isWaitingToDrawNewLine = false;
              s.showGuideline = false;
              refreshView();
            });
            return true;
          }
        }
      }

      if (s.showGuideline && (e.button === 0 || e.pointerType !== "mouse") && !s.isMirroring) {
        const rect = workspace.getBoundingClientRect();
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
    
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        const newLine = Engine.createLine(patternPt, patternPt, state.unit);
        s.lines.push(newLine);
        s.selectedLineIndex = s.lines.length - 1;
        // A tap (let go without moving) may snap to a line in the pattern instead.
        guidelinePress = { x: e.clientX, y: e.clientY, line: newLine };
        vs.dragLineIndex = s.selectedLineIndex;
        vs.dragHandleIndex = 1;
        s.isDrawing = true;
        vs.isDrawingNewLine = true;
        workspace.classList.add("dragging-handle");
        document.documentElement.classList.add("dragging-handle-active");

        const guidelineCtx = {
          isPanning: vs.isPanning,
          workspaceRect: workspace.getBoundingClientRect(),
          totalW: getStitchedDimensions().totalW,
          totalH: getStitchedDimensions().totalH,
          isSVG: getStitchedDimensions().isSVG
        };
        const overlayResult = renderGuidelinesOverlay(Engine.settings, guidelineCtx);
        guidelinesSvg.style.display = overlayResult.display;
        guidelinesSvg.innerHTML = overlayResult.innerHTML;
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return true;
      }

      // Pen: a press drops a node, which follows the pointer (with the magnifier) until it's let
      // go. Pressing on the first node of a line of 3+ closes the shape; see onPointerUp.
      if (s.showDraftingToolbar && s.draftingMode === "line" && (e.button === 0 || e.pointerType !== "mouse")) {
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const p = clientToPattern(e.clientX, e.clientY);
        const pen = Actions.getPenLine(s);
        const first = pen && pen.nodes.length >= 3 ? patternToClient(pen.nodes[0]) : null;
        const closes = !!first && Math.hypot(first.x - e.clientX, first.y - e.clientY) <= PEN_SNAP_PX;
        const placed = Actions.penAddPoint(ctx, closes && pen ? pen.nodes[0] : p);
        updateMagnifierAt(e);
        penPress = { index: placed.line, closes };
        startLineDrag(e, placed.line, { kind: "point", i: placed.point });
        return true;
      }

      if (s.isZoomedOut) {
        const { totalW, totalH } = getStitchedDimensions();

        const rect = workspace.getBoundingClientRect();
        // The overview is in the mat's orientation, so a tap's offset from the pattern's centre
        // maps straight to a pan: no rotation or flip to undo.
        const { fitScale, center } = Engine.getZoomedOutView(s, rect, totalW, totalH);
        const px = (e.clientX - rect.left - center.x) / fitScale;
        const py = (e.clientY - rect.top - center.y) / fitScale;
        const unitFactor = s.unit === "in" ? 1 : 2.54;
        const pxToUnits = unitFactor / 96;
        s.panX = -px * pxToUnits * s.savedZoom;
        s.panY = -py * pxToUnits * s.savedZoom;
        s.zoom = s.savedZoom;
        s.isZoomedOut = false;
        refreshView();
        return false;
      }


      // Deactivate drawing toolbars when panning starts. The Styles panel stays open so a tap
      // on the pattern can select a line (handled in onPointerUp).
      let needsRefresh = false;

      if (s.showDraftingToolbar) {
        s.showDraftingToolbar = false;
        s.selectedRectangleIndex = -1;
        s.selectedDraftingLineIndex = -1;
        s.selectedDraftingTextIndex = -1;
        s.isWaitingToDrawNewRectangle = false;
        s.draftingMode = "none";
        workspace.classList.remove("drafting-active");
        const toolbarBtn = document.querySelector(".project-toolbar-wrapper .btn-drafting");
        if (toolbarBtn) toolbarBtn.classList.remove("active");
        const draftingSvg = workspace.querySelector(".drafting-overlay") as SVGElement;
        if (draftingSvg) draftingSvg.style.display = "none";
        needsRefresh = true;
      }

      if (s.showGuideline) {
        s.showGuideline = false;
        s.selectedLineIndex = -1;
        s.isWaitingToDrawNewLine = false;
        
        workspace.classList.remove("guideline-active");
        const toolbarBtn = document.querySelector(".project-toolbar-wrapper .btn-guideline");
        if (toolbarBtn) toolbarBtn.classList.remove("active");
        const guidelineSvg = workspace.querySelector(".guidelines-overlay") as SVGElement;
        if (guidelineSvg) guidelineSvg.style.display = "none";
        needsRefresh = true;
      }
      
      if (needsRefresh) {
        refreshView();
      }

      vs.isPanning = true;
      workspace.classList.add("is-panning");
      vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
      const rect = workspace.getBoundingClientRect();
      vs.lastObservedRect = { w: rect.width, h: rect.height };
      vs.workspaceOffset = { left: rect.left, top: rect.top };
      const pt = Engine.transformPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top }, vs.invCal);
      vs.startPan = { x: pt.x - s.panX, y: pt.y - s.panY };
      return true;
    },
    onDrag: (e: PointerEvent, dx: number, dy: number) => {
      if (hadTwoPointers || isTwoFingerPanning) return false;
      if (!e.isPrimary) return false;
      const s = Engine.settings;
      if (s.isMagnifying) {
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return false;
      }
      if (pendingMove) {
        applyMove(e);
        // Still a press on a shape (a tap so far, or moving a selected guideline).
        if (pendingMove) return false;
      }
      const rect =
        vs.isPanning && vs.lastObservedRect && vs.lastObservedRect.w > 0 && vs.workspaceOffset
          ? {
              left: vs.workspaceOffset.left,
              top: vs.workspaceOffset.top,
              width: vs.lastObservedRect.w,
              height: vs.lastObservedRect.h,
            }
          : workspace.getBoundingClientRect();

      if (s.showGuideline && s.isDrawing && vs.dragLineIndex >= 0 && vs.dragHandleIndex >= 0) {
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
    
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        let patternPt = Engine.transformPoint(matPt, matToPattern);

        const line = s.lines[vs.dragLineIndex];
        if (vs.isShiftKey) {
          const p0 = line.points[0];
          const dx2 = patternPt.x - p0.x;
          const dy2 = patternPt.y - p0.y;
          const distVal = Math.hypot(dx2, dy2);
          let a = Math.atan2(-dy2, dx2);
          const degrees = (a * 180) / Math.PI;
          const snappedDegrees = Math.round(degrees / 45) * 45;
          const snappedRad = (snappedDegrees * Math.PI) / 180;
          patternPt = {
            x: p0.x + distVal * Math.cos(snappedRad),
            y: p0.y - distVal * Math.sin(snappedRad),
          };
        }

        line.points[vs.dragHandleIndex] = patternPt;
        s.lines[vs.dragLineIndex] = Engine.updateLineMeasurements(line, vs.isShiftKey);

        if (vs.drawRequestRef === null) {
          vs.drawRequestRef = requestAnimationFrame(() => {
            const guidelineCtx = {
              isPanning: vs.isPanning,
              workspaceRect: workspace.getBoundingClientRect(),
              totalW: getStitchedDimensions().totalW,
              totalH: getStitchedDimensions().totalH,
              isSVG: getStitchedDimensions().isSVG
            };
            const overlayResult = renderGuidelinesOverlay(Engine.settings, guidelineCtx);
            if (guidelinesSvg.innerHTML !== overlayResult.innerHTML) {
              guidelinesSvg.style.display = overlayResult.display;
              guidelinesSvg.innerHTML = overlayResult.innerHTML;
            }
            vs.drawRequestRef = null;
          });
        }
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return false;
      }

      if (s.showDraftingToolbar && s.isDrawing && vs.dragRectIndex >= 0 && vs.dragRectHandleIndex >= 0) {
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
    
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        const rectObj = s.rectangles[vs.dragRectIndex];
        
        // dragRectHandleIndex: 0=TL, 1=TR, 2=BR, 3=BL, 4=center
        if (vs.dragRectHandleIndex === 4) { // Center drag
           rectObj.x = patternPt.x - vs.startPan.x;
           rectObj.y = patternPt.y - vs.startPan.y;
        } else {
          // Resize corners based on the fixed anchor point
          let newX = Math.min(vs.startPan.x, patternPt.x);
          let newY = Math.min(vs.startPan.y, patternPt.y);
          let newW = Math.abs(patternPt.x - vs.startPan.x);
          let newH = Math.abs(patternPt.y - vs.startPan.y);

          if (vs.isShiftKey) {
             const maxDim = Math.max(newW, newH);
             newW = maxDim;
             newH = maxDim;
             if (patternPt.x < vs.startPan.x) newX = vs.startPan.x - newW;
             else newX = vs.startPan.x;
             
             if (patternPt.y < vs.startPan.y) newY = vs.startPan.y - newH;
             else newY = vs.startPan.y;
          }
          
          rectObj.x = newX;
          rectObj.y = newY;
          rectObj.w = newW;
          rectObj.h = newH;
        }

        if (vs.drawRequestRef === null) {
          vs.drawRequestRef = requestAnimationFrame(() => {
            updateDraftingView();
            vs.drawRequestRef = null;
          });
        }
        return false;
      }

      if (lineDrag && s.isDrawing) {
        const drag = lineDrag;
        const line = s.draftingLines[drag.index];
        if (!line) return false;
        if (!drag.moved && Math.hypot(e.clientX - drag.client.x, e.clientY - drag.client.y) < MOVE_THRESHOLD_PX && !penPress) return false;
        drag.moved = true;
        const p = clientToPattern(e.clientX, e.clientY);
        if (drag.part.kind === "waymark") {
          // A waymark follows the pointer; on the segment itself, one's added there first.
          const part = drag.part;
          if (part.k < 0) part.k = Engine.addDraftingWaymark(line, part.i, p, part.grabbed);
          else Engine.moveDraftingWaymark(line, part.i, part.k, p);
          Object.assign(draftingWaymarkState, { line: drag.index, segment: part.i, index: part.k });
        } else {
          // Moving a node, or placing the pen's new one.
          Engine.moveDraftingNode(line, drag.part.i, p);
        }
        // With the magnifier, for precision.
        if (vs.drawRequestRef === null) {
          vs.drawRequestRef = requestAnimationFrame(() => {
            updateDraftingView();
            updateMagnifierAt(e);
            vs.drawRequestRef = null;
          });
        }
        return false;
      }

      if (vs.textTransform && s.isDrawing) {
        const tt = vs.textTransform;
        const textObj = s.draftingTexts[tt.index];
        if (textObj) {
          const { totalW, totalH } = getStitchedDimensions();
          const matPt = Engine.transformPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top }, vs.invCal);
          const p = Engine.transformPoint(matPt, Engine.getMatToPatternMatrix(s, totalW, totalH));
          if (tt.kind === "rotate") {
            let deg = tt.startRotation + ((Math.atan2(p.y - tt.center.y, p.x - tt.center.x) - tt.startAngle) * 180) / Math.PI;
            // Snap to every 15° when close (Shift: always), so square and 45° are easy to hit.
            const snapped = Math.round(deg / 15) * 15;
            if (e.shiftKey || Math.abs(deg - snapped) < 3) deg = snapped;
            Engine.transformDraftingTextAboutCenter(textObj, { rotation: deg });
          } else {
            const k = Math.hypot(p.x - tt.center.x, p.y - tt.center.y) / tt.startDist;
            Engine.transformDraftingTextAboutCenter(textObj, { fontSize: Math.max(4, tt.startFontSize * k) });
          }
          if (vs.drawRequestRef === null) {
            vs.drawRequestRef = requestAnimationFrame(() => {
              updateDraftingView();
              vs.drawRequestRef = null;
            });
          }
        }
        return false;
      }

      if (s.showDraftingToolbar && s.isDrawing && vs.dragDraftingTextIndex !== undefined && vs.dragDraftingTextIndex >= 0) {
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        const textObj = s.draftingTexts[vs.dragDraftingTextIndex];
        textObj.x = patternPt.x - vs.startPan.x;
        textObj.y = patternPt.y - vs.startPan.y;

        if (vs.drawRequestRef === null) {
          vs.drawRequestRef = requestAnimationFrame(() => {
            updateDraftingView();
            vs.drawRequestRef = null;
          });
        }
        return false;
      }

      if (vs.isPanning) {
        if (
          e.clientX < rect.left ||
          e.clientX > rect.left + rect.width ||
          e.clientY < rect.top ||
          e.clientY > rect.top + rect.height
        ) {
          workspace.releasePointerCapture(e.pointerId);
          vs.isPanning = false;
          workspace.classList.remove("is-panning");
          if (vs.panRequestRef !== null) {
            cancelAnimationFrame(vs.panRequestRef);
            vs.panRequestRef = null;
          }
          updateTransform();
          Engine.saveSettings();
          workspace.dispatchEvent(new PointerEvent("pointercancel", { pointerId: e.pointerId }));
          return false;
        }

        // Deactivate guideline tool when panning without calling refreshView()
        if (s.showGuideline) {
          s.showGuideline = false;
          s.selectedLineIndex = -1;
          s.isWaitingToDrawNewLine = false;
          
          workspace.classList.remove("guideline-active");
          const toolbarBtn = document.querySelector(".project-toolbar-wrapper .btn-guideline");
          if (toolbarBtn) toolbarBtn.classList.remove("active");
          const guidelineSvg = workspace.querySelector(".guidelines-overlay") as SVGElement;
          if (guidelineSvg) guidelineSvg.style.display = "none";
          const guidelineToolbar = document.querySelector(".guideline-toolbar") as HTMLElement;
          if (guidelineToolbar) guidelineToolbar.style.display = "none";
        }

        const pt = Engine.transformPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top }, vs.invCal);
        s.panX = pt.x - vs.startPan.x;
        s.panY = pt.y - vs.startPan.y;
        if (vs.panRequestRef === null) {
          vs.panRequestRef = requestAnimationFrame(() => {
            updateTransform();
            vs.panRequestRef = null;
          });
        }
        return false;
      }
      return false;
    },
    onPointerUp: (e: PointerEvent, clickDistance: number) => {
      activePointerIds.delete(e.pointerId);
      if (hadTwoPointers || isTwoFingerPanning) {
        if (activePointerIds.size === 0) {
          hadTwoPointers = false;
          isTwoFingerPanning = false;
          if (vs.panRequestRef !== null) {
            cancelAnimationFrame(vs.panRequestRef);
            vs.panRequestRef = null;
          }
          updateTransform();
          Engine.saveSettings();
        }
        return;
      }
      const s = Engine.settings;
      if (s.isMagnifying) {
        const isTouch = e.pointerType === "touch" || e.pointerType === "pen" || Engine.isTouchScreenDevice();
        if (isTouch || clickDistance < 10) {
          s.isMagnifying = false;
          workspace.classList.remove("magnifying");
          hideMagnifier();
          refreshView();
        }
        return;
      }
      if (pendingMove) {
        const m = pendingMove;
        pendingMove = null;
        if (vs.drawRequestRef !== null) {
          cancelAnimationFrame(vs.drawRequestRef);
          vs.drawRequestRef = null;
        }
        workspace.classList.remove("dragging-handle");
        document.documentElement.classList.remove("dragging-handle-active");
        if (m.moved) {
          Engine.saveSettings();
          refreshView();
        } else if (clickDistance !== Infinity) {
          // Infinity: the pointer left the pattern area, which isn't a tap.
          m.select();
        }
        return;
      }
      if (s.showGuideline && s.isDrawing) {
        if (vs.drawRequestRef !== null) {
          cancelAnimationFrame(vs.drawRequestRef);
          vs.drawRequestRef = null;
        }
        const press = guidelinePress;
        guidelinePress = null;
        if (press && callbacks.findPatternLineAt && (callbacks.snapToLines?.() ?? true) &&
            Math.hypot(e.clientX - press.x, e.clientY - press.y) < MOVE_THRESHOLD_PX) {
          // A tap: not a line of its own, but one along the line in the pattern there.
          const at = s.lines.indexOf(press.line);
          if (at >= 0) s.lines.splice(at, 1);
          s.selectedLineIndex = -1;
          s.isDrawing = false;
          vs.dragLineIndex = -1;
          vs.dragHandleIndex = -1;
          vs.isDrawingNewLine = false;
          hideMagnifier();
          workspace.classList.remove("dragging-handle");
          document.documentElement.classList.remove("dragging-handle-active");
          refreshView();
          snapGuidelineAt(press.x, press.y);
          return;
        }
        s.isDrawing = false;
        vs.dragLineIndex = -1;
        vs.dragHandleIndex = -1;
        s.isWaitingToDrawNewLine = !s.isMirroring;
        hideMagnifier();
        workspace.classList.remove("dragging-handle");
        document.documentElement.classList.remove("dragging-handle-active");
        if (vs.isDrawingNewLine) {
          vs.isDrawingNewLine = false;
        }
        Engine.saveSettings();
        refreshView();
        return;
      }
      
      if (lineDrag) {
        if (vs.drawRequestRef !== null) {
          cancelAnimationFrame(vs.drawRequestRef);
          vs.drawRequestRef = null;
        }
        const drag = lineDrag;
        const press = penPress;
        lineDrag = null;
        penPress = null;
        s.isDrawing = false;
        vs.isDrawingNewLine = false;
        vs.dragDraftingLineIndex = -1;
        vs.dragDraftingLineHandleIndex = -1;
        hideMagnifier();
        workspace.classList.remove("dragging-handle");
        document.documentElement.classList.remove("dragging-handle-active");

        const line = s.draftingLines[drag.index];
        if (press && line && drag.part.kind === "point") {
          const placed = line.nodes[drag.part.i];
          const at = placed ? patternToClient(placed) : null;
          const first = patternToClient(line.nodes[0]);
          if (press.closes && at && Math.hypot(at.x - first.x, at.y - first.y) <= PEN_SNAP_PX) {
            // Pressed (and let go) on the first node: close the shape. The press isn't a node.
            line.nodes.pop();
            Actions.finishPen(ctx, { close: true });
            return;
          }
          const before = line.nodes.length >= 2 ? line.nodes[line.nodes.length - 2] : null;
          if (before && placed) {
            const at = patternToClient(placed);
            const prev = patternToClient(before);
            if (Math.hypot(at.x - prev.x, at.y - prev.y) <= PEN_SNAP_PX) {
              // Let go on the last point: the line's done there. The press isn't a node.
              line.nodes.pop();
              Actions.finishPen(ctx);
              return;
            }
          }
        }
        Engine.saveSettings();
        refreshView();
        // On a touch screen, arrows round a loupe to move the point just placed a pixel at a time.
        if (press && e.pointerType !== "mouse") showPenNudge();
        return;
      }

      if (s.showDraftingToolbar && s.isDrawing) {
        if (vs.drawRequestRef !== null) {
          cancelAnimationFrame(vs.drawRequestRef);
          vs.drawRequestRef = null;
        }
        s.isDrawing = false;
        hideMagnifier();
        
        vs.dragRectIndex = -1;
        vs.dragRectHandleIndex = -1;
        vs.dragDraftingLineIndex = -1;
        vs.dragDraftingLineHandleIndex = -1;
        vs.dragDraftingTextIndex = -1;
        vs.textTransform = null;
        workspace.classList.remove("dragging-handle");
        document.documentElement.classList.remove("dragging-handle-active");
        if (vs.isDrawingNewLine) {
          vs.isDrawingNewLine = false;
        }
        Engine.saveSettings();
        refreshView();
        return;
      }
      vs.isPanning = false;
      workspace.classList.remove("is-panning");
      if (vs.panRequestRef !== null) {
        cancelAnimationFrame(vs.panRequestRef);
        vs.panRequestRef = null;
      }
      updateTransform();
    }
  });

  const onPointerMove = (e: PointerEvent) => {
    updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
    const s = Engine.settings;
    const penOut = s.showDraftingToolbar && s.draftingMode === "line" && !!Actions.getPenLine(s);
    setPenHover(penOut && e.pointerType === "mouse" && !s.isDrawing ? { x: e.clientX, y: e.clientY } : null);
  };
  const onPointerLeave = () => {
    setPenHover(null);
    if (!Engine.settings.isDrawing && !Engine.settings.isMagnifying) hideMagnifier();
  };

  const onTouch = (e: TouchEvent) => {
    const s = Engine.settings;
    if (s.isMagnifying && e.touches.length > 0) {
      const touch = e.touches[0];
      updateMagnifierPosition(touch.clientX, touch.clientY, "touch");
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    const s = Engine.settings;
    if (s.isMagnifying && e.touches.length === 0) {
      s.isMagnifying = false;
      workspace.classList.remove("magnifying");
      hideMagnifier();
      refreshView();
    }
  };

  workspace.addEventListener("pointermove", onPointerMove);
  workspace.addEventListener("pointerleave", onPointerLeave);
  workspace.addEventListener("touchstart", onTouch, { passive: false });
  workspace.addEventListener("touchmove", onTouch, { passive: false });
  workspace.addEventListener("touchend", onTouchEnd);
  workspace.addEventListener("touchcancel", onTouchEnd);

  return () => {
    if (wheelSaveTimeout) clearTimeout(wheelSaveTimeout);
    hideMagnifier();
    cleanupGestures();
    workspace.removeEventListener("pointermove", onPointerMove);
    workspace.removeEventListener("pointerleave", onPointerLeave);
    document.removeEventListener("pointerdown", onPressForPenNudge, true);
    document.removeEventListener("keydown", onPressForPenNudge, true);
    stopPenNudge();
    penNudge.remove();
    workspace.removeEventListener("touchstart", onTouch);
    workspace.removeEventListener("touchmove", onTouch);
    workspace.removeEventListener("touchend", onTouchEnd);
    workspace.removeEventListener("touchcancel", onTouchEnd);
  };
}
