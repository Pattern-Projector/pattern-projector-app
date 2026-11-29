import { el } from "@/lib/dom";
import { blockOpeningMenu } from "@/lib/gestures";
import { t } from "@/lib/i18n";
import type { Fabric } from "@/lib/cutting";
import * as Engine from "@/views/edit/engine";

interface RenameActions {
  refresh: () => void;
  refreshCanvas: () => void;
}

function inlineRenameInput(value: string, actions: RenameActions, className: string, onCommit: (raw: string) => boolean): HTMLInputElement {
  const input = el("input", { type: "text", class: className, value, "aria-label": t("Edit.rename") }) as HTMLInputElement;
  blockOpeningMenu(input);
  let done = false;
  const commit = (keep: boolean) => {
    if (done) return;
    done = true;
    if (keep && onCommit(input.value)) {
      Engine.saveSettings();
      Engine.commitHistory();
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

/** A text box that renames a piece when it's left or Enter is pressed (Escape keeps the name). */
export function renameInput(layer: paper.Layer, value: string, actions: RenameActions, className: string, onRenamed?: (was: string) => void): HTMLInputElement {
  return inlineRenameInput(value, actions, className, (raw) => {
    // (A name that's only a number: paper.js won't take it.)
    const next = Engine.paperSafeName(raw.trim());
    if (!next || next === layer.name) return false;
    Engine.pushHistory(t("Edit.historyRename"));
    const was = layer.name;
    Engine.renamePiece(layer, raw);
    onRenamed?.(was);
    return true;
  });
}

/** A text box that renames a fabric when it's left or Enter is pressed (Escape keeps the name). */
export function fabricRenameInput(fabric: Fabric, value: string, actions: RenameActions, className: string): HTMLInputElement {
  return inlineRenameInput(value, actions, className, (raw) => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === Engine.fabricName(fabric.id)) return false;
    Engine.pushHistory(t("Edit.historyRenameFabric"));
    Engine.renameFabric(fabric, trimmed);
    return true;
  });
}
