/**
 * The edit view's keys, and undo and redo (which a tap with two or three fingers does too).
 */
import { findShortcut } from "@/lib/shortcuts";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { cancelJoiningPieces } from "@/views/edit/join-pieces";
import { deleteForTool } from "@/views/edit/delete";
import { closeFindPiecesWizard, isFindPiecesWizardActive, stopJoiningPieces } from "@/views/edit/find-pieces";
import { cancelPickingLine } from "../cutting";
import type { EditGestureDeps } from "./context";
import type { createGestureCursor } from "./cursor";
import { nudgeSelection } from "./nudge";

/** What the keys need to do to the gesture under way. */
interface GestureUnderWay {
  hideMagnifier: () => void;
  /** Takes away the pen's line to the pointer. */
  clearTracePreview: () => void;
  /** Lets go of a measurement or rectangle being drawn: true if there was one. */
  cancelShape: () => boolean;
  /** Lets go of the bust template's mark being dragged (its alteration is about to go). */
  dropBustHandle: () => void;
}

export function createGestureKeyboard(
  deps: EditGestureDeps,
  cursor: ReturnType<typeof createGestureCursor>,
  gesture: GestureUnderWay,
) {
  let isSpacePressed = false;

  /** Undo: an alteration being set up is cancelled first. */
  const undo = () => {
    if (AlterEngine.alterState.mode !== "none") {
      gesture.dropBustHandle();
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

  /** Finishes or lets go of whatever's under way. False when there's nothing more specific to do with the key. */
  const enterOrEscape = (key: "Enter" | "Escape"): boolean => {
    gesture.hideMagnifier();
    if (Engine.activeTracePath) {
      gesture.clearTracePreview();
      if (key === "Enter") {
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
      return true;
    }
    if (gesture.cancelShape()) return true;
    // Lines: lets go of the points picked, then of the line. It stays in the mode it's in.
    if (key === "Escape" && Engine.isLinesTool(Engine.settings.activeTool) && (Engine.selectedPathForHandles || Engine.getSelectedWaypoint())) {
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
      return true;
    }
    if (cancelPickingLine()) {
      deps.renderDrawings();
      deps.refreshUI?.();
      return true;
    }
    if (cancelJoiningPieces()) {
      deps.renderDrawings();
      deps.refreshUI?.();
      return true;
    }
    if (isFindPiecesWizardActive()) {
      if (!stopJoiningPieces()) closeFindPiecesWizard({ refresh: () => deps.refreshUI?.(), refreshCanvas: deps.renderDrawings });
      return true;
    }
    // A copy or a fabric picked: let go.
    if (Engine.getSelectedCopy() || Engine.getSelectedFabric()) {
      Engine.setSelectedCopy(null);
      Engine.setSelectedFabric(null);
      Engine.updateLayoutSelectionBoxes();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
      return true;
    }
    if (Engine.settings.activeTool === "alter") {
      gesture.dropBustHandle();
      AlterEngine.cancelAlteration();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    }
    return false;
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
        cursor.applyGrabCursor();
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

    if ((e.key === "Enter" || e.key === "Escape") && enterOrEscape(e.key)) return;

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

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "Space") {
      isSpacePressed = false;
      cursor.restoreCursor();
    }
  };

  return { onKeyDown, onKeyUp, undo, redo, isSpacePressed: () => isSpacePressed };
}
