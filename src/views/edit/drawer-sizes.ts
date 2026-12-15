/**
 * The drawer's Sizes tab: the pattern's sizes, smallest first. They're guessed from its layers
 * named like sizes, and can be put in order here. In a pattern without size layers, sizes are
 * told apart by how their lines are drawn: each size is added from a line of it selected on the
 * pattern.
 */
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import type { IconName } from "@/lib/icons";
import type { PatternSize } from "@/lib/pattern-geometry/sizes";
import * as Engine from "@/views/edit/engine";
import { attachNameRenameTriggers, sizeRenameInput, startRename } from "@/views/edit/rename-input";

interface SizesActions {
  refresh: () => void;
  refreshCanvas: () => void;
}

/** The drawer's small icon button, passed in so this file needn't import the drawer. */
type SmallButton = (icon: IconName, title: string, onclick: () => void, opts?: { label?: string; className?: string; disabled?: boolean }) => HTMLElement;

/** Sets the sizes (null: guess them again), as a step. */
function setSizes(sizes: PatternSize[] | null, actions: SizesActions): void {
  Engine.pushHistory(t("Edit.historySizes"));
  Engine.settings.patternSizes = sizes;
  Engine.commitHistory();
  Engine.saveSettings();
  actions.refresh();
}

/** Adds the size whose line is selected on the pattern: its line style. */
function addSelectedSize(sizes: PatternSize[], actions: SizesActions): void {
  const selected = Engine.paperScope?.project.selectedItems ?? [];
  const styles = new Set(selected.map((item) => Engine.styleKeyOf(item)).filter((key): key is string => !!key));
  if (styles.size === 0) return showToast(t("Edit.noSizeLine"));
  if (styles.size > 1) return showToast(t("Edit.sizeLinesDiffer"));
  const [style] = styles;
  if (sizes.some((s) => s.style === style)) return showToast(t("Edit.sizeListed"));
  setSizes([...sizes, { name: t("Edit.sizeNumbered").replace("{n}", String(sizes.length + 1)), style }], actions);
}

/** A size in the list: its name (double-click to rename), moved up or down, or taken out. */
function sizeRow(sizes: PatternSize[], i: number, actions: SizesActions, button: SmallButton): HTMLElement {
  const size = sizes[i];
  const nameEl = el("span", { class: "edit-size-name" }, [size.name]);
  attachNameRenameTriggers(nameEl, () =>
    startRename(nameEl, sizeRenameInput(size.name, actions, (name) => {
      Engine.settings.patternSizes = sizes.map((s, j) => (j === i ? { ...s, name } : s));
    })),
  );
  const moveTo = (to: number) => {
    const next = sizes.filter((_, j) => j !== i);
    next.splice(to, 0, size);
    setSizes(next, actions);
  };
  return el("div", { class: "menu-item edit-size", "data-size": size.name }, [
    nameEl,
    button("arrow_upward", t("Common.moveUp"), () => moveTo(i - 1), { disabled: i === 0 }),
    button("arrow_downward", t("Common.moveDown"), () => moveTo(i + 1), { disabled: i === sizes.length - 1 }),
    button("remove", t("Common.remove"), () => setSizes(sizes.filter((_, j) => j !== i), actions)),
  ]);
}

/** The Sizes tab's buttons and its list. */
export function renderSizes(actions: SizesActions, button: SmallButton): { actions: HTMLElement[]; body: HTMLElement[] } {
  const sizes = Engine.patternSizes();
  const byLayer = sizes.some((s) => s.layer);
  return {
    actions: [
      ...(byLayer ? [] : [button("add", t("Edit.addSize"), () => addSelectedSize(sizes, actions), { label: t("Edit.addSize") })]),
      ...(Engine.settings.patternSizes
        ? [button("reset", t("Common.reset"), () => setSizes(null, actions), { label: t("Common.reset"), className: "edit-drawer-action-trailing" })]
        : []),
    ],
    body: [
      el("p", { class: "edit-drawer-note" }, [byLayer ? t("Edit.sizesHint") : t("Edit.sizesByStyleHint")]),
      el("div", { class: "edit-sizes" }, sizes.map((_, i) => sizeRow(sizes, i, actions, button))),
    ],
  };
}
