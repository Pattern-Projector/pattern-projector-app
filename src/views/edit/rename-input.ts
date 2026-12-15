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

/**
 * Keeps a field being typed in on screen: once the on-screen keyboard is up (the drawer moves up
 * above it), the field is scrolled into the part of the drawer you can see.
 */
function keepInView(field: HTMLElement) {
  const vv = window.visualViewport;
  const show = () => {
    if (field.isConnected) field.scrollIntoView?.({ block: "nearest" });
  };
  show();
  if (!vv) return;
  const onResize = () => window.setTimeout(show, 50);
  vv.addEventListener("resize", onResize);
  field.addEventListener("blur", () => vv.removeEventListener("resize", onResize), { once: true });
}

/**
 * Renames from a row's name: a double-click, or a press held on a touch screen.
 */
export function attachNameRenameTriggers(
  nameEl: HTMLElement,
  onRename: () => void,
  opts: { onDblClick?: () => void; onHeldChange?: (held: boolean) => void } = {},
): void {
  nameEl.ondblclick = (e) => {
    e.stopPropagation();
    opts.onDblClick?.();
    onRename();
  };
  let holdTimer: number | null = null;
  let holdStart = { x: 0, y: 0 };
  const clearHold = () => {
    if (holdTimer !== null) window.clearTimeout(holdTimer);
    holdTimer = null;
  };
  nameEl.onpointerdown = (e) => {
    if (e.pointerType !== "mouse") {
      opts.onHeldChange?.(false);
      holdStart = { x: e.clientX, y: e.clientY };
      clearHold();
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        opts.onHeldChange?.(true);
        onRename();
      }, 500);
    }
  };
  nameEl.onpointermove = (e) => {
    if (holdTimer !== null && Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > 10) clearHold();
  };
  nameEl.onpointerup = nameEl.onpointercancel = nameEl.onpointerleave = clearHold;
}

/** Puts a rename box where a row's name was, with its text selected to type over. */
export function startRename(nameEl: HTMLElement, input: HTMLInputElement): void {
  input.onclick = (e) => e.stopPropagation();
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  keepInView(input);
}

/** A text box that renames a size when it's left or Enter is pressed (Escape keeps the name). */
export function sizeRenameInput(value: string, actions: RenameActions, rename: (name: string) => void): HTMLInputElement {
  return inlineRenameInput(value, actions, "edit-piece-rename", (raw) => {
    const name = raw.trim();
    if (!name || name === value) return false;
    Engine.pushHistory(t("Edit.historyRenameSize"));
    rename(name);
    return true;
  });
}
