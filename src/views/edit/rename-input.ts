import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";

/** A text box that renames a piece when it's left or Enter is pressed (Escape keeps the name). */
export function renameInput(layer: paper.Layer, value: string, actions: { refresh: () => void; refreshCanvas: () => void }, className: string, onRenamed?: (was: string) => void): HTMLInputElement {
  const input = el("input", { type: "text", class: className, value, "aria-label": t("Edit.rename") }) as HTMLInputElement;
  let done = false;
  const commit = (keep: boolean) => {
    if (done) return;
    done = true;
    // (A name that's only a number: paper.js won't take it.)
    const next = Engine.paperSafeName(input.value.trim());
    if (keep && next && next !== layer.name) {
      Engine.pushHistory(t("Edit.historyRename"));
      const was = layer.name;
      Engine.renamePiece(layer, input.value);
      onRenamed?.(was);
      Engine.saveSettings();
      actions.refreshCanvas();
    }
    actions.refresh();
  };
  input.onblur = () => commit(true);
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") commit(true);
    else if (e.key === "Escape") commit(false);
  };
  return input;
}
