import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import "./index.css";

/** "3 selected ✕": how many are picked; selecting it lets go of them. */
export function renderSelectionChip(count: number, onClear: () => void): HTMLElement {
  const chip = renderButton({
    variant: "chip",
    icon: "close",
    className: "selection-filter-chip",
    title: t("Common.clear"),
    label: "",
    ariaLabel: t("Common.clear"),
    onclick: (e) => {
      e.stopPropagation();
      onClear();
    },
  });
  // The whole phrase, so each language keeps its own word order; narrow screens show just the
  // number instead.
  chip.prepend(
    el("span", { class: "chip-label" }, [
      el("span", { class: "chip-text" }, [tCount("Common.selectedChip", count)]),
      el("span", { class: "chip-count" }, [`${count}`]),
    ]),
  );
  return chip;
}
