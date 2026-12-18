/** Fit the sleeve cap: the altered piece to match (or type the amount), longer or shorter, how much, and which half. */
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderDropdown } from "@/components/dropdown";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection } from "./controls";

/** The altered piece to measure the armhole of. Not there when no other piece has been altered. */
function pieceChoice(redraw: () => void): HTMLElement[] {
  const names = AlterEngine.capFitPieces().map((l) => l.name);
  if (names.length === 0) return [];
  const choice = renderDropdown(
    [{ value: "", label: t("CapFit.typeAmount") }, ...names.map((name) => ({ value: name, label: t("CapFit.match").replace("{piece}", name) }))],
    AlterEngine.capFitPiece() ?? "",
    (name) => {
      AlterEngine.setCapFitPiece(name || null);
      redraw();
    },
  );
  choice.classList.add("edit-cap-fit-piece");
  choice.setAttribute("title", t("CapFit.matchTitle"));
  return [choice];
}

export const capFitUi: AlterationUi = {
  label: () => t("Edit.capFit"),
  menu: () => [{ group: "fit", icon: "sleeve_cap", label: t("Edit.capFit"), className: "edit-start-cap-fit" }],
  stepName: () => t("CapFit.step"),
  controls: (actions) => {
    const redraw = () => {
      actions.refresh();
      actions.refreshCanvas();
    };
    const apply = () => {
      AlterEngine.refreshAlteration();
      actions.refreshCanvas();
    };
    return [
      ...pieceChoice(redraw),
      alterDirection(
        { text: t("CapFit.longer"), label: t("CapFit.longerTitle") },
        { text: t("CapFit.shorter"), label: t("CapFit.shorterTitle") },
        () => {
          apply();
          actions.refresh();
        },
      ),
      alterAmount(apply, redraw, 16),
      textButton({
        text: t("CapFit.otherHalf"),
        title: t("CapFit.otherHalfTitle"),
        className: "edit-cap-fit-half",
        onclick: () => {
          AlterEngine.swapCapHalf();
          redraw();
        },
      }),
    ];
  },
};
