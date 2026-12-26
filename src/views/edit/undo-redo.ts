import { renderButton } from "@/components/button";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import * as Engine from "@/views/edit/engine";
import { canRedoCleanUp, isCleaningUp } from "./clean-up-panel";

/** Whether there's anything to undo or redo: while cleaning up outlines, that's what's been done there (Undo closes it when there's nothing left). */
export const canUndo = () => isCleaningUp() || Engine.canUndo();
export const canRedo = () => (isCleaningUp() ? canRedoCleanUp() : Engine.canRedo());

/**
 * Undo, Redo and Save, in the drawer's header and beside the button that opens the drawer, so
 * they're in view whether the drawer's open or not.
 */
export function undoRedoButtons(undo: () => void, redo: () => void): HTMLElement[] {
  const button = (name: "undo" | "redo", canDo: boolean, run: () => void) => {
    const label = t(name === "undo" ? "Common.undo" : "Common.redo");
    return renderButton({
      variant: "ghost",
      iconOnly: true,
      className: `btn-edit-${name}`,
      icon: name,
      title: withShortcut(label, name),
      label,
      disabled: !canDo,
      onclick: (e: Event) => {
        e.stopPropagation();
        const enabled = name === "undo" ? canUndo() : canRedo();
        if (enabled) run();
      },
    });
  };
  return [button("undo", canUndo(), undo), button("redo", canRedo(), redo)];
}

/** Save button, with a dot when there are changes that aren't in a file. */
export function saveButton(save: () => void, dirty: boolean): HTMLElement {
  const label = t("Common.save");
  return renderButton({
    variant: "ghost",
    iconOnly: true,
    className: `btn-edit-save ${dirty ? "is-dirty" : ""}`.trim(),
    icon: "save",
    title: withShortcut(label, "save"),
    label,
    onclick: (e: Event) => {
      e.stopPropagation();
      save();
    },
  });
}
