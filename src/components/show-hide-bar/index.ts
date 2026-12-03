import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import "./index.css";
import { renderSelectionChip } from "@/components/selection-chip";
import { renderButton } from "@/components/button";
import { icon } from "@/lib/icons";

export interface ShowHideBarCallbacks {
  getSelectedCount: () => number;
  getHiddenCount: () => number;
  onShowOnly: () => void;
  onHide: () => void;
  onClear: () => void;
  onShowAll: () => void;
  canUndo?: () => boolean;
  onUndo?: () => void;
  canRedo?: () => boolean;
  onRedo?: () => void;
  /** Settings for what's selected, such as a text's size. Shown after Hide and Show only. */
  getSelectionDetails?: () => HTMLElement | null;
}

/**
 * The rail button that opens the show/hide toolbar. The project and import views share it so it
 * looks the same in both.
 */
export function renderShowButton(options: { active: boolean; onClick: () => void; className?: string; label?: string }): HTMLElement {
  const label = options.label ?? t("Common.show");
  return renderButton({
    variant: "ghost",
    className: ["btn-appearance has-popover", options.className ?? ""].filter(Boolean).join(" "),
    icon: "visibility",
    title: withShortcut(label, "show"),
    ariaLabel: label,
    label,
    active: options.active,
    onclick: options.onClick,
  });
}

/**
 * What the import view's Styles and Paths tabs do with the selection. It goes after the
 * Layers | Styles | Paths control (see appearance-tabs).
 */
export function createShowHideBar(callbacks: ShowHideBarCallbacks) {
  const container = el("div", { class: "show-hide-bar" });

  function render() {
    container.innerHTML = "";

    const selectedCount = callbacks.getSelectedCount();
    const hiddenCount = callbacks.getHiddenCount();
    const hasSelection = selectedCount > 0;

    // Selection Filter Chip or Idle Hint
    if (hasSelection) {
      const chip = renderSelectionChip(selectedCount, callbacks.onClear);
      container.appendChild(chip);

      // Action Buttons (Hide & Show Only)
      const hideBtn = renderButton({
        variant: "ghost",
        className: "show-hide-btn btn-hide",
        icon: "visibility_off",
        text: t("Common.hide"),
        onclick: () => callbacks.onHide(),
      });

      const showOnlyBtn = renderButton({
        variant: "primary",
        className: "show-hide-btn btn-show-only",
        icon: "visibility",
        text: t("Common.showOnly"),
        onclick: () => callbacks.onShowOnly(),
      });

      const actionGroup = el("div", { class: "show-hide-actions" }, [hideBtn, showOnlyBtn]);
      container.appendChild(actionGroup);

      const details = callbacks.getSelectionDetails?.();
      if (details) container.appendChild(details);
    } else {
      const idleHint = el("span", { class: "show-hide-idle-hint" }, [
        t("ShowHide.selectOnPattern"),
      ]);
      container.appendChild(idleHint);
    }

    container.appendChild(el("div", { class: "show-hide-divider" }));

    // Global Actions (Undo & Show All)
    const globalGroup = el("div", { class: "show-hide-global-actions" });

    if (callbacks.onUndo) {
      const canUndo = callbacks.canUndo ? callbacks.canUndo() : false;
      const undoBtn = renderButton({
        variant: "ghost",
        iconOnly: true,
        className: `btn-undo ${canUndo ? "" : "disabled"}`.trim(),
        icon: "undo",
        disabled: !canUndo,
        title: t("Common.undo"),
        onclick: () => callbacks.onUndo?.(),
      });
      globalGroup.appendChild(undoBtn);
    }

    if (callbacks.onRedo) {
      const canRedo = callbacks.canRedo ? callbacks.canRedo() : false;
      const redoBtn = renderButton({
        variant: "ghost",
        iconOnly: true,
        className: `btn-redo ${canRedo ? "" : "disabled"}`.trim(),
        icon: "redo",
        disabled: !canRedo,
        title: t("Common.redo"),
        onclick: () => callbacks.onRedo?.(),
      });
      globalGroup.appendChild(redoBtn);
    }

    const hasHidden = hiddenCount > 0;
    const showAllBtn = renderButton({
      variant: "ghost",
      className: `show-hide-btn btn-show-all ${hasHidden ? "" : "disabled"}`.trim(),
      icon: "visibility",
      text: t("Common.showAll"),
      disabled: !hasHidden,
      onclick: () => callbacks.onShowAll(),
    });
    if (hasHidden) {
      showAllBtn.appendChild(el("span", { class: "show-hide-badge" }, [`${hiddenCount}`]));
    }
    globalGroup.appendChild(showAllBtn);

    container.appendChild(globalGroup);
  }

  render();
  return { container, update: render };
}
