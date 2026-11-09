import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderStepper } from "@/components/stepper";
import * as Engine from "@/views/project/engine";
import { ProjectActions } from "@/views/project/toolbar";
import "./rotation-popover.css";

let activePopover: HTMLElement | null = null;
let activeCleanup: (() => void) | null = null;

export function closeScalePopover() {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  if (activePopover) {
    activePopover.remove();
    activePopover = null;
  }
}

export function isScalePopoverOpen(): boolean {
  return activePopover !== null && activePopover.isConnected;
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

  // Position
  const positionPopover = () => {
    const rect = anchorEl.getBoundingClientRect();
    let left = rect.right + 8;
    let top = rect.top;

    if (left + 240 > window.innerWidth) {
      left = Math.max(8, rect.left - 240 - 8);
    }
    const maxTop = window.innerHeight - 250;
    top = Math.max(8, Math.min(top, maxTop));

    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  };

  document.body.appendChild(popover);
  positionPopover();
  activePopover = popover;

  const outsideClick = (e: MouseEvent | PointerEvent) => {
    if (!popover.contains(e.target as Node) && !anchorEl.contains(e.target as Node)) {
      closeScalePopover();
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      closeScalePopover();
    }
  };

  document.addEventListener("keydown", onKey);
  queueMicrotask(() => {
    document.addEventListener("pointerdown", outsideClick);
  });

  activeCleanup = () => {
    document.removeEventListener("pointerdown", outsideClick);
    document.removeEventListener("keydown", onKey);
    settings.showScaleMenu = false;
    actions.refreshView();
  };
}
