import { describe, it, expect, vi } from "vitest";
import { parseMeasure, getMeasureGroups, type MeasureActions } from "./index";
import { settings as defaults } from "@/views/project/engine";

describe("parseMeasure", () => {
  it("reads numbers, math and a typed unit", () => {
    expect(parseMeasure("12.5")).toEqual({ expr: "12.5", num: 12.5, unit: null });
    expect(parseMeasure("5in")).toMatchObject({ num: 5, unit: "in" });
    expect(parseMeasure(" 12.5 cm ")).toMatchObject({ num: 12.5, unit: "cm" });
    expect(parseMeasure('3"')).toMatchObject({ num: 3, unit: "in" });
    expect(parseMeasure("1 1/2 inches")).toMatchObject({ expr: "1 1/2", num: 1.5, unit: "in" });
    expect(parseMeasure("90+45°")).toMatchObject({ num: 135, unit: null });
    expect(parseMeasure("abc").num).toBeNull();
  });
});

const actions = (): MeasureActions => ({
  updateLineDistance: vi.fn(),
  updateLineAngle: vi.fn(),
  toggleLineUnit: vi.fn(),
  updateRectangleDimensions: vi.fn(),
  updateRectangleUnit: vi.fn(),
  updateDraftingLineDimensions: vi.fn(),
  updateDraftingLineUnit: vi.fn(),
});

const base = () => ({
  ...structuredClone(defaults),
  isCalibrating: false,
  isZoomedOut: false,
  width: 10, height: 10, unit: "in" as const,
  points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }],
  zoom: 1, panX: 0, panY: 0, rotation: 0, flipH: false, flipV: false, patternScale: 100,
});
const view = { isPanning: false, workspaceRect: { width: 1000, height: 1000 }, totalW: 960, totalH: 960, isSVG: true };

describe("getMeasureGroups", () => {
  it("puts a guideline's length and angle steppers past its arrow end, and a typed unit switches first", () => {
    const s: any = base();
    s.lines = [{ points: [{ x: 0, y: 480 }, { x: 192, y: 480 }], distance: "2", unit: "in", arrowEndIndex: 1 }];
    s.selectedLineIndex = 0;
    s.showGuideline = true;
    const a = actions();
    const [g] = getMeasureGroups(s, view, a);
    expect(g.fields.map((f) => [f.value, f.unit, f.kind])).toEqual([["2", "in", "stepper"], ["0", "°", "stepper"]]);
    expect(g.fields[0].step).toBe(0.25);
    expect(g.fields[1].step).toBe(1);
    expect(g.dir.x).toBeCloseTo(1);
    g.fields[0].onToggleUnit?.();
    expect(a.toggleLineUnit).toHaveBeenCalledTimes(1);
    g.fields[0].onCommit(5, "cm");
    expect(a.toggleLineUnit).toHaveBeenCalledBefore(a.updateLineDistance as any);
    expect(a.updateLineDistance).toHaveBeenCalledWith("5");
  });

  it("shows no guideline boxes once another tool is chosen", () => {
    const s: any = base();
    s.lines = [{ points: [{ x: 0, y: 480 }, { x: 192, y: 480 }], distance: "2", unit: "in", arrowEndIndex: 1 }];
    s.selectedLineIndex = 0;
    s.showGuideline = false;
    expect(getMeasureGroups(s, view, actions())).toEqual([]);
  });

  it("puts a rectangle's width above it and height to its right, only while drafting", () => {
    const s: any = base();
    s.rectangles = [{ x: 100, y: 100, w: 96 * 2, h: 96, unit: "in" }];
    s.selectedRectangleIndex = 0;
    expect(getMeasureGroups(s, view, actions())).toEqual([]);
    s.showDraftingToolbar = true;
    const [w, h] = getMeasureGroups(s, view, actions());
    expect(w.fields[0].value).toBe("2");
    expect(w.dir.y).toBeCloseTo(-1);
    expect(h.fields[0].value).toBe("1");
    expect(h.dir.x).toBeCloseTo(1);
  });

  it("uses steppers for a rectangle, the height one turned to run up its side", () => {
    const s: any = base();
    s.rectangles = [{ x: 100, y: 100, w: 96 * 2, h: 96, unit: "in" }];
    s.selectedRectangleIndex = 0;
    s.showDraftingToolbar = true;
    const a = { ...actions(), onRectangleEdited: vi.fn() };
    const [w, h] = getMeasureGroups(s, view, a);
    expect(w.fields[0]).toMatchObject({ kind: "stepper", step: 0.25 });
    expect(w.vertical).toBe(false);
    expect(h.vertical).toBe(true);

    w.fields[0].onToggleUnit?.();
    expect(a.updateRectangleUnit).toHaveBeenCalledWith("cm");

    h.fields[0].onCommit(3, null);
    expect(a.updateRectangleDimensions).toHaveBeenCalledWith("", "3");
    expect(a.onRectangleEdited).toHaveBeenCalled();

    s.rectangles[0].unit = "cm";
    expect(getMeasureGroups(s, view, a)[0].fields[0].step).toBe(0.5);
  });

  it("sets minTop on height stepper to the top-right corner Y so it does not overlap width stepper on small rectangles", () => {
    const s: any = base();
    // A small rectangle: 10px by 10px
    s.rectangles = [{ x: 100, y: 100, w: 10, h: 10, unit: "in" }];
    s.selectedRectangleIndex = 0;
    s.showDraftingToolbar = true;
    const a = actions();
    const [, h] = getMeasureGroups(s, view, a);
    expect(h.minTop).toBeDefined();
    // In unrotated screen space, pattern Y=100 scales by 1000/960
    expect(h.minTop).toBeCloseTo(100 * (1000 / 960));
  });

  it("ensures height stepper top is below the top-right corner when placed", async () => {
    const { MeasureInputs } = await import("./index");
    const s: any = base();
    s.rectangles = [{ x: 100, y: 100, w: 10, h: 10, unit: "in" }];
    s.selectedRectangleIndex = 0;
    s.showDraftingToolbar = true;
    const a = actions();
    const mi = new MeasureInputs(() => getMeasureGroups(s, view, a));
    document.body.appendChild(mi.root);

    mi.sync();

    const hGroup = mi.root.querySelector(".measure-group.is-vertical") as HTMLElement;
    expect(hGroup).toBeTruthy();

    Object.defineProperty(hGroup, "offsetWidth", { value: 140, configurable: true });
    Object.defineProperty(hGroup, "offsetHeight", { value: 32, configurable: true });

    mi.sync();

    const transform = hGroup.style.transform;
    const match = transform.match(/translate\(([^,]+)px,\s*([^,]+)px\)/);
    expect(match).toBeTruthy();
    const translateY = parseFloat(match![2]);
    // With vertical boxW=140, boxH=32, h=140, w=32:
    // y = top + h/2 - boxH/2 = top + 70 - 16 = top + 54.
    const top = translateY - 54;
    const expectedMinTop = 100 * (1000 / 960);
    expect(top).toBeGreaterThanOrEqual(Math.round(expectedMinTop));

    mi.destroy();
  });
});
