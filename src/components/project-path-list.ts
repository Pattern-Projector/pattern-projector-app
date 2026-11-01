import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";

export interface ProjectPathListCallbacks {
  getSelectedCount: () => number;
  getHiddenCount: () => number;
  canUndo: () => boolean;
  onHideSelected: () => void;
  onClearSelection: () => void;
  onUndo: () => void;
  onShowAll: () => void;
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
      title: t("LayerMenu.showAll") || "Show All",
      onclick: () => callbacks.onShowAll(),
    }, [el("span", { class: "material-symbols-rounded" }, ["visibility"])]);

    const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
      el("label", {}, [selectedCount > 0 ? `Selected (${selectedCount})` : "Selected"]),
      el("div", { class: "selected-btn-group" }, [
        el("button", {
          class: `btn-ghost keep-selected-btn btn-hide-paths ${selectedCount === 0 ? "disabled" : ""}`,
          disabled: selectedCount === 0,
          title: "Hide Selected",
          onclick: () => callbacks.onHideSelected(),
        }, ["Hide"]),
        ...(selectedCount > 0 ? [
          el("button", {
            class: "btn-ghost keep-selected-btn",
            title: "Clear Selection",
            onclick: () => callbacks.onClearSelection(),
          }, ["Clear"]),
        ] : []),
      ]),
    ]);

    const undoBtn = el("button", {
      class: `btn-ghost icon-only btn-undo-hide ${canUndo ? "" : "disabled"}`,
      disabled: !canUndo,
      title: "Show the last hidden paths",
      onclick: () => callbacks.onUndo(),
    }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]);

    const hint = selectedCount > 0
      ? `${selectedCount} path${selectedCount === 1 ? "" : "s"} selected`
      : hiddenCount > 0
      ? `Tap paths or text to select (${hiddenCount} hidden)`
      : "Tap paths or text on the pattern to select them";

    container.append(
      el("div", { class: "shared-sticky-controls" }, [showAllBtn, selectedGroup, undoBtn]),
      el("div", { class: "styles-controls-content" }, [el("span", { class: "styles-empty-hint" }, [hint])]),
    );
  }

  render();
  return { container, update: render };
}
