import * as Engine from "@/views/project/engine";
import { setupGestures } from "@/lib/gestures";
import { renderGuidelinesOverlay } from "@/components/guideline/overlay";
import { renderDraftingOverlay } from "@/components/drafting/overlay";
import type { ProjectInteractionContext } from "./interaction";
import { state } from "@/state";
import * as Actions from "./actions";
import { getMagnifierPosition } from "@/lib/magnifier";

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
    const isGuideline = showGuidelineMagnifier && !s.isMagnifying;
    const magSize = (isGuideline || isTouch) ? 200 : 400;
    const magHalf = magSize / 2;

    magnifier.style.display = "block";
    magnifier.style.width = `${magSize}px`;
    magnifier.style.height = `${magSize}px`;
    magContent.style.display = "block";

    const patternLayer = workspace.querySelector(".pattern-layer") as HTMLElement | null;
    if (patternLayer) {
      if (!magContent.innerHTML && patternLayer.innerHTML) {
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
    const finalMatrix = Engine.getProjectorMatrix(s, totalW, totalH, true);
    if (finalMatrix !== "none") {
      const rect = workspace.getBoundingClientRect();
      const localX = clientX - rect.left, localY = clientY - rect.top;
      magContent.style.transform = `translate(${magHalf}px, ${magHalf}px) scale(4) translate(${-localX}px, ${-localY}px) ${finalMatrix}`;
    }
    if (s.isMagnifying && !showGuidelineMagnifier && !isTouch) {
      // Center the lens on the cursor; hide crosshair and system cursor
      magnifier.style.left = `${clientX - magHalf}px`;
      magnifier.style.top = `${clientY - magHalf}px`;
      crosshair.style.display = "none";
    } else {
      // Keep lens away from cursor/finger; show crosshair for precision drawing/viewing
      const magPos = getMagnifierPosition({
        cursorX: clientX,
        cursorY: clientY,
        magWidth: magSize,
        magHeight: magSize,
      });
      magnifier.style.left = `${magPos.left}px`;
      magnifier.style.top = `${magPos.top}px`;
      crosshair.style.display = "";
    }
  } else {
    magnifier.style.display = "none";
  }
}

let lastTextTap: { index: number; time: number; x: number; y: number } | null = null;
/** Where a selected drafted line was, and where the drag started, while it's moved by its body. */
let draftingLineMove: { start: { x: number; y: number }; x1: number; y1: number; x2: number; y2: number; cx?: number; cy?: number } | null = null;

/**
 * A press on a guideline or drafted shape that isn't being edited yet. Dragging it moves the
 * shape without selecting it; letting go without dragging selects it (the old tap behaviour).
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
} | null = null;
/** How far (screen px) a press has to travel before it counts as a drag rather than a tap. */
const MOVE_THRESHOLD_PX = 5;

