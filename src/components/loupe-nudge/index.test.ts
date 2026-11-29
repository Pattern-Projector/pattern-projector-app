import { describe, expect, it } from "vitest";
import { nudgeButtonSpot } from ".";

describe("the Nudge button's spot", () => {
  const viewport = { width: 400, height: 700 };
  const at = { x: 200, y: 300 };

  it("is up and to the left with no line to go by", () => {
    const spot = nudgeButtonSpot(at, null, viewport);
    expect(spot.x).toBeLessThan(at.x);
    expect(spot.y).toBeLessThan(at.y);
  });

  it("is back the way the line came, off to its higher side", () => {
    // The line came from the left, so it's heading right.
    const spot = nudgeButtonSpot(at, { x: 100, y: 300 }, viewport);
    expect(spot.x).toBeLessThan(at.x);
    expect(spot.y).toBeLessThan(at.y - 20);
  });

  it("stays on the screen in a corner", () => {
    const spot = nudgeButtonSpot({ x: 10, y: 10 }, null, viewport);
    expect(spot.x).toBeGreaterThanOrEqual(28);
    expect(spot.y).toBeGreaterThanOrEqual(28);
    expect(Math.hypot(spot.x - 10, spot.y - 10)).toBeCloseTo(60);
  });
});
