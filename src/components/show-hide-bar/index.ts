import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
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
  getLineWeight?: () => number;
  onLineWeightChange?: (val: number) => void;
  hasLayers?: () => boolean;
  onSelectLayers?: () => void;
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
        { prefix: lineWeightPrefix, title: t("Header.lineWeight") || "Line Width" }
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
        title: "Switch to PDF Layers",
        onclick: () => callbacks.onSelectLayers?.(),
      }, [
        el("span", { class: "material-symbols-rounded" }, ["layers"]),
        el("span", { class: "btn-text-label" }, ["Layers"]),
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
          label: "Path",
          title: withShortcut("Path", "paths"),
        },
        {
          value: "style",
          icon: "format_align_justify",
          label: "Style",
          title: withShortcut("Style", "styles"),
        },
      ],
      value: mode,
      onChange: (newMode) => callbacks.onModeChange(newMode),
      ariaLabel: "Selection mode",
      className: "show-hide-mode-control",
    });
    container.appendChild(modeControl);

    // 4. Selection Filter Chip or Idle Hint
    if (hasSelection) {
      const chip = el("button", {
        type: "button",
        class: "selection-filter-chip",
        title: "Clear selection",
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          callbacks.onClear();
        },
      }, [
        el("span", { class: "chip-label" }, [
          el("span", { class: "chip-count" }, [`${selectedCount}`]),
          el("span", { class: "chip-text" }, [" selected"]),
        ]),
        el("span", { class: "material-symbols-rounded chip-dismiss-icon" }, ["close"]),
      ]);
      container.appendChild(chip);

      // 5. Action Buttons (Hide & Show Only)
      const hideBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn btn-hide",
        title: "Hide selected",
        onclick: () => callbacks.onHide(),
      }, [
        el("span", { class: "material-symbols-rounded" }, ["visibility_off"]),
        el("span", { class: "btn-text-label" }, ["Hide"]),
      ]);

      const showOnlyBtn = el("button", {
        type: "button",
        class: "btn-ghost show-hide-btn show-hide-btn-primary btn-show-only",
        title: "Show only selected (hide unselected)",
        onclick: () => callbacks.onShowOnly(),
      }, [
        el("span", { class: "material-symbols-rounded" }, ["visibility"]),
        el("span", { class: "btn-text-label" }, ["Show Only"]),
      ]);

      const actionGroup = el("div", { class: "show-hide-actions" }, [hideBtn, showOnlyBtn]);
      container.appendChild(actionGroup);
    } else {
      const idleHint = el("span", { class: "show-hide-idle-hint" }, [
        "Select lines on pattern",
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
        title: "Undo visibility change",
        onclick: () => callbacks.onUndo?.(),
      }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]);
      globalGroup.appendChild(undoBtn);
    }

    const hasHidden = hiddenCount > 0;
    const showAllBtn = el("button", {
      type: "button",
      class: `btn-ghost show-hide-btn btn-show-all ${hasHidden ? "" : "disabled"}`,
      disabled: !hasHidden,
      title: hasHidden ? `Show all (${hiddenCount} hidden)` : "Show all (nothing hidden)",
      onclick: () => callbacks.onShowAll(),
    }, [
      el("span", { class: "material-symbols-rounded" }, ["visibility"]),
      el("span", { class: "btn-text-label" }, ["Show All"]),
      ...(hasHidden ? [el("span", { class: "show-hide-badge" }, [`${hiddenCount}`])] : []),
    ]);
    globalGroup.appendChild(showAllBtn);

    container.appendChild(globalGroup);
  }

  render();
  return { container, update: render };
}
