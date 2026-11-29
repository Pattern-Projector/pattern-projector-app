import { el } from "@/lib/dom";
import { blockOpeningMenu } from "@/lib/gestures";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";

/** The text being written on the pattern, and how to stop. */
let open: { text: paper.PointText; finish: () => void } | null = null;

/** Stops writing on the pattern, keeping what's written. */
export function finishTextEditing() {
  open?.finish();
}

/** Whether this text is being written now. */
export function isEditingText(text: paper.Item): boolean {
  return open?.text === text;
}

/**
 * Writing a text where it is on the pattern. A see-through box goes over it, the same size and
 * turn: you see the text itself change as you type, with the box's cursor and highlight on it.
 * Enter, Escape, or selecting somewhere else finishes it. All the typing is one step in the
 * history (for a new text, adding it and the typing are one step). Emptied, the text goes.
 *
 * With `onNext`, Enter or Tab finishes it and goes on (a traced piece's name, then its cut line).
 * With `commit`, the text shows what's typed but isn't changed by it: what's typed goes to
 * `commit` when it's finished (Escape drops it), which makes its own history step.
 */
export function editTextOnPattern(
  text: paper.PointText,
  workspace: HTMLElement,
  deps: { renderDrawings: () => void; updateTransform?: () => void; onDone: () => void },
  opts: { isNew?: boolean; onNext?: () => void; commit?: (typed: string) => void } = {},
) {
  finishTextEditing();
  if (!Engine.paperScope) return;
  const scope = Engine.paperScope;

  const input = el("input", {
    type: "text",
    class: "edit-text-on-pattern",
    value: text.content,
    "aria-label": t("Edit.textToAdd"),
    autocomplete: "off",
    autocapitalize: "sentences",
    spellcheck: false,
  }) as HTMLInputElement;

  blockOpeningMenu(input);

  /** Over the text, sized and turned like it, as the view is now. */
  const place = () => {
    if (!text.parent) return;
    const m = text.globalMatrix;
    const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
    const zoom = scope.view.zoom || 1;
    const fontSize = (Number(text.fontSize) || 72) * scale * zoom;
    // The middle of the text, on screen.
    const local = text.internalBounds.center;
    const middle = scope.view.projectToView(m.transform(local));
    const angle = Math.atan2(m.b, m.a) * (180 / Math.PI);
    // Never under 16px, scaled down instead: phones zoom the page into a box with smaller text.
    const boxFont = Math.max(16, fontSize);
    const k = fontSize / boxFont;
    input.style.fontSize = `${boxFont}px`;
    input.style.fontFamily = String(text.fontFamily || "sans-serif");
    input.style.fontWeight = String(text.fontWeight || "normal");
    input.style.height = `${boxFont * 1.25}px`;
    // Room for what's there, and a little more for what's typed next.
    input.style.width = `${Math.max((text.internalBounds.width * scale * zoom) / k, boxFont) + boxFont}px`;
    input.style.left = `${middle.x}px`;
    input.style.top = `${middle.y}px`;
    input.style.transform = `translate(-50%, -50%) rotate(${angle}deg) scale(${k})`;
  };

  const before = text.content;
  let changed = false;
  let dropped = false;
  input.addEventListener("input", () => {
    if (opts.commit) {
      changed = true;
      text.content = input.value;
      deps.renderDrawings();
      return;
    }
    if (!changed) {
      // A new text isn't in the history yet: it goes in with what's written, when it's finished.
      if (opts.isNew) Engine.setPendingHistoryLabel(t("Edit.historyAddText"));
      else Engine.pushHistory(t("Edit.historyText"));
    }
    changed = true;
    text.content = input.value;
    Engine.settings.currentText = input.value;
    if (text.data?.isPieceLabel && text.layer && input.value.trim()) {
      Engine.renamePiece(text.layer, input.value, { syncLabel: false });
    }
    Engine.updateLayoutSelectionBoxes();
    deps.renderDrawings();
  });
  // Keys are for the text, not the canvas's shortcuts (Delete, the tools' letters).
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (opts.onNext && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
      e.preventDefault();
      finish();
      opts.onNext();
    } else if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      dropped = e.key === "Escape";
      finish();
    }
  });
  // A press on the box is for the text, not the canvas under it.
  input.addEventListener("pointerdown", (e) => e.stopPropagation());
  // A press somewhere else (a button in the drawer, say) finishes it once that press is over: the
  // panels are drawn again when it's finished, which would take the button away before its click.
  let pressing = false;
  const onPress = () => (pressing = true);
  const onRelease = () => (pressing = false);
  document.addEventListener("pointerdown", onPress, true);
  window.addEventListener("pointerup", onRelease, true);
  window.addEventListener("pointercancel", onRelease, true);
  input.addEventListener("blur", () => {
    if (!pressing) return finish();
    const later = () => {
      window.removeEventListener("pointerup", later);
      window.removeEventListener("pointercancel", later);
      window.setTimeout(finish);
    };
    window.addEventListener("pointerup", later);
    window.addEventListener("pointercancel", later);
  });

  // Kept in step with the view as it's zoomed and moved.
  let frame = 0;
  const follow = () => {
    // Gone with the view: nothing to finish.
    if (!input.isConnected) {
      if (open?.text === text) open = null;
      return;
    }
    place();
    frame = requestAnimationFrame(follow);
  };

  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  const ensureVisible = () => {
    if (!vv || !text.parent || !input.isConnected) return;
    const wsRect = workspace.getBoundingClientRect();
    const m = text.globalMatrix;
    const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
    const zoom = scope.view.zoom || 1;
    const fontSize = (Number(text.fontSize) || 72) * scale * zoom;
    const middle = scope.view.projectToView(m.transform(text.internalBounds.center));
    const halfH = Math.max(16, fontSize) * 1.25 * 0.5;
    const screenBottom = wsRect.top + middle.y + halfH + 16;
    const visibleBottom = Math.min(wsRect.bottom, vv.offsetTop + vv.height);
    if (screenBottom > visibleBottom) {
      Engine.settings.panY -= screenBottom - visibleBottom;
      deps.updateTransform?.();
      place();
    }
  };
  const ensureVisibleSoon = window.setTimeout(ensureVisible, 50);
  vv?.addEventListener("resize", ensureVisible);
  vv?.addEventListener("scroll", ensureVisible);

  const finish = () => {
    if (open?.text !== text) return;
    open = null;
    document.removeEventListener("pointerdown", onPress, true);
    window.removeEventListener("pointerup", onRelease, true);
    window.removeEventListener("pointercancel", onRelease, true);
    window.clearTimeout(ensureVisibleSoon);
    vv?.removeEventListener("resize", ensureVisible);
    vv?.removeEventListener("scroll", ensureVisible);
    cancelAnimationFrame(frame);
    input.remove();
    if (opts.commit) {
      const typed = input.value;
      text.content = before;
      if (changed && !dropped && typed.trim() && typed !== before) opts.commit(typed);
    } else if (!text.content.trim() && text.parent) {
      if (!changed && !opts.isNew) Engine.pushHistory(t("Edit.historyText"));
      text.remove();
    }
    Engine.saveSettings();
    Engine.updateLayoutSelectionBoxes();
    deps.renderDrawings();
    deps.onDone();
  };

  open = { text, finish };
  workspace.appendChild(input);
  place();
  frame = requestAnimationFrame(follow);
  input.focus();
  input.select();
}
