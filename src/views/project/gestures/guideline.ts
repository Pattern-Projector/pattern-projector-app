import * as Engine from "@/views/project/engine";
import { state } from "@/state";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Actions from "../actions";
import { MOVE_THRESHOLD_PX, type Area, type GestureEnv } from "./env";
import type { createPress } from "./press";

/** Drawing guidelines, and dragging their ends. */
export function createGuideline(env: GestureEnv, press: ReturnType<typeof createPress>) {
  const { ctx } = env;
  const { state: vs, callbacks } = ctx;

  /** Where a new guideline was started, to tell a tap (snap to a line) from a drag (draw one). */
  let drawing: { x: number; y: number; line: Engine.Line } | null = null;

  /** A guideline along the straight line in the pattern at a tap, if there's one there. */
  const snapAt = async (clientX: number, clientY: number) => {
    const s = Engine.settings;
    const found = await callbacks.findPatternLineAt!(clientX, clientY).catch(() => null);
    if (!found) {
      showToast(t("Guideline.noLine"));
      s.isWaitingToDrawNewLine = s.showGuideline && !s.isMirroring;
      callbacks.refreshView();
      return;
    }
    const line = Engine.createLine(found.a, found.b, state.unit);
    s.lines.push(line);
    s.selectedLineIndex = s.lines.length - 1;
    s.isWaitingToDrawNewLine = s.showGuideline && !s.isMirroring;
    Engine.saveSettings();
    callbacks.updateTransform();
    callbacks.refreshView();
  };

  /** The "mirror this side" buttons beside the selected guideline, and a guideline's end handles. */
  const downOnHandle = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const s = Engine.settings;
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
      env.setDragging(true);
      env.prepareDrag();
      env.renderGuidelinesNow();
      env.magnifier.follow(e.clientX, e.clientY, e.pointerType);
      return true;
    }
    return undefined;
  };

  /** A press on a guideline's line: a tap selects it; a drag moves it if it's selected, else pans. */
  const downOnLine = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const lineIndexAttr = target.getAttribute("data-line-index");
    if (lineIndexAttr === null || !target.classList || !target.classList.contains("line-hit-target")) return undefined;
    const lineIndex = parseInt(lineIndexAttr);
    if (lineIndex < 0) return undefined;
    const s = Engine.settings;
    const isSelected = s.showGuideline && s.selectedLineIndex === lineIndex;
    press.begin(e, "guideline", lineIndex, () => {
      s.selectedLineIndex = lineIndex;
      s.showGuideline = true;
      s.showDraftingToolbar = false;
      s.isWaitingToDrawNewLine = !s.isMirroring;
      callbacks.refreshView();
    }, !isSelected);
    return true;
  };

  /** A press with the guideline tool open: starts a new guideline, where the pointer is. */
  const downNew = (e: PointerEvent): boolean | undefined => {
    const s = Engine.settings;
    if (!(s.showGuideline && (e.button === 0 || e.pointerType !== "mouse") && !s.isMirroring)) return undefined;
    env.prepareDrag();
    const patternPt = env.clientToPattern(e.clientX, e.clientY);

    const newLine = Engine.createLine(patternPt, patternPt, state.unit);
    s.lines.push(newLine);
    s.selectedLineIndex = s.lines.length - 1;
    // A tap (let go without moving) may snap to a line in the pattern instead.
    drawing = { x: e.clientX, y: e.clientY, line: newLine };
    vs.dragLineIndex = s.selectedLineIndex;
    vs.dragHandleIndex = 1;
    s.isDrawing = true;
    vs.isDrawingNewLine = true;
    env.setDragging(true);
    env.renderGuidelinesNow();
    env.magnifier.follow(e.clientX, e.clientY, e.pointerType);
    return true;
  };

  /** Dragging a guideline's end (Shift: to the nearest 45°). True if that's what's being dragged. */
  const move = (e: PointerEvent, rect: Area): boolean => {
    const s = Engine.settings;
    if (!(s.showGuideline && s.isDrawing && vs.dragLineIndex >= 0 && vs.dragHandleIndex >= 0)) return false;
    let patternPt = env.clientToPattern(e.clientX, e.clientY, rect);

    const line = s.lines[vs.dragLineIndex];
    if (vs.isShiftKey) {
      const p0 = line.points[0];
      const dx = patternPt.x - p0.x;
      const dy = patternPt.y - p0.y;
      const distVal = Math.hypot(dx, dy);
      const degrees = (Math.atan2(-dy, dx) * 180) / Math.PI;
      const snappedRad = (Math.round(degrees / 45) * 45 * Math.PI) / 180;
      patternPt = {
        x: p0.x + distVal * Math.cos(snappedRad),
        y: p0.y - distVal * Math.sin(snappedRad),
      };
    }

    line.points[vs.dragHandleIndex] = patternPt;
    s.lines[vs.dragLineIndex] = Engine.updateLineMeasurements(line, vs.isShiftKey);

    env.drawSoon(env.renderGuidelinesNow);
    env.magnifier.follow(e.clientX, e.clientY, e.pointerType);
    return true;
  };

  /** Let go of a guideline's end. True if one was being dragged. */
  const end = (e: PointerEvent): boolean => {
    const s = Engine.settings;
    if (!(s.showGuideline && s.isDrawing)) return false;
    env.cancelDraw();
    const press = drawing;
    drawing = null;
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
      env.magnifier.hide();
      env.setDragging(false);
      callbacks.refreshView();
      snapAt(press.x, press.y);
      return true;
    }
    s.isDrawing = false;
    vs.dragLineIndex = -1;
    vs.dragHandleIndex = -1;
    s.isWaitingToDrawNewLine = !s.isMirroring;
    env.magnifier.hide();
    env.setDragging(false);
    vs.isDrawingNewLine = false;
    Engine.saveSettings();
    callbacks.refreshView();
    return true;
  };

  /** A second finger landed while a new guideline was being drawn: it's dropped. */
  const cancel = (): boolean => {
    if (!drawing) return false;
    const s = Engine.settings;
    const lineIdx = s.lines.indexOf(drawing.line);
    if (lineIdx >= 0) {
      s.lines.splice(lineIdx, 1);
      s.selectedLineIndex = -1;
    }
    drawing = null;
    s.isDrawing = false;
    vs.isDrawingNewLine = false;
    vs.dragLineIndex = -1;
    vs.dragHandleIndex = -1;
    s.isWaitingToDrawNewLine = s.showGuideline && !s.isMirroring;
    env.magnifier.hide();
    env.setDragging(false);
    callbacks.refreshView();
    return true;
  };

  return { downOnHandle, downOnLine, downNew, move, end, cancel };
}
