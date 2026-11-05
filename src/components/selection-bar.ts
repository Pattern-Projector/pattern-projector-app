import { el } from "@/lib/dom";
import { withShortcut } from "@/lib/shortcuts";
import { t } from "@/lib/i18n";

/**
 * Shared controls for the Styles and Paths modes of the show/hide tool, used by both the import
 * and project views so the two modes (and the two views) always look and behave the same:
 *
 *   [Show all]  [Selected (2 styles, 4 paths): Hide · Keep · Clear]  [Undo] [Redo]  [inspector]
 *
 * The selection is shared between the Styles and Paths modes, so every action applies to both.
 */
export interface SelectionBarCallbacks {
  /** Style groups selected in the Styles mode. */
  getStyleCount: () => number;
  /** Paths selected in the Paths mode. */
  getPathCount: () => number;
  /** Styles and paths currently hidden (enables Show all). */
  getHiddenCount: () => number;
  /** Hides every selected style and path in one step. */
  onHide: () => void;
  /** Hides everything that is not selected, in one step. */
  onKeep: () => void;
  /** Clears both selections. */
  onClear: () => void;
  /** Shows every hidden style and path. */
  onShowAll: () => void;
}

export interface HistoryCallbacks {
  canUndo: () => boolean;
  canRedo: () => boolean;
  onUndo: () => void;
  onRedo: () => void;
}

export type SelectionMode = "styles" | "paths";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "2 styles, 4 paths": whatever is selected across the Styles and Paths modes. */
export function describeSelection(styleCount: number, pathCount: number): string {
  const parts: string[] = [];
  if (styleCount > 0) parts.push(plural(styleCount, "style"));
  if (pathCount > 0) parts.push(plural(pathCount, "path"));
  return parts.join(", ");
}

/** The hint shown when nothing is selected; only the noun changes between modes. */
export function selectionHint(mode: SelectionMode, options: { linkedPaths?: boolean } = {}): string {
  if (mode === "styles") return "Click or tap lines or text on the pattern to select their styles";
  return options.linkedPaths
    ? "Click or tap lines or text on the pattern to select paths (Alt/Option-click for one segment)"
    : "Click or tap lines or text on the pattern to select paths";
}

/** Show all, then the Selected group (Hide · Keep · Clear). */
export function renderSelectionBar(callbacks: SelectionBarCallbacks): HTMLElement[] {
  const styleCount = callbacks.getStyleCount();
  const pathCount = callbacks.getPathCount();
  const hiddenCount = callbacks.getHiddenCount();
  const total = styleCount + pathCount;
  const summary = describeSelection(styleCount, pathCount);
  const none = total === 0;

  // Text, not an eye icon: the eye already means the Show/Hide tool itself.
  const showAllBtn = el("button", {
    class: `btn-ghost keep-selected-btn show-all-btn ${hiddenCount === 0 ? "disabled" : ""}`,
    disabled: hiddenCount === 0,
    title: "Show everything you've hidden",
    onclick: () => callbacks.onShowAll(),
  }, [t("LayerMenu.showAll")]);

  const action = (cls: string, title: string, label: string, onclick: () => void) =>
    el("button", {
      class: `btn-ghost keep-selected-btn ${cls} ${none ? "disabled" : ""}`,
      disabled: none,
      title,
      onclick,
    }, [label]);

  const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
    el("label", summary ? { title: summary } : {}, [none ? t("LayerMenu.selected") : `${t("LayerMenu.selected")} (${summary})`]),
    el("div", { class: "selected-btn-group" }, [
      action("btn-hide-selection", t("LayerMenu.hideSelected"), t("LayerMenu.hide"), () => callbacks.onHide()),
      action("btn-keep-selection", t("LayerMenu.keepSelected"), t("LayerMenu.keep"), () => callbacks.onKeep()),
      action("btn-clear-selection", t("LayerMenu.clearSelection"), t("LayerMenu.clear"), () => callbacks.onClear()),
    ]),
  ]);

  return [showAllBtn, selectedGroup];
}

/** Undo / redo buttons that persist across re-renders; call update() after each change. */
export function createHistoryButtons(callbacks: HistoryCallbacks) {
  const button = (title: string, icon: string, onclick: () => void) =>
    el("button", {
      class: "btn-ghost icon-only history-btn disabled",
      title,
      disabled: true,
      onclick,
    }, [el("span", { class: "material-symbols-rounded" }, [icon])]) as HTMLButtonElement;

  const undoBtn = button(withShortcut("Undo", "undo"), "undo", () => callbacks.onUndo());
  const redoBtn = button(withShortcut("Redo", "redo"), "redo", () => callbacks.onRedo());
  const group = el("div", { class: "history-btn-group" }, [undoBtn, redoBtn]);

  const update = () => {
    const canUndo = callbacks.canUndo();
    const canRedo = callbacks.canRedo();
    undoBtn.disabled = !canUndo;
    undoBtn.classList.toggle("disabled", !canUndo);
    redoBtn.disabled = !canRedo;
    redoBtn.classList.toggle("disabled", !canRedo);
  };
  update();
  return { group, undoBtn, redoBtn, update };
}

/**
 * Hides everything that is not selected: style groups with nothing selected are hidden, and in
 * groups that are only partly selected (a selected path, not the whole style) the other paths
 * are hidden individually. Returns what to hide; callers apply it as one undoable step.
 */
export function planKeep(
  elements: Iterable<Element>,
  selectedStyleIds: Set<string>,
  selectedPathIds: Set<string>
): { visibleStyleIds: Set<string>; hidePathIds: string[] } {
  const visibleStyleIds = new Set(selectedStyleIds);
  const byId = new Map<string, string | null>();
  for (const node of elements) {
    if (node.closest(".hit-targets-group")) continue;
    const id = node.getAttribute("data-element-id");
    if (!id || byId.has(id)) continue;
    const styleId = node.getAttribute("data-style-group-id")?.split(":::")[0].replace("#", "") || null;
    byId.set(id, styleId);
    if (styleId && selectedPathIds.has(id)) visibleStyleIds.add(styleId);
  }
  const hidePathIds: string[] = [];
  byId.forEach((styleId, id) => {
    if (selectedPathIds.has(id)) return;
    if (styleId && selectedStyleIds.has(styleId)) return;
    // Paths in hidden styles disappear with their style; only hide the rest individually.
    if (styleId && !visibleStyleIds.has(styleId)) return;
    hidePathIds.push(id);
  });
  return { visibleStyleIds, hidePathIds };
}
