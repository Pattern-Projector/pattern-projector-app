import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";

/** How far (px) above the notch's ring the buttons sit. */
const GAP = 10;

/**
 * Notch tool: small − and + buttons by the picked notch (the one just dropped, or one pressed on),
 * for fewer or more notches there. Going below one takes the notch away. Each press is one step in
 * the history. They go when no notch is picked or the tool changes.
 */
export function createNotchCount(deps: {
  workspace: HTMLElement;
  renderDrawings: () => void;
  refreshUI?: () => void;
}) {
  const count = el("span", { class: "edit-notch-count-value", "aria-live": "polite" });

  const change = (delta: number) => {
    const notch = pickedNotch();
    if (!notch) return;
    const now = Engine.notchCount(notch);
    if (now + delta < 1) {
      Engine.pushHistory(t("Edit.historyDeleteNotch"));
      notch.remove();
      Engine.setActiveNotch(null);
      deps.renderDrawings();
      deps.refreshUI?.();
      return;
    }
    const next = Engine.clampNotchCount(now + delta);
    if (next === now) return;
    Engine.pushHistory(t("Edit.historyNotchCount"));
    Engine.setNotchCount(notch, next);
    // The next notch gets as many.
    Engine.settings.notchType = next;
    Engine.saveSettings();
    deps.renderDrawings();
    deps.refreshUI?.();
  };

  const button = (delta: number) =>
    renderButton({
      variant: "ghost",
      iconOnly: true,
      className: `edit-notch-count-${delta < 0 ? "fewer" : "more"}`,
      icon: delta < 0 ? "remove" : "add",
      ariaLabel: delta < 0 ? t("Common.remove") : t("Common.add"),
      onclick: () => change(delta),
    });

  const fewer = button(-1) as HTMLButtonElement;
  const more = button(1) as HTMLButtonElement;
  const box = el("div", { class: "edit-notch-count", role: "group", "aria-label": t("Edit.notchCount") }, [fewer, count, more]);
  // Presses are for the buttons, not the pattern under them.
  box.addEventListener("pointerdown", (e) => e.stopPropagation());
  box.addEventListener("pointerup", (e) => e.stopPropagation());

  /** The notch the buttons are for, while the notch tool is on. */
  function pickedNotch(): paper.Item | null {
    if (Engine.settings.activeTool !== "notch") return null;
    const notch = Engine.getActiveNotch();
    return notch?.parent ? notch : null;
  }

  /** Shows the buttons above the picked notch, as the view is now, or hides them. */
  const sync = () => {
    const notch = pickedNotch();
    if (!notch || !Engine.paperScope) {
      box.remove();
      return;
    }
    const n = Engine.notchCount(notch);
    count.textContent = String(n);
    // On one mark, the minus takes the notch away.
    fewer.setAttribute("aria-label", n <= 1 ? t("Common.delete") : t("Common.remove"));
    more.disabled = n >= Engine.MAX_NOTCH_COUNT;
    if (!box.isConnected) deps.workspace.appendChild(box);
    const view = Engine.paperScope.view;
    const centre = view.projectToView(notch.bounds.center);
    // Above the ring round the notch (see updateNotchRing).
    const ringRadius = (Math.max(notch.bounds.width, notch.bounds.height) / 2) * (view.zoom || 1) + 6;
    box.style.left = `${centre.x}px`;
    box.style.top = `${centre.y - ringRadius - GAP}px`;
  };

  return {
    sync,
    destroy: () => box.remove(),
  };
}

export type NotchCount = ReturnType<typeof createNotchCount>;
