/**
 * Delete, for whatever tool is on: the rail's trash button and the Delete key. It deletes the
 * last point of the line being drawn, the points or waypoint picked, or the line shown (Pen), the
 * measurement picked (Measure), the piece (picked whole in Select), the picked grainline, rectangle, notch, seam
 * allowance or stamp, the point picked on a seam being added, and otherwise what's selected.
 * Each is one step to undo (a point of the line being drawn, or of a seam, isn't).
 */
import { pieceWaitsForCleanUp } from "@/views/edit/clean-up-wait";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";

function selectedItems(): paper.Item[] {
  return Engine.paperScope?.project?.selectedItems.filter((i) => i.name !== "fabricBoundary" && !i.data?.isHelper) ?? [];
}

/** Deletes a piece layer and shows a toast with an Undo action. */
export function deletePieceLayer(piece: paper.Layer, opts?: { redraw?: () => void; undo?: () => void }): void {
  if (pieceWaitsForCleanUp(piece)) return;
  const name = piece.name;
  Engine.pushHistory(t("Edit.historyDeletePiece"));
  // The piece it was altered from goes too, unless another piece was altered from it.
  Engine.dropOrphanedOriginals(() => piece.remove());
  Engine.dropPieceLayers([name]);
  Engine.dropUnusedFabrics();
  if (Engine.settings.activeLayerName === name) Engine.settings.activeLayerName = Engine.getPatternLayers()[0]?.name;
  Engine.setPiecePicked(false);
  // Its copies on the layout go too.
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  opts?.redraw?.();
  showToast(t("Edit.pieceDeleted").replace("{name}", name), {
    action: {
      label: t("Common.undo"),
      onClick: () => {
        if (opts?.undo) {
          opts.undo();
        } else if (Engine.undo()) {
          Engine.syncLayoutCopies();
          opts?.redraw?.();
        }
      },
    },
  });
}

/** Deleting the active piece, or null when it isn't one. */
function deletePiece(onUndoRedraw?: () => void): (() => void) | null {
  const piece = Engine.getActiveLayer();
  if (!piece || Engine.isLayoutCopy(piece) || !Engine.getLayoutPieces().includes(piece)) return null;
  return () => deletePieceLayer(piece, { redraw: onUndoRedraw });
}

/** What Delete would delete now, as what deletes it, or null when there's nothing. */
function deletion(onUndoRedraw?: () => void): (() => void) | null {
  const s = Engine.settings;
  switch (s.activeTool) {
    case "guideline":
      return s.guidelines.length > 0 ? () => Engine.deleteMeasurement() : null;

    case "select":
      // A whole piece picked: the piece.
      if (Engine.isPiecePicked() && selectedItems().length === 0) return deletePiece(onUndoRedraw);
      break;
    case "seam_allowance":
      return Engine.activeSeamAllowancePath ? () => void Engine.deleteActiveSeamAllowance() : null;
    case "notch": {
      const notch = Engine.getActiveNotch();
      if (!notch) break;
      return () => {
        Engine.pushHistory(t("Edit.historyDeleteNotch"));
        notch.remove();
        Engine.setActiveNotch(null);
      };
    }
    case "stamp": {
      const stamp = Engine.getSelectedStampItem();
      if (!stamp) break;
      return () => {
        Engine.pushHistory(t("Edit.historyStamp"));
        stamp.remove();
        Engine.setActiveStampItem(null);
        Engine.clearLayoutSelectionBoxes();
      };
    }
    case "alter":
      // Adding a seam, or drawing the cutting line: the point of it picked. A line drawn to cut on goes too, with none picked.
      if (AlterEngine.isShapingCutLine()) return () => AlterEngine.deleteFromCutLine();
      if (AlterEngine.canRemoveLoopPoint()) return () => AlterEngine.removeLoopPoint();
      // Matching corners between sizes: the one picked.
      if (AlterEngine.canRemoveCorner()) return () => AlterEngine.removeCorner();
      return AlterEngine.canRemoveSeamPoint() ? () => AlterEngine.removeSeamPoint() : null;
    case "rectangle":
      if (Engine.getSelectedRectangleItem()) return () => void Engine.deleteSelectedRectangle();
      break;
    case "node":
    case "trace": {
      // While drawing a line: its last point.
      if (s.activeTool === "trace" && Engine.activeTracePath) return () => Engine.deleteLastTracePoint();
      // Points and waypoints of the line shown, picked.
      const waypoints = Engine.getSelectedWaypoints();
      if (waypoints.length > 0) {
        return () => {
          Engine.pushHistory(t("Edit.historyDeletedWaypoint"));
          // Last first, so taking one away doesn't move the places of the others.
          for (const ref of [...waypoints].sort((a, b) => b.index - a.index)) Engine.removeWaypoint(ref);
          Engine.setSelectedWaypoint(null);
          Engine.updatePathHandles(waypoints[0].path);
          if (Engine.getSelectedSegmentsForHandles().length > 0) Engine.deleteSelectedNodes();
        };
      }
      if (Engine.getSelectedSegmentsForHandles().length > 0) return () => void Engine.deleteSelectedNodes();
      // A clean-up's line being edited: its points can go, but not the line.
      if (Engine.editedOutline()) return null;
      const grainline = Engine.getActiveOrSelectedGrainline();
      if (grainline) {
        return () => {
          Engine.pushHistory(t("Edit.historyGrain"));
          grainline.remove();
          Engine.setActiveGrainlineItem(null);
        };
      }
      // A line just finished, still showing its points.
      const shown = Engine.selectedPathForHandles;
      if (!shown || shown.isDestroyed || !shown.parent || shown.name === "fabricBoundary" || shown.data?.isHelper) break;
      return () => {
        Engine.pushHistory();
        shown.remove();
        Engine.clearPathHandles();
      };
    }
  }
  return selectedItems().length > 0 ? () => Engine.deleteSelected() : null;
}

export function canDeleteForTool(): boolean {
  return deletion() !== null;
}

/** Deletes what Delete would (see above). Returns false when there was nothing to delete. */
export function deleteForTool(onUndoRedraw?: () => void): boolean {
  const run = deletion(onUndoRedraw);
  if (!run) return false;
  run();
  Engine.saveSettings();
  return true;
}
