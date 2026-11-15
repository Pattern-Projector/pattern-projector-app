import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { createValueToolbars } from "./value-toolbars";
import { setDisplaySteppers } from "./display-panel";

describe("renderProjectToolbar when isCalibrating", () => {
  let mockActions: ProjectActions;
  let settings: any;

  beforeEach(() => {
    mockActions = {
      updateTransform: vi.fn(),
      refreshView: vi.fn(),
      resetSession: vi.fn(),
      recenter: vi.fn(),
      fitToScreen: vi.fn(),
      rotate: vi.fn(),
      flipH: vi.fn(),
      flipV: vi.fn(),
      toggleGuideline: vi.fn(),
      toggleDraftingToolbar: vi.fn(),
      toggleMagnify: vi.fn(),
      toggleZoomOut: vi.fn(),
      toggleScaleMenu: vi.fn(),
      toggleRotateMenu: vi.fn(),
      toggleLineWeightMenu: vi.fn(),
      toggleLayers: vi.fn(),
      startProjecting: vi.fn(), recalibrate: vi.fn(),
      deleteLine: vi.fn(),
      alignToCenter: vi.fn(),
      export: vi.fn(),
      translatePatternByLine: vi.fn(),
      updateLineDistance: vi.fn(),
      updateLineAngle: vi.fn(),
    };

    settings = {
      isCalibrating: true,
      showMovement: false,
      unit: "in",
      width: 20,
      height: 15,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 },
      ],
    };
  });

  it("renders Save and project at the top of rail toolbar and triggers startProjecting", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    expect(railToolbar).not.toBeNull();

    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");
    expect(buttons.length).toBeGreaterThanOrEqual(2);

    const saveAndProjectBtn = buttons[0];
    expect(saveAndProjectBtn.classList.contains("btn-primary")).toBe(true);
    expect(saveAndProjectBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("videocam");
    expect(saveAndProjectBtn.querySelector(".rail-btn-label")?.textContent).toBe("Save and project");

    (saveAndProjectBtn as HTMLButtonElement).click();
    expect(mockActions.startProjecting).toHaveBeenCalledTimes(1);
  });

  it("renders labels above each icon for every rail-toolbar button", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");

    buttons.forEach((btn) => {
      const icon = btn.querySelector(".icon");
      const label = btn.querySelector(".rail-btn-label");
      expect(icon).not.toBeNull();
      expect(label).not.toBeNull();
      expect(label?.textContent?.trim().length).toBeGreaterThan(0);
    });
  });

  it("has no nudge button: the pad comes out on its own", () => {
    renderProjectToolbar(settings, mockActions);
    expect(state.headerToolbar!.querySelector('[data-icon="open_with"]')).toBeNull();
    settings.isCalibrating = false;
    renderProjectToolbar(settings, mockActions);
    expect(state.headerToolbar!.querySelector('[data-icon="open_with"]')).toBeNull();
  });

  it("ends the project rail with Display and Recalibrate, with no save button", () => {
    settings.isCalibrating = false;
    renderProjectToolbar(settings, mockActions);
    const buttons = Array.from(state.headerToolbar!.querySelectorAll("button"));
    expect(buttons.slice(-2).map((b) => b.classList.contains("btn-display") ? "display" : b.classList.contains("btn-recalibrate") ? "recalibrate" : "?"))
      .toEqual(["display", "recalibrate"]);
    expect(state.headerToolbar!.querySelector('[data-icon="save"]')).toBeNull();
    (buttons.at(-1) as HTMLButtonElement).click();
    expect(mockActions.recalibrate).toHaveBeenCalled();
  });

  it("opens the Display panel with the overlays and line colour, and keeps each change", () => {
    settings.isCalibrating = false;
    Engine.settings.showGrid = false;
    localStorage.removeItem("line-colour");
    const bars = createValueToolbars(Engine.settings, { updateTransform: vi.fn(), refreshView: vi.fn(), recenter: vi.fn() });
    setDisplaySteppers([bars.lineWeight, bars.scale]);
    renderProjectToolbar(settings, mockActions);
    const displayBtn = state.headerToolbar!.querySelector(".btn-display") as HTMLButtonElement;
    document.body.appendChild(state.headerToolbar!);
    displayBtn.click();
    const panel = document.querySelector(".display-panel") as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.querySelectorAll(".display-toggle")).toHaveLength(5);
    expect(panel.querySelector(".display-stepper.line-weight-toolbar .stepper-input")).not.toBeNull();
    expect(panel.querySelector(".display-stepper.scale-toolbar .stepper-input")).not.toBeNull();
    (panel.querySelector(".display-showGrid") as HTMLButtonElement).click();
    expect(Engine.settings.showGrid).toBe(true);
    expect(panel.querySelector(".display-showGrid")?.getAttribute("aria-checked")).toBe("true");
    expect(Array.from(panel.querySelectorAll(".display-panel-title")).map((h) => h.textContent)).toEqual(["Lines", "Overlays", "Scale"]);
    expect(panel.querySelector(".display-lines-row .line-weight-toolbar")).not.toBeNull();
    const green = panel.querySelector('.line-colour-toggle .segmented-option[data-value="green"]') as HTMLButtonElement;
    expect(green.getAttribute("aria-label")).toBe("Green");
    green.click();
    expect(localStorage.getItem("line-colour")).toBe("green");
    expect(document.documentElement.dataset.theme).toBe("green");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".display-panel")).toBeNull();
    Engine.settings.showGrid = false;
    localStorage.removeItem("line-colour");
  });

  it("renders Reset button with restart_alt icon and Reset label, triggering resetSession and refreshView", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");

    const resetBtn = buttons[buttons.length - 1] as HTMLButtonElement;
    expect(resetBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("restart_alt");
    expect(resetBtn.querySelector(".rail-btn-label")?.textContent).toBe("Reset");
    expect(resetBtn.classList.contains("btn-reset-calibrate")).toBe(true);
    expect(resetBtn.classList.contains("rail-btn-outline")).toBe(false);

    resetBtn.click();
    expect(mockActions.resetSession).toHaveBeenCalledTimes(1);
    expect(mockActions.refreshView).toHaveBeenCalled();
  });
});
