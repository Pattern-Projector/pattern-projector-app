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
  const header = el("div", { class: "sidebar-header", style: "width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 0; border-bottom: none; min-height: auto; cursor: grab;" }, [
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

  const container = el("div", { 
    class: "line-settings-toolbar scale-menu", // Reuse existing floating toolbar style
    style: "position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: 100; display: flex; flex-direction: column; align-items: center; justify-content: center; touch-action: none; border-radius: var(--radius-md); overflow: hidden;" 
  }, [
    header,
    el("div", { class: "control-group", style: "margin-top: 0; display: flex; justify-content: center; width: 100%;" }, [
      renderStepper(settings.patternScale, 1, 1000, (val) => {
        settings.patternScale = val;
        Engine.session.isScaleWarningDismissed = false;
        actions.onUpdateTransform();
        actions.onSaveSettings();
      })
    ])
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
