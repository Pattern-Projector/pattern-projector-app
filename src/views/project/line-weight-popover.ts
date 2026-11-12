import { anchoredPopover } from "@/components/anchored-popover";
import { renderStepper } from "@/components/stepper";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import * as Engine from "@/views/project/engine";
import type { ProjectActions } from "@/views/project/toolbar";
import { popoverHeader } from "./rail-popover";
import "./rotation-popover.css";

const popoverWeight = anchoredPopover();

export function closeLineWeightPopover() {
  popoverWeight.close();
}

export function isLineWeightPopoverOpen(): boolean {
  return popoverWeight.isOpen();
}

/** How thick the pattern's lines are projected. It thickens the dark parts of images to match. */
export function openLineWeightPopover(
  anchorEl: HTMLElement,
  settings: Engine.ProjectSettings,
  actions: ProjectActions
) {
  if (isLineWeightPopoverOpen()) {
    closeLineWeightPopover();
    return;
  }

  const popover = el("div", {
    class: "line-weight-popover dropdown-menu",
    role: "dialog",
    "aria-label": t("Header.lineWeight"),
  });

  const stepper = renderStepper(
    settings.lineWeight,
    1,
    10,
    (val) => {
      settings.lineWeight = val;
      actions.updateTransform();
      Engine.saveSettings();
    },
    1,
    false,
    undefined,
    { prefix: icon("line_weight"), title: t("Header.lineWeight") }
  );

  popover.append(
    popoverHeader(t("Header.lineWeight"), closeLineWeightPopover, { title: "line-weight-popover-title", close: "line-weight-popover-close" }),
    el("div", { class: "line-weight-popover-row" }, [stepper]),
  );

  // Closing redraws the rail, so its badge shows the new width.
  popoverWeight.show(popover, anchorEl, () => actions.refreshView());
}
