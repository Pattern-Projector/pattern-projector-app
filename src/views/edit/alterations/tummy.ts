/** Tummy or seat adjustment: full or flat, how much, one or two darts, and the seam allowance its cut hinges in. */
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderSegmentedControl } from "@/components/segmented-control";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, amountUnit, hingeAllowance, sizesNote } from "./controls";

export const tummyAdjustmentUi: AlterationUi = {
  label: () => t("Edit.tummyAdjustment"),
  menu: () => [{ group: "fit", icon: "tummy", label: t("Edit.tummyAdjustment"), className: "edit-start-tummy" }],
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
      alterDirection(
        { text: t("Tummy.fullShort"), label: t("Tummy.full") },
        { text: t("Tummy.flatShort"), label: t("Tummy.flat") },
        () => {
          apply();
          actions.refresh();
        },
      ),
      alterAmount(apply, redraw, undefined, true),
      hingeAllowance(actions),
      amountUnit(apply, redraw, true),
      renderSegmentedControl<"1" | "2">({
        options: [
          { value: "1", text: t("Tummy.oneDart"), label: t("Tummy.oneDart") },
          { value: "2", text: t("Tummy.twoDarts"), label: t("Tummy.twoDarts") },
        ],
        value: AlterEngine.tummyDarts() === 2 ? "2" : "1",
        onChange: (v) => {
          AlterEngine.setTummyDarts(v === "2" ? 2 : 1);
          redraw();
        },
        ariaLabel: t("Tummy.darts"),
        className: "edit-tummy-darts",
      }),
      ...sizesNote(),
    ];
  },
};
