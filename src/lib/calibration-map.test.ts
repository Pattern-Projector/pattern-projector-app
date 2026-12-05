import { describe, it, expect } from "vitest";
import { matToScreenMatrix, screenToMatMatrix } from "./calibration-map";
import { transformPoint, getPerspectiveMatrix } from "./canvas-utils";

const calibration = {
  points: [{ x: 200, y: 200 }, { x: 1100, y: 100 }, { x: 1100, y: 600 }, { x: 100, y: 600 }],
  width: 12,
  height: 6,
};

describe("calibration map", () => {
  it("puts the grid's corners on the calibration points", () => {
    const m = matToScreenMatrix(calibration);
    const corners = [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 6 }, { x: 0, y: 6 }];
    corners.forEach((c, i) => {
      const p = transformPoint(c, m);
      expect(p.x).toBeCloseTo(calibration.points[i].x, 6);
      expect(p.y).toBeCloseTo(calibration.points[i].y, 6);
    });
  });

  it("takes a point to the screen and back", () => {
    const there = matToScreenMatrix(calibration);
    const back = screenToMatMatrix(calibration);
    const p = transformPoint(transformPoint({ x: 3.5, y: 4.25 }, there), back);
    expect(p.x).toBeCloseTo(3.5, 6);
    expect(p.y).toBeCloseTo(4.25, 6);
  });

  it("is the identity until there are four corners", () => {
    const c = { points: [], width: 12, height: 6 };
    expect(matToScreenMatrix(c)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(screenToMatMatrix(c)).toEqual(getPerspectiveMatrix([], 12, 6, true));
  });
});
