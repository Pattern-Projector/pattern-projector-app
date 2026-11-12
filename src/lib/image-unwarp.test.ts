import { describe, it, expect } from "vitest";
import { chooseOutputPpi, rotatePointsClockwise, buildEnhanceFilterDefs, canvasScale, MAX_CANVAS_AREA } from "./image-unwarp";

describe("straightening a photo", () => {
  it("is as fine as the photo across the rectangle, no finer", () => {
    // A 24 in edge 1200 px long in the photo: 50 px per inch.
    const pts = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 900 }, { x: 0, y: 900 }];
    expect(chooseOutputPpi(pts, 24, 18)).toBe(50);
  });

  it("is between 50 and 300 ppi", () => {
    const tiny = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const huge = [{ x: 0, y: 0 }, { x: 100000, y: 0 }, { x: 100000, y: 100000 }, { x: 0, y: 100000 }];
    expect(chooseOutputPpi(tiny, 24, 18)).toBe(50);
    expect(chooseOutputPpi(huge, 24, 18)).toBe(300);
  });

  it("keeps the corners on the same spots when the photo is turned", () => {
    // The photo's top left corner ends up at its top right after a quarter turn clockwise.
    expect(rotatePointsClockwise([{ x: 0, y: 0 }])).toEqual([{ x: 1, y: 0 }]);
    expect(rotatePointsClockwise([{ x: 0.2, y: 0.1 }])[0]).toEqual({ x: 0.9, y: 0.2 });
    // Four turns: back where it started.
    let p = [{ x: 0.3, y: 0.7 }];
    for (let i = 0; i < 4; i++) p = rotatePointsClockwise(p);
    expect(p[0].x).toBeCloseTo(0.3);
    expect(p[0].y).toBeCloseTo(0.7);

    // 4 corners: [TL, TR, BR, BL] ordering is preserved after rotation
    const corners = [
      { x: 0.2, y: 0.2 }, // TL
      { x: 0.8, y: 0.2 }, // TR
      { x: 0.8, y: 0.7 }, // BR
      { x: 0.2, y: 0.7 }, // BL
    ];
    const turned = rotatePointsClockwise(corners);
    expect(turned[0].x).toBeCloseTo(0.3); // new TL
    expect(turned[0].y).toBeCloseTo(0.2);
    expect(turned[1].x).toBeCloseTo(0.8); // new TR
    expect(turned[1].y).toBeCloseTo(0.2);
    expect(turned[2].x).toBeCloseTo(0.8); // new BR
    expect(turned[2].y).toBeCloseTo(0.8);
    expect(turned[3].x).toBeCloseTo(0.3); // new BL
    expect(turned[3].y).toBeCloseTo(0.8);
  });
});

describe("canvas size", () => {
  it("leaves a canvas that fits as it is", () => {
    expect(canvasScale(4032, 3024)).toBe(1);
  });

  it("shrinks a canvas too big for iOS to fit", () => {
    // A 48 MP photo, and a straightened copy wider than the photo.
    for (const [w, h] of [[8064, 6048], [8192, 6000], [12000, 3000]]) {
      const k = canvasScale(w, h);
      expect(k).toBeLessThan(1);
      expect(Math.floor(w * k) * Math.floor(h * k)).toBeLessThanOrEqual(MAX_CANVAS_AREA);
      expect(Math.floor(w * k)).toBeLessThanOrEqual(8192);
    }
  });
});

describe("enhancing", () => {
  it("adds no filter when nothing's on", () => {
    expect(buildEnhanceFilterDefs({ cleanBackground: false, erode: 0 })).toBe("");
  });

  it("cleans the background and thickens lines when asked", () => {
    const defs = buildEnhanceFilterDefs({ cleanBackground: true, erode: 2, blurRadius: 16, contrast: 3 }, 150);
    expect(defs).toContain("feGaussianBlur");
    expect(defs).toContain('stdDeviation="16"');
    expect(defs).toContain("feMorphology");
    expect(defs).toContain('radius="2"');
  });
});
