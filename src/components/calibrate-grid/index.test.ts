import { describe, it, expect, beforeEach, vi } from "vitest";
import { 
  renderCalibrateGrid, 
  isPointInQuad, 
  isNearCenter, 
  selectIndicesAt 
} from "./index";
import { updateSvgGrid } from "./render";
import type { CalibrateSettings } from "@/views/project/engine";

describe("calibrate-grid geometry & selection", () => {
  const quad = [
    { x: 100, y: 100 },
    { x: 500, y: 100 },
    { x: 500, y: 400 },
    { x: 100, y: 400 },
  ];

  it("identifies points inside the quad", () => {
    expect(isPointInQuad({ x: 300, y: 250 }, quad)).toBe(true);
    expect(isPointInQuad({ x: 50, y: 50 }, quad)).toBe(false);
    expect(isPointInQuad({ x: 600, y: 250 }, quad)).toBe(false);
  });

  it("identifies points near the center of the quad", () => {
    expect(isNearCenter({ x: 300, y: 250 }, quad, 96)).toBe(true);
    expect(isNearCenter({ x: 350, y: 280 }, quad, 96)).toBe(true);
    expect(isNearCenter({ x: 1000, y: 1000 }, quad, 96)).toBe(false);
  });

  it("selects corner handle when close to a vertex", () => {
    expect(selectIndicesAt(105, 102, quad)).toEqual([0]);
    expect(selectIndicesAt(498, 103, quad)).toEqual([1]);
    expect(selectIndicesAt(502, 399, quad)).toEqual([2]);
    expect(selectIndicesAt(101, 395, quad)).toEqual([3]);
  });

  it("selects edge handles when close to an edge segment", () => {
    // Top edge (between 0 and 1)
    expect(selectIndicesAt(300, 105, quad)).toEqual([0, 1]);
    // Right edge (between 1 and 2)
    expect(selectIndicesAt(498, 250, quad)).toEqual([1, 2]);
    // Bottom edge (between 2 and 3)
    expect(selectIndicesAt(300, 395, quad)).toEqual([2, 3]);
    // Left edge (between 3 and 0)
    expect(selectIndicesAt(104, 250, quad)).toEqual([3, 0]);
  });

  it("selects all corners for pan when clicking inside the quad", () => {
    expect(selectIndicesAt(300, 250, quad)).toEqual([0, 1, 2, 3]);
  });

  it("returns empty when outside the quad and away from handles", () => {
    expect(selectIndicesAt(10, 10, quad)).toEqual([]);
    expect(selectIndicesAt(800, 800, quad)).toEqual([]);
  });
});

