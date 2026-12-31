import { describe, it, expect, vi, beforeEach } from "vitest";
import { createValueToolbars } from "./value-toolbars";
import { renderProjectToolbar, ProjectActions } from "./toolbar";
import { state } from "@/state";
import * as Engine from "./engine";

/** The toolbars, in the page (the stepper only steps while it's on the page). */
const make = (actions: Parameters<typeof createValueToolbars>[1]) => {
  const bars = createValueToolbars(Engine.settings, actions);
  document.body.replaceChildren(bars.rotate, bars.scale, bars.lineWeight);
  return bars;
};

const press = (btn: Element) => {
  btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, isPrimary: true }));
  window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
};

describe("rotation, scale and line width toolbars", () => {
  let actions: { updateTransform: any; refreshView: any; recenter: any; setRotation: any; toggleRotateMenu: any };

  beforeEach(() => {
    Object.assign(Engine.settings, {
      rotation: 0, patternScale: 100, lineWeight: 1, isCalibrating: false, showRotateMenu: false, showScaleMenu: false,
      showLineWeightMenu: false,
    });
    actions = { updateTransform: vi.fn(), refreshView: vi.fn(), recenter: vi.fn(), setRotation: vi.fn(), toggleRotateMenu: vi.fn() };
  });

  it("shows the rotation toolbar only while it's open; scale and line width are named, for the Display panel", () => {
    const bars = make(actions);
    expect(bars.rotate.style.display).toBe("none");
    Engine.settings.showRotateMenu = true;
    bars.sync();
    expect(bars.rotate.style.display).toBe("flex");
    expect(bars.scale.classList.contains("display-stepper")).toBe(true);
    expect(bars.scale.getAttribute("title")).toBe("Scale");
    // Line width has its icon inside the stepper, and its name as the tooltip.
    expect(bars.lineWeight.querySelector(".stepper .stepper-prefix [data-icon=\"line_weight\"]")).not.toBeNull();
    expect(bars.lineWeight.getAttribute("title")).toBe("Line width");
    // Scale's reset comes after its stepper.
    expect(bars.scale.lastElementChild?.classList.contains("value-toolbar-reset")).toBe(true);
  });

  it("has a stepper with no label, and a Reset button for rotation and scale", () => {
    const bars = make(actions);
    for (const bar of [bars.rotate, bars.scale, bars.lineWeight]) {
      expect(bar.querySelectorAll(".stepper")).toHaveLength(1);
    }
    expect(bars.rotate.querySelector(".stepper-prefix")).toBeNull();
    expect(bars.scale.querySelector(".stepper-prefix")).toBeNull();
    expect(bars.rotate.querySelector(".value-toolbar-reset .icon")?.getAttribute("data-icon")).toBe("undo");
    expect(bars.rotate.querySelector(".value-toolbar-reset")?.getAttribute("data-label")).toBe("Reset");
    // Scale's reset is an undo icon, back to true size.
    expect(bars.scale.querySelector(".value-toolbar-reset .icon")?.getAttribute("data-icon")).toBe("undo");
    expect(bars.scale.querySelector(".value-toolbar-reset")?.getAttribute("title")).toBe("Reset to 100%");
    expect(bars.lineWeight.querySelector(".value-toolbar-reset")).toBeNull();
    expect(bars.rotate.querySelector(".stepper-unit")?.textContent).toBe("°");
    expect(bars.scale.querySelector(".stepper-unit")?.textContent).toBe("%");
  });

  it("steps and types the angle", () => {
    Engine.settings.rotation = 45;
    const bars = make(actions);
    const [minus, plus] = bars.rotate.querySelectorAll(".stepper-btn");
    press(plus);
    expect(actions.setRotation).toHaveBeenCalledWith(46);
    press(minus);
    expect(actions.setRotation).toHaveBeenCalledWith(44);

    const input = bars.rotate.querySelector(".stepper-input") as HTMLInputElement;
    input.value = "33.5";
    input.dispatchEvent(new Event("input"));
    expect(actions.setRotation).toHaveBeenCalledWith(33.5);
  });

  it("turns 10° at a time with Shift, and 0.1° with Option", () => {
    Engine.settings.rotation = 45;
    actions.setRotation.mockImplementation((deg: number) => { Engine.settings.rotation = deg; });
    const bars = make(actions);
    const input = bars.rotate.querySelector(".stepper-input") as HTMLInputElement;
    const arrow = (key: string, held: KeyboardEventInit = {}) =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key, ...held, cancelable: true }));
    arrow("ArrowUp", { shiftKey: true });
    expect(Engine.settings.rotation).toBe(55);
    arrow("ArrowDown", { altKey: true });
    expect(Engine.settings.rotation).toBe(54.9);
    arrow("ArrowUp");
    expect(Engine.settings.rotation).toBe(55.9);

    const [minus, plus] = bars.rotate.querySelectorAll(".stepper-btn");
    const pressHolding = (btn: Element, held: PointerEventInit) => {
      btn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, isPrimary: true, ...held }));
      window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    };
    pressHolding(minus, { shiftKey: true });
    expect(Engine.settings.rotation).toBe(45.9);
    pressHolding(plus, { altKey: true });
    expect(Engine.settings.rotation).toBe(46);
  });

  it("resets the turn and position", () => {
    const bars = make(actions);
    (bars.rotate.querySelector(".value-toolbar-reset") as HTMLButtonElement).click();
    expect(actions.recenter).toHaveBeenCalledTimes(1);
  });

  it("has a close button on the rotation toolbar only, and closes it on click", () => {
    Engine.settings.showRotateMenu = true;
    const bars = make(actions);
    const closeBtn = bars.rotate.querySelector(".value-toolbar-close") as HTMLButtonElement | null;
    expect(closeBtn).not.toBeNull();
    expect(closeBtn?.getAttribute("aria-label")).toBe("Close");
    expect(bars.scale.querySelector(".value-toolbar-close")).toBeNull();
    expect(bars.lineWeight.querySelector(".value-toolbar-close")).toBeNull();

    closeBtn!.click();
    expect(actions.toggleRotateMenu).toHaveBeenCalledTimes(1);

    const fallbackActions = { updateTransform: vi.fn(), refreshView: vi.fn(), recenter: vi.fn(), setRotation: vi.fn() };
    const fallbackBars = make(fallbackActions);
    (fallbackBars.rotate.querySelector(".value-toolbar-close") as HTMLButtonElement).click();
    expect(Engine.settings.showRotateMenu).toBe(false);
    expect(fallbackActions.refreshView).toHaveBeenCalledTimes(1);
  });

  it("resets the scale to 100%, and greys Reset out there", () => {
    Engine.settings.patternScale = 150;
    const bars = make(actions);
    const reset = bars.scale.querySelector(".value-toolbar-reset") as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    reset.click();
    expect(Engine.settings.patternScale).toBe(100);
    expect((bars.scale.querySelector(".stepper-input") as HTMLInputElement).value).toBe("100");
    expect(reset.disabled).toBe(true);
  });

  it("steps the line width from 1 to 10", () => {
    Engine.settings.lineWeight = 9;
    Engine.settings.showLineWeightMenu = true;
    const bars = make(actions);
    expect(bars.lineWeight.style.display).toBe("flex");
    const plus = bars.lineWeight.querySelectorAll(".stepper-btn")[1];
    press(plus);
    press(plus);
    expect(Engine.settings.lineWeight).toBe(10);
    expect(actions.updateTransform).toHaveBeenCalled();
  });

  it("steps and types the scale", () => {
    Engine.settings.patternScale = 150;
    const bars = make(actions);
    press(bars.scale.querySelectorAll(".stepper-btn")[1]);
    expect(Engine.settings.patternScale).toBe(151);
    expect(actions.updateTransform).toHaveBeenCalled();
    expect(actions.refreshView).toHaveBeenCalled();

    const input = bars.scale.querySelector(".stepper-input") as HTMLInputElement;
    input.value = "200";
    input.dispatchEvent(new Event("input"));
    expect(Engine.settings.patternScale).toBe(200);
  });
});

