import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderStepper } from "@/components/stepper";
import * as Engine from "@/views/project/engine";
import { ProjectActions } from "@/views/project/toolbar";
import { anchoredPopover } from "./anchored-popover";
import "./rotation-popover.css";

const popoverScale = anchoredPopover();

export function closeScalePopover() {
  popoverScale.close();
}

export function isScalePopoverOpen(): boolean {
  return popoverScale.isOpen();
}

export function openScalePopover(
  anchorEl: HTMLElement,
  settings: Engine.ProjectSettings,
  actions: ProjectActions
) {
  if (isScalePopoverOpen()) {
    closeScalePopover();
    return;
  }

  // Set showScaleMenu so pinch zoom and toolbar highlight become active
  settings.showScaleMenu = true;
  actions.refreshView();

  const popover = el("div", {
    class: "scale-popover dropdown-menu",
    role: "dialog",
    "aria-label": "Scale options",
  });

  // Header
  const title = el("span", { class: "scale-popover-title" }, [t("Core.scale") || "Scale"]);
  const closeBtn = el("button", {
    class: "btn-ghost icon-only scale-popover-close",
    title: t("General.close") || "Close",
    type: "button",
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      closeScalePopover();
    },
  }, [el("span", { class: "material-symbols-rounded" }, ["close"])]);

  const header = el("div", { class: "scale-popover-header" }, [title, closeBtn]);

  const applyScale = (targetScale: number) => {
    const clamped = Math.max(1, Math.min(1000, Math.round(targetScale * 10) / 10));
    settings.patternScale = clamped;
    Engine.session.isScaleWarningDismissed = false;
    actions.updateTransform();
    Engine.saveSettings();

    const stepperInput = stepper.querySelector("input.stepper-input") as HTMLInputElement | null;
    if (stepperInput && document.activeElement !== stepperInput) {
      stepperInput.value = clamped.toString();
    }
    updatePresetHighlights();
    updateResetBtnVisibility();
  };

  // App-wide stepper for scale input with % unit
  const stepper = renderStepper(
    settings.patternScale || 100,
    1,
    1000,
    (val) => applyScale(val),
    1,
    false,
    undefined,
    { unit: "%" }
  );

  const scaleRow = el("div", { class: "scale-popover-row" }, [stepper]);

  // Quick presets: 50%, 100%, 150%, 200%
  const presets = [
    { label: "50%", scale: 50 },
    { label: "100%", scale: 100 },
    { label: "150%", scale: 150 },
    { label: "200%", scale: 200 },
  ];

  const presetButtons = presets.map((p) => {
    const btn = el("button", {
      class: "btn-ghost scale-preset-btn",
      type: "button",
      "data-scale": p.scale.toString(),
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        applyScale(p.scale);
      },
    }, [p.label]) as HTMLButtonElement;
    return btn;
  });

  const updatePresetHighlights = () => {
    const current = Math.round(settings.patternScale * 10) / 10;
    presetButtons.forEach((btn, idx) => {
      const p = presets[idx];
      btn.classList.toggle("active", Math.abs(current - p.scale) < 0.1);
    });
  };
  updatePresetHighlights();

  const presetsContainer = el("div", { class: "scale-popover-presets" }, presetButtons);

  // Divider
  const divider = el("hr", { class: "scale-popover-divider" });

  // Reset to 100% button
  const resetBtn = el("button", {
    class: "btn-ghost scale-popover-reset",
    type: "button",
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      applyScale(100);
      closeScalePopover();
    },
  }, [
    el("span", { class: "material-symbols-rounded" }, ["restart_alt"]),
    el("span", {}, [t("Core.resetScale") || "Reset to 100%"]),
  ]);

  const updateResetBtnVisibility = () => {
    resetBtn.style.display = settings.patternScale === 100 ? "none" : "flex";
  };
  updateResetBtnVisibility();

  // Hint
  const hint = el("span", {
    class: "scale-popover-hint",
  }, ["Pinch canvas to zoom scale"]);

  popover.append(header, scaleRow, presetsContainer, divider, resetBtn, hint);

  popoverScale.show(popover, anchorEl, () => {
    settings.showScaleMenu = false;
    actions.refreshView();
  });
}
