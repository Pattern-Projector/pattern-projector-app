import { el } from "@/lib/dom";
import { blockOpeningMenu } from "@/lib/gestures";
import { t } from "@/lib/i18n";
import type { Fabric } from "@/lib/cutting";
import * as Engine from "@/views/edit/engine";

interface RenameActions {
  refresh: () => void;
  refreshCanvas: () => void;
}

/** The name each rename box stands in for, to put back. */
const namesUnder = new WeakMap<HTMLInputElement, HTMLElement>();

/** How soon after a press a field losing the keyboard is put down to that press. */
const PRESS_MS = 1000;

/**
 * Runs `after` once the press that's under way has done what it does, its click included: drawing a list
 * again before then takes the button away from under the finger, and the press does nothing.
 */
function afterPress(after: () => void): void {
  const events = ["pointerup", "pointercancel", "mouseup"];
  const done = () => {
    for (const name of events) window.removeEventListener(name, done, true);
    window.clearTimeout(fallback);
    window.setTimeout(after, 0);
  };
  const fallback = window.setTimeout(done, PRESS_MS);
  for (const name of events) window.addEventListener(name, done, true);
}

function inlineRenameInput(value: string, actions: RenameActions, className: string, onCommit: (raw: string) => boolean): HTMLInputElement {
  const input = el("input", { type: "text", class: className, value, "aria-label": t("Edit.rename") }) as HTMLInputElement;
  blockOpeningMenu(input);
  let done = false;
  // When something outside the row was last pressed.
  let pressedAt = -Infinity;
  const notePress = (e: Event) => {
    const row = input.closest("[role=button]") ?? input;
    pressedAt = row.contains(e.target as Node) ? -Infinity : performance.now();
  };
  window.addEventListener("pointerdown", notePress, true);
  const commit = (keep: boolean) => {
    if (done) return;
    done = true;
    window.removeEventListener("pointerdown", notePress, true);
    const nameEl = namesUnder.get(input);
    if (!keep || !onCommit(input.value)) {
      // Nothing's changed, so the list stays as it is, and whatever was pressed to leave the field still works.
      if (nameEl) input.replaceWith(nameEl);
      else actions.refresh();
      return;
    }
    Engine.saveSettings();
    Engine.commitHistory();
    actions.refreshCanvas();
    if (!nameEl || performance.now() - pressedAt > PRESS_MS) {
      actions.refresh();
      return;
    }
    nameEl.textContent = input.value.trim();
    input.replaceWith(nameEl);
    // Unless what was pressed has drawn the list again itself.
    afterPress(() => nameEl.isConnected && actions.refresh());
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
    Engine.pushHistory();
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
    Engine.pushHistory();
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
  namesUnder.set(input, nameEl);
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  keepInView(input);
}
