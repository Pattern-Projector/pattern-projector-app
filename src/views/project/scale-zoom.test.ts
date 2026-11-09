import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import * as Engine from "./engine";
import { state } from "@/state";
import { openScalePopover, closeScalePopover, isScalePopoverOpen } from "./scale-popover";
import { t } from "@/lib/i18n";

describe("Scale menu and Zoom Out toolbar button", () => {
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
      flipAlong: vi.fn(),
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

  it("normal click on zoom out button triggers toggleZoomOut", () => {
    renderProjectToolbar(Engine.settings, mockActions);
    const zoomOutBtn = state.headerToolbar?.querySelector(".btn-zoom-out") as HTMLButtonElement;
    expect(zoomOutBtn).toBeTruthy();

    zoomOutBtn.click();
    expect(mockActions.toggleZoomOut).toHaveBeenCalledTimes(1);
    expect(isScalePopoverOpen()).toBe(false);
  });

  it("contextmenu (right click) on zoom out button opens scale popover", () => {
    renderProjectToolbar(Engine.settings, mockActions);
    const zoomOutBtn = state.headerToolbar?.querySelector(".btn-zoom-out") as HTMLButtonElement;

    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    zoomOutBtn.dispatchEvent(event);

    expect(isScalePopoverOpen()).toBe(true);
    const popover = document.querySelector(".scale-popover");
    expect(popover).toBeTruthy();
    expect(mockActions.toggleZoomOut).not.toHaveBeenCalled();
  });

  it("long press on zoom out button opens scale popover", () => {
    renderProjectToolbar(Engine.settings, mockActions);
    const zoomOutBtn = state.headerToolbar?.querySelector(".btn-zoom-out") as HTMLButtonElement;

    zoomOutBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    vi.advanceTimersByTime(400);

    expect(isScalePopoverOpen()).toBe(true);

    // Releasing after long press should not fire toggleZoomOut
    zoomOutBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    zoomOutBtn.click();
    expect(mockActions.toggleZoomOut).not.toHaveBeenCalled();
  });

  it("clicking the chevron or custom scale badge opens scale popover", () => {
    Engine.settings.patternScale = 125;
    renderProjectToolbar(Engine.settings, mockActions);
    const chevron = state.headerToolbar?.querySelector(".zoom-btn-chevron") as HTMLElement;
    const badge = state.headerToolbar?.querySelector(".zoom-btn-badge") as HTMLElement;

    expect(chevron).toBeTruthy();
    expect(badge).toBeTruthy();
    expect(badge.textContent).toBe("125%");

    chevron.click();
    expect(isScalePopoverOpen()).toBe(true);

    closeScalePopover();
    expect(isScalePopoverOpen()).toBe(false);

    badge.click();
    expect(isScalePopoverOpen()).toBe(true);
    expect(mockActions.toggleZoomOut).not.toHaveBeenCalled();
  });

  it("shows scale-active class when showScaleMenu is true", () => {
    Engine.settings.showScaleMenu = true;
    renderProjectToolbar(Engine.settings, mockActions);
    const zoomOutBtn = state.headerToolbar?.querySelector(".btn-zoom-out") as HTMLButtonElement;

    expect(zoomOutBtn.classList.contains("scale-active")).toBe(true);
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
      flipAlong: vi.fn(),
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
