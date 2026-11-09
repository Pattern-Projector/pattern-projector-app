import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import * as Engine from "@/views/project/engine";
import { ProjectSettings } from "@/views/project/engine";
import { t } from "@/lib/i18n";

export interface ScaleMenuActions {
  onUpdateTransform: () => void;
  onSaveSettings: () => void;
  onClose: () => void;
}

export function renderScaleMenu(
  settings: ProjectSettings,
  actions: ScaleMenuActions
) {
  const header = el("div", { class: "sidebar-header scale-menu-header", style: "width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 0; border-bottom: none; min-height: auto; cursor: grab;" }, [
    el("h2", { style: "margin: 0; font-size: 1rem;" }, ["Scale (%)"]),
    el("button", {
      class: "btn-ghost",
      style: "padding: 0 0.5rem; height: 32px;",
      title: t("General.close"),
      onclick: actions.onClose
    }, [
      el("span", { class: "material-symbols-rounded" }, ["close"])
    ])
  ]);

  const resetBtn = el("button", {
    class: "btn-ghost scale-reset-btn",
    type: "button",
    style: `font-size: 0.8rem; font-weight: 600; padding: 0.25rem 0.5rem; margin-top: 0.25rem; border-radius: 6px; border: 1px solid var(--border-main); color: var(--primary-contrast); cursor: pointer; display: ${settings.patternScale === 100 ? "none" : "block"};`,
    onclick: () => {
      settings.patternScale = 100;
      Engine.session.isScaleWarningDismissed = false;
      const input = stepper.querySelector("input.stepper-input") as HTMLInputElement | null;
      if (input) input.value = "100";
      resetBtn.style.display = "none";
      actions.onUpdateTransform();
      actions.onSaveSettings();
      actions.onClose();
    }
  }, ["Reset to 100%"]);

  const stepper = renderStepper(settings.patternScale, 1, 1000, (val) => {
    settings.patternScale = val;
    Engine.session.isScaleWarningDismissed = false;
    resetBtn.style.display = val === 100 ? "none" : "block";
    actions.onUpdateTransform();
    actions.onSaveSettings();
  }, 1, false, undefined, { unit: "%" });

  const hint = el("span", {
    class: "scale-menu-hint",
    style: "font-size: 0.75rem; color: var(--text-muted); font-style: italic; margin-top: 0.25rem; text-align: center;"
  }, ["Pinch canvas to zoom scale"]);

  const container = el("div", { 
    class: "line-settings-toolbar scale-menu", // Reuse existing floating toolbar style
    style: "position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: 100; display: flex; flex-direction: column; align-items: center; justify-content: center; touch-action: none; border-radius: var(--radius-md); overflow: hidden; padding: 0.75rem; gap: 0.35rem; min-width: 180px;" 
  }, [
    header,
    el("div", { class: "control-group", style: "margin: 0; display: flex; justify-content: center; width: 100%;" }, [
      stepper
    ]),
    resetBtn,
    hint,
  ]);

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let initialTop = 0;
  let initialLeft = 0;

  header.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    header.setPointerCapture(e.pointerId);
    
    const rect = container.getBoundingClientRect();
    if (container.style.transform.includes("translate")) {
      container.style.transform = "none";
      container.style.top = `${rect.top}px`;
      container.style.left = `${rect.left}px`;
    }
    initialTop = parseFloat(container.style.top) || rect.top;
    initialLeft = parseFloat(container.style.left) || rect.left;
    
    header.style.cursor = "grabbing";
    e.preventDefault();
  });

  header.addEventListener("pointermove", (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    container.style.top = `${initialTop + dy}px`;
    container.style.left = `${initialLeft + dx}px`;
  });

  const stopDrag = (e: PointerEvent) => {
    if (isDragging) {
      isDragging = false;
      header.releasePointerCapture(e.pointerId);
      header.style.cursor = "grab";
    }
  };

  header.addEventListener("pointerup", stopDrag);
  header.addEventListener("pointercancel", stopDrag);

  return container;
}
