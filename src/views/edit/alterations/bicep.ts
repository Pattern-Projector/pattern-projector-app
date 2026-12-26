/** Bicep adjustment: full or small, how much, keeping the cap's height, and the seam allowance its cuts hinge in. */
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, amountUnit, hingeAllowance } from "./controls";

export const bicepAdjustmentUi: AlterationUi = {
  label: () => t("Edit.bicepAdjustment"),
  menu: () => [{ group: "fit", icon: "bicep", label: t("Edit.bicepAdjustment"), className: "edit-start-bicep" }],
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
        { text: t("Bicep.fullShort"), label: t("Bicep.full") },
        { text: t("Bicep.smallShort"), label: t("Bicep.small") },
        () => {
          apply();
          actions.refresh();
        },
      ),
      alterAmount(apply, redraw, undefined, true),
      hingeAllowance(actions),
      amountUnit(apply, redraw, true),
      textButton({
        text: t("Bicep.keepCapHeight"),
        active: AlterEngine.bicepKeepsCapHeight(),
        className: "edit-bicep-keep-cap",
        onclick: () => {
          AlterEngine.setBicepKeepCapHeight(!AlterEngine.bicepKeepsCapHeight());
          redraw();
        },
      }),
    ];
  },
};
