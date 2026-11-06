import * as Engine from "@/views/project/engine";
import { state } from "@/state";
import type { ProjectInteractionContext } from "./interaction";
import * as Actions from "./actions";
import { undoEdit, redoEdit } from "./edits";
import { findShortcut, type ShortcutId } from "@/lib/shortcuts";

/** The project view's keys. Which key does what lives in `@/lib/shortcuts`. */
export function setupKeyboard(ctx: ProjectInteractionContext) {
  const { elements: { container }, state: vs } = ctx;

  /** Runs a shortcut; returns false when it doesn't apply right now (the key is left alone). */
  const run = (id: ShortcutId, e: KeyboardEvent): boolean => {
    const s = Engine.settings;
    const guidelineSelected = s.showGuideline && s.selectedLineIndex >= 0;
    const draftedSelected = s.showDraftingToolbar &&
      (s.selectedRectangleIndex >= 0 || s.selectedDraftingLineIndex >= 0 || s.selectedDraftingTextIndex >= 0);

    switch (id) {
      case "save":
        ctx.callbacks.save?.();
        return true;
      case "undo":
      case "redo":
        // Edits in the show/hide panel are the ones that can be undone.
        if (!s.showLineSettings && !s.showLayers) return false;
        if (id === "redo") redoEdit();
        else undoEdit();
        return true;
      case "cancel":
        Actions.cancelOrDeselect(ctx);
        return true;
      case "delete":
        // Drawing with the pen: take back the last point.
        if (Actions.getPenLine(s)) Actions.penUndoPoint(ctx);
        else if (guidelineSelected) Actions.deleteLine(ctx);
        else if (draftedSelected) Actions.deleteSelected(ctx);
        else return false;
        return true;

      case "duplicate":
        return draftedSelected && Actions.duplicateSelected(ctx);

      case "penDone":
        if (!Actions.getPenLine(s)) return false;
        Actions.finishPen(ctx);
        return true;

      case "fit":
        Actions.toggleZoomOut(ctx);
        return true;
      case "actualSize":
        Actions.actualSize(ctx);
        return true;
      case "magnify":
        Actions.toggleMagnify(ctx);
        return true;

      case "guideline":
        Actions.toggleGuideline(ctx);
        return true;
      case "drafting":
        Actions.toggleDraftingToolbar(ctx);
        return true;
      case "rectangle":
        Actions.toggleDraftingTool(ctx, "rectangle");
        return true;
      case "line":
        Actions.toggleDraftingTool(ctx, "line");
        return true;
      case "text":
        Actions.toggleDraftingTool(ctx, "text");
        return true;
      case "movement":
        Actions.toggleMovement(ctx);
        return true;

      case "layers":
      case "styles":
      case "paths":
        Actions.toggleAppearanceTab(ctx, id);
        return true;

      case "rotateCW":
        Actions.rotate(ctx);
        return true;
      case "rotateCCW":
        Actions.rotateCounterClockwise(ctx);
        return true;
      case "flipH":
        Actions.flipH(ctx);
        return true;
      case "flipV":
        Actions.flipV(ctx);
        return true;
      case "recenter":
        Actions.recenter(ctx);
        return true;
      case "nudge":
      case "nudgeLarge":
      case "nudgeFine": {
        const unit = state.unit || s.unit || "in";
        const step = unit === "in"
          ? { nudge: 1 / 8, nudgeLarge: 1, nudgeFine: 1 / 32 }[id]
          : { nudge: 0.5, nudgeLarge: 1, nudgeFine: 0.1 }[id];
        const direction = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const)[
          e.key as "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"
        ];
        Actions.nudgePattern(ctx, direction, step, unit);
        return true;
      }

      case "alignCenter":
        if (!guidelineSelected) return false;
        Actions.alignToCenter(ctx);
        return true;
      case "flipAlong":
        if (!guidelineSelected) return false;
        Actions.flipAlong(ctx);
        return true;
      case "moveByLine":
        if (!guidelineSelected) return false;
        Actions.translatePatternByLine(ctx);
        return true;

      default:
        return false;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Shift" || e.shiftKey) {
      vs.isShiftKey = true;
    }
    // Listens on the window, so keys work wherever focus is (after clicking a toolbar button,
    // say), not only with the pattern focused. Not while typing, or with a dialog or menu open.
    if (!container.isConnected || e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable) return;
    if (document.querySelector(".modal-overlay, .sidebar-overlay")) return;
    if (Engine.settings.isCalibrating) return;

    const id = findShortcut(e, "project");
    if (id && run(id, e)) e.preventDefault();
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === "Shift") {
      vs.isShiftKey = false;
    }
  };

  container.tabIndex = 0;
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
