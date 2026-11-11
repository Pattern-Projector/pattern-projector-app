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
      toggleLineSettings: vi.fn(),
      toggleLayers: vi.fn(),
      startProjecting: vi.fn(),
      deleteLine: vi.fn(),
      alignToCenter: vi.fn(),
      flipAlong: vi.fn(),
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

  it("renders Save & Project at the top of rail toolbar and triggers startProjecting", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    expect(railToolbar).not.toBeNull();

    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");
    expect(buttons.length).toBeGreaterThanOrEqual(3);

    const saveAndProjectBtn = buttons[0];
    expect(saveAndProjectBtn.classList.contains("btn-primary")).toBe(true);
    expect(saveAndProjectBtn.querySelector(".material-symbols-rounded")?.textContent).toBe("videocam");
    expect(saveAndProjectBtn.querySelector(".rail-btn-label")?.textContent).toBe("Save & Project");

    (saveAndProjectBtn as HTMLButtonElement).click();
    expect(mockActions.startProjecting).toHaveBeenCalledTimes(1);
  });

  it("renders labels above each icon for every rail-toolbar button", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");

    buttons.forEach((btn) => {
      const icon = btn.querySelector(".material-symbols-rounded");
      const label = btn.querySelector(".rail-btn-label");
      expect(icon).not.toBeNull();
      expect(label).not.toBeNull();
      expect(label?.textContent?.trim().length).toBeGreaterThan(0);
    });
  });

  it("renders Nudge button with open_with icon and label, toggling movement", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");

    const nudgeBtn = buttons[1] as HTMLButtonElement;
    expect(nudgeBtn.querySelector(".material-symbols-rounded")?.textContent).toBe("open_with");
    expect(nudgeBtn.querySelector(".rail-btn-label")?.textContent).toBe("Nudge");

    nudgeBtn.click();
    expect(settings.showMovement).toBe(true);
    expect(mockActions.refreshView).toHaveBeenCalled();
  });

  it("renders Reset button with restart_alt icon and Reset label, triggering resetSession and refreshView", () => {
    renderProjectToolbar(settings, mockActions);
    const railToolbar = state.headerToolbar;
    const buttons = railToolbar!.querySelectorAll("button.rail-btn-labeled");

    const resetBtn = buttons[buttons.length - 1] as HTMLButtonElement;
    expect(resetBtn.querySelector(".material-symbols-rounded")?.textContent).toBe("restart_alt");
    expect(resetBtn.querySelector(".rail-btn-label")?.textContent).toBe("Reset");
    expect(resetBtn.classList.contains("btn-reset-calibrate")).toBe(true);
    expect(resetBtn.classList.contains("rail-btn-outline")).toBe(false);

    resetBtn.click();
    expect(mockActions.resetSession).toHaveBeenCalledTimes(1);
    expect(mockActions.refreshView).toHaveBeenCalled();
  });
});
