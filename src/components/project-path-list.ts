import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderSelectionBar, selectionHint, type SelectionBarCallbacks } from "@/components/selection-bar";

interface ProjectPathListCallbacks {
  getSelectedCount: () => number;
  getHiddenCount: () => number;
  canUndo: () => boolean;
  onHideSelected: () => void;
  onClearSelection: () => void;
  onUndo: () => void;
  onShowAll: () => void;
  /** Shared Styles + Paths selection controls; replaces the path-only ones when given. */
  selectionBar?: SelectionBarCallbacks;
  /** Undo / redo shown after the selection controls (with selectionBar). */
  getHistoryButtons?: () => HTMLElement;
}

/** Paths sub-tool for the project view: tap paths on the pattern, then hide or show them. */
export function createProjectPathList(callbacks: ProjectPathListCallbacks) {
  const container = el("div", { class: "shared-tab-container styles-tab-container paths-tab-container" });

  function render() {
    container.innerHTML = "";
    const selectedCount = callbacks.getSelectedCount();
    const hiddenCount = callbacks.getHiddenCount();
    const canUndo = callbacks.canUndo();

    const showAllBtn = el("button", {
      class: `btn-ghost icon-only show-all-btn ${hiddenCount === 0 ? "disabled" : ""}`,
      disabled: hiddenCount === 0,
      title: t("LayerMenu.showAll"),
      onclick: () => callbacks.onShowAll(),
    }, [el("span", { class: "material-symbols-rounded" }, ["visibility"])]);

    const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
      el("label", {}, [selectedCount > 0 ? t("Select.selectedCount").replace("{n}", String(selectedCount)) : t("LayerMenu.selected")]),
      el("div", { class: "selected-btn-group" }, [
        el("button", {
          class: `btn-ghost keep-selected-btn btn-hide-paths ${selectedCount === 0 ? "disabled" : ""}`,
          disabled: selectedCount === 0,
          title: t("LayerMenu.hideSelected"),
          onclick: () => callbacks.onHideSelected(),
        }, [t("LayerMenu.hide")]),
        ...(selectedCount > 0 ? [
          el("button", {
            class: "btn-ghost keep-selected-btn",
            title: t("LayerMenu.clearSelection"),
            onclick: () => callbacks.onClearSelection(),
          }, [t("LayerMenu.clear")]),
        ] : []),
      ]),
    ]);

    const undoBtn = el("button", {
      class: `btn-ghost icon-only btn-undo-hide ${canUndo ? "" : "disabled"}`,
      disabled: !canUndo,
      title: t("Select.undoHide"),
      onclick: () => callbacks.onUndo(),
    }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]);

    const hint = callbacks.selectionBar
      ? (selectedCount > 0 ? tCount("Select.pathsSelected", selectedCount) : selectionHint("paths"))
      : selectedCount > 0
      ? tCount("Select.pathsSelected", selectedCount)
      : hiddenCount > 0
      ? t("Select.hintPathsHidden").replace("{n}", String(hiddenCount))
      : t("Select.hintPaths");

    const sticky = callbacks.selectionBar
      ? [
          ...renderSelectionBar(callbacks.selectionBar),
          ...(callbacks.getHistoryButtons ? [callbacks.getHistoryButtons()] : []),
        ]
      : [showAllBtn, selectedGroup, undoBtn];
    container.append(
      el("div", { class: "shared-sticky-controls" }, sticky),
      el("div", { class: "styles-controls-content" }, [el("span", { class: "styles-empty-hint" }, [hint])]),
    );
  }

  render();
  return { container, update: render };
}
