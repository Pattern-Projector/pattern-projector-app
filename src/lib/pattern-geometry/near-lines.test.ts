import { describe, it, expect } from "vitest";
import { distanceToLines } from "./near-lines";

describe("distanceToLines", () => {
  const from = distanceToLines([[{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 500 }], [{ x: -300, y: -300 }, { x: -200, y: -200 }]], 8);

  it("gives the distance to the nearest line", () => {
    expect(from({ x: 503, y: 5 })).toBe(5);
    expect(from({ x: 1006, y: 250 })).toBe(6);
    expect(from({ x: -250, y: -250 })).toBeCloseTo(0);
    expect(from({ x: 1003, y: -4 })).toBe(5);
  });

  it("gives Infinity past the distance asked about", () => {
    expect(from({ x: 503, y: 8.1 })).toBe(Infinity);
    expect(from({ x: 5000, y: 5000 })).toBe(Infinity);
  });
});