describe("renderCalibrateGrid interaction", () => {
  let settings: CalibrateSettings;
  let onUpdate: ReturnType<typeof vi.fn>;
  let onSave: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    onUpdate = vi.fn();
    onSave = vi.fn();
    settings = {
      isCalibrating: true,
      calibrationMode: "custom_grid",
      width: 10,
      height: 8,
      unit: "in",
      showMovement: false,
      handleUnitsX: 2,
      handleUnitsY: 2,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 },
      ],
    } as any;
  });

  it("starts with the top-left corner selected each time calibration opens", () => {
    // Turned projector: the corner nearest the top left of the screen is the third one.
    settings.points = [
      { x: 500, y: 400 },
      { x: 100, y: 400 },
      { x: 100, y: 100 },
      { x: 500, y: 100 },
    ];
    const container = renderCalibrateGrid(settings, { onUpdate, onSave }) as any;
    expect(container.getFocusIdx()).toBe(2);

    // Another corner chosen, then out of calibration and back in: top left again.
    container.setFocusIdx(0);
    (settings as any).isCalibrating = false;
    container.updateHandlesVisibility();
    (settings as any).isCalibrating = true;
    container.updateHandlesVisibility();
    expect(container.getFocusIdx()).toBe(2);

    // A fresh pattern: no corners when calibration opens, so the top left is picked once they're placed.
    settings.points = [] as any;
    (settings as any).isCalibrating = false;
    container.updateHandlesVisibility();
    (settings as any).isCalibrating = true;
    container.updateHandlesVisibility();
    settings.points = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }] as any;
    container.updateUI();
    expect(container.getFocusIdx()).toBe(0);

    // Staying in calibration keeps whatever is chosen.
    container.setFocusIdx(1);
    container.updateHandlesVisibility();
    expect(container.getFocusIdx()).toBe(1);
  });

  it("dragging the inset point sets the width and height and leaves the corners", () => {
    // 10 × 8in over 400 × 300px: the point 5in in from the bottom left is at (300, 212.5).
    const container = renderCalibrateGrid(settings, { onUpdate, onSave, insetPoint: true });
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => {} });
    container.setPointerCapture = vi.fn();
    const svg = container.querySelector(".calibrate-grid-svg")!;
    expect(svg.querySelector(".calibrate-inset-point")).not.toBeNull();
    expect(svg.querySelectorAll(".calibrate-inset-line").length).toBe(2);

    container.onpointerdown!({ clientX: 300, clientY: 212.5, pointerId: 1, target: container, stopPropagation: vi.fn() } as any);
    expect((container as any).getFocusIndices()).toEqual([4]);
    // To a quarter of the way across and half way up: 20 × 10in.
    container.onpointermove!({ clientX: 200, clientY: 250 } as any);
    container.onpointerup!({} as any);
    expect(settings.width).toBe(20);
    expect(settings.height).toBe(10);
    expect(settings.points[0]).toEqual({ x: 100, y: 100 });
    expect(onSave).toHaveBeenCalled();
  });

  it("has no inset point unless asked", () => {
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    expect(container.querySelector(".calibrate-inset-point")).toBeNull();
  });

  it("pans the entire grid when dragging inside the quad", () => {
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    container.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    container.setPointerCapture = vi.fn();

    const press = () => container.onpointerdown!({
      clientX: 300,
      clientY: 250,
      pointerId: 1,
      target: container,
      focus: vi.fn(),
      stopPropagation: vi.fn(),
    } as any);

    // A tap inside the quad selects the whole grid without moving it.
    press();
    expect((container as any).getFocusIndices()).toEqual([0, 1, 2, 3]);
    container.onpointermove!({ clientX: 350, clientY: 280 } as any);
    expect(settings.points[0]).toEqual({ x: 100, y: 100 });
    container.onpointerup!({} as any);

    // Once it's selected, pressing inside again moves it.
    press();

    // Move pointer by dx = 50, dy = 30
    container.onpointermove!({
      clientX: 350,
      clientY: 280,
    } as any);

    expect(settings.points[0]).toEqual({ x: 150, y: 130 });
    expect(settings.points[1]).toEqual({ x: 550, y: 130 });
    expect(settings.points[2]).toEqual({ x: 550, y: 430 });
    expect(settings.points[3]).toEqual({ x: 150, y: 430 });
    expect(onUpdate).toHaveBeenCalled();

    container.onpointerup!({} as any);
    expect(onSave).toHaveBeenCalled();
  });

  it("leaves the whole grid where it is when it can't be moved, and lets the press through", () => {
    const container = renderCalibrateGrid(settings, { onUpdate, onSave, moveWholeGrid: false });
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => {} });
    container.setPointerCapture = vi.fn();
    const stopPropagation = vi.fn();
    const press = () => container.onpointerdown!({ clientX: 300, clientY: 250, pointerId: 1, target: container, stopPropagation } as any);

    press();
    container.onpointerup!({} as any);
    press();
    container.onpointermove!({ clientX: 350, clientY: 280 } as any);

    expect((container as any).getFocusIndices()).toEqual([]);
    expect(settings.points[0]).toEqual({ x: 100, y: 100 });
    expect(stopPropagation).not.toHaveBeenCalled();
  });

  it("constrains top edge dragging to vertical movement (dx = 0)", () => {
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    container.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    container.setPointerCapture = vi.fn();

    // Click on top edge near (300, 102)
    container.onpointerdown!({
      clientX: 300,
      clientY: 102,
      pointerId: 1,
      target: container,
      focus: vi.fn(),
      stopPropagation: vi.fn(),
    } as any);

    expect((container as any).getFocusIndices()).toEqual([0, 1]);

    // Move diagonally: dx = 40, dy = -20
    container.onpointermove!({
      clientX: 340,
      clientY: 82,
    } as any);

    // dx must be 0 for top edge! Only y changes by -20
    expect(settings.points[0]).toEqual({ x: 100, y: 80 });
    expect(settings.points[1]).toEqual({ x: 500, y: 80 });
    // Other corners unchanged
    expect(settings.points[2]).toEqual({ x: 500, y: 400 });
    expect(settings.points[3]).toEqual({ x: 100, y: 400 });
  });

  it("constrains left edge dragging to horizontal movement (dy = 0)", () => {
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    container.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    container.setPointerCapture = vi.fn();

    // Click on left edge near (102, 250) - edge between corner 3 and corner 0: [3, 0]
    container.onpointerdown!({
      clientX: 102,
      clientY: 250,
      pointerId: 1,
      target: container,
      focus: vi.fn(),
      stopPropagation: vi.fn(),
    } as any);

    expect((container as any).getFocusIndices()).toEqual([3, 0]);

    // Move diagonally: dx = -30, dy = 50
    container.onpointermove!({
      clientX: 72,
      clientY: 300,
    } as any);

    // dy must be 0 for left edge! Only x changes by -30
    expect(settings.points[0]).toEqual({ x: 70, y: 100 });
    expect(settings.points[3]).toEqual({ x: 70, y: 400 });
    // Other corners unchanged
    expect(settings.points[1]).toEqual({ x: 500, y: 100 });
    expect(settings.points[2]).toEqual({ x: 500, y: 400 });
  });

  it("clears selection when Escape key is pressed", () => {
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    (container as any).setFocusIndices([0, 1]);
    expect((container as any).getFocusIndices()).toEqual([0, 1]);

    container.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect((container as any).getFocusIndices()).toEqual([]);
  });
});