export function setupProjectGestures(ctx: ProjectInteractionContext) {
  const { elements, state: vs, callbacks } = ctx;
  const { workspace, magnifier, magContent, guidelinesSvg, draftingSvg } = elements;
  const { updateTransform, refreshView, getStitchedDimensions } = callbacks;

  const updateMagnifierPosition = (clientX: number, clientY: number, pointerType?: string) => {
    updateProjectMagnifier(ctx, clientX, clientY, pointerType);
  };

  const updateDraftingView = () => {
    const ctx = {
      isPanning: vs.isPanning,
      workspaceRect: workspace.getBoundingClientRect(),
      totalW: getStitchedDimensions().totalW,
      totalH: getStitchedDimensions().totalH,
      isSVG: getStitchedDimensions().isSVG,
      themeFilter: Engine.getThemeFilter(document.documentElement.dataset.theme === "light" ? undefined : "#ffffff")
    };
    const overlayResult = renderDraftingOverlay(Engine.settings, ctx as any);
    if (draftingSvg.style.display !== overlayResult.display) draftingSvg.style.display = overlayResult.display;
    if (draftingSvg.innerHTML !== overlayResult.innerHTML) draftingSvg.innerHTML = overlayResult.innerHTML;
  };

  const clientToPattern = (clientX: number, clientY: number) => {
    const r = workspace.getBoundingClientRect();
    const { totalW, totalH } = getStitchedDimensions();
    const matPt = Engine.transformPoint({ x: clientX - r.left, y: clientY - r.top }, vs.invCal);
    return Engine.transformPoint(matPt, Engine.getMatToPatternMatrix(Engine.settings, totalW, totalH));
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

  const beginMove = (e: PointerEvent, kind: MoveKind, index: number, select: () => void) => {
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
    };
  };

  const applyMove = (e: PointerEvent) => {
    const m = pendingMove;
    if (!m) return;
    const s = Engine.settings;
    if (!m.moved) {
      if (Math.hypot(e.clientX - m.client.x, e.clientY - m.client.y) < MOVE_THRESHOLD_PX) return;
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
      l.x1 = o.x1 + dx; l.y1 = o.y1 + dy;
      l.x2 = o.x2 + dx; l.y2 = o.y2 + dy;
      if (o.cx !== undefined && o.cy !== undefined) {
        l.cx = o.cx + dx; l.cy = o.cy + dy;
      }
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
    onPointerDown: (e: PointerEvent) => {
      const s = Engine.settings;

      if (s.isMagnifying) {
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return true;
      }

      if (!e.isPrimary) return false;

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
        s.showLineSettings = false;
        s.isWaitingToDrawNewLine = false;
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
          // Drag to move it (selected or not); tap to select it.
          beginMove(e, "guideline", lineIndex, () => {
            s.selectedLineIndex = lineIndex;
            s.showGuideline = true;
            s.showDraftingToolbar = false;
            s.showLineSettings = false;
            s.isWaitingToDrawNewLine = false;
            refreshView();
          });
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
        s.showLineSettings = false;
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
            // Not selected: drag to move it without selecting; tap to select it.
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
              s.showLineSettings = false;
              refreshView();
            });
            return true;
          }
        }
      }

      if (target.classList && target.classList.contains("drafting-line-handle")) {
        vs.dragDraftingLineIndex = parseInt(target.getAttribute("data-drafting-line-index") || "-1");
        vs.dragDraftingLineHandleIndex = parseInt(target.getAttribute("data-drafting-line-handle-index") || "-1");
        s.selectedDraftingLineIndex = vs.dragDraftingLineIndex;
        s.isDrawing = true;
        s.showDraftingToolbar = true;
        s.showGuideline = false;
        s.showLineSettings = false;
        workspace.classList.add("dragging-handle");
        document.documentElement.classList.add("dragging-handle-active");
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        vs.isDrawingNewLine = true; // repurpose for general dragging
        updateDraftingView();
        return true;
      }

      const dLineIndexAttr = target.getAttribute("data-drafting-line-index");
      if (dLineIndexAttr !== null && target.classList && target.classList.contains("drafting-line-hit-target")) {
        const lineIndex = parseInt(dLineIndexAttr);
        if (lineIndex >= 0) {
          if (s.showDraftingToolbar && s.selectedDraftingLineIndex === lineIndex) {
            // Dragging a selected line by its body moves the whole line (handle 3).
            vs.dragDraftingLineIndex = lineIndex;
            vs.dragDraftingLineHandleIndex = 3;
            s.isDrawing = true;
            workspace.classList.add("dragging-handle");
            document.documentElement.classList.add("dragging-handle-active");
            vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
            const r = workspace.getBoundingClientRect();
            const { totalW, totalH } = getStitchedDimensions();
            const matPt = Engine.transformPoint({ x: e.clientX - r.left, y: e.clientY - r.top }, vs.invCal);
            const start = Engine.transformPoint(matPt, Engine.getMatToPatternMatrix(s, totalW, totalH));
            const dl = s.draftingLines[lineIndex];
            draftingLineMove = { start, x1: dl.x1, y1: dl.y1, x2: dl.x2, y2: dl.y2, cx: dl.cx, cy: dl.cy };
            vs.isDrawingNewLine = true;
            updateDraftingView();
            return true;
          } else {
            // Not selected: drag to move it without selecting; tap to select it.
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
              s.showLineSettings = false;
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
            // Not selected: drag to move it without selecting; tap to select it.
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
              s.showLineSettings = false;
              refreshView();
            });
            return true;
          }
        }
      }

      if (s.showGuideline && e.button === 0 && s.isWaitingToDrawNewLine && !s.isMirroring) {
        const rect = workspace.getBoundingClientRect();
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
    
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        const newLine = Engine.createLine(patternPt, patternPt, s.unit);
        s.lines.push(newLine);
        s.selectedLineIndex = s.lines.length - 1;
        vs.dragLineIndex = s.selectedLineIndex;
        vs.dragHandleIndex = 1;
        s.isDrawing = true;
        vs.isDrawingNewLine = true;
        s.isWaitingToDrawNewLine = false;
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

      if (s.showDraftingToolbar && s.draftingMode === "rectangle" && e.button === 0 && s.isWaitingToDrawNewRectangle) {
        const rect = workspace.getBoundingClientRect();
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
    
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        const newRect: Engine.Rectangle = { x: patternPt.x, y: patternPt.y, w: 0, h: 0, unit: s.unit };
        s.rectangles.push(newRect);
        s.selectedRectangleIndex = s.rectangles.length - 1;
        vs.dragRectIndex = s.selectedRectangleIndex;
        vs.dragRectHandleIndex = 2; // Bottom-Right corner
        vs.startPan = { x: patternPt.x, y: patternPt.y }; // Anchor is TL
        s.isDrawing = true;
        vs.isDrawingNewLine = true; // Repurpose flag for general drawing
        s.isWaitingToDrawNewRectangle = false;
        workspace.classList.add("dragging-handle");
        document.documentElement.classList.add("dragging-handle-active");
        
        updateDraftingView();
        return true;
      }

      if (s.showDraftingToolbar && s.draftingMode === "line" && e.button === 0) {
        const rect = workspace.getBoundingClientRect();
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        const newLine: Engine.DraftingLine = { x1: patternPt.x, y1: patternPt.y, x2: patternPt.x, y2: patternPt.y, unit: s.unit };
        s.draftingLines.push(newLine);
        s.selectedDraftingLineIndex = s.draftingLines.length - 1;
        s.selectedRectangleIndex = -1;
        s.selectedDraftingTextIndex = -1;
        vs.dragDraftingLineIndex = s.selectedDraftingLineIndex;
        vs.dragDraftingLineHandleIndex = 1; // P2
        s.isDrawing = true;
        vs.isDrawingNewLine = true;
        workspace.classList.add("dragging-handle");
        document.documentElement.classList.add("dragging-handle-active");
        updateDraftingView();
        return true;
      }

      if (s.showDraftingToolbar && s.draftingMode === "text" && e.button === 0) {
        const rect = workspace.getBoundingClientRect();
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
        vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        const patternPt = Engine.transformPoint(matPt, matToPattern);

        if (target.tagName.toLowerCase() === "text" || target.tagName.toLowerCase() === "tspan") {
          target.style.display = "none";
          Actions.addDraftingTextAt(ctx, patternPt.x, patternPt.y, target.textContent || "");
        } else {
          // Start typing right where the tap was.
          Actions.addDraftingTextAt(ctx, patternPt.x, patternPt.y);
        }
        return false;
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
      if (!e.isPrimary) return false;
      const s = Engine.settings;
      if (s.isMagnifying) {
        updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
        return false;
      }
      if (pendingMove) {
        applyMove(e);
        return false;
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

      if (s.showDraftingToolbar && s.isDrawing && vs.dragDraftingLineIndex !== undefined && vs.dragDraftingLineIndex >= 0 && vs.dragDraftingLineHandleIndex !== undefined && vs.dragDraftingLineHandleIndex >= 0) {
        const client = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const { totalW, totalH } = getStitchedDimensions();
        const matPt = Engine.transformPoint(client, vs.invCal);
        const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
        let patternPt = Engine.transformPoint(matPt, matToPattern);

        const line = s.draftingLines[vs.dragDraftingLineIndex];
        if (vs.dragDraftingLineHandleIndex === 3 && draftingLineMove) {
          const m = draftingLineMove;
          const dx = patternPt.x - m.start.x, dy = patternPt.y - m.start.y;
          line.x1 = m.x1 + dx; line.y1 = m.y1 + dy;
          line.x2 = m.x2 + dx; line.y2 = m.y2 + dy;
          if (m.cx !== undefined && m.cy !== undefined) {
            line.cx = m.cx + dx; line.cy = m.cy + dy;
          }
          if (vs.drawRequestRef === null) {
            vs.drawRequestRef = requestAnimationFrame(() => {
              updateDraftingView();
              vs.drawRequestRef = null;
            });
          }
          return false;
        }
        if (vs.isShiftKey) {
          const p0 = vs.dragDraftingLineHandleIndex === 1 ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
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

        if (vs.dragDraftingLineHandleIndex === 0) {
          line.x1 = patternPt.x;
          line.y1 = patternPt.y;
        } else if (vs.dragDraftingLineHandleIndex === 1) {
          line.x2 = patternPt.x;
          line.y2 = patternPt.y;
        } else if (vs.dragDraftingLineHandleIndex === 2) {
          line.cx = patternPt.x;
          line.cy = patternPt.y;
        }

        if (vs.drawRequestRef === null) {
          vs.drawRequestRef = requestAnimationFrame(() => {
            updateDraftingView();
            if (vs.dragDraftingLineHandleIndex !== 2) {
              magnifier.style.display = "block";
              magnifier.style.width = "200px";
              magnifier.style.height = "200px";
              const magPos = getMagnifierPosition({
                cursorX: e.clientX,
                cursorY: e.clientY,
                magWidth: 200,
                magHeight: 200,
              });
              magnifier.style.left = `${magPos.left}px`;
              magnifier.style.top = `${magPos.top}px`;
              
              const finalMatrix = Engine.getProjectorMatrix(s, totalW, totalH, true);
              const patternW_px = totalW * Engine.PDF_TO_CSS_UNITS;
              const patternH_px = totalH * Engine.PDF_TO_CSS_UNITS;
              magContent.style.width = `${patternW_px}px`;
              magContent.style.height = `${patternH_px}px`;
              if (finalMatrix !== "none") {
                const rect = workspace.getBoundingClientRect();
                const localX = e.clientX - rect.left;
                const localY = e.clientY - rect.top;
                magContent.style.transform = `translate(100px, 100px) scale(4) translate(${-localX}px, ${-localY}px) ${finalMatrix}`;
              }
            } else {
              magnifier.style.display = "none";
            }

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
      const s = Engine.settings;
      if (s.isMagnifying) {
        const isTouch = e.pointerType === "touch" || e.pointerType === "pen" || Engine.isTouchScreenDevice();
        if (isTouch || clickDistance < 10) {
          s.isMagnifying = false;
          workspace.classList.remove("magnifying");
          magnifier.style.display = "none";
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
        s.isDrawing = false;
        vs.dragLineIndex = -1;
        vs.dragHandleIndex = -1;
        magnifier.style.display = "none";
        workspace.classList.remove("dragging-handle");
        document.documentElement.classList.remove("dragging-handle-active");
        if (vs.isDrawingNewLine) {
          vs.isDrawingNewLine = false;
        }
        Engine.saveSettings();
        refreshView();
        return;
      }
      
      if (s.showDraftingToolbar && s.isDrawing) {
        if (vs.drawRequestRef !== null) {
          cancelAnimationFrame(vs.drawRequestRef);
          vs.drawRequestRef = null;
        }
        s.isDrawing = false;
        magnifier.style.display = "none";
        
        if (vs.isDrawingNewLine && (s.draftingMode === "line" || s.draftingMode === "rectangle")) {
          s.draftingMode = "none";
        }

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
      if (s.showLineSettings && !s.isCalibrating && e.isPrimary && clickDistance < 6) {
        callbacks.onPatternTap?.(e.clientX, e.clientY);
      }
    }
  });

  const onPointerMove = (e: PointerEvent) => {
    updateMagnifierPosition(e.clientX, e.clientY, e.pointerType);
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
      magnifier.style.display = "none";
      refreshView();
    }
  };

  workspace.addEventListener("pointermove", onPointerMove);
  workspace.addEventListener("touchstart", onTouch, { passive: false });
  workspace.addEventListener("touchmove", onTouch, { passive: false });
  workspace.addEventListener("touchend", onTouchEnd);
  workspace.addEventListener("touchcancel", onTouchEnd);

  return () => {
    cleanupGestures();
    workspace.removeEventListener("pointermove", onPointerMove);
    workspace.removeEventListener("touchstart", onTouch);
    workspace.removeEventListener("touchmove", onTouch);
    workspace.removeEventListener("touchend", onTouchEnd);
    workspace.removeEventListener("touchcancel", onTouchEnd);
  };
}
