import * as Engine from "@/views/project/engine";
import { isDoubleTap, type Area, type GestureEnv } from "./env";
import { selectDraftedShape, type createPress } from "./press";

/** The last tap on a selected text, to spot a double tap (types into it). */
let lastTextTap: { index: number; time: number; x: number; y: number } | null = null;

/** Moving and resizing rectangles, and moving, turning and resizing texts, drafted on the pattern. */
export function createShapes(env: GestureEnv, press: ReturnType<typeof createPress>) {
  const { ctx } = env;
  const { state: vs, callbacks } = ctx;

  /** Remembers where on the shape the press landed, so it moves from there and doesn't jump. */
  const grab = (e: PointerEvent, shape: { x: number; y: number }) => {
    const p = env.clientToPattern(e.clientX, e.clientY);
    vs.startPan = { x: p.x - shape.x, y: p.y - shape.y };
  };

  /** A rectangle's corner (resizes it) or middle handle (moves it). */
  const downOnRectHandle = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    if (!(target.classList && target.classList.contains("rect-handle"))) return undefined;
    const s = Engine.settings;
    vs.dragRectIndex = parseInt(target.getAttribute("data-rect-index") || "-1");
    vs.dragRectHandleIndex = parseInt(target.getAttribute("data-rect-handle-index") || "-1");
    s.selectedRectangleIndex = vs.dragRectIndex;
    s.isDrawing = true;
    s.showDraftingToolbar = true;
    s.showGuideline = false;
    s.isWaitingToDrawNewRectangle = false;
    env.setDragging(true);
    env.prepareDrag();

    // A corner drags against the opposite one, which stays put.
    const r = s.rectangles[vs.dragRectIndex];
    const i = vs.dragRectHandleIndex;
    if (i === 0) vs.startPan = { x: r.x + r.w, y: r.y + r.h }; // top left: anchor bottom right
    else if (i === 1) vs.startPan = { x: r.x, y: r.y + r.h }; // top right: anchor bottom left
    else if (i === 2) vs.startPan = { x: r.x, y: r.y }; // bottom right: anchor top left
    else if (i === 3) vs.startPan = { x: r.x + r.w, y: r.y }; // bottom left: anchor top right
    else if (i === 4) grab(e, r);

    vs.isDrawingNewLine = true; // Something's being dragged.
    env.updateDraftingView();
    return true;
  };

  /** A press on a rectangle: moves it if it's selected; otherwise a tap selects it and a drag pans. */
  const downOnRect = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const rectIndexAttr = target.getAttribute("data-rect-index");
    if (rectIndexAttr === null || !target.classList || !target.classList.contains("rect-hit-target")) return undefined;
    const rectIndex = parseInt(rectIndexAttr);
    if (rectIndex < 0) return undefined;
    const s = Engine.settings;
    if (s.showDraftingToolbar && s.selectedRectangleIndex === rectIndex) {
      vs.dragRectIndex = rectIndex;
      vs.dragRectHandleIndex = 4; // the middle handle moves it
      s.isDrawing = true;
      env.setDragging(true);
      env.prepareDrag();
      grab(e, s.rectangles[rectIndex]);
      vs.isDrawingNewLine = true; // Something's being dragged.
      env.updateDraftingView();
      return true;
    }
    press.begin(e, "rect", rectIndex, () => selectDraftedShape(env, "rect", rectIndex));
    return true;
  };

  /** A selected text's lollipop (turn) and corner (resize) handles. */
  const downOnTextHandle = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const textHandle = target.closest?.(".drafting-text-rotate, .drafting-text-scale") as Element | null;
    if (!textHandle) return undefined;
    const s = Engine.settings;
    const index = parseInt(textHandle.getAttribute("data-drafting-text-index") || "-1");
    const textObj = s.draftingTexts[index];
    if (!textObj) return undefined;
    env.prepareDrag();
    const p = env.clientToPattern(e.clientX, e.clientY);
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
    env.setDragging(true);
    return true;
  };

  /** A press on a text: moves it if it's selected (twice quickly types into it); otherwise a tap selects it. */
  const downOnText = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const hit = target.closest?.(".drafting-text-hit-target") as Element | null;
    const indexAttr = hit?.getAttribute("data-drafting-text-index") ?? null;
    if (indexAttr === null) return undefined;
    const textIndex = parseInt(indexAttr);
    if (textIndex < 0) return undefined;
    const s = Engine.settings;
    if (s.showDraftingToolbar && s.selectedDraftingTextIndex === textIndex) {
      // A second tap soon after the first types into it. (Not dblclick: with the pointer
      // captured by the workspace, that event never names the text.)
      const now = performance.now();
      const last = lastTextTap;
      lastTextTap = { index: textIndex, time: now, x: e.clientX, y: e.clientY };
      if (last && last.index === textIndex && isDoubleTap(last, now, e)) {
        lastTextTap = null;
        callbacks.editDraftingText?.(textIndex);
        return false;
      }
      vs.dragDraftingTextIndex = textIndex;
      s.isDrawing = true;
      env.setDragging(true);
      env.prepareDrag();
      grab(e, s.draftingTexts[textIndex]);
      vs.isDrawingNewLine = true;
      env.updateDraftingView();
      return true;
    }
    press.begin(e, "draftingText", textIndex, () => selectDraftedShape(env, "text", textIndex));
    return true;
  };

  /** Dragging a rectangle's handle, or a text's body or handle. True if one's being dragged. */
  const move = (e: PointerEvent, rect: Area): boolean => {
    const s = Engine.settings;

    if (s.showDraftingToolbar && s.isDrawing && vs.dragRectIndex >= 0 && vs.dragRectHandleIndex >= 0) {
      const patternPt = env.clientToPattern(e.clientX, e.clientY, rect);
      const rectObj = s.rectangles[vs.dragRectIndex];

      // The handle's index: 0 top left, 1 top right, 2 bottom right, 3 bottom left, 4 middle.
      if (vs.dragRectHandleIndex === 4) {
        rectObj.x = patternPt.x - vs.startPan.x;
        rectObj.y = patternPt.y - vs.startPan.y;
      } else {
        // Resize from the corner that's staying put.
        let newX = Math.min(vs.startPan.x, patternPt.x);
        let newY = Math.min(vs.startPan.y, patternPt.y);
        let newW = Math.abs(patternPt.x - vs.startPan.x);
        let newH = Math.abs(patternPt.y - vs.startPan.y);

        if (vs.isShiftKey) {
          const maxDim = Math.max(newW, newH);
          newW = maxDim;
          newH = maxDim;
          newX = patternPt.x < vs.startPan.x ? vs.startPan.x - newW : vs.startPan.x;
          newY = patternPt.y < vs.startPan.y ? vs.startPan.y - newH : vs.startPan.y;
        }

        rectObj.x = newX;
        rectObj.y = newY;
        rectObj.w = newW;
        rectObj.h = newH;
      }
      env.drawSoon(env.updateDraftingView);
      return true;
    }

    if (vs.textTransform && s.isDrawing) {
      const tt = vs.textTransform;
      const textObj = s.draftingTexts[tt.index];
      if (textObj) {
        const p = env.clientToPattern(e.clientX, e.clientY, rect);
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
        env.drawSoon(env.updateDraftingView);
      }
      return true;
    }

    if (s.showDraftingToolbar && s.isDrawing && vs.dragDraftingTextIndex !== undefined && vs.dragDraftingTextIndex >= 0) {
      const patternPt = env.clientToPattern(e.clientX, e.clientY, rect);
      const textObj = s.draftingTexts[vs.dragDraftingTextIndex];
      textObj.x = patternPt.x - vs.startPan.x;
      textObj.y = patternPt.y - vs.startPan.y;
      env.drawSoon(env.updateDraftingView);
      return true;
    }
    return false;
  };

  /** Let go of a rectangle or text (or of a drafted line, if nothing else took it). True if one was being dragged. */
  const end = (): boolean => {
    const s = Engine.settings;
    if (!(s.showDraftingToolbar && s.isDrawing)) return false;
    env.cancelDraw();
    s.isDrawing = false;
    env.magnifier.hide();

    vs.dragRectIndex = -1;
    vs.dragRectHandleIndex = -1;
    vs.dragDraftingLineIndex = -1;
    vs.dragDraftingLineHandleIndex = -1;
    vs.dragDraftingTextIndex = -1;
    vs.textTransform = null;
    env.setDragging(false);
    vs.isDrawingNewLine = false;
    Engine.saveSettings();
    callbacks.refreshView();
    return true;
  };

  /** A second finger landed while a rectangle or a text's handle was being dragged. */
  const cancel = (): boolean => {
    const s = Engine.settings;
    if (vs.dragRectIndex >= 0) {
      vs.dragRectIndex = -1;
      vs.dragRectHandleIndex = -1;
      s.isDrawing = false;
      vs.isDrawingNewLine = false;
    } else if (vs.textTransform) {
      vs.textTransform = null;
      s.isDrawing = false;
    } else {
      return false;
    }
    env.setDragging(false);
    env.updateDraftingView();
    return true;
  };

  return { downOnRectHandle, downOnRect, downOnTextHandle, downOnText, move, end, cancel };
}
