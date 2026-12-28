/** The panel Add alteration opens: every alteration a piece can start, in groups, all on screen at once. */
import { waitForCleanUp } from "@/views/edit/clean-up-wait";
import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import { alterationUi, MENU_GROUPS } from "@/views/edit/alterations";
import { setOpenCuttingPiece } from "@/views/edit/cutting";
import "@/views/edit/alteration-panel.css";

const GROUP_TITLES = { fit: "Edit.alterationsFit", darts: "Edit.alterationsDarts", cuts: "Edit.alterationsCuts" } as const;

export function openAlterationPanel(layer: paper.Layer, redraw: () => void): void {
  if (waitForCleanUp()) return;
  const start = (mode: AlterEngine.AlterMode, label: string, preset?: string) => {
    if (layer !== Engine.getActiveLayer()) {
      layer.activate();
      Engine.settings.activeLayerName = layer.name;
    }
    // A step's panel opens, so the steps are there to see once it's applied.
    if (AlterEngine.isStepAlteration(mode)) setOpenCuttingPiece(layer.name);
    AlterEngine.startAlteration(mode, preset);
    // One step in the history, named for it, when it's applied.
    Engine.setPendingHistoryLabel(label);
    redraw();
  };
  const offered = AlterEngine.alterationIds().filter((id) => alterationUi(id).offered?.(layer) ?? true).flatMap((id) => alterationUi(id).menu().map((item) => ({ id, ...item })));
  const groups = MENU_GROUPS.map((group) =>
    el("section", { class: "edit-alteration-group" }, [
      el("h3", {}, [t(GROUP_TITLES[group])]),
      el("div", { class: "edit-alteration-grid" }, offered
        .filter((item) => item.group === group)
        .map((item) =>
          renderButton({
            variant: "action",
            icon: item.icon,
            text: item.label,
            className: `edit-alteration-choice ${item.className}`,
            onclick: () => {
              close();
              start(item.id, item.label, item.preset);
            },
          }),
        )),
    ]),
  );

  // Escape closes it, and goes no further: it would also drop what's picked behind it.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
  };
  const head = el("div", { class: "edit-alteration-head" }, [
    el("h2", {}, [t("Edit.addAlteration")]),
    renderButton({ icon: "close", iconOnly: true, label: "", title: t("Common.cancel"), ariaLabel: t("Common.cancel"), className: "edit-alteration-close", onclick: () => close() }),
  ]);
  const { close } = createModal({
    title: head,
    className: "edit-alteration-panel",
    body: groups,
    onClose: () => window.removeEventListener("keydown", onKey, true),
  });
  window.addEventListener("keydown", onKey, true);
}
