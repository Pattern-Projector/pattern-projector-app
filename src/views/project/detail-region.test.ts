import { describe, it, expect } from "vitest";
import { planDetailRegion, mipLevelCount, pageStrokeMargin } from "./webgl-renderer";

describe("planDetailRegion", () => {
  it("covers what's on screen plus a margin, at the screen's resolution", () => {
    // 1 pattern unit = 0.5 screen px, pattern origin at screen (-1000, -1000).
    const plan = planDetailRegion([0.5, 0, -1000, 0, 0.5, -1000, 0, 0, 1], 20000, 20000, 1000, 800)!;
    expect(plan.pxPerUnit).toBeCloseTo(0.5, 6);
    expect(plan.visX).toBeCloseTo(2000);
    expect(plan.visW).toBeCloseTo(2000);
    expect(plan.visH).toBeCloseTo(1600);
    expect(plan.x).toBeLessThan(plan.visX);
    expect(plan.x + plan.w).toBeGreaterThan(plan.visX + plan.visW);
  });

  it("clips to the pattern and returns null when the pattern is off screen", () => {
    const plan = planDetailRegion([1, 0, 0, 0, 1, 0, 0, 0, 1], 500, 400, 1000, 800)!;
    expect(plan).toMatchObject({ x: 0, y: 0, w: 500, h: 400 });
    expect(planDetailRegion([1, 0, 5000, 0, 1, 0, 0, 0, 1], 500, 400, 1000, 800)).toBeNull();
  });

  it("keeps to the page shown: the rest isn't drawn", () => {
    const plan = planDetailRegion([1, 0, 0, 0, 1, 0, 0, 0, 1], 3000, 1000, 1000, 800, { x: 600, y: 0, w: 1200, h: 1000 })!;
    expect(plan).toMatchObject({ x: 600, y: 0, visX: 600 });
    expect(plan.x + plan.w).toBeLessThanOrEqual(1800);
    // Off screen, the page needs none.
    expect(planDetailRegion([1, 0, 0, 0, 1, 0, 0, 0, 1], 3000, 1000, 1000, 800, { x: 1500, y: 0, w: 1200, h: 1000 })).toBeNull();
  });

  it("uses the largest scale under perspective", () => {
    const plan = planDetailRegion([1, 0, 0, 0, 1, 0, 0.0005, 0, 1], 1000, 1000, 1000, 1000)!;
    // Largest at x = 0 (w = 1), where the far corner is also sheared: |(1, -0.5)| ≈ 1.118.
    expect(plan.pxPerUnit).toBeGreaterThan(1.1);
    expect(plan.pxPerUnit).toBeLessThan(1.12);
  });

  it("expands the region by margin so strokes on page or pattern edges aren't clipped", () => {
    const pagePlan = planDetailRegion([0.2, 0, 0, 0, 0.2, 0, 0, 0, 1], 3000, 1000, 1000, 800, { x: 600, y: 0, w: 1200, h: 1000 }, 6)!;
    expect(pagePlan.x).toBe(594);
    expect(pagePlan.y).toBe(-6);
    expect(pagePlan.x + pagePlan.w).toBe(1806);
    expect(pagePlan.y + pagePlan.h).toBe(1006);

    const fullPlan = planDetailRegion([1, 0, 0, 0, 1, 0, 0, 0, 1], 500, 400, 1000, 800, null, 6)!;
    expect(fullPlan).toMatchObject({ x: -6, y: -6, w: 512, h: 412 });
  });

  it("keeps close to the page when something has gone far past the whole drawing", () => {
    const plan = planDetailRegion([0.2, 0, 0, 0, 0.2, 0, 0, 0, 1], 3000, 1000, 1000, 800, { x: 600, y: 0, w: 1200, h: 1000 }, 720, 6)!;
    expect(plan).toMatchObject({ x: 594, y: -6, w: 1212, h: 1012 });
  });
});

describe("pageStrokeMargin", () => {
  it("leaves enough room for strokes along page edges without reaching neighbouring pages", () => {
    for (const weight of [1, 2, 6, 10]) {
      const m = pageStrokeMargin(weight);
      expect(m).toBeGreaterThanOrEqual(4);
      expect(m).toBeGreaterThanOrEqual(Math.ceil(weight / 2) + 2);
      expect(m).toBeLessThanOrEqual(32);
    }
  });
});

describe("min-pooled mipmaps", () => {
  it("go down to one pixel along the longer side", () => {
    expect(mipLevelCount(1, 1)).toBe(0);
    expect(mipLevelCount(2, 1)).toBe(1);
    expect(mipLevelCount(257, 130)).toBe(8);
    expect(mipLevelCount(3072, 2048)).toBe(11);
  });
});
