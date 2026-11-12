import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import { renderStepper } from "@/components/stepper";
import * as Engine from "@/views/project/engine";
import { ProjectActions } from "@/views/project/toolbar";
import { anchoredPopover } from "@/components/anchored-popover";
import { popoverHeader } from "./rail-popover";
import "./rotation-popover.css";
import { icon } from "@/lib/icons";

const popoverRotate = anchoredPopover();

export function closeRotatePopover() {
  popoverRotate.close();
}

export function isRotatePopoverOpen(): boolean {
  return popoverRotate.isOpen();
}

export function openRotatePopover(
  anchorEl: HTMLElement,
  settings: Engine.ProjectSettings,
  actions: ProjectActions
) {
  if (isRotatePopoverOpen()) {
    closeRotatePopover();
    return;
  }

  const formatAngle = (deg: number) => {
    const normalized = ((deg % 360) + 360) % 360;
    return (Math.round(normalized * 10) / 10).toString();
  };

  const popover = el("div", {
    class: "rotate-popover dropdown-menu",
    role: "dialog",
    "aria-label": t("Project.rotationOptions"),
  });

  const header = popoverHeader(t("Header.rotation"), closeRotatePopover, { title: "rotate-popover-title", close: "rotate-popover-close" });

  const applyAngle = (targetDeg: number) => {
    if (actions.setRotation) {
      actions.setRotation(targetDeg);
    } else {
      const s = settings;
      const deltaDeg = targetDeg - s.rotation;
      const rad = (deltaDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const newPanX = s.panX * cos - s.panY * sin;
      const newPanY = s.panX * sin + s.panY * cos;
      s.panX = Math.round(newPanX * 100) / 100;
      s.panY = Math.round(newPanY * 100) / 100;
      s.rotation = Math.round((((targetDeg % 360) + 360) % 360) * 100) / 100;
      actions.updateTransform();
      Engine.saveSettings();
    }
    const stepperInput = stepper.querySelector("input.stepper-input") as HTMLInputElement | null;
    if (stepperInput && document.activeElement !== stepperInput) {
      stepperInput.value = formatAngle(settings.rotation);
    }
  };

  // App-wide stepper for degree input
  const initialAngle = Number(formatAngle(settings.rotation)) || 0;
  const stepper = renderStepper(
    initialAngle,
    null,
    null,
    (val) => applyAngle(val),
    1,
    false,
    undefined,
    { unit: "°" }
  );

  const angleRow = el("div", { class: "rotate-popover-angle-row" }, [stepper]);

  // Quick turns: each adds to the angle the pattern is at now (after aligning to a line, say).
  const presets = [45, 90, 180];

  const presetButtons = presets.map((deg) =>
    el("button", {
      class: "btn-ghost rotate-preset-btn",
      type: "button",
      "data-angle": deg.toString(),
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        applyAngle(settings.rotation + deg);
      },
    }, [`+${deg}°`]) as HTMLButtonElement
  );

  const presetsContainer = el("div", { class: "rotate-popover-presets" }, presetButtons);

  // Divider
  const divider = el("hr", { class: "rotate-popover-divider" });

  // Reset & Recenter button
  const resetBtn = el("button", {
    class: "btn-ghost rotate-popover-reset",
    type: "button",
    title: withShortcut(t("Header.reset"), "recenter"),
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      actions.recenter();
      closeRotatePopover();
    },
  }, [
    icon("restart_alt"),
    el("span", {}, [t("Project.resetRecenter")]),
  ]);

  popover.append(header, angleRow, presetsContainer, divider, resetBtn);

  popoverRotate.show(popover, anchorEl, () => {
    actions.refreshView();
  });
}
