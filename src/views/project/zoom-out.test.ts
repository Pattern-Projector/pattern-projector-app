import { describe, it, expect } from "vitest";
import { getZoomedOutView, getPatternToMatMatrix, transformPoint } from "./engine";

const base = {
  unit: "in", width: 24, height: 18, zoom: 1, savedZoom: 1, patternScale: 100,
  panX: 0, panY: 0, rotation: 0, flipH: false, flipV: false,
} as any;
const rect = { width: 1200, height: 900 };
const W = 600, H = 300; // pattern px

describe("zoomed-out overview", () => {
  it("shows the pattern rotated and flipped like on the mat", () => {
    const plain = getZoomedOutView(base, rect, W, H);
    const turned = getZoomedOutView({ ...base, rotation: 90, flipH: true }, rect, W, H);
    // A point right of centre: plain stays right; turned 90° (after a horizontal flip) moves vertically.
    const p = { x: W / 2 + 100, y: H / 2 };
    const a = transformPoint(p, plain.matrix), b = transformPoint(p, turned.matrix);
    expect(a.x).toBeGreaterThan(plain.center.x);
    expect(Math.abs(b.x - turned.center.x)).toBeLessThan(1e-6);
    expect(Math.abs(b.y - turned.center.y)).toBeGreaterThan(1);
  });

  it("fits the rotated pattern's bounding box", () => {
    const turned = getZoomedOutView({ ...base, rotation: 90 }, rect, W, H);
    // Rotated 90°, the 600×300 pattern is 300 wide and 600 tall on screen.
    expect(turned.fitScale).toBeCloseTo(Math.min((1200 - 60) / 300, (900 - 160) / 600));
  });

  it("tapping a spot centres the projector on that spot of the pattern", () => {
    for (const t of [{}, { rotation: 90 }, { rotation: 30, flipH: true }, { flipV: true, rotation: 180 }]) {
      const s = { ...base, ...t };
      const { matrix, fitScale, center } = getZoomedOutView(s, rect, W, H);
      const spot = { x: 450, y: 80 }; // a pattern point
      const tap = transformPoint(spot, matrix);
      // What the tap handler does (gestures.ts):
      const pxToUnits = 1 / 96;
      const px = (tap.x - center.x) / fitScale, py = (tap.y - center.y) / fitScale;
      const after = { ...s, panX: -px * pxToUnits * s.savedZoom, panY: -py * pxToUnits * s.savedZoom, zoom: s.savedZoom };
      const onMat = transformPoint(spot, getPatternToMatMatrix(after, W, H));
      expect(onMat.x).toBeCloseTo(s.width / 2, 6);
      expect(onMat.y).toBeCloseTo(s.height / 2, 6);
    }
  });
});
