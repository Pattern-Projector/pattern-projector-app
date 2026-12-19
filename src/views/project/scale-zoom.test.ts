import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import * as Engine from "./engine";
import { state } from "@/state";

describe("Zoom out, scale and line width rail tools", () => {
  let mockActions: ProjectActions;
  let defaultSettings: any;

  beforeEach(() => {
    vi.useFakeTimers();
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
      startProjecting: vi.fn(), recalibrate: vi.fn(), setCalibrationUnit: vi.fn(),
      deleteLine: vi.fn(),
      alignToCenter: vi.fn(),
      export: vi.fn(),
      translatePatternByLine: vi.fn(),
      updateLineDistance: vi.fn(),
      updateLineAngle: vi.fn(),
    };

    defaultSettings = {
      isZoomedOut: false,
      showScaleMenu: false,
      patternScale: 100,
      rotation: 0,
      isMagnifying: false,
      isCalibrating: false,
      showGuideline: false,
      showDraftingToolbar: false,
      showLayers: false,
      lines: [],
      draftingLines: [],
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
      width: 10,
      height: 10,
    };
    Object.assign(Engine.settings, defaultSettings);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("a tap on zoom out toggles the overview, and it has no scale menu", () => {
    renderProjectToolbar(Engine.settings, mockActions);
    const zoomOutBtn = state.headerToolbar?.querySelector(".btn-zoom-out") as HTMLButtonElement;
    expect(zoomOutBtn).toBeTruthy();
    expect(zoomOutBtn.querySelector('[data-icon="picture_in_picture"]')).toBeTruthy();

    zoomOutBtn.click();
    expect(mockActions.toggleZoomOut).toHaveBeenCalledTimes(1);

    zoomOutBtn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    zoomOutBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    vi.advanceTimersByTime(400);
    expect(mockActions.toggleScaleMenu).not.toHaveBeenCalled();
  });

  it("has no scale or line width tools on the rail (they're in the Display panel), which shows a custom scale", () => {
    Engine.settings.patternScale = 125;
    renderProjectToolbar(Engine.settings, mockActions);
    expect(state.headerToolbar?.querySelector(".btn-scale")).toBeNull();
    expect(state.headerToolbar?.querySelector(".btn-line-weight")).toBeNull();
    const badge = state.headerToolbar?.querySelector(".btn-display .rail-value-badge") as HTMLElement;
    expect(badge?.textContent).toBe("125%");
    Engine.settings.patternScale = 100;
  });
});