describe("rail rotate button", () => {
  let actions: ProjectActions;

  beforeEach(() => {
    Object.assign(Engine.settings, { rotation: 0, isCalibrating: false, showRotateMenu: false, patternScale: 100, lines: [] });
    actions = {
      updateTransform: vi.fn(), refreshView: vi.fn(), resetSession: vi.fn(), setCalibrationUnit: vi.fn(), recenter: vi.fn(), fitToScreen: vi.fn(),
      rotate: vi.fn(), setRotation: vi.fn(), flipH: vi.fn(), flipV: vi.fn(), toggleGuideline: vi.fn(),
      toggleDraftingToolbar: vi.fn(), toggleMagnify: vi.fn(), toggleZoomOut: vi.fn(), toggleScaleMenu: vi.fn(),
      toggleRotateMenu: vi.fn(), toggleLineWeightMenu: vi.fn(), toggleLayers: vi.fn(), startProjecting: vi.fn(), recalibrate: vi.fn(), deleteLine: vi.fn(),
      alignToCenter: vi.fn(), export: vi.fn(), translatePatternByLine: vi.fn(), updateLineDistance: vi.fn(),
      updateLineAngle: vi.fn(),
    };
  });

  it("turns a quarter on a tap and opens the rotation toolbar on a right-click", () => {
    renderProjectToolbar(Engine.settings, actions);
    const btn = state.headerToolbar!.querySelector(".btn-rotate") as HTMLButtonElement;
    btn.click();
    expect(actions.rotate).toHaveBeenCalledTimes(1);
    btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(actions.toggleRotateMenu).toHaveBeenCalledTimes(1);
  });

  it("opens the rotation toolbar on a touch hold, without turning", () => {
    vi.useFakeTimers();
    try {
      renderProjectToolbar(Engine.settings, actions);
      const btn = state.headerToolbar!.querySelector(".btn-rotate") as HTMLButtonElement;
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      vi.advanceTimersByTime(400);
      expect(actions.toggleRotateMenu).toHaveBeenCalledTimes(1);
      btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
      btn.click();
      expect(actions.rotate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a custom angle as a badge, and is highlighted while its toolbar is open", () => {
    Engine.settings.rotation = 37.4;
    Engine.settings.showRotateMenu = true;
    renderProjectToolbar(Engine.settings, actions);
    const btn = state.headerToolbar!.querySelector(".btn-rotate") as HTMLButtonElement;
    expect(btn.querySelector(".rotate-btn-badge")?.textContent).toBe("37°");
    expect(btn.classList.contains("active")).toBe(true);
  });
});
