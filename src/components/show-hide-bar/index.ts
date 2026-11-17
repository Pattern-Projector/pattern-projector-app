import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderSegmentedControl } from "@/components/segmented-control";
import { withShortcut } from "@/lib/shortcuts";
import "./index.css";
import { renderSelectionChip } from "@/components/selection-chip";
import { icon } from "@/lib/icons";

export type ShowHideMode = "path" | "style";

export interface ShowHideBarCallbacks {
  getMode: () => ShowHideMode;
  onModeChange: (mode: ShowHideMode) => void;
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
  hasLayers?: () => boolean;
  onSelectLayers?: () => void;
  getMergeConnected?: () => boolean;
  onToggleMergeConnected?: () => void;
}

/**
 * The rail button that opens the show/hide toolbar. The project and import views share it so it
 * looks the same in both.
 */
export function renderShowButton(options: { active: boolean; onClick: () => void; className?: string }): HTMLElement {
  return el("button", {
    class: `btn-ghost btn-appearance has-popover ${options.className ?? ""} ${options.active ? "active" : ""}`,
    title: withShortcut(t("Common.show"), "show"),
    "data-label": t("Common.show"),
    "aria-pressed": String(options.active),
    onclick: options.onClick,
  }, [icon("visibility")]);
}

export function createShowHideBar(callbacks: ShowHideBarCallbacks) {
  const container = el("div", { class: "show-hide-bar" });

  function render() {
    container.innerHTML = "";

    const mode = callbacks.getMode();
    const selectedCount = callbacks.getSelectedCount();
    const hiddenCount = callbacks.getHiddenCount();
    const hasSelection = selectedCount > 0;

    // 1. Layers button (if document has native PDF layers)
    if (callbacks.hasLayers && callbacks.hasLayers() && callbacks.onSelectLayers) {
      const layersBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn btn-layers",
        title: t("Core.layers"),
        onclick: () => callbacks.onSelectLayers?.(),
      }, [
        icon("layers"),
        el("span", { class: "btn-text-label" }, [t("Core.layers")]),
      ]);
      container.appendChild(layersBtn);
      container.appendChild(el("div", { class: "show-hide-divider" }));
    }

    // 2. Mode Selector (Path vs Style)
    const modeControl = renderSegmentedControl<ShowHideMode>({
      options: [
        {
          value: "style",
          icon: "select_styles",
          label: t("ShowHide.style"),
          title: withShortcut(t("ShowHide.style"), "styles"),
        },
        {
          value: "path",
          icon: "select_paths",
          label: t("ShowHide.path"),
          title: withShortcut(t("ShowHide.path"), "paths"),
        },
      ],
      value: mode,
      onChange: (newMode) => callbacks.onModeChange(newMode),
      ariaLabel: t("ShowHide.selectionMode"),
      className: "show-hide-mode-control",
    });
    container.appendChild(modeControl);

    if (mode === "path" && callbacks.onToggleMergeConnected) {
      const mergeConnected = callbacks.getMergeConnected ? callbacks.getMergeConnected() : true;
      container.appendChild(
        el("button", {
          type: "button",
          class: `btn-ghost show-hide-btn btn-link-pages ${mergeConnected ? "active" : ""}`,
          title: t("Import.linkPagesTitle"),
          "aria-pressed": String(mergeConnected),
          onclick: () => callbacks.onToggleMergeConnected?.(),
        }, [
          icon(mergeConnected ? "link" : "link_off"),
          el("span", { class: "btn-text-label" }, [
            mergeConnected ? t("Import.linkPagesOn") : t("Import.linkPagesOff"),
          ]),
        ]),
      );
    }

    // 3. Selection Filter Chip or Idle Hint
    if (hasSelection) {
      const chip = renderSelectionChip(selectedCount, callbacks.onClear);
      container.appendChild(chip);

      // 4. Action Buttons (Hide & Show Only)
      const hideBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn btn-hide",
        title: t("Common.hide"),
        onclick: () => callbacks.onHide(),
      }, [
        icon("visibility_off"),
        el("span", { class: "btn-text-label" }, [t("Common.hide")]),
      ]);

      const showOnlyBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn show-hide-btn-primary btn-show-only",
        title: t("Common.showOnly"),
        onclick: () => callbacks.onShowOnly(),
      }, [
        icon("visibility"),
        el("span", { class: "btn-text-label" }, [t("Common.showOnly")]),
      ]);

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

    // 5. Global Actions (Undo & Show All)
    const globalGroup = el("div", { class: "show-hide-global-actions" });

    if (callbacks.onUndo) {
      const canUndo = callbacks.canUndo ? callbacks.canUndo() : false;
      const undoBtn = el("button", {
        type: "button",
        class: `btn-ghost icon-only btn-undo ${canUndo ? "" : "disabled"}`,
        disabled: !canUndo,
        title: t("Common.undo"),
        onclick: () => callbacks.onUndo?.(),
      }, [icon("undo")]);
      globalGroup.appendChild(undoBtn);
    }

    if (callbacks.onRedo) {
      const canRedo = callbacks.canRedo ? callbacks.canRedo() : false;
      const redoBtn = el("button", {
        type: "button",
        class: `btn-ghost icon-only btn-redo ${canRedo ? "" : "disabled"}`,
        disabled: !canRedo,
        title: t("Common.redo"),
        onclick: () => callbacks.onRedo?.(),
      }, [icon("redo")]);
      globalGroup.appendChild(redoBtn);
    }

    const hasHidden = hiddenCount > 0;
    const showAllBtn = el("button", {
      type: "button",
      class: `btn-ghost show-hide-btn btn-show-all ${hasHidden ? "" : "disabled"}`,
      disabled: !hasHidden,
      title: t("Common.showAll"),
      onclick: () => callbacks.onShowAll(),
    }, [
      icon("visibility"),
      el("span", { class: "btn-text-label" }, [t("Common.showAll")]),
      ...(hasHidden ? [el("span", { class: "show-hide-badge" }, [`${hiddenCount}`])] : []),
    ]);
    globalGroup.appendChild(showAllBtn);

    container.appendChild(globalGroup);
  }

  render();
  return { container, update: render };
}
