import { describe, it, expect } from "vitest";
import { planDetailRegion, mipLevelCount } from "./webgl-renderer";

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
});

describe("min-pooled mipmaps", () => {
  it("go down to one pixel along the longer side", () => {
    expect(mipLevelCount(1, 1)).toBe(0);
    expect(mipLevelCount(2, 1)).toBe(1);
    expect(mipLevelCount(257, 130)).toBe(8);
    expect(mipLevelCount(3072, 2048)).toBe(11);
  });
});
