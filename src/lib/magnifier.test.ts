import { describe, it, expect } from "vitest";
import { getMagnifierPosition, getLensPosition, computeCalloutTangents } from "./magnifier";

describe("getMagnifierPosition", () => {
  it("places magnifier above cursor when there is enough room", () => {
    const pos = getMagnifierPosition({
      cursorX: 500,
      cursorY: 600,
      magWidth: 250,
      magHeight: 250,
      viewportWidth: 1000,
      viewportHeight: 800,
      margin: 12,
      gap: 20,
    });

    // top + magHeight <= cursorY
    expect(pos.top + 250).toBeLessThanOrEqual(600);
    expect(pos.top).toBe(600 - 250 - 20);
    expect(pos.left).toBe(500 - 125);
  });

  it("places magnifier below cursor when not enough room above", () => {
    const pos = getMagnifierPosition({
      cursorX: 500,
      cursorY: 100,
      magWidth: 250,
      magHeight: 250,
      viewportWidth: 1000,
      viewportHeight: 800,
      margin: 12,
      gap: 20,
    });

    // top >= cursorY
    expect(pos.top).toBeGreaterThanOrEqual(100);
    expect(pos.top).toBe(100 + 20);
    expect(pos.left).toBe(500 - 125);
  });

  it("places magnifier to the right when not enough vertical room", () => {
    const pos = getMagnifierPosition({
      cursorX: 300,
      cursorY: 250,
      magWidth: 400,
      magHeight: 400,
      viewportWidth: 1280,
      viewportHeight: 500,
      margin: 12,
      gap: 20,
    });

    // left >= cursorX
    expect(pos.left).toBeGreaterThanOrEqual(300 + 20);
  });

  it("places magnifier to the left when not enough vertical room and right is full", () => {
    const pos = getMagnifierPosition({
      cursorX: 1000,
      cursorY: 250,
      magWidth: 400,
      magHeight: 400,
      viewportWidth: 1280,
      viewportHeight: 500,
      margin: 12,
      gap: 20,
    });

    // left + magWidth <= cursorX
    expect(pos.left + 400).toBeLessThanOrEqual(1000 - 20);
  });

  it("never covers cursor across a grid of points on standard 1280x660 window with 400px magnifier", () => {
    const viewportWidth = 1280;
    const viewportHeight = 660;
    const magWidth = 400;
    const magHeight = 400;

    for (let cx = 50; cx <= 1230; cx += 50) {
      for (let cy = 50; cy <= 610; cy += 50) {
        const { left, top } = getMagnifierPosition({
          cursorX: cx,
          cursorY: cy,
          magWidth,
          magHeight,
          viewportWidth,
          viewportHeight,
        });

        const coversX = cx >= left && cx <= left + magWidth;
        const coversY = cy >= top && cy <= top + magHeight;
        const isCovering = coversX && coversY;

        expect(isCovering).toBe(false);
      }
    }
  });

  it("never covers cursor across a grid of points on 1280x660 window with 250px magnifier", () => {
    const viewportWidth = 1280;
    const viewportHeight = 660;
    const magWidth = 250;
    const magHeight = 250;

    for (let cx = 20; cx <= 1260; cx += 40) {
      for (let cy = 20; cy <= 640; cy += 40) {
        const { left, top } = getMagnifierPosition({
          cursorX: cx,
          cursorY: cy,
          magWidth,
          magHeight,
          viewportWidth,
          viewportHeight,
        });

        const coversX = cx >= left && cx <= left + magWidth;
        const coversY = cy >= top && cy <= top + magHeight;
        const isCovering = coversX && coversY;

        expect(isCovering).toBe(false);
      }
    }
  });

  it("computes external callout tangents connecting small sample circle to large lens circle", () => {
    const res = computeCalloutTangents({ x: 100, y: 100 }, 30, { x: 100, y: 300 }, 90);
    expect(res).not.toBeNull();
    if (!res) return;

    // Small circle radius and large circle radius preserved
    expect(res.r1).toBe(30);
    expect(res.r2).toBe(90);

    // Tangents should be symmetric across the x=100 vertical axis
    expect(res.p1Small.x + res.p2Small.x).toBeCloseTo(200, 1);
    expect(res.p1Large.x + res.p2Large.x).toBeCloseTo(200, 1);

    // Distance from c1 to small tangent points is r1
    const dSmall1 = Math.hypot(res.p1Small.x - 100, res.p1Small.y - 100);
    expect(dSmall1).toBeCloseTo(30, 2);

    // Distance from c2 to large tangent points is r2
    const dLarge1 = Math.hypot(res.p1Large.x - 100, res.p1Large.y - 300);
    expect(dLarge1).toBeCloseTo(90, 2);
  });

  it("returns null when circles overlap too closely for external tangents", () => {
    const res = computeCalloutTangents({ x: 100, y: 100 }, 50, { x: 100, y: 120 }, 90);
    expect(res).toBeNull();
  });
});

describe("getLensPosition", () => {
  it("puts the lens's middle on the pointer", () => {
    expect(getLensPosition(500, 300, 400)).toEqual({ left: 300, top: 100 });
  });
});
