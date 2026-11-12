import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import * as Engine from "./engine";
import { state } from "@/state";
import { openScalePopover, closeScalePopover, isScalePopoverOpen } from "./scale-popover";
import { closeLineWeightPopover, isLineWeightPopoverOpen } from "./line-weight-popover";
import { t } from "@/lib/i18n";

describe("Zoom out, scale and line width rail tools", () => {
  let mockActions: ProjectActions;
  let defaultSettings: any;

  beforeEach(() => {
    vi.useFakeTimers();
    closeScalePopover();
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
      showLineSettings: false,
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
    closeScalePopover();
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
    expect(isScalePopoverOpen()).toBe(false);
  });

  it("the scale tool opens the scale popover on a tap and closes it on the next", () => {
    renderProjectToolbar(Engine.settings, mockActions);
    const scaleBtn = state.headerToolbar?.querySelector(".btn-scale") as HTMLButtonElement;
    expect(scaleBtn).toBeTruthy();
    document.body.appendChild(state.headerToolbar!);

    scaleBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    scaleBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    scaleBtn.click();
    expect(isScalePopoverOpen()).toBe(true);
    expect(document.querySelector(".scale-popover")).toBeTruthy();

    scaleBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    scaleBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    scaleBtn.click();
    expect(isScalePopoverOpen()).toBe(false);
    expect(mockActions.toggleZoomOut).not.toHaveBeenCalled();
    state.headerToolbar?.remove();
  });

  it("the scale tool shows a custom scale as a badge", () => {
    Engine.settings.patternScale = 125;
    renderProjectToolbar(Engine.settings, mockActions);
    const badge = state.headerToolbar?.querySelector(".btn-scale .rail-value-badge") as HTMLElement;
    expect(badge?.textContent).toBe("125%");
  });

  it("the scale tool is highlighted while its popover is open", () => {
    Engine.settings.showScaleMenu = true;
    renderProjectToolbar(Engine.settings, mockActions);
    const scaleBtn = state.headerToolbar?.querySelector(".btn-scale") as HTMLButtonElement;
    expect(scaleBtn.classList.contains("active")).toBe(true);
  });

  it("the line width tool opens a popover that sets the line width", () => {
    Engine.settings.lineWeight = 1;
    renderProjectToolbar(Engine.settings, mockActions);
    const btn = state.headerToolbar?.querySelector(".btn-line-weight") as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    expect(isLineWeightPopoverOpen()).toBe(true);

    const input = document.querySelector(".line-weight-popover input.stepper-input") as HTMLInputElement;
    expect(input.value).toBe("1");
    const plus = document.querySelectorAll(".line-weight-popover .stepper-btn")[1] as HTMLButtonElement;
    plus.dispatchEvent(new PointerEvent("pointerdown", { button: 0, isPrimary: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    expect(Engine.settings.lineWeight).toBe(2);
    expect(mockActions.updateTransform).toHaveBeenCalled();
    closeLineWeightPopover();
  });
});

describe("Scale popover component", () => {
  let mockActions: ProjectActions;

  beforeEach(() => {
    closeScalePopover();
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
      export: vi.fn(),
      translatePatternByLine: vi.fn(),
      updateLineDistance: vi.fn(),
      updateLineAngle: vi.fn(),
    };
  });

  afterEach(() => {
    closeScalePopover();
  });

  it("renders with header, stepper, presets, reset button, and hint", () => {
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    Engine.settings.patternScale = 150;

    openScalePopover(anchor, Engine.settings, mockActions);

    expect(isScalePopoverOpen()).toBe(true);
    const popover = document.querySelector(".scale-popover") as HTMLElement;
    expect(popover).toBeTruthy();

    const title = popover.querySelector(".scale-popover-title");
    expect(title?.textContent).toBe(t("Core.scale") || "Scale");

    const stepperInput = popover.querySelector(".stepper-input") as HTMLInputElement;
    expect(stepperInput?.value).toBe("150");

    const presets = popover.querySelectorAll(".scale-preset-btn");
    expect(presets.length).toBe(4);
    // 150% preset should have active class
    const preset150 = popover.querySelector('.scale-preset-btn[data-scale="150"]');
    expect(preset150?.classList.contains("active")).toBe(true);

    const resetBtn = popover.querySelector(".scale-popover-reset") as HTMLElement;
    expect(resetBtn.style.display).not.toBe("none");

    const hint = popover.querySelector(".scale-popover-hint");
    expect(hint?.textContent).toBe("Pinch canvas to zoom scale");

    // Clicking reset to 100%
    resetBtn.click();
    expect(Engine.settings.patternScale).toBe(100);
    expect(mockActions.updateTransform).toHaveBeenCalled();
    expect(isScalePopoverOpen()).toBe(false);

    anchor.remove();
  });

  it("clicking preset updates patternScale and transform", () => {
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    Engine.settings.patternScale = 100;

    openScalePopover(anchor, Engine.settings, mockActions);

    const preset200 = document.querySelector('.scale-preset-btn[data-scale="200"]') as HTMLButtonElement;
    expect(preset200).toBeTruthy();

    preset200.click();
    expect(Engine.settings.patternScale).toBe(200);
    expect(mockActions.updateTransform).toHaveBeenCalled();

    anchor.remove();
  });
});