describe("updateSvgGrid SVG styles", () => {
  it("renders dashed lines on hover and chevrons on active edges", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg") as SVGSVGElement;
    const settings: CalibrateSettings = {
      isCalibrating: true,
      calibrationMode: "custom_grid",
      width: 10,
      height: 8,
      unit: "in",
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 },
      ],
    } as any;

    // 1. When hovering the top edge ([0, 1])
    updateSvgGrid(svg, settings, "light", false, -1, -1, [0, 1]);
    expect(svg.innerHTML).toContain('stroke-dasharray="4,4"');

    // 2. When focusing the top edge ([0, 1])
    updateSvgGrid(svg, settings, "light", false, [0, 1], -1, -1);
    // Should render active edge line
    expect(svg.innerHTML).toContain('stroke="#7341a8" stroke-width="6"');
    // Should render top chevron (angle 90)
    expect(svg.innerHTML).toContain('rotate(90)');

    // 3. When focusing all 4 corners (pan mode)
    updateSvgGrid(svg, settings, "light", false, [0, 1, 2, 3], -1, -1);
    // Should render chevrons for all 4 edges
    expect(svg.innerHTML).toContain('rotate(90)');
    expect(svg.innerHTML).toContain('rotate(270)');
    expect(svg.innerHTML).toContain('rotate(0)');
    expect(svg.innerHTML).toContain('rotate(180)');
  });

  it("draws major (5-unit) interior grid lines thicker than minor lines", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg") as SVGSVGElement;
    const settings: CalibrateSettings = {
      isCalibrating: true,
      calibrationMode: "custom_grid",
      width: 10,
      height: 8,
      unit: "in",
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 420 },
        { x: 100, y: 420 },
      ],
    } as any;

    const lines: any[] = [];
    updateSvgGrid(svg, settings, "light", false, -1, -1, -1, (gl) => lines.push(...gl));

    // Interior lines have opacity 1 (not 0.3 exterior perspective lines).
    const interior = lines.filter((l) => l.opacity === 1);
    const major = interior.filter((l) => l.width === 3);
    const minor = interior.filter((l) => l.width === 1);
    // 10-wide has 1 interior major vertical line (i=5); 8-tall has 1 interior major horizontal line (j=5).
    expect(major).toHaveLength(2);
    expect(minor.length).toBeGreaterThan(0);
  });
});

