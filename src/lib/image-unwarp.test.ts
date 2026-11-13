import { describe, it, expect } from "vitest";
import { transformPoint } from "./canvas-utils";
import {
  buildUnwarpedSvg,
  canvasScale,
  chooseOutputPpi,
  cropRect,
  enhanceInPixels,
  MAX_CANVAS_AREA,
  planUnwarp,
  rotatePointsClockwise,
  type ImageCalibration,
} from "./image-unwarp";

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

describe("planning the straightened photo", () => {
  const whole: ImageCalibration = {
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
    width: 12.5,
    height: 9.375,
    unit: "in",
  };

  it("keeps a photo calibrated on its edges as it is", () => {
    // 1200 × 900 pixels at 96 to the inch.
    const plan = planUnwarp(whole, 1200, 900);
    expect(plan.ppi).toBe(96);
    expect([plan.minX, plan.minY, plan.pixelW, plan.pixelH]).toEqual([0, 0, 1200, 900]);
    // Each pixel's middle comes from the same spot on the photo.
    const p = transformPoint({ x: 600.5, y: 300.5 }, plan.toPhoto);
    expect(p.x).toBeCloseTo(600.5 / 1200);
    expect(p.y).toBeCloseTo(300.5 / 900);
  });

  it("keeps the photo round the rectangle, and crops to the rectangle", () => {
    const inner = { ...whole, points: [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.25 }, { x: 0.75, y: 0.75 }, { x: 0.25, y: 0.75 }], width: 6, height: 4.5 };
    const plan = planUnwarp(inner, 1200, 900);
    expect(plan.ppi).toBe(100);
    // A quarter of the photo on each side of it, 300 × 225 pixels at 1:1.
    expect(plan.minX).toBeCloseTo(-300);
    expect(plan.minY).toBeCloseTo(-225);
    expect([plan.pixelW, plan.pixelH]).toEqual([1200, 900]);
    expect(cropRect(plan)).toEqual({ x: 300, y: 225, w: 600, h: 450 });
  });

  it("shrinks the result to fit the GPU", () => {
    const plan = planUnwarp(whole, 1200, 900, 600);
    expect(plan.pixelW).toBe(600);
    expect(plan.scaleDown).toBeCloseTo(0.5);
    const p = transformPoint({ x: 300, y: 225 }, plan.toPhoto);
    expect(p.x).toBeCloseTo(0.5);
    expect(p.y).toBeCloseTo(0.5);
  });

  it("saves the pixels themselves, with no SVG filter", () => {
    const plan = planUnwarp(whole, 1200, 900);
    const { svgString, widthIn, heightIn } = buildUnwarpedSvg(plan, "data:image/jpeg;base64,x", true);
    expect(svgString).not.toContain("filter");
    expect(svgString).toContain('href="data:image/jpeg;base64,x"');
    expect(widthIn).toBeCloseTo(12.5);
    expect(heightIn).toBeCloseTo(9.375);
  });
});

describe("enhancing", () => {
  const plan = planUnwarp({ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], width: 4, height: 3, unit: "in" }, 600, 450);

  it("does nothing when nothing's on", () => {
    expect(enhanceInPixels({ cleanBackground: false, erode: 0 }, plan)).toEqual({ sigma: 0, slope: 1, intercept: 0, erode: 0 });
  });

  it("cleans the background and thickens lines by the photo's pixels at 150 ppi", () => {
    expect(plan.ppi).toBe(150);
    const px = enhanceInPixels({ cleanBackground: true, erode: 2, blurRadius: 16, contrast: 3 }, plan);
    expect(px.sigma).toBe(16);
    expect(px.slope).toBe(3);
    expect(px.intercept).toBeCloseTo(1 - 3 * 0.98);
    expect(px.erode).toBe(2);
  });
});
