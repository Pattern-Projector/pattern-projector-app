import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import "./index.css";

/** "3 selected ✕": how many are picked; selecting it lets go of them. */
export function renderSelectionChip(count: number, onClear: () => void): HTMLElement {
  return el("button", {
    type: "button",
    class: "selection-filter-chip",
    title: t("Common.clear"),
    "aria-label": t("Common.clear"),
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      onClear();
    },
  }, [
    // The whole phrase, so each language keeps its own word order; narrow screens show just the
    // number instead.
    el("span", { class: "chip-label" }, [
      el("span", { class: "chip-text" }, [tCount("Common.selectedChip", count)]),
      el("span", { class: "chip-count" }, [`${count}`]),
    ]),
    icon("close", { class: "chip-dismiss-icon" }),
  ]);
}
