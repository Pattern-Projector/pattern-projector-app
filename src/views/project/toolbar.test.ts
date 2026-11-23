import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { createValueToolbars } from "./value-toolbars";
import { setDisplaySteppers } from "./display-panel";
import { applyTheme } from "@/lib/theme";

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

  it("takes over the rail while calibrating: Green lines, Reset and Done, in one group", () => {
    // Project on only shows where a second display can be opened: not without a BroadcastChannel.
    vi.stubGlobal("BroadcastChannel", undefined);
    renderProjectToolbar(settings, mockActions);
    vi.unstubAllGlobals();
    const rail = state.headerToolbar!;
    const groups = Array.from(rail.querySelectorAll(".toolbar-group"));
    expect(groups).toHaveLength(1);
    const order = Array.from(groups[0].querySelectorAll("button")).map((b) =>
      ["btn-green-lines", "btn-extend", "btn-reset-calibrate", "btn-save-project-calibrate"].find((c) => b.classList.contains(c)),
    );
    expect(order).toEqual(["btn-green-lines", "btn-reset-calibrate", "btn-save-project-calibrate"]);
    // None of the projection tools are there.
    for (const gone of [".btn-rotate", ".btn-magnify", ".btn-guideline", ".btn-pen", ".btn-recalibrate"]) {
      expect(rail.querySelector(gone)).toBeNull();
    }

    // Green lines is a switch: it sets the line colour and redraws.
    localStorage.removeItem("line-colour");
    (rail.querySelector(".btn-green-lines") as HTMLButtonElement).click();
    expect(localStorage.getItem("line-colour")).toBe("green");
    expect(mockActions.refreshView).toHaveBeenCalled();
    localStorage.removeItem("line-colour");
    applyTheme("project");

    const doneBtn = rail.querySelector(".btn-save-project-calibrate") as HTMLButtonElement;
    expect(doneBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("check");
    doneBtn.click();
    expect(mockActions.startProjecting).toHaveBeenCalledTimes(1);
  });

  it("has no nudge button: the pad comes out on its own", () => {
    renderProjectToolbar(settings, mockActions);
    expect(state.headerToolbar!.querySelector('[data-icon="open_with"]')).toBeNull();
    settings.isCalibrating = false;
    renderProjectToolbar(settings, mockActions);
    expect(state.headerToolbar!.querySelector('[data-icon="open_with"]')).toBeNull();
  });

  it("categorizes the project rail (orientation, view, tools, then Display and Calibrate at the end), with no save button", () => {
    settings.isCalibrating = false;
    renderProjectToolbar(settings, mockActions);
    const groups = Array.from(state.headerToolbar!.querySelectorAll(".toolbar-group"));
    expect(groups).toHaveLength(4);
    expect(groups[3].querySelector(".btn-display")?.classList.contains("has-popover")).toBe(true);
    const order = Array.from(state.headerToolbar!.querySelectorAll(".toolbar-group > button")).map((b) =>
      ["btn-rotate", "btn-magnify", "btn-zoom-out", "btn-guideline", "btn-pen", "btn-display", "btn-recalibrate"].find((c) => b.classList.contains(c)) ?? "flip",
    );
    expect(order).toEqual(["btn-rotate", "flip", "flip", "btn-magnify", "btn-zoom-out", "btn-guideline", "btn-pen", "btn-display", "btn-recalibrate"]);
    const calBtn = groups[3].querySelector(".btn-recalibrate") as HTMLButtonElement;
    expect(calBtn).not.toBeNull();
    expect(calBtn.classList.contains("active")).toBe(false);
    expect(state.headerToolbar!.querySelector('[data-icon="save"]')).toBeNull();
    calBtn.click();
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
    expect(panel.querySelectorAll(".display-toggle")).toHaveLength(2);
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

  it("renders Reset button with restart_alt icon on the calibration rail, triggering resetSession and refreshView", () => {
    renderProjectToolbar(settings, mockActions);
    const resetBtn = state.headerToolbar!.querySelector(".btn-reset-calibrate") as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();
    expect(resetBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("restart_alt");

    resetBtn.click();
    expect(mockActions.resetSession).toHaveBeenCalledTimes(1);
    expect(mockActions.refreshView).toHaveBeenCalled();
  });
});
