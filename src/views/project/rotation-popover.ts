import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import { renderStepper } from "@/components/stepper";
import * as Engine from "@/views/project/engine";
import { ProjectActions } from "@/views/project/toolbar";
import "./rotation-popover.css";

let activePopover: HTMLElement | null = null;
let activeCleanup: (() => void) | null = null;

export function closeRotatePopover() {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  if (activePopover) {
    activePopover.remove();
    activePopover = null;
  }
}

export function isRotatePopoverOpen(): boolean {
  return activePopover !== null && activePopover.isConnected;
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
    "aria-label": "Rotation options",
  });

  // Header
  const title = el("span", { class: "rotate-popover-title" }, [t("Header.rotation") || "Rotation"]);
  const closeBtn = el("button", {
    class: "btn-ghost icon-only rotate-popover-close",
    title: t("General.close") || "Close",
    type: "button",
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      closeRotatePopover();
    },
  }, [el("span", { class: "material-symbols-rounded" }, ["close"])]);

  const header = el("div", { class: "rotate-popover-header" }, [title, closeBtn]);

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
    updatePresetHighlights();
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

  // Quick options: 45, 90, 180
  const presets = [
    { label: "45°", deg: 45 },
    { label: "90°", deg: 90 },
    { label: "180°", deg: 180 },
  ];

  const presetButtons = presets.map((p) => {
    const btn = el("button", {
      class: "btn-ghost rotate-preset-btn",
      type: "button",
      "data-angle": p.deg.toString(),
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        applyAngle(p.deg);
      },
    }, [p.label]) as HTMLButtonElement;
    return btn;
  });

  const updatePresetHighlights = () => {
    const current = Math.round((((settings.rotation % 360) + 360) % 360) * 10) / 10;
    presetButtons.forEach((btn, idx) => {
      const p = presets[idx];
      btn.classList.toggle("active", Math.abs(current - p.deg) < 0.1);
    });
  };
  updatePresetHighlights();

  const presetsContainer = el("div", { class: "rotate-popover-presets" }, presetButtons);

  // Divider
  const divider = el("hr", { class: "rotate-popover-divider" });

  // Reset & Recenter button
  const resetBtn = el("button", {
    class: "btn-ghost rotate-popover-reset",
    type: "button",
    title: withShortcut(t("Header.reset") || "Reset position", "recenter"),
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      actions.recenter();
      closeRotatePopover();
    },
  }, [
    el("span", { class: "material-symbols-rounded" }, ["restart_alt"]),
    el("span", {}, ["Reset & Recenter"]),
  ]);

  popover.append(header, angleRow, presetsContainer, divider, resetBtn);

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
      closeRotatePopover();
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      closeRotatePopover();
    }
  };

  document.addEventListener("keydown", onKey);
  queueMicrotask(() => {
    document.addEventListener("pointerdown", outsideClick);
  });

  activeCleanup = () => {
    document.removeEventListener("pointerdown", outsideClick);
    document.removeEventListener("keydown", onKey);
    actions.refreshView();
  };
}
