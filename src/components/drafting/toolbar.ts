import { el } from "@/lib/dom";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import type { ProjectSettings } from "@/views/project/engine";
import { withShortcut } from "@/lib/shortcuts";
import { renderMirrorNote } from "@/components/mirror-note";
import { getActiveMirror } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";

export interface DraftingToolbarActions {
  onSetMode?: (mode: "none" | "rectangle" | "line" | "text") => void;
  onAddRectangleAtCenter?: (w: string, h: string, unit: "in" | "cm") => void;
  onAddDraftingTextAtCenter?: (text: string) => void;
  onEditDraftingText?: () => void;
  onDeleteSelected: () => void;
  onDuplicateSelected?: () => void;
  /** The selected rectangle's size, in its unit ("" leaves that side as it is). */
  onUpdateRectangleDimensions?: (w: string, h: string) => void;
  onUpdateRectangleUnit?: (unit: "in" | "cm") => void;
  /** The unit of the selected drafted line's length (edited beside the line). */
  onUpdateDraftingLineUnit?: (unit: "in" | "cm") => void;
  onTurnOffMirror?: () => void;
  /** Pen: finish the line, or take back its last point. */
  onPenDone?: (close?: boolean) => void;
  onPenUndo?: () => void;
}

type Unit = "in" | "cm";

/** Preserved for compatibility if referenced externally. */
export function getNextRectangle(_s?: Pick<ProjectSettings, "unit">): { w: number; h: number; unit: Unit } {
  return { w: 4, h: 4, unit: (state.unit as Unit) || "in" };
}

export function renderDraftingToolbar(s: ProjectSettings, actions: DraftingToolbarActions): HTMLElement {
  const container = el("div", { class: "line-settings-toolbar", style: `display: ${s.showDraftingToolbar && !s.isCalibrating ? "flex" : "none"}` });
  // Redrawn on every change: keep where it was scrolled to, so pressing a button doesn't jump it back.
  attachScrollPersistence(container, "drafting-toolbar", "x");

  // Mirrored: anything drawn on the reflected side would be saved against the hidden pattern
  // underneath and land somewhere else once the mirror is off, so drafting waits. Say why, and
  // offer the way out, rather than greying the tool out or switching the mirror off unasked.
  if (getActiveMirror(s)) {
    container.append(renderMirrorNote("Drafting is off while the pattern is mirrored", () => actions.onTurnOffMirror?.()));
    makeFloatingDraggable(container, { id: "project-toolbar", orientation: "horizontal" });
    return container;
  }

  // The tools for what's selected (or the tool that's on), then a hint about what to do on the
  // pattern, after all of them.
  let hint: string | null = null;

  const iconBtn = (icon: string, title: string, onclick: () => void, label?: string) =>
    el("button", { class: "btn-ghost", title, ...(label ? { "data-label": label } : {}), onclick }, [
      el("span", { class: "material-symbols-rounded" }, [icon]),
    ]);
  const delBtn = () => iconBtn("delete", withShortcut(t("Core.delete") || "Delete", "delete"), () => actions.onDeleteSelected());

  const rect = s.selectedRectangleIndex >= 0 ? s.rectangles[s.selectedRectangleIndex] : undefined;
  // While the pen is drawing, its line counts as selected; the pen's controls come first.
  const penDrawing = s.draftingMode === "line" && s.penLineIndex >= 0;
  const selectedLine = !penDrawing && s.selectedDraftingLineIndex >= 0 ? s.draftingLines[s.selectedDraftingLineIndex] : undefined;

  if (rect) {
    container.append(delBtn());
  } else if (selectedLine) {
    // Its length and unit are edited beside the line (src/components/measure-inputs).
    container.append(delBtn());
    hint = "Pull a side to curve it. Double-tap a side to straighten it.";
  } else if (s.selectedDraftingTextIndex >= 0) {
    container.append(delBtn());
  } else if (s.draftingMode === "line") {
    // Pen: tap to add points; the toolbar finishes the line (tapping the first point closes it).
    const pen = s.penLineIndex >= 0 ? s.draftingLines[s.penLineIndex] : undefined;
    const count = pen?.nodes.length ?? 0;
    if (count === 0) {
      hint = "Tap to drop points. Curve the sides after.";
    } else {
      container.append(
        iconBtn("undo", "Undo point", () => actions.onPenUndo?.(), "Undo point"),
        el("button", { class: "btn-primary", onclick: () => actions.onPenDone?.(false) }, ["Done"]),
      );
      hint = count < 3 ? "Tap to drop points." : "Tap to drop points, or tap the first one to close.";
    }
  }

  if (hint) container.append(el("span", { class: "drafting-hint" }, [hint]));
  makeFloatingDraggable(container, { id: "project-toolbar", orientation: "horizontal" });
  return container;
}
