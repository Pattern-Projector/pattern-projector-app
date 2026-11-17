import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import type { ProjectSettings } from "@/views/project/engine";
import { withShortcut } from "@/lib/shortcuts";
import { renderMirrorNote } from "@/components/mirror-note";
import { draftingLineHasCurves, getActiveMirror } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { icon, type IconName } from "@/lib/icons";

export interface DraftingToolbarActions {
  onSetMode?: (mode: "none" | "rectangle" | "line" | "text") => void;
  onAddRectangleAtCenter?: (w: string, h: string, unit: "in" | "cm") => void;
  onAddDraftingTextAtCenter?: (text: string) => void;
  onEditDraftingText?: () => void;
  onDeleteSelected: () => void;
  onStraightenSelected?: () => void;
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
  /** Saves the pattern with what's drawn on it. */
  onSave?: () => void;
}



export function renderDraftingToolbar(s: ProjectSettings, actions: DraftingToolbarActions): HTMLElement {
  const container = el("div", { class: "line-settings-toolbar", style: `display: ${s.showDraftingToolbar && !s.isCalibrating ? "flex" : "none"}` });
  // Redrawn on every change: keep where it was scrolled to, so pressing a button doesn't jump it back.
  attachScrollPersistence(container, "drafting-toolbar", "x");

  // Mirrored: anything drawn on the reflected side would be saved against the hidden pattern
  // underneath and land somewhere else once the mirror is off, so drafting waits. Say why, and
  // offer the way out, rather than greying the tool out or switching the mirror off unasked.
  if (getActiveMirror(s)) {
    container.append(renderMirrorNote(t("Project.draftingOffMirrored"), () => actions.onTurnOffMirror?.()));
    return container;
  }

  // The tools for what's selected (or the tool that's on).
  const iconBtn = (iconName: IconName, title: string, onclick: () => void, label?: string) =>
    el("button", { class: "btn-ghost", title, ...(label ? { "data-label": label } : {}), onclick }, [
      icon(iconName),
    ]);
  const delBtn = () => iconBtn("delete", withShortcut(t("Common.delete"), "delete"), () => actions.onDeleteSelected());

  const rect = s.selectedRectangleIndex >= 0 ? s.rectangles[s.selectedRectangleIndex] : undefined;
  // While the pen is drawing, its line counts as selected; the pen's controls come first.
  const penDrawing = s.draftingMode === "line" && s.penLineIndex >= 0;
  const selectedLine = !penDrawing && s.selectedDraftingLineIndex >= 0 ? s.draftingLines[s.selectedDraftingLineIndex] : undefined;

  if (rect) {
    container.append(delBtn());
  } else if (selectedLine) {
    // Its length and unit are edited beside the line (src/components/measure-inputs).
    const straightenBtn = iconBtn("horizontal_rule", t("Common.straighten"), () => actions.onStraightenSelected?.(), t("Common.straighten")) as HTMLButtonElement;
    straightenBtn.disabled = !draftingLineHasCurves(selectedLine);
    container.append(straightenBtn, delBtn());
  } else if (s.selectedDraftingTextIndex >= 0) {
    container.append(delBtn());
  } else if (s.draftingMode === "line") {
    // Pen: tap to add points; tapping the last point (or Done) finishes the line, and tapping the
    // first closes it. Undo and Done wait for the first point.
    const pen = s.penLineIndex >= 0 ? s.draftingLines[s.penLineIndex] : undefined;
    const none = (pen?.nodes.length ?? 0) === 0;
    const undoBtn = iconBtn("undo", t("Common.undo"), () => actions.onPenUndo?.(), t("Common.undo")) as HTMLButtonElement;
    const doneBtn = el("button", { class: "btn-primary", onclick: () => actions.onPenDone?.(false) }, [t("Common.done")]) as HTMLButtonElement;
    undoBtn.disabled = none;
    doneBtn.disabled = none;
    container.append(undoBtn, doneBtn);
  }

  // Save is always here, so the toolbar is there as soon as the pen's picked.
  if (actions.onSave) {
    container.append(iconBtn("save", withShortcut(t("Common.save"), "save"), () => actions.onSave?.(), t("Common.save")));
  }

  if (container.childElementCount === 0) container.style.display = "none";
  return container;
}
