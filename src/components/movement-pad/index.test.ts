import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderMovementPad, evaluateMoveAmount, nudgeCalibrationPoints, PIXEL_LIST, convertMoveAmount } from "./index";
import { isTouchScreenDevice, type CalibrateSettings } from "@/views/project/engine";
import { state } from "@/state";

describe("movement-pad", () => {
  let settings: CalibrateSettings & { panX?: number; panY?: number };
  let focusIdx = 0;
  let updateCalled = false;
  let saveCalled = false;
  let isProjectingMode = false;
  let lastDragCoords: { x: number; y: number; isDragging: boolean } | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    state.unit = "in";
    focusIdx = 0;
    updateCalled = false;
    saveCalled = false;
    isProjectingMode = false;
    lastDragCoords = null;
    settings = {
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 }
      ],
      width: 20,
      height: 15,
      unit: "in",
      calibrationMode: "custom_grid",
      handleUnitsX: 2,
      handleUnitsY: 2,
      showMovement: true,
      moveAmount: "1/8",
      panX: 0,
      panY: 0
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createPad() {
    return renderMovementPad(settings, {
      isProjecting: () => isProjectingMode,
      getFocusIdx: () => focusIdx,
      setFocusIdx: (idx: number) => { focusIdx = idx; },
      onUpdate: () => { updateCalled = true; },
      onSave: () => { saveCalled = true; },
      onDragHandle: (x, y, isDragging) => { lastDragCoords = { x, y, isDragging }; }
    });
  }

  it("renders movement pad with directional buttons and no separate grabber", () => {
    const pad = createPad();
    expect(pad.classList.contains("movement-pad")).toBe(true);
    expect(pad.querySelector(".movement-pad-handle")).toBeNull();
    const buttons = pad.querySelectorAll("button");
    expect(buttons.length).toBe(5); // 4 directional + cycle corner (the unit is a dropdown)
  });

  it("displays unit indicator matching state.unit and adjusts default amounts", () => {
    const pad = createPad();
    const unitIndicator = pad.querySelector(".move-unit") as HTMLElement;
    expect(unitIndicator).not.toBeNull();
    expect(unitIndicator.style.display).toBe("none"); // Hidden in calibrate mode

    isProjectingMode = true;
    (pad as any).updatePadState();
    expect(unitIndicator.style.display).toBe("inline-flex"); // Visible in projecting mode
    expect(unitIndicator.textContent).toBe("in");

    const other = unitIndicator.textContent === "in" ? "cm" : "in";
    document.body.appendChild(pad); // the menu only opens for a dropdown on the page
    unitIndicator.querySelector<HTMLElement>(".dropdown-trigger")!.click();
    [...document.querySelectorAll<HTMLElement>(".unit-menu .dropdown-item")].find((item) => item.textContent === other)!.click();
    expect(state.unit).toBe("cm");
    expect(updateCalled).toBe(true);
    expect(unitIndicator.textContent).toBe("cm");
    expect(settings.unit).toBe("in"); // Calibration unit remains untouched!
    expect(settings.calibrationMode).toBe("custom_grid"); // Calibration mode remains untouched!

    state.unit = "in";
    (pad as any).updatePadState();
    expect(unitIndicator.textContent).toBe("in");
    expect(settings.unit).toBe("in");
  });

  it("converts pan distance correctly when state.unit differs from calibration unit", () => {
    isProjectingMode = true;
    settings.unit = "in";
    state.unit = "cm";
    settings.moveAmount = "2.54"; // 2.54 cm = 1.0 inch
    const pad = createPad();

    (pad as any).moveCurrentPointOrPattern("right", 1);
    expect(settings.panX).toBeCloseTo(1.0, 4); // 1.0 inch in calibration units
  });

  it("evaluates move amounts correctly", () => {
    expect(evaluateMoveAmount("1/8", "in")).toBe(0.125);
    expect(evaluateMoveAmount("1/4", "in")).toBe(0.25);
    expect(evaluateMoveAmount("0.5", "cm")).toBe(0.5);
    expect(evaluateMoveAmount("2", "in")).toBe(2);
    expect(evaluateMoveAmount("", "in")).toBe(0.125);
    expect(evaluateMoveAmount("invalid", "cm")).toBe(0.5);
    expect(evaluateMoveAmount("1 1/2", "in")).toBe(1.5);
    expect(evaluateMoveAmount("1½", "in")).toBe(1.5);
    expect(evaluateMoveAmount("1/2 + 1/8", "in")).toBe(0.625);
    expect(evaluateMoveAmount("1/4 in", "in")).toBe(0.25);
    expect(evaluateMoveAmount("-1", "in")).toBe(0.125);
  });

  it("cycles through the corners, then the inset point, in calibrate mode", () => {
    const pad = createPad();
    focusIdx = 0;
    (pad as any).cycleCorner();
    expect(focusIdx).toBe(1);
    expect(updateCalled).toBe(true);
    expect(lastDragCoords).toEqual({ x: 500, y: 100, isDragging: true });

    (pad as any).cycleCorner();
    expect(focusIdx).toBe(2);

    (pad as any).cycleCorner();
    expect(focusIdx).toBe(3);

    // 5in in from the bottom left corner of a 20 × 15in grid drawn 20px to the inch.
    (pad as any).cycleCorner();
    expect(focusIdx).toBe(4);
    expect(lastDragCoords).toEqual({ x: 200, y: 300, isDragging: true });

    (pad as any).cycleCorner();
    expect(focusIdx).toBe(0);
  });

  it("nudging the inset point changes the size, not the corners", () => {
    const corners = settings.points.map((p) => ({ ...p }));
    nudgeCalibrationPoints(settings, [4], "right", 20);
    expect(settings.points).toEqual(corners);
    // Now 5in is 120px of the 400px across: 400 / 120 × 5.
    expect(settings.width).toBeCloseTo(16.67, 2);
    expect(settings.height).toBe(15);
  });

  it("cycles through edges and moves multiple corners together", () => {
    let focusIndices = [0, 1]; // Top edge
    const pad = renderMovementPad(settings, {
      isProjecting: () => isProjectingMode,
      getFocusIndices: () => focusIndices,
      setFocusIndices: (indices: number[]) => { focusIndices = indices; },
      onUpdate: () => { updateCalled = true; },
      onSave: () => { saveCalled = true; }
    });

    (pad as any).cycleCorner();
    expect(focusIndices).toEqual([1, 2]); // Right edge

    (pad as any).cycleCorner();
    expect(focusIndices).toEqual([2, 3]); // Bottom edge

    (pad as any).cycleCorner();
    expect(focusIndices).toEqual([3, 0]); // Left edge

    // Move left edge (points 3 and 0) to the left by 10px
    (pad as any).moveCurrentPointOrPattern("left", 10);
    expect(settings.points[3]).toEqual({ x: 90, y: 400 });
    expect(settings.points[0]).toEqual({ x: 90, y: 100 });
  });

  it("nudges the focused point in 4 directions during calibration", () => {
    const pad = createPad();
    focusIdx = 0; // Point at (100, 100)

    (pad as any).moveCurrentPointOrPattern("right", 5);
    expect(settings.points[0]).toEqual({ x: 105, y: 100 });

    (pad as any).moveCurrentPointOrPattern("down", 10);
    expect(settings.points[0]).toEqual({ x: 105, y: 110 });

    (pad as any).moveCurrentPointOrPattern("left", 5);
    expect(settings.points[0]).toEqual({ x: 100, y: 110 });

    (pad as any).moveCurrentPointOrPattern("up", 10);
    expect(settings.points[0]).toEqual({ x: 100, y: 100 });
  });

  it("switches corner button to amount input in projecting mode", () => {
    isProjectingMode = true;
    const pad = createPad();
    const cycleBtn = pad.querySelector(".move-btn.move-cycle") as HTMLElement;
    const amountInput = pad.querySelector(".move-amount-input") as HTMLInputElement;

    expect(cycleBtn.style.display).toBe("none");
    expect(amountInput.style.display).toBe("inline-flex");
    expect(amountInput.value).toBe("1/8");

    amountInput.value = "1/4";
    amountInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(settings.moveAmount).toBe("1/4");
    expect(saveCalled).toBe(true);

    // Half typed, the last good amount stays, and leaving the box shows it again.
    amountInput.value = "1/";
    amountInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(settings.moveAmount).toBe("1/4");
    amountInput.dispatchEvent(new FocusEvent("blur"));
    expect(amountInput.value).toBe("1/4");
  });

  it("pans pattern by chosen move amount in projecting mode", () => {
    isProjectingMode = true;
    settings.moveAmount = "1/4"; // 0.25 inches
    const pad = createPad();

    (pad as any).moveCurrentPointOrPattern("right", 1);
    expect(settings.panX).toBe(0.25);

    (pad as any).moveCurrentPointOrPattern("down", 1);
    expect(settings.panY).toBe(0.25);

    (pad as any).moveCurrentPointOrPattern("left", 1);
    expect(settings.panX).toBe(0);

    (pad as any).moveCurrentPointOrPattern("up", 1);
    expect(settings.panY).toBe(0);
  });

  it("moves when its background is dragged, past a small threshold, but not from its buttons", () => {
    const pad = createPad();
    // In view, so a tap on it has nowhere to bring it back from.
    pad.getBoundingClientRect = () => new DOMRect(100, 100, 120, 80);
    const press = (target: Element, type: string, x: number, y: number) =>
      target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));

    // A press that barely moves: stays put.
    press(pad, "pointerdown", 100, 100);
    press(pad, "pointermove", 102, 101);
    press(pad, "pointerup", 102, 101);
    expect(pad.style.left).toBe("");

    // From a button: the button's, not a drag.
    const up = pad.querySelector(".move-up")!;
    press(up, "pointerdown", 100, 100);
    press(pad, "pointermove", 150, 200);
    press(up, "pointerup", 150, 200);
    expect(pad.style.left).toBe("");

    // From the background: moves.
    press(pad, "pointerdown", 100, 100);
    press(pad, "pointermove", 150, 200);
    press(pad, "pointerup", 150, 200);
    expect(pad.style.left).toBeTruthy();
    expect(pad.style.top).toBeTruthy();
  });

  it("accelerates movement on press-and-hold and stops on pointer up in calibrate mode", () => {
    const pad = createPad();
    const upBtn = pad.querySelector(".move-up") as HTMLButtonElement;
    focusIdx = 0;
    const initialY = settings.points[0].y;

    upBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
    expect(settings.points[0].y).toBe(initialY - PIXEL_LIST[0]);

    // Advance past hold delay (400ms) + 6 ticks (600ms) = 1000ms
    vi.advanceTimersByTime(1000);
    expect(settings.points[0].y).toBeLessThan(initialY - 1);

    upBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    expect(saveCalled).toBe(true);

    const stoppedY = settings.points[0].y;
    vi.advanceTimersByTime(500);
    expect(settings.points[0].y).toBe(stoppedY); // Stopped, no further movement
  });

  it("moves by single step on quick tap and steady center amount on hold in projecting mode", () => {
    isProjectingMode = true;
    settings.moveAmount = "1/4"; // 0.25 inches
    const pad = createPad();
    const rightBtn = pad.querySelector(".move-right") as HTMLButtonElement;

    // Quick tap (< 400ms)
    rightBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
    expect(settings.panX).toBe(0.25);
    vi.advanceTimersByTime(200); // 200ms < 400ms threshold
    expect(settings.panX).toBe(0.25); // No extra move
    rightBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    expect(settings.panX).toBe(0.25);

    // Hold down for 400ms delay + 2 ticks (200ms)
    rightBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
    expect(settings.panX).toBe(0.50); // Initial click
    vi.advanceTimersByTime(400); // Hold delay reached
    vi.advanceTimersByTime(200); // 2 ticks * 0.25 = +0.50
    expect(settings.panX).toBe(1.00); // 0.50 + 0.50 = 1.00
    rightBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
  });

  it("detects touch screen devices correctly", () => {
    // In jsdom without touch properties
    expect(typeof isTouchScreenDevice()).toBe("boolean");
  });
  it("has a drag handle at the top left, and no tooltips on the arrows", () => {
    const pad = createPad();
    expect(pad.firstElementChild?.classList.contains("move-handle")).toBe(true);
    expect(pad.hasAttribute("title")).toBe(false);
    for (const dir of ["up", "down", "left", "right"]) {
      const btn = pad.querySelector(`.move-${dir}`)!;
      expect(btn.hasAttribute("title")).toBe(false);
      expect(btn.getAttribute("aria-label")).toBeTruthy();
    }
  });

  it("can be dragged off the right and bottom down to its handle, and a tap brings it back", () => {
    vi.useRealTimers();
    const pad = createPad();
    document.body.append(pad);
    const handle = pad.querySelector(".move-handle") as HTMLElement;
    const size = (node: HTMLElement, props: Record<string, number>) => {
      for (const [k, v] of Object.entries(props)) Object.defineProperty(node, k, { configurable: true, value: v });
    };
    size(pad, { offsetWidth: 164, offsetHeight: 164 });
    size(handle, { offsetLeft: 8, offsetTop: 8, offsetWidth: 44, offsetHeight: 44 });
    pad.getBoundingClientRect = () => {
      const left = parseFloat(pad.style.left) || 0;
      const top = parseFloat(pad.style.top) || 0;
      return { left, top, width: 164, height: 164, right: left + 164, bottom: top + 164, x: left, y: top, toJSON() {} } as DOMRect;
    };
    pad.style.left = "100px";
    pad.style.top = "100px";

    // Swipe far past the bottom right corner: only the handle (and a finger's room round it) stays within the safe area.
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 110, clientY: 110 }));
    handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 5000, clientY: 5000 }));
    handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 5000, clientY: 5000 }));
    expect(parseFloat(pad.style.left)).toBe(window.innerWidth - 64);
    expect(parseFloat(pad.style.top)).toBe(window.innerHeight - 64);

    // A tap on the handle brings the whole pad back.
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, clientX: 10, clientY: 10 }));
    handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 2, clientX: 10, clientY: 10 }));
    expect(parseFloat(pad.style.left)).toBe(window.innerWidth - 168);
    expect(parseFloat(pad.style.top)).toBe(window.innerHeight - 168);

    // Another tap on the handle puts it away in the bottom right, as far as a drag would.
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 3, clientX: 10, clientY: 10 }));
    handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 3, clientX: 10, clientY: 10 }));
    expect(parseFloat(pad.style.left)).toBe(window.innerWidth - 64);
    expect(parseFloat(pad.style.top)).toBe(window.innerHeight - 64);

    // A tap on its background (not the handle) of a pad in view leaves it where it is.
    pad.style.left = "100px";
    pad.style.top = "100px";
    pad.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 4, clientX: 150, clientY: 150 }));
    pad.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 4, clientX: 150, clientY: 150 }));
    expect(parseFloat(pad.style.left)).toBe(100);
    pad.remove();
  });
});

describe("convertMoveAmount", () => {
  it("swaps the default amounts and converts typed ones", () => {
    expect(convertMoveAmount("1/8", "cm")).toBe("0.5");
    expect(convertMoveAmount("0.5", "in")).toBe("1/8");
    expect(convertMoveAmount("1", "cm")).toBe("2.54");
    expect(convertMoveAmount("2.54", "in")).toBe("1");
  });
});
