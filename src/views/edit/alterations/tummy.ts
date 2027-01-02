/** Tummy or seat adjustment: full or flat, how much, one or two darts, and the seam allowance its cut hinges in. */
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import { anchoredPopover } from "@/components/anchored-popover";
import { openMenuPopover, type MenuItem } from "@/views/edit/menu-popover";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, amountUnit, hingeAllowance, sizesNote } from "./controls";

const dartsMenu = anchoredPopover();

/** The darts that take up the change: one or two, and whether each is one that's on the pattern. */
function dartsButton(redraw: () => void): HTMLElement {
  const run = (change: () => void) => () => {
    change();
    redraw();
  };
  const items = (): (MenuItem | "divider")[] => {
    const darts = AlterEngine.tummyDarts();
    const names = darts.length === 2 ? ["Tummy.sideOnPattern", "Tummy.centreOnPattern"] : ["Tummy.onPattern"];
    return [
      ...([1, 2] as const).map((count) => ({
        label: t(count === 1 ? "Tummy.oneDart" : "Tummy.twoDarts"),
        className: `edit-tummy-darts-${count}`,
        radio: true,
        checked: darts.length === count,
        run: run(() => AlterEngine.setTummyDarts(count)),
      })),
      "divider",
      ...darts.map(({ index, onPattern }, i) => ({
        label: t(names[i]),
        title: t("Tummy.onPatternTitle"),
        className: `edit-tummy-on-pattern-${i}`,
        checked: onPattern,
        run: run(() => AlterEngine.setTummyDartOnPattern(index, !onPattern)),
      })),
    ];
  };
  const button = textButton({
    icon: "add_dart",
    text: t("Tummy.dartsShort"),
    title: t("Tummy.darts"),
    className: "edit-tummy-darts",
    onclick: () => openMenuPopover(dartsMenu, button, t("Tummy.dartsShort"), "edit-piece-menu", items()),
  });
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  return button;
}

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
      dartsButton(redraw),
      ...sizesNote(),
    ];
  },
};
