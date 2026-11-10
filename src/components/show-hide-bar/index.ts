import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderSegmentedControl } from "@/components/segmented-control";
import { renderStepper } from "@/components/stepper";
import { withShortcut } from "@/lib/shortcuts";
import "./index.css";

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
  getLineWeight?: () => number;
  onLineWeightChange?: (val: number) => void;
  hasLayers?: () => boolean;
  onSelectLayers?: () => void;
}

/**
 * The rail button that opens the show/hide toolbar. The project and import views share it so it
 * looks the same in both.
 */
export function renderShowButton(options: { active: boolean; onClick: () => void; className?: string }): HTMLElement {
  return el("button", {
    class: `btn-ghost btn-appearance ${options.className ?? ""} ${options.active ? "active" : ""}`,
    title: withShortcut(t("Core.show"), "show"),
    "data-label": t("Core.show"),
    "aria-pressed": String(options.active),
    onclick: options.onClick,
  }, [el("span", { class: "material-symbols-rounded" }, ["visibility"])]);
}

export function createShowHideBar(callbacks: ShowHideBarCallbacks) {
  const container = el("div", { class: "show-hide-bar" });

  function render() {
    container.innerHTML = "";

    const mode = callbacks.getMode();
    const selectedCount = callbacks.getSelectedCount();
    const hiddenCount = callbacks.getHiddenCount();
    const hasSelection = selectedCount > 0;

    // 1. Line weight stepper (if supported)
    if (callbacks.getLineWeight && callbacks.onLineWeightChange) {
      const lineWeightVal = callbacks.getLineWeight();
      const lineWeightPrefix = el("span", { class: "material-symbols-rounded" }, ["line_weight"]);
      const lineWeightStepper = renderStepper(
        lineWeightVal,
        1,
        10,
        (val) => callbacks.onLineWeightChange?.(val),
        1,
        false,
        undefined,
        { prefix: lineWeightPrefix, title: t("Header.lineWeight") }
      );
      const lineWeightGroup = el("div", { class: "line-weight-group" }, [lineWeightStepper]);
      container.appendChild(lineWeightGroup);
      container.appendChild(el("div", { class: "show-hide-divider" }));
    }

    // 2. Layers button (if document has native PDF layers)
    if (callbacks.hasLayers && callbacks.hasLayers() && callbacks.onSelectLayers) {
      const layersBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn btn-layers",
        title: t("ShowHide.switchToLayers"),
        onclick: () => callbacks.onSelectLayers?.(),
      }, [
        el("span", { class: "material-symbols-rounded" }, ["layers"]),
        el("span", { class: "btn-text-label" }, [t("Core.layers")]),
      ]);
      container.appendChild(layersBtn);
      container.appendChild(el("div", { class: "show-hide-divider" }));
    }

    // 3. Mode Selector (Path vs Style)
    const modeControl = renderSegmentedControl<ShowHideMode>({
      options: [
        {
          value: "path",
          icon: "horizontal_rule",
          label: t("ShowHide.path"),
          title: withShortcut(t("ShowHide.path"), "paths"),
        },
        {
          value: "style",
          icon: "format_align_justify",
          label: t("ShowHide.style"),
          title: withShortcut(t("ShowHide.style"), "styles"),
        },
      ],
      value: mode,
      onChange: (newMode) => callbacks.onModeChange(newMode),
      ariaLabel: t("ShowHide.selectionMode"),
      className: "show-hide-mode-control",
    });
    container.appendChild(modeControl);

    // 4. Selection Filter Chip or Idle Hint
    if (hasSelection) {
      const chip = el("button", {
        type: "button",
        class: "selection-filter-chip",
        title: t("LayerMenu.clearSelection"),
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          callbacks.onClear();
        },
      }, [
        // The whole phrase, so each language keeps its own word order; narrow screens show
        // just the number instead.
        el("span", { class: "chip-label" }, [
          el("span", { class: "chip-text" }, [tCount("ShowHide.selectedChip", selectedCount)]),
          el("span", { class: "chip-count" }, [`${selectedCount}`]),
        ]),
        el("span", { class: "material-symbols-rounded chip-dismiss-icon" }, ["close"]),
      ]);
      container.appendChild(chip);

      // 5. Action Buttons (Hide & Show Only)
      const hideBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn btn-hide",
        title: t("ShowHide.hideSelected"),
        onclick: () => callbacks.onHide(),
      }, [
        el("span", { class: "material-symbols-rounded" }, ["visibility_off"]),
        el("span", { class: "btn-text-label" }, [t("LayerMenu.hide")]),
      ]);

      const showOnlyBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn show-hide-btn-primary btn-show-only",
        title: t("ShowHide.showOnlyTitle"),
        onclick: () => callbacks.onShowOnly(),
      }, [
        el("span", { class: "material-symbols-rounded" }, ["visibility"]),
        el("span", { class: "btn-text-label" }, [t("LayerMenu.keep")]),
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
        title: t("ShowHide.undo"),
        onclick: () => callbacks.onUndo?.(),
      }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]);
      globalGroup.appendChild(undoBtn);
    }

    if (callbacks.onRedo) {
      const canRedo = callbacks.canRedo ? callbacks.canRedo() : false;
      const redoBtn = el("button", {
        type: "button",
        class: `btn-ghost icon-only btn-redo ${canRedo ? "" : "disabled"}`,
        disabled: !canRedo,
        title: t("ShowHide.redo"),
        onclick: () => callbacks.onRedo?.(),
      }, [el("span", { class: "material-symbols-rounded" }, ["redo"])]);
      globalGroup.appendChild(redoBtn);
    }

    const hasHidden = hiddenCount > 0;
    const showAllBtn = el("button", {
      type: "button",
      class: `btn-ghost show-hide-btn btn-show-all ${hasHidden ? "" : "disabled"}`,
      disabled: !hasHidden,
      title: hasHidden ? t("ShowHide.showAllHidden").replace("{n}", String(hiddenCount)) : t("ShowHide.showAllNone"),
      onclick: () => callbacks.onShowAll(),
    }, [
      el("span", { class: "material-symbols-rounded" }, ["visibility"]),
      el("span", { class: "btn-text-label" }, [t("LayerMenu.showAll")]),
      ...(hasHidden ? [el("span", { class: "show-hide-badge" }, [`${hiddenCount}`])] : []),
    ]);
    globalGroup.appendChild(showAllBtn);

    container.appendChild(globalGroup);
  }

  render();
  return { container, update: render };
}
