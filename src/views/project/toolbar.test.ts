import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import { state } from "@/state";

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
      startProjecting: vi.fn(),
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

  it("puts scale at the end of the project rail, with no save button", () => {
    settings.isCalibrating = false;
    renderProjectToolbar(settings, mockActions);
    const buttons = state.headerToolbar!.querySelectorAll("button");
    expect(buttons[buttons.length - 1].classList.contains("btn-scale")).toBe(true);
    expect(state.headerToolbar!.querySelector('[data-icon="save"]')).toBeNull();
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
