import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { withShortcut } from "@/lib/shortcuts";
import * as Engine from "@/views/edit/engine";

/**
 * Undo, Redo and Save, in the drawer's header and beside the button that opens the drawer, so
 * they're in view whether the drawer's open or not.
 */
export function undoRedoButtons(undo: () => void, redo: () => void): HTMLElement[] {
  const button = (name: "undo" | "redo", canDo: boolean, run: () => void) => {
    const label = t(name === "undo" ? "Common.undo" : "Common.redo");
    return el("button", {
      type: "button",
      class: `btn-ghost icon-only btn-edit-${name}`,
      title: withShortcut(label, name),
      "data-label": label,
      disabled: !canDo,
      onclick: (e: Event) => {
        e.stopPropagation();
        const enabled = name === "undo" ? Engine.canUndo() : Engine.canRedo();
        if (enabled) run();
      },
    }, [icon(name)]);
  };
  return [button("undo", Engine.canUndo(), undo), button("redo", Engine.canRedo(), redo)];
}

/** Save button, with a dot when there are changes that aren't in a file. */
export function saveButton(save: () => void, dirty: boolean): HTMLElement {
  const label = t("Common.save");
  return el("button", {
    type: "button",
    class: `btn-ghost icon-only btn-edit-save ${dirty ? "is-dirty" : ""}`.trim(),
    title: withShortcut(label, "save"),
    "data-label": label,
    onclick: (e: Event) => {
      e.stopPropagation();
      save();
    },
  }, [icon("save")]);
}