describe("renderCalibrateControls & stepper unit toggle", () => {
  it("shows Reset in calibrate controls, and no nudge button", async () => {
    const { renderCalibrateControls } = await import("./index");
    const onUpdate = vi.fn();
    const onReset = vi.fn();

    const controls = renderCalibrateControls(onUpdate, onReset);
    // The nudge pad comes out on its own, so the rail has no button for it.
    expect(controls.length).toBe(1);
    expect(controls[0].querySelector('[data-icon="open_with"]')).toBeNull();
    const resetBtn = controls[0] as HTMLButtonElement;
    expect(resetBtn.classList.contains("rail-btn-outline")).toBe(false);
    expect(resetBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("restart_alt");
    expect(resetBtn.querySelector(".rail-btn-label")?.textContent).toBe("Reset");

    resetBtn.click();
    expect(onReset).toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalled();
  });

  it("renders Save and project as a primary button at the top when onSaveAndProject is provided", async () => {
    const { renderCalibrateControls } = await import("./index");
    const onUpdate = vi.fn();
    const onReset = vi.fn();
    const onSaveAndProject = vi.fn();

    const controls = renderCalibrateControls(onUpdate, onReset, onSaveAndProject);
    expect(controls.length).toBe(2);
    const saveAndProjectBtn = controls[0] as HTMLButtonElement;
    expect(saveAndProjectBtn.classList.contains("btn-primary")).toBe(true);
    expect(saveAndProjectBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("videocam");
    expect(saveAndProjectBtn.querySelector(".rail-btn-label")?.textContent).toBe("Save and project");

    saveAndProjectBtn.click();
    expect(onSaveAndProject).toHaveBeenCalled();
  });

  it("toggles unit when clicking unit toggle on width/height steppers", async () => {
    const onUpdate = vi.fn();
    const onSave = vi.fn();
    const settings: any = {
      isCalibrating: true,
      calibrationMode: "custom_grid",
      width: 20,
      height: 15,
      unit: "in",
      showMovement: false,
      handleUnitsX: 2,
      handleUnitsY: 2,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 },
      ],
    };
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    document.body.appendChild(container);

    const widthUnitBtn = container.querySelector(".width-stepper .stepper-unit") as HTMLButtonElement;
    const heightUnitBtn = container.querySelector(".height-stepper .stepper-unit") as HTMLButtonElement;
    expect(widthUnitBtn).not.toBeNull();
    expect(heightUnitBtn).not.toBeNull();
    expect(widthUnitBtn.textContent).toBe("in");
    expect(heightUnitBtn.textContent).toBe("in");

    widthUnitBtn.click();
    expect(settings.unit).toBe("cm");
    expect(onUpdate).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalled();
    expect(widthUnitBtn.textContent).toBe("cm");
    expect(heightUnitBtn.textContent).toBe("cm");

    heightUnitBtn.click();
    expect(settings.unit).toBe("in");
    expect(widthUnitBtn.textContent).toBe("in");
    expect(heightUnitBtn.textContent).toBe("in");

    container.remove();
  });

  it("lets go of a corner dragged onto the app rail or off the window", async () => {
    const { isOutsideDragArea } = await import("./index");
    const rail = document.createElement("header");
    rail.className = "app-rail";
    rail.getBoundingClientRect = () => ({ left: 0, top: 0, right: 60, bottom: 600, width: 60, height: 600, x: 0, y: 0, toJSON: () => {} });
    document.body.appendChild(rail);

    const onUpdate = vi.fn();
    const onSave = vi.fn();
    const settings = {
      unit: "in",
      width: 24,
      height: 18,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 },
      ],
    } as any;
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => {} });
    container.setPointerCapture = vi.fn();
    container.releasePointerCapture = vi.fn();
    container.hasPointerCapture = vi.fn().mockReturnValue(true);

    // Grab corner 0 at (100, 100) and drag it to (80, 100): still on the grid.
    container.onpointerdown!({ clientX: 100, clientY: 100, pointerId: 1, target: container, stopPropagation: vi.fn() } as any);
    container.onpointermove!({ clientX: 80, clientY: 100, pointerId: 1 } as any);
    expect(settings.points[0]).toEqual({ x: 80, y: 100 });

    // Onto the rail: the drag ends and the corner stays where it was.
    container.onpointermove!({ clientX: 30, clientY: 100, pointerId: 1 } as any);
    expect(settings.points[0]).toEqual({ x: 80, y: 100 });
    expect(container.releasePointerCapture).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalled();

    // Further moves don't drag it any more.
    container.onpointermove!({ clientX: 200, clientY: 200, pointerId: 1 } as any);
    expect(settings.points[0]).toEqual({ x: 80, y: 100 });

    expect(isOutsideDragArea(-1, 10)).toBe(true);
    expect(isOutsideDragArea(window.innerWidth + 5, 10)).toBe(true);
    expect(isOutsideDragArea(400, 300)).toBe(false);
    rail.remove();
  });

  it("nudges the selected corner with the arrow keys, like the nudge pad", () => {
    const onUpdate = vi.fn();
    const onSave = vi.fn();
    const settings = {
      unit: "in",
      width: 24,
      height: 18,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 100 },
        { x: 500, y: 400 },
        { x: 100, y: 400 },
      ],
    } as any;
    const container = renderCalibrateGrid(settings, { onUpdate, onSave });
    document.body.appendChild(container);
    Object.defineProperty(container, "offsetParent", { get: () => document.body, configurable: true });

    const press = (key: string, opts: KeyboardEventInit = {}) =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...opts }));

    // Nothing selected: corner 1 moves, without having to click the grid first.
    press("ArrowRight");
    expect(settings.points[0]).toEqual({ x: 101, y: 100 });

    // Select corner 3 and move it; Shift moves 10px.
    (container as any).setFocusIndices([2]);
    press("ArrowUp");
    press("ArrowLeft", { shiftKey: true });
    expect(settings.points[2]).toEqual({ x: 490, y: 399 });

    // Held keys speed up like the pad (1px, then 4px after a few repeats).
    for (let i = 0; i < 7; i++) press("ArrowDown", { repeat: i > 0 });
    expect(settings.points[2].y).toBeGreaterThan(399 + 7);
    expect(onSave).toHaveBeenCalled();

    // Typing in a box doesn't move anything.
    const input = document.createElement("input");
    document.body.appendChild(input);
    const before = { ...settings.points[2] };
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(settings.points[2]).toEqual(before);
    input.remove();
    container.remove();
  });

  describe("center Save and project button", () => {
    let settings: CalibrateSettings;
    let onUpdate: ReturnType<typeof vi.fn>;
    let onSave: ReturnType<typeof vi.fn>;
    let onSaveAndProject: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      onUpdate = vi.fn();
      onSave = vi.fn();
      onSaveAndProject = vi.fn();
      settings = {
        isCalibrating: true,
        calibrationMode: "custom_grid",
        width: 10,
        height: 8,
        unit: "in",
        showMovement: false,
        handleUnitsX: 2,
        handleUnitsY: 2,
        points: [
          { x: 100, y: 100 },
          { x: 500, y: 100 },
          { x: 500, y: 400 },
          { x: 100, y: 400 },
        ],
      } as any;
    });

    it("does not render a center button inside the calibration grid", () => {
      const container = renderCalibrateGrid(settings, { onUpdate, onSave, onSaveAndProject });
      const centerBtn = container.querySelector(".calibrate-center-btn");
      expect(centerBtn).toBeNull();
    });

    it("pans quad when dragging from inside the quad", () => {
      const container = renderCalibrateGrid(settings, { onUpdate, onSave, onSaveAndProject });
      container.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => {},
      });
      container.setPointerCapture = vi.fn();

      // Select the grid first, then press inside the quad at (300, 250)
      (container as any).setFocusIndices([0, 1, 2, 3]);
      container.onpointerdown!({
        clientX: 300,
        clientY: 250,
        pointerId: 1,
        target: container,
        focus: vi.fn(),
        stopPropagation: vi.fn(),
      } as any);

      // Drag (dx = 40, dy = 30)
      container.onpointermove!({
        clientX: 340,
        clientY: 280,
      } as any);

      expect(container.classList.contains("is-dragging-grid")).toBe(true);
      expect(settings.points[0]).toEqual({ x: 140, y: 130 });
      expect(settings.points[1]).toEqual({ x: 540, y: 130 });
      expect(settings.points[2]).toEqual({ x: 540, y: 430 });
      expect(settings.points[3]).toEqual({ x: 140, y: 430 });

      // Pointer up after drag
      container.onpointerup!({} as any);

      expect(container.classList.contains("is-dragging-grid")).toBe(false);
      expect(onSave).toHaveBeenCalled();
    });
  });
});
