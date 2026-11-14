import { describe, it, expect } from "vitest";
import { getInsetPoint, sizeFromInsetPoint, moveInsetPoint, insetDistance } from "./inset-point";
import { selectIndicesAt } from "./index";
import type { CalibrateSettings } from "@/views/project/engine";

/** A 20 × 15 grid drawn 20px to the unit, from (100, 100). */
const grid = (unit: "in" | "cm" = "in"): CalibrateSettings => ({
  points: [
    { x: 100, y: 100 },
    { x: 500, y: 100 },
    { x: 500, y: 400 },
    { x: 100, y: 400 },
  ],
  width: 20,
  height: 15,
  unit,
  calibrationMode: "custom_grid",
  handleUnitsX: 0,
  handleUnitsY: 0,
});

describe("inset point", () => {
  it("is 5in or 10cm in from the bottom left corner", () => {
    expect(insetDistance("in")).toBe(5);
    expect(insetDistance("cm")).toBe(10);
    expect(getInsetPoint(grid("in"))).toEqual({ x: 200, y: 300 });
    expect(getInsetPoint(grid("cm"))).toEqual({ x: 300, y: 200 });
  });

  it("isn't there when the grid is too small for it", () => {
    const s = grid("cm");
    s.height = 8;
    expect(getInsetPoint(s)).toBeNull();
  });

  it("gives the size that puts it where it's moved", () => {
    const s = grid();
    // Half way across and a third of the way up: 5in is half the width and a third of the height.
    expect(sizeFromInsetPoint(s, { x: 300, y: 300 })).toEqual({ width: 10, height: 15 });
    expect(moveInsetPoint(s, { x: 150, y: 350 })).toBe(true);
    expect(s.width).toBe(40);
    expect(s.height).toBe(30);
    expect(getInsetPoint(s)!.x).toBeCloseTo(150);
    expect(getInsetPoint(s)!.y).toBeCloseTo(350);
  });

  it("works under perspective", () => {
    const s = grid();
    s.points = [
      { x: 120, y: 100 },
      { x: 480, y: 110 },
      { x: 520, y: 420 },
      { x: 90, y: 400 },
    ];
    const at = getInsetPoint(s)!;
    const size = sizeFromInsetPoint(s, at)!;
    expect(size.width).toBeCloseTo(20, 2);
    expect(size.height).toBeCloseTo(15, 2);
  });

  it("can't leave the grid", () => {
    const s = grid();
    expect(moveInsetPoint(s, { x: 50, y: 300 })).toBe(false);
    expect(moveInsetPoint(s, { x: 200, y: 450 })).toBe(false);
    expect(s.width).toBe(20);
    expect(s.height).toBe(15);
  });

  it("is picked before an edge or the whole grid, after a corner", () => {
    const s = grid();
    const inset = getInsetPoint(s);
    expect(selectIndicesAt(205, 296, s.points, inset)).toEqual([4]);
    expect(selectIndicesAt(205, 296, s.points)).toEqual([0, 1, 2, 3]);
    expect(selectIndicesAt(102, 398, s.points, inset)).toEqual([3]);
  });
});
