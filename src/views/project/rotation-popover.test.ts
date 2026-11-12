import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { openRotatePopover, closeRotatePopover, isRotatePopoverOpen } from "./rotation-popover";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import { state } from "@/state";
import * as Engine from "./engine";

describe("rotation popover", () => {
  let settings: Engine.ProjectSettings;
  let actions: ProjectActions;
  let anchor: HTMLElement;

  beforeEach(() => {
    closeRotatePopover();
    settings = {
      rotation: 0,
      panX: 0,
      panY: 0,
      zoom: 1,
      isCalibrating: false,
      showGuideline: false,
      showLineSettings: false,
      showLayers: false,
      showMovement: false,
      showDraftingToolbar: false,
      lines: [],
    } as unknown as Engine.ProjectSettings;

    actions = {
      updateTransform: vi.fn(),
      refreshView: vi.fn(),
      resetSession: vi.fn(),
      recenter: vi.fn(),
      fitToScreen: vi.fn(),
      rotate: vi.fn(),
      setRotation: vi.fn(),
      flipH: vi.fn(),
      flipV: vi.fn(),
      toggleGuideline: vi.fn(),
      toggleDraftingToolbar: vi.fn(),
      toggleMagnify: vi.fn(),
      toggleZoomOut: vi.fn(),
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

    anchor = document.createElement("button");
    anchor.getBoundingClientRect = () => ({
      top: 100,
      left: 10,
      right: 50,
      bottom: 140,
      width: 40,
      height: 40,
      x: 10,
      y: 100,
      toJSON: () => {},
    });
    document.body.appendChild(anchor);
  });

  afterEach(() => {
    closeRotatePopover();
    anchor.remove();
  });

  it("opens the popover and renders all controls", () => {
    openRotatePopover(anchor, settings, actions);
    expect(isRotatePopoverOpen()).toBe(true);

    const popover = document.querySelector(".rotate-popover") as HTMLElement;
    expect(popover).not.toBeNull();

    // Check title, close button
    expect(popover.querySelector(".rotate-popover-title")?.textContent).toBe("Rotation");
    expect(popover.querySelector(".rotate-popover-close")).not.toBeNull();

    // Check angle input & stepper
    const stepper = popover.querySelector(".stepper") as HTMLElement;
    expect(stepper).not.toBeNull();
    const input = stepper.querySelector(".stepper-input") as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe("0");
    const unit = stepper.querySelector(".stepper-unit") as HTMLElement;
    expect(unit?.textContent).toBe("°");

    // Check presets (only 45, 90, 180)
    const presets = popover.querySelectorAll(".rotate-preset-btn");
    expect(presets.length).toBe(3);
    expect(presets[0].textContent).toBe("+45°");
    expect(presets[1].textContent).toBe("+90°");
    expect(presets[2].textContent).toBe("+180°");

    // Check Reset & Recenter button
    const resetBtn = popover.querySelector(".rotate-popover-reset") as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();
    expect(resetBtn.textContent).toContain("Reset & Recenter");
  });

  it("applies a preset angle when clicked", () => {
    openRotatePopover(anchor, settings, actions);
    const popover = document.querySelector(".rotate-popover") as HTMLElement;
    const btn45 = popover.querySelector(".rotate-preset-btn[data-angle='45']") as HTMLButtonElement;

    btn45.click();
    expect(actions.setRotation).toHaveBeenCalledWith(45);
  });

  it("adds a preset to the angle the pattern is already at", () => {
    // As after aligning a line to the centre.
    settings.rotation = 23.5;
    openRotatePopover(anchor, settings, actions);
    const popover = document.querySelector(".rotate-popover") as HTMLElement;
    (popover.querySelector(".rotate-preset-btn[data-angle='90']") as HTMLButtonElement).click();
    expect(actions.setRotation).toHaveBeenCalledWith(113.5);
  });

  it("steps angle up and down using stepper buttons", () => {
    settings.rotation = 45;
    openRotatePopover(anchor, settings, actions);
    const popover = document.querySelector(".rotate-popover") as HTMLElement;

    const stepBtns = popover.querySelectorAll(".stepper-btn");
    const minusBtn = stepBtns[0] as HTMLButtonElement;
    const plusBtn = stepBtns[1] as HTMLButtonElement;

    plusBtn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, isPrimary: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    expect(actions.setRotation).toHaveBeenCalledWith(46);

    minusBtn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, isPrimary: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    expect(actions.setRotation).toHaveBeenCalledWith(44);
  });

  it("applies custom angle typed into the input", () => {
    openRotatePopover(anchor, settings, actions);
    const popover = document.querySelector(".rotate-popover") as HTMLElement;
    const input = popover.querySelector(".stepper-input") as HTMLInputElement;

    input.value = "33.5";
    input.dispatchEvent(new Event("input"));
    expect(actions.setRotation).toHaveBeenCalledWith(33.5);
  });

  it("calls recenter and closes the popover when clicking Reset & Recenter", () => {
    openRotatePopover(anchor, settings, actions);
    const popover = document.querySelector(".rotate-popover") as HTMLElement;
    const resetBtn = popover.querySelector(".rotate-popover-reset") as HTMLButtonElement;

    resetBtn.click();
    expect(actions.recenter).toHaveBeenCalledTimes(1);
    expect(isRotatePopoverOpen()).toBe(false);
  });

  it("closes on close button click and escape key", () => {
    openRotatePopover(anchor, settings, actions);
    expect(isRotatePopoverOpen()).toBe(true);

    const closeBtn = document.querySelector(".rotate-popover-close") as HTMLButtonElement;
    closeBtn.click();
    expect(isRotatePopoverOpen()).toBe(false);

    openRotatePopover(anchor, settings, actions);
    expect(isRotatePopoverOpen()).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(isRotatePopoverOpen()).toBe(false);
  });

  it("rail rotate button performs 90-degree rotate on quick click and opens popover on contextmenu", () => {
    renderProjectToolbar(settings, actions);
    document.body.appendChild(state.headerToolbar!);
    const rotateBtn = document.querySelector(".btn-rotate") as HTMLButtonElement;
    expect(rotateBtn).not.toBeNull();

    // Normal click calls actions.rotate
    rotateBtn.click();
    expect(actions.rotate).toHaveBeenCalledTimes(1);

    // Contextmenu opens the popover
    rotateBtn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(isRotatePopoverOpen()).toBe(true);
    state.headerToolbar?.remove();
  });

  it("a touch hold opens the popover and keeps it open when the finger lifts", () => {
    vi.useFakeTimers();
    try {
      renderProjectToolbar(settings, actions);
      document.body.appendChild(state.headerToolbar!);
      const rotateBtn = document.querySelector(".btn-rotate") as HTMLButtonElement;

      rotateBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      vi.advanceTimersByTime(400);
      expect(isRotatePopoverOpen()).toBe(true);

      // Touch devices fire contextmenu for the hold (some only on release), then maybe a click.
      rotateBtn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      rotateBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
      rotateBtn.click();
      expect(isRotatePopoverOpen()).toBe(true);
      expect(actions.rotate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      state.headerToolbar?.remove();
    }
  });

  it("renders an angle badge on rotate button when rotation is a custom angle", () => {
    settings.rotation = 37.4;
    renderProjectToolbar(settings, actions);
    document.body.appendChild(state.headerToolbar!);
    const rotateBtn = document.querySelector(".btn-rotate") as HTMLButtonElement;
    expect(rotateBtn.classList.contains("has-custom-angle")).toBe(true);

    const badge = rotateBtn.querySelector(".rotate-btn-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("37°");

    // Clicking the badge opens the popover
    (badge as HTMLElement).click();
    expect(isRotatePopoverOpen()).toBe(true);
    state.headerToolbar?.remove();
  });
});
