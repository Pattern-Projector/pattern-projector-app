import { describe, it, expect } from "vitest";
import { getMagnifierPosition } from "./magnifier";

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
});
